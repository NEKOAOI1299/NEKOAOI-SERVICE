const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const session = require('express-session');
const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const path = require('path');
const axios = require('axios');
const cron = require('node-cron');
const ForoPost = require('./models/foroPost');

// --- MÓDULOS DE SEGURIDAD ---
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcrypt');

require('dotenv').config();
const Anime = require('./models/anime');
const User = require('./models/user');
const UserAnime = require('./models/milista');
const Review = require('./models/review');

const app = express();
app.use(session({
    secret: process.env.SESSION_SECRET || 'secreto_super_seguro_anibase',
    resave: false,
    saveUninitialized: true
}));

app.use(passport.initialize());
app.use(passport.session());

passport.serializeUser((user, done) => done(null, user));
passport.deserializeUser((obj, done) => done(null, obj));

app.use(express.json({ limit: '10mb' }));
app.use(cors());

// Servir archivos estáticos
app.use(express.static(__dirname));

// --- BLINDAJE DE SEGURIDAD ---
app.use(
    helmet({
        contentSecurityPolicy: false
    })
);

// Limitador general
const generalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 1000,
    message: { error: 'Demasiadas peticiones desde esta IP. Inténtalo más tarde.' }
});
app.use(generalLimiter);

// Limitador estricto para Login/Registro
const authLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 30,
    message: { error: 'Demasiados intentos de acceso. Por favor espera.' }
});

// --- BOT AUTÓNOMO MASIVO (HISTÓRICO COMPLETO + ACTUALIZACIÓN DIARIA) ---
let isSyncingAniList = false;

async function sincronizarCatalogoCompletoAniList() {
    if (isSyncingAniList) {
        console.log('⏳ [BOT MASIVO] Ya hay una sincronización en curso, omitiendo llamada duplicada.');
        return;
    }

    isSyncingAniList = true;
    console.log('🤖 [BOT MASIVO] Iniciando sincronización del catálogo histórico completo (1980 - Actualidad)...');

    const estaciones = {
        'WINTER': 'Invierno',
        'SPRING': 'Primavera',
        'SUMMER': 'Verano',
        'FALL': 'Otoño'
    };

    const anioActual = new Date().getFullYear();

    try {
        for (let anio = 1980; anio <= anioActual; anio++) {
            let paginaActual = 1;
            let hayMasPaginas = true;

            console.log(`📅 [BOT MASIVO] Procesando animes del año ${anio}...`);

            const queryString = `
                query ($page: Int, $perPage: Int, $seasonYear: Int) {
                  Page(page: $page, perPage: $perPage) {
                    pageInfo {
                      hasNextPage
                    }
                    media(type: ANIME, seasonYear: $seasonYear, sort: [POPULARITY_DESC]) {
                      id
                      title {
                        romaji
                        english
                        native
                      }
                      status
                      seasonYear
                      season
                      episodes
                      averageScore
                      isAdult
                      coverImage {
                        large
                      }
                      description
                      genres
                      tags {
                        name
                        rank
                      }
                      format
                      relations {
                        edges {
                          relationType
                          node {
                            id
                            title {
                              romaji
                              english
                            }
                            coverImage {
                              large
                            }
                            format
                          }
                        }
                      }
                      studios(isMain: true) {
                        nodes {
                          name
                        }
                      }
                      startDate {
                        year
                        month
                        day
                      }
                      endDate {
                        year
                        month
                        day
                      }
                    }
                  }
                }
            `;

            while (hayMasPaginas) {
                try {
                    const response = await axios({
                        url: 'https://graphql.anilist.co',
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'Accept': 'application/json',
                        },
                        data: {
                            query: queryString,
                            variables: {
                                page: paginaActual,
                                perPage: 50,
                                seasonYear: anio
                            }
                        }
                    });

                    const pageData = response.data?.data?.Page;
                    const animesApi = pageData?.media;

                    if (!animesApi || animesApi.length === 0) break;

                    for (let item of animesApi) {
                        const esHentai = item.isAdult || (item.genres && item.genres.some(g => g.toLowerCase().includes('hentai')));
                        if (esHentai) continue;

                        let formatoMapeado = 'Serie';
                        switch (item.format) {
                            case 'TV': formatoMapeado = 'Serie'; break;
                            case 'MOVIE': formatoMapeado = 'Película'; break;
                            case 'OVA': formatoMapeado = 'OVA'; break;
                            case 'ONA': formatoMapeado = 'ONA'; break;
                            case 'SPECIAL': formatoMapeado = 'Especial'; break;
                            case 'MUSIC': formatoMapeado = 'Música'; break;
                            default: formatoMapeado = item.format || 'Serie';
                        }

                        let estadoMapeado = 'En emisión';
                        if (item.status === 'NOT_YET_RELEASED') estadoMapeado = 'Próximamente';
                        if (item.status === 'FINISHED') estadoMapeado = 'Finalizado';

                        const tituloAnime = item.title?.romaji || item.title?.english || 'Sin título';
                        const estudioNombre = item.studios && item.studios.nodes[0] ? item.studios.nodes[0].name : 'Desconocido';
                        const puntuacionReal = item.averageScore ? Number((item.averageScore / 10).toFixed(1)) : 0.0;

                        const formatAniDate = (d) => {
                            if (!d || !d.year) return '';
                            return `${d.year}-${String(d.month || 1).padStart(2, '0')}-${String(d.day || 1).padStart(2, '0')}`;
                        };

                        const fechaInicioStr = formatAniDate(item.startDate);
                        let fechaFinStr = '';

                        if (item.status === 'FINISHED') {
                            fechaFinStr = formatAniDate(item.endDate) || (item.startDate?.year ? String(item.startDate.year) : 'Finalizado');
                        } else if (item.status === 'NOT_YET_RELEASED') {
                            fechaFinStr = 'Próximamente';
                        } else {
                            fechaFinStr = 'En emisión';
                        }

                        let periodoEmision = fechaInicioStr ? `${fechaInicioStr} → ${fechaFinStr}` : 'N/A';
                        if (formatoMapeado === 'Película' && item.startDate?.year) {
                            periodoEmision = `${item.startDate.year}`;
                        } else if (fechaInicioStr === fechaFinStr || !fechaFinStr || fechaFinStr === 'Finalizado') {
                            periodoEmision = fechaInicioStr || `${anio}`;
                        }

                        const temporadaEspanol = estaciones[item.season] || 'Invierno';
                        const tagsExtraidos = item.tags ? [...item.tags].sort((a, b) => b.rank - a.rank).map(t => t.name) : [];

                        const relacionesMapeadas = item.relations?.edges ? item.relations.edges.map(edge => ({
                            titulo: edge.node?.title?.romaji || edge.node?.title?.english || '',
                            tipoRelacion: edge.relationType,
                            imagenUrl: edge.node?.coverImage?.large || '',
                            idAnilist: edge.node?.id
                        })) : [];

                        await Anime.findOneAndUpdate(
                            { titulo: tituloAnime },
                            {
                                titulo: tituloAnime,
                                titulosAlternativos: {
                                    ingles: item.title?.english || '',
                                    romaji: item.title?.romaji || '',
                                    japones: item.title?.native || ''
                                },
                                sinopsis: item.description ? item.description.replace(/<[^>]*>?/gm, '') : 'Sin descripción',
                                imagenUrl: item.coverImage ? item.coverImage.large : '',
                                estado: estadoMapeado,
                                tipo: formatoMapeado,
                                puntuacion: puntuacionReal,
                                episodios: item.episodes || 0,
                                generos: item.genres || [],
                                tags: tagsExtraidos,
                                relaciones: relacionesMapeadas,
                                anio: item.seasonYear || anio,
                                temporada: temporadaEspanol,
                                estudio: estudioNombre,
fechaEstreno: fechaInicioStr || (item.seasonYear ? String(item.seasonYear) : String(anio)),
fechaFinalizacion: fechaFinStr,
                                esAdulto: false
                            },
                            { upsert: true, new: true }
                        );
                    }

                    hayMasPaginas = Boolean(pageData.pageInfo?.hasNextPage);
                    paginaActual++;
                    await new Promise(resolve => setTimeout(resolve, 900));

                } catch (error) {
                    const status = error.response?.status;
                    console.error(`⚠️ Error en año ${anio} (página ${paginaActual}):`, error.response?.data || error.message);
                    await new Promise(resolve => setTimeout(resolve, status === 429 ? 10000 : 5000));
                }
            }
        }

        console.log('🎉 [BOT MASIVO] ¡Sincronización histórica completa finalizada con éxito!');
    } catch (error) {
        console.error('❌ Error general en el bot masivo:', error.message);
    } finally {
        isSyncingAniList = false;
    }
}

// Conexión a MongoDB Atlas y arranque del Servidor con el Bot integrado
const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGO_URI;

mongoose.connect(MONGO_URI)
  .then(() => {
    console.log("¡Conexión exitosa a la base de datos de MongoDB Atlas! 🚀");
    app.listen(PORT, () => {
      console.log(`🔒 Servidor seguro corriendo en el puerto ${PORT}`);

      // Al encender el servidor, arranca la sincronización masiva automática
      sincronizarCatalogoCompletoAniList();

      // Programar tarea automática: Se ejecutará todos los días a las 3:00 AM solita
      cron.schedule('0 3 * * *', () => {
        console.log('⏰ [CRON] Ejecutando sincronización diaria programada...');
        sincronizarCatalogoCompletoAniList();
      });
    });
  })
  .catch((err) => {
    console.error("Error al conectar a la base de datos:", err);
  });

// RUTA PRINCIPAL
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// RUTA DE REGISTRO
app.post('/api/auth/register', authLimiter, async (req, res) => {
    try {
        const { username, email, password } = req.body;

        if (!username || !email || !password) {
            return res.status(400).json({ error: 'Todos los campos son obligatorios.' });
        }

        const existingUser = await User.findOne({ $or: [{ email }, { username }] });
        if (existingUser) {
            return res.status(400).json({ error: 'El nombre de usuario o correo ya están registrados.' });
        }

        const saltRounds = 10;
        const hashedPassword = await bcrypt.hash(password, saltRounds);

        const newUser = new User({
            username,
            email,
            password: hashedPassword,
            avatar: ''
        });

        await newUser.save();

        return res.status(201).json({
            message: '¡Usuario registrado de forma segura en la base de datos!',
            user: { _id: newUser._id, username: newUser.username, email: newUser.email, avatar: '' }
        });
    } catch (error) {
        return res.status(500).json({ error: 'Error en el servidor al registrar el usuario.', detalle: error.message });
    }
});

// API DE ANIMES (CREAR MANUAL)
app.post('/api/animes', async (req, res) => {
    try {
        const nuevoAnime = new Anime(req.body);
        const animeGuardado = await nuevoAnime.save();
        res.status(201).json({
            mensaje: '¡Anime guardado con éxito en la nube! 🌟',
            anime: animeGuardado
        });
    } catch (error) {
        res.status(400).json({ error: 'Error al guardar el anime', detalle: error.message });
    }
});

// OBTENER UN ANIME POR ID
app.get('/api/animes/:id', async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ error: 'ID de anime no válido.' });
        }
        const anime = await Anime.findById(id).lean();
        if (!anime) {
            return res.status(404).json({ error: 'Anime no encontrado.' });
        }
        res.status(200).json(anime);
    } catch (error) {
        res.status(500).json({ error: 'Error al obtener el anime', detalle: error.message });
    }
});

// API DE ANIMES (OBTENER CON PAGINACIÓN Y FILTROS)
app.get('/api/animes', async (req, res) => {
    try {
const page = parseInt(req.query.page) || 1;
        const allItems = req.query.all === 'true';
        const requestedLimit = parseInt(req.query.limit) || 24;
        const limit = allItems ? 0 : Math.min(Math.max(requestedLimit, 1), 100);
        const skip = allItems ? 0 : (page - 1) * limit;

        const { titulo, genero, estado, tipo, temporada, anio, ordenar, tag } = req.query;
        let filtro = {};

        if (titulo) {
            filtro.$or = [
                { titulo: { $regex: titulo, $options: 'i' } },
                { 'titulosAlternativos.ingles': { $regex: titulo, $options: 'i' } },
                { 'titulosAlternativos.romaji': { $regex: titulo, $options: 'i' } }
            ];
        }

        if (tipo && tipo !== '' && tipo !== 'Todos') {
            filtro.tipo = tipo;
        }

        if (estado && estado !== '' && estado !== 'Todos') {
            filtro.estado = estado;
        }

        if (genero && genero !== '' && genero !== 'Todos') {
            filtro.generos = { $regex: new RegExp('^' + genero + '$', 'i') };
        }

        if (tag && tag !== '' && tag !== 'Todas las etiquetas') {
            filtro.tags = { $regex: new RegExp('^' + tag + '$', 'i') };
        }

        if (temporada && temporada !== '') {
            filtro.temporada = { $regex: temporada, $options: 'i' };
        }

        if (anio && anio !== '' && anio !== 'Todos') {
            filtro.anio = Number(anio);
        }

        let orden = { puntuacion: -1 };
        if (ordenar === 'popular_asc' || ordenar === 'menos populares') {
            orden = { puntuacion: 1 };
        } else if (ordenar === 'popular_desc' || ordenar === 'más populares') {
            orden = { puntuacion: -1 };
        } else if (ordenar === 'recent' || ordenar === 'recién agregados') {
            orden = { creadoEn: -1, _id: -1 };
        } else if (ordenar === 'az' || ordenar === 'alfabético (a-z)') {
            orden = { titulo: 1 };
        }

        const totalAnimes = await Anime.countDocuments(filtro);

        const animes = await Anime.find(filtro)
            .sort(orden)
            .skip(skip)
            .limit(limit)
            .lean();

        const totalPages = limit > 0 ? Math.max(1, Math.ceil(totalAnimes / limit)) : 1;

        res.status(200).json({
            animes,
            currentPage: page,
            totalPages,
            totalAnimes
        });
    } catch (error) {
        res.status(500).json({ error: 'Error al obtener los animes', detalle: error.message });
    }
});

// RUTA PARA ELIMINAR UN ANIME POR SU ID
app.delete('/api/animes/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const animeEliminado = await Anime.findByIdAndDelete(id);

        if (!animeEliminado) {
            return res.status(404).json({ error: 'Anime no encontrado en la base de datos.' });
        }

        res.status(200).json({ mensaje: '¡Anime eliminado con éxito de la base de datos!' });
    } catch (error) {
        res.status(500).json({ error: 'Error al eliminar el anime', detalle: error.message });
    }
});

app.post('/api/mi-lista', async (req, res) => {
    try {
        const { usuarioId, animeId, estadoLista } = req.body;

        if (estadoLista === 'eliminar') {
            await UserAnime.deleteMany({ usuario: usuarioId, anime: animeId });
            return res.status(200).json({ message: 'Anime eliminado de la lista exitosamente' });
        }

        const actualizado = await UserAnime.findOneAndUpdate(
            { usuario: usuarioId, anime: animeId },
            { estadoLista: estadoLista },
            { upsert: true, new: true }
        );

        res.status(200).json({ message: 'Lista actualizada', data: actualizado });
    } catch (error) {
        console.error("Error en /api/mi-lista:", error);
        res.status(500).json({ error: 'Error interno en el servidor' });
    }
});

app.get('/api/mi-lista/:usuarioId', async (req, res) => {
    try {
        let { usuarioId } = req.params;

        if (!mongoose.Types.ObjectId.isValid(usuarioId)) {
            const userFound = await User.findOne({ $or: [{ email: usuarioId }, { username: usuarioId }] });
            if (userFound) {
                usuarioId = userFound._id;
            } else {
                return res.status(404).json({ error: 'Usuario no encontrado.' });
            }
        }

        const listaUsuario = await UserAnime.find({ usuario: usuarioId }).populate('anime');
        const listaValida = listaUsuario.filter(item => item.anime !== null);
        res.status(200).json(listaValida);
    } catch (error) {
        res.status(500).json({ error: 'Error al obtener la lista personal', detalle: error.message });
    }
});

// --- RUTA DE LOGIN ---
app.post('/api/login', authLimiter, async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({ error: 'Por favor ingresa tu correo y contraseña.' });
        }

        const user = await User.findOne({ email });
        if (!user) {
            return res.status(400).json({ error: 'Correo o contraseña incorrectos.' });
        }

        const isPasswordValid = await bcrypt.compare(password, user.password);
        if (!isPasswordValid) {
            return res.status(400).json({ error: 'Correo o contraseña incorrectos.' });
        }

        return res.status(200).json({
            message: `¡Bienvenido de nuevo, ${user.username}! 🌟`,
            user: {
                _id: user._id,
                username: user.username,
                email: user.email,
                avatar: user.avatar || '',
                level: user.level || 1,
                xp: user.xp || 0,
                myList: user.myList || []
            }
        });

    } catch (error) {
        return res.status(500).json({ error: 'Error en el servidor al iniciar sesión.', detalle: error.message });
    }
});

// --- RUTA PARA GUARDAR/ACTUALIZAR EL AVATAR EN MONGODB ---
app.post('/api/user/avatar', async (req, res) => {
    try {
        const { userId, avatar } = req.body;

        if (!userId || !avatar) {
            return res.status(400).json({ error: 'Faltan datos (userId o avatar).' });
        }

        let user = null;

        if (mongoose.Types.ObjectId.isValid(userId)) {
            user = await User.findById(userId);
        }

        if (!user) {
            user = await User.findOne({ $or: [{ email: userId }, { username: userId }] });
        }

        if (!user) {
            return res.status(404).json({ error: 'Usuario no encontrado en la base de datos.' });
        }

        user.avatar = avatar;
        await user.save();

        res.status(200).json({
            message: '¡Foto de perfil actualizada en la nube con éxito!',
            avatar: user.avatar
        });
    } catch (error) {
        res.status(500).json({ error: 'Error al actualizar el avatar', detalle: error.message });
    }
});

// --- PASSPORT GOOGLE ---
passport.use(new GoogleStrategy({
    clientID: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    callbackURL: "/auth/google/callback"
}, (accessToken, refreshToken, profile, done) => {
    return done(null, profile);
}));

app.get('/auth/google', (req, res, next) => {
    const protocol = req.headers['x-forwarded-proto'] || req.protocol;
    const host = req.get('host');
    const dynamicCallback = `${protocol}://${host}/auth/google/callback`;

    passport.authenticate('google', {
        scope: ['profile', 'email'],
        callbackURL: dynamicCallback
    })(req, res, next);
});

app.get('/auth/google/callback', (req, res, next) => {
    const protocol = req.headers['x-forwarded-proto'] || req.protocol;
    const host = req.get('host');
    const dynamicCallback = `${protocol}://${host}/auth/google/callback`;

    passport.authenticate('google', {
        failureRedirect: '/',
        callbackURL: dynamicCallback,
        failureMessage: true
    })(req, res, async (err) => {
        if (err) {
            console.log("Error en autenticación de Google:", err);
            return res.redirect('/');
        }

        try {
            const googleUser = req.user._json || req.user;
            const email = googleUser.email || (googleUser.emails && googleUser.emails[0] ? googleUser.emails[0].value : 'google@user.com');
            const username = googleUser.name || googleUser.displayName || 'Usuario Google';
            const avatar = googleUser.picture || (googleUser.photos && googleUser.photos[0] ? googleUser.photos[0].value : '');

            let dbUser = await User.findOne({ email });
            if (!dbUser) {
                dbUser = new User({
                    username,
                    email,
                    password: await bcrypt.hash(Math.random().toString(36), 10),
                    avatar
                });
                await dbUser.save();
            }

            const userData = {
                _id: dbUser._id,
                username: dbUser.username,
                email: dbUser.email,
                avatar: dbUser.avatar
            };

            const safeUserJson = JSON.stringify(JSON.stringify(userData));

            res.send(`
                <script>
                    localStorage.setItem('anibase_user', ${safeUserJson});
                    window.location.href = '/';
                </script>
            `);
        } catch (e) {
            console.error("Error procesando usuario de Google:", e);
            res.redirect('/');
        }
    });
});

// OBTENER POSTS DEL FORO
app.get('/api/foro', async (req, res) => {
    try {
        const posts = await ForoPost.find().sort({ timestamp: -1 });
        res.status(200).json(posts);
    } catch (error) {
        res.status(500).json({ error: 'Error al obtener los posts del foro', detalle: error.message });
    }
});

// CREAR POST EN EL FORO
app.post('/api/foro', async (req, res) => {
    try {
        const datosPost = { ...req.body };
        delete datosPost._id;

        const nuevoPost = new ForoPost(datosPost);
        const guardado = await nuevoPost.save();
        res.status(201).json(guardado);
    } catch (error) {
        console.error('Error al crear post en /api/foro:', error);
        res.status(500).json({ error: 'Error al crear el post', detalle: error.message });
    }
});

// ACTUALIZAR REACCIONES DE UN POST
app.post('/api/foro/:id/react', async (req, res) => {
    try {
        const { reaction } = req.body;
        const post = await ForoPost.findById(req.params.id);
        if (!post) return res.status(404).json({ error: 'Post no encontrado' });

        if (post.reactions[reaction] !== undefined) {
            post.reactions[reaction] += 1;
            await post.save();
        }
        res.status(200).json(post);
    } catch (error) {
        res.status(500).json({ error: 'Error al actualizar reacción', detalle: error.message });
    }
});

// ELIMINAR POST DEL FORO
app.delete('/api/foro/:id', async (req, res) => {
    try {
        await ForoPost.findByIdAndDelete(req.params.id);
        res.status(200).json({ mensaje: 'Post eliminado con éxito' });
    } catch (error) {
        res.status(500).json({ error: 'Error al eliminar el post', detalle: error.message });
    }
});

app.post('/api/foro/:id/comment', async (req, res) => {
    try {
        const { user, text } = req.body;
        const post = await ForoPost.findById(req.params.id);
        if (!post) return res.status(404).json({ error: 'Publicación no encontrada' });

        post.comments.push({
            user: user || 'Anónimo',
            text,
            time: 'Hace un momento'
        });

        await post.save();
        res.json(post);
    } catch (err) {
        res.status(500).json({ error: 'Error al guardar el comentario' });
    }
});

app.post('/api/foro/:id/report', async (req, res) => {
  try {
    const { reporterId } = req.body;
    const post = await ForoPost.findById(req.params.id);
    if (!post) {
      return res.status(404).json({ error: 'Publicación no encontrada' });
    }

    const actor = String(reporterId || req.ip || 'anonimo').trim().toLowerCase();
    if (!Array.isArray(post.reportedBy)) post.reportedBy = [];

    if (post.reportedBy.includes(actor)) {
      return res.status(409).json({ error: 'Ya reportaste esta publicación.' });
    }

    post.reportedBy.push(actor);
    post.reportsCount = (post.reportsCount || 0) + 1;

    if (post.reportsCount >= 30) {
      await ForoPost.findByIdAndDelete(post._id);
      return res.status(200).json({
        deleted: true,
        reportsCount: post.reportsCount,
        mensaje: 'Publicación eliminada por acumular 30 reportes.'
      });
    }

    await post.save();
    return res.status(200).json({
      deleted: false,
      reportsCount: post.reportsCount,
      mensaje: 'Reporte registrado en la base de datos.'
    });
  } catch (err) {
    console.error('Error en /api/foro/:id/report:', err);
    return res.status(500).json({ error: 'Error al procesar el reporte' });
  }
});

// RUTAS DE RESEÑAS DE ANIMES
app.get('/api/animes/:animeId/reviews', async (req, res) => {
    try {
        const reviews = await Review.find({ animeId: req.params.animeId }).sort({ timestamp: -1 });
        res.status(200).json(reviews);
    } catch (error) {
        res.status(500).json({ error: 'Error al obtener reseñas' });
    }
});

app.post('/api/animes/:animeId/reviews', async (req, res) => {
    try {
        const nuevaReseña = new Review({
            animeId: req.params.animeId,
            ...req.body
        });
        const guardada = await nuevaReseña.save();
        res.status(201).json(guardada);
    } catch (error) {
        res.status(500).json({ error: 'Error al guardar la reseña' });
    }
});

app.post('/api/reviews/:reviewId/like', async (req, res) => {
    try {
        const { username } = req.body;
        const review = await Review.findById(req.params.reviewId);
        if (!review) return res.status(404).json({ error: 'Reseña no encontrada' });

        const index = review.likes.indexOf(username);
        if (index > -1) {
            review.likes.splice(index, 1);
        } else {
            review.likes.push(username);
        }
        await review.save();
        res.status(200).json(review);
    } catch (error) {
        res.status(500).json({ error: 'Error al actualizar like' });
    }
});

app.post('/api/reviews/:reviewId/reply', async (req, res) => {
    try {
        const { user, text } = req.body;
        const review = await Review.findById(req.params.reviewId);
        if (!review) return res.status(404).json({ error: 'Reseña no encontrada' });

        review.replies.push({ user, text, time: 'Hace un momento' });
        await review.save();
        res.status(200).json(review);
    } catch (error) {
        res.status(500).json({ error: 'Error al responder reseña' });
    }
});

app.delete('/api/reviews/:reviewId', async (req, res) => {
    try {
        const { reviewId } = req.params;
        if (mongoose.Types.ObjectId.isValid(reviewId)) {
            await Review.findByIdAndDelete(reviewId);
            return res.status(200).json({ mensaje: 'Reseña eliminada de MongoDB' });
        }
        return res.status(200).json({ mensaje: 'Reseña local eliminada correctamente' });
    } catch (error) {
        res.status(500).json({ error: 'Error al eliminar reseña', detalle: error.message });
    }
});

// SOPORTE DE URLs LIMPIAS PARA FICHAS DE ANIME / FORMATOS
const fs = require('fs');
const indexHtmlTemplate = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');

function escapeHtmlAttr(str = '') {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function slugifyTitle(str = '') {
    return String(str)
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

// SOPORTE DE URLs LIMPIAS PARA FICHAS DE ANIME / FORMATOS + OPEN GRAPH DINÁMICO
app.get(/^\/(anime|ova|ona|pelicula|especial)\/(.+)$/i, async (req, res) => {
    try {
        const slugPart = decodeURIComponent(req.params[1] || '').trim();
        const idMatch = slugPart.match(/([a-f0-9]{24})$/i);

        let anime = null;
        if (idMatch && mongoose.Types.ObjectId.isValid(idMatch[1])) {
            anime = await Anime.findById(idMatch[1]).lean();
        }

        if (!anime) {
            const cleanSlug = slugPart.replace(/-[a-f0-9]{24}$/i, '');
            const candidates = await Anime.find({})
                .select('titulo titulosAlternativos imagenUrl')
                .lean();

            anime = candidates.find((a) => {
                const titles = [
                    a.titulo,
                    a.titulosAlternativos?.romaji,
                    a.titulosAlternativos?.ingles,
                    a.titulosAlternativos?.japones
                ].filter(Boolean);
                return titles.some((t) => slugifyTitle(t) === cleanSlug);
            });
        }

        if (!anime || !anime.imagenUrl) {
            return res.sendFile(path.join(__dirname, 'index.html'));
        }



        const ogTitle = escapeHtmlAttr(`${anime.titulo} - NEKOAOI`);
        const ogImage = escapeHtmlAttr(anime.imagenUrl);

        const ogTags = [
            `<meta property="og:type" content="website">`,
            `<meta property="og:site_name" content="NEKOAOI">`,
            `<meta property="og:title" content="${ogTitle}">`,
            `<meta property="og:image" content="${ogImage}">`
        ].join('\n    ');

        const htmlWithOg = indexHtmlTemplate.replace(
            '</head>',
            `    ${ogTags}\n</head>`
        );

        return res.status(200).type('html').send(htmlWithOg);
    } catch (err) {
        console.error('Error generando Open Graph de anime:', err);
        return res.sendFile(path.join(__dirname, 'index.html'));
    }
});

// --- SERIESON: MOTOR LOCAL SIN IA (MONGODB + ANILIST + EXCLUSIÓN DE MI LISTA) ---
const MAPA_GENERO_ANILIST = {
    'Acción': 'Action',
    'Aventura': 'Adventure',
    'Comedia': 'Comedy',
    'Drama': 'Drama',
    'Fantasía': 'Fantasy',
    'Romance': 'Romance',
    'Misterio': 'Mystery',
    'Slice of Life': 'Slice of Life'
};

function planificarBusquedaLocal(answers = []) {
    const listaRespuestas = Array.isArray(answers) ? answers : [];
    const generosEn = [
        ...new Set(
            listaRespuestas
                .map((a) => MAPA_GENERO_ANILIST[a?.genero] || a?.generoEn || null)
                .filter(Boolean)
        )
    ];

    const tagsEn = [
        ...new Set(
            listaRespuestas.flatMap((a) => (Array.isArray(a?.tags) ? a.tags : []))
        )
    ];

    const minCaps = listaRespuestas.find((a) => typeof a?.minCaps === 'number')?.minCaps ?? null;
    const maxCaps = listaRespuestas.find((a) => typeof a?.maxCaps === 'number')?.maxCaps ?? null;
    const minAnio = listaRespuestas.find((a) => typeof a?.minAnio === 'number')?.minAnio ?? null;
    const maxAnio = listaRespuestas.find((a) => typeof a?.maxAnio === 'number')?.maxAnio ?? null;

    return {
        genresEn: generosEn,
        tagsEn,
        minCaps,
        maxCaps,
        minAnio,
        maxAnio
    };
}

async function buscarCandidatosAniList(plan) {
    const query = `
        query ($genre: String, $tag: String, $page: Int) {
            Page(page: $page, perPage: 25) {
                media(
                    type: ANIME,
                    genre: $genre,
                    tag: $tag,
                    isAdult: false,
                    sort: [SCORE_DESC, ID_DESC]
                ) {
                    id
                    title { romaji english }
                    seasonYear
                    episodes
                    averageScore
                    format
                    genres
                    description(asHtml: false)
                    coverImage { large }
                }
            }
        }
    `;

    try {
        const res = await axios.post(
            'https://graphql.anilist.co',
            {
                query,
                variables: {
                    genre: plan.genresEn[0] || null,
                    tag: plan.tagsEn[0] || null,
                    page: Math.floor(Math.random() * 4) + 1
                }
            },
            { timeout: 8000 }
        );

        const mediaList = res.data?.data?.Page?.media || [];
        return mediaList
            .filter((m) => !m.genres?.some((g) => String(g).toLowerCase().includes('hentai')))
            .map((m) => ({
                idAnilist: m.id,
                titulo: m.title?.romaji || m.title?.english || 'Sin título',
                anio: m.seasonYear || null,
                episodios: m.episodes || null,
                puntuacion: m.averageScore ? Number((m.averageScore / 10).toFixed(1)) : 7.5,
                tipo: m.format === 'MOVIE' ? 'Película' : 'Serie',
                generos: m.genres || [],
                sinopsis: (m.description || '').replace(/<[^>]*>?/gm, '').slice(0, 220),
                imagenUrl: m.coverImage?.large || '',
                fuente: 'anilist'
            }));
    } catch (_) {
        return [];
    }
}

function construirMotivoLocal(anime, plan) {
    const razones = [];

    if (Array.isArray(anime.generos) && anime.generos.length > 0) {
        razones.push(`géneros ${anime.generos.slice(0, 2).join(', ')}`);
    }
    if (anime.anio) {
        razones.push(`estrenado en ${anime.anio}`);
    }
    if (typeof anime.episodios === 'number' && anime.episodios > 0) {
        razones.push(`${anime.episodios} cap.`);
    }
    if (anime.fuente === 'catalogo') {
        razones.push('selección de tu catálogo');
    } else if (anime.fuente === 'anilist') {
        razones.push('descubrimiento de AniList');
    }

    if (plan.minCaps || plan.maxCaps) {
        razones.push('ajustado a tu duración preferida');
    }

    return razones.length > 0
        ? `Encaja con tus filtros: ${razones.join(' · ')}.`
        : 'Coincide con tus respuestas del quiz y evita títulos repetidos.';
}

function seleccionarSinIA(plan, candidatos, count = 5) {
    const generosBuscados = new Set((plan.genresEn || []).map((g) => String(g).toLowerCase()));

    const puntuados = candidatos.map((item) => {
        let score = (Number(item.puntuacion) || 7) + Math.random() * 2.5;

        const generosItem = Array.isArray(item.generos)
            ? item.generos.map((g) => String(g).toLowerCase())
            : [];

        const coincidenciasGenero = generosItem.filter((g) => generosBuscados.has(g)).length;
        score += coincidenciasGenero * 2;

        if (plan.minAnio && item.anio && Number(item.anio) < Number(plan.minAnio)) score -= 2;
        if (plan.maxAnio && item.anio && Number(item.anio) > Number(plan.maxAnio)) score -= 2;

        if (typeof item.episodios === 'number' && item.episodios > 0) {
            if (plan.minCaps && item.episodios < Number(plan.minCaps)) score -= 1.5;
            if (plan.maxCaps && item.episodios > Number(plan.maxCaps)) score -= 1.5;
        }

        return { item, score };
    });

    puntuados.sort((a, b) => b.score - a.score);

    const resultado = [];
    const usados = new Set();

    for (const { item } of puntuados) {
        const key = String(item._id || item.idAnilist || item.titulo).trim().toLowerCase();
        if (!key || usados.has(key)) continue;
        usados.add(key);

        resultado.push({
            ...item,
            motivoIA: construirMotivoLocal(item, plan)
        });

        if (resultado.length >= count) break;
    }

    return resultado;
}

app.post('/api/serieson/recomendar', async (req, res) => {
    try {
        const answers = Array.isArray(req.body?.answers) ? req.body.answers : [];
        const usuarioId = req.body?.usuarioId;
        const excludeKeys = new Set(
            (Array.isArray(req.body?.excludeKeys) ? req.body.excludeKeys : [])
                .map((k) => String(k || '').trim().toLowerCase())
                .filter(Boolean)
        );

        const excluidosIds = new Set();
        const excluidosTitulos = new Set();

        if (usuarioId) {
            let userDocId = null;
            if (mongoose.Types.ObjectId.isValid(usuarioId)) {
                userDocId = usuarioId;
            } else {
                const uFound = await User.findOne({
                    $or: [{ email: usuarioId }, { username: usuarioId }]
                })
                    .select('_id')
                    .lean();
                if (uFound) userDocId = uFound._id;
            }

            if (userDocId) {
                const listaDocs = await UserAnime.find({ usuario: userDocId })
                    .populate('anime', 'titulo')
                    .lean();
                for (const item of listaDocs) {
                    if (item?.anime?._id) excluidosIds.add(String(item.anime._id));
                    if (item?.anime?.titulo) {
                        excluidosTitulos.add(String(item.anime.titulo).trim().toLowerCase());
                    }
                }
            }
        }

        const plan = planificarBusquedaLocal(answers);

        const filtroMongo = { esAdulto: { $ne: true } };
        if (plan.genresEn.length > 0) {
            filtroMongo.generos = {
                $in: plan.genresEn.map((g) => new RegExp(`^${g}$`, 'i'))
            };
        }
        if (plan.minAnio || plan.maxAnio) {
            filtroMongo.anio = {};
            if (plan.minAnio) filtroMongo.anio.$gte = Number(plan.minAnio);
            if (plan.maxAnio) filtroMongo.anio.$lte = Number(plan.maxAnio);
        }

        const mongoDocs = await Anime.find(filtroMongo)
            .sort({ puntuacion: -1, _id: -1 })
            .limit(80)
            .lean();

        const joyasMongo = mongoDocs
            .slice(Math.floor(mongoDocs.length * 0.25))
            .map((doc) => ({
                ...doc,
                fuente: 'catalogo'
            }));

        const candidatosAniList = await buscarCandidatosAniList(plan);

        const combinados = [...joyasMongo, ...candidatosAniList].filter((item) => {
            if (!item || !item.titulo) return false;
            const idStr = item._id ? String(item._id) : '';
            const titleLower = String(item.titulo).trim().toLowerCase();
            const key = idStr || (item.idAnilist ? String(item.idAnilist) : titleLower);

            if (idStr && excluidosIds.has(idStr)) return false;
            if (excluidosTitulos.has(titleLower)) return false;
            if (excludeKeys.has(key.toLowerCase()) || excludeKeys.has(titleLower)) return false;
            return true;
        });

        const recomendaciones = seleccionarSinIA(plan, combinados, 5);

        return res.status(200).json({ recomendaciones });
    } catch (error) {
        console.error('Error en POST /api/serieson/recomendar:', error);
        return res.status(500).json({ error: 'Error al generar recomendaciones de SeriesOn' });
    }
});

module.exports = app;