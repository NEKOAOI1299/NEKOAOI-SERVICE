const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const axios = require('axios');
require('dotenv').config();

const Anime = require('./models/anime');

const MONGO_URI = process.env.MONGO_URI || process.env.MONGODB_URI;
const ARCHIVO_FALTANTES = path.join(__dirname, 'faltantes-anilist.json');

const ESTACIONES = {
    WINTER: 'Invierno',
    SPRING: 'Primavera',
    SUMMER: 'Verano',
    FALL: 'Otoño'
};

const QUERY_POR_ANIO = `
    query ($page: Int, $perPage: Int, $seasonYear: Int) {
      Page(page: $page, perPage: $perPage) {
        pageInfo {
          currentPage
          lastPage
          hasNextPage
        }
        media(type: ANIME, seasonYear: $seasonYear, sort: [POPULARITY_DESC]) {
          id
          idMal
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
          bannerImage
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

const QUERY_POR_ID = `
    query ($id: Int) {
      Media(id: $id, type: ANIME) {
        id
        idMal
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
        bannerImage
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
`;

const dormir = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function normalizarTitulo(texto) {
    return String(texto || '')
        .toLowerCase()
        .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf]+/g, ' ')
        .trim();
}

function mapearFormato(format) {
    switch (format) {
        case 'TV': return 'Serie';
        case 'MOVIE': return 'Película';
        case 'OVA': return 'OVA';
        case 'ONA': return 'ONA';
        case 'SPECIAL': return 'Especial';
        case 'MUSIC': return 'Música';
        default: return format && String(format).trim() ? String(format).trim() : 'Por definir';
    }
}

function mapearEstado(status) {
    if (status === 'NOT_YET_RELEASED') return 'Próximamente';
    if (status === 'FINISHED') return 'Finalizado';
    if (status === 'RELEASING') return 'En emisión';
    return 'Por definir';
}

function formatearFecha(d) {
    if (!d || !d.year) return '';
    const mes = d.month ? String(d.month).padStart(2, '0') : 'Por definir';
    const dia = d.day ? String(d.day).padStart(2, '0') : 'Por definir';
    return `${d.year}-${mes}-${dia}`;
}

async function consultarGraphQL(query, variables, etiqueta = 'consulta') {
    let esperaActual = 2500;
    let intento = 1;

    while (true) {
        try {
            const response = await axios.post(
                'https://graphql.anilist.co',
                { query, variables },
                {
                    headers: {
                        'Content-Type': 'application/json',
                        'Accept': 'application/json'
                    },
                    timeout: 20000
                }
            );
            if (response.data?.errors?.length) {
                const msgGraphQL = response.data.errors[0].message || 'Error GraphQL en AniList';
                if (/cannot query field|syntax error|variable "\$\w+" of type/i.test(msgGraphQL)) {
                    throw new Error(`ERROR_PERMANENTE_QUERY: ${msgGraphQL}`);
                }
                throw new Error(msgGraphQL);
            }
            return response.data?.data || null;
        } catch (error) {
            if (error.message && error.message.startsWith('ERROR_PERMANENTE_QUERY:')) {
                throw error;
            }

            const status = error.response?.status;
            const mensaje = error.response?.data?.errors?.[0]?.message || error.message || 'Sin conexión o error de red';
            const pausaMs = status === 429 ? Math.max(esperaActual, 10000) : esperaActual;

            console.error(
                `   🔁 [Reintento #${intento}] Fallo en AniList (${etiqueta})${status ? ` [HTTP ${status}]` : ''}: ${mensaje}`
            );
            console.error(`   ⏳ Esperando ${Math.round(pausaMs / 1000)}s para reintentar en el mismo punto...`);

            await dormir(pausaMs);
            intento++;
            esperaActual = Math.min(esperaActual * 1.4, 25000);
        }
    }
}

async function cargarSetTitulosExistentes() {
    const docs = await Anime.find({}, {
        titulo: 1,
        'titulosAlternativos.romaji': 1,
        'titulosAlternativos.english': 1,
        'titulosAlternativos.japones': 1,
        'titulosAlternativos.espanol': 1
    }).lean();

    const set = new Set();
    for (const d of docs) {
        if (d.titulo) set.add(normalizarTitulo(d.titulo));
        if (d.titulosAlternativos?.romaji) set.add(normalizarTitulo(d.titulosAlternativos.romaji));
        if (d.titulosAlternativos?.english) set.add(normalizarTitulo(d.titulosAlternativos.english));
        if (d.titulosAlternativos?.japones) set.add(normalizarTitulo(d.titulosAlternativos.japones));
        if (d.titulosAlternativos?.espanol) set.add(normalizarTitulo(d.titulosAlternativos.espanol));
    }
    return set;
}

function registrarTitulosEnSet(set, candidatos = []) {
    for (const t of candidatos) {
        const norm = normalizarTitulo(t);
        if (norm) set.add(norm);
    }
}

function yaExisteEnSet(set, candidatos = []) {
    return candidatos.some((t) => {
        const norm = normalizarTitulo(t);
        return norm && set.has(norm);
    });
}

function construirDocumento(item, anioFallback) {
    const tituloPrincipal = String(item.title?.romaji || item.title?.english || item.title?.native || '').trim();
    if (!tituloPrincipal) {
        throw new Error('El anime no cuenta con un título válido.');
    }

    const anioValor = item.seasonYear || item.startDate?.year || anioFallback;
    const temporadaTexto = item.season && ESTACIONES[item.season] ? ESTACIONES[item.season] : 'Por definir';
    const estudioTexto = item.studios?.nodes?.[0]?.name?.trim() || 'Por definir';
    const episodiosNum = typeof item.episodes === 'number' && item.episodes > 0 ? item.episodes : null;
    const puntuacionNum = typeof item.averageScore === 'number' && item.averageScore > 0
        ? Number((item.averageScore / 10).toFixed(1))
        : 0;

    const fechaInicio = formatearFecha(item.startDate) || (anioValor ? String(anioValor) : 'Por definir');
    let fechaFin = 'Por definir';
    if (item.status === 'FINISHED') {
        fechaFin = formatearFecha(item.endDate) || (anioValor ? String(anioValor) : 'Finalizado');
    } else if (item.status === 'NOT_YET_RELEASED') {
        fechaFin = 'Próximamente';
    } else if (item.status === 'RELEASING') {
        fechaFin = 'En emisión';
    }

    const sinopsisLimpia = item.description
        ? String(item.description).replace(/<[^>]*>?/gm, '').trim()
        : 'Por definir';

    const tagsOrdenados = Array.isArray(item.tags)
        ? [...item.tags].sort((a, b) => (b.rank || 0) - (a.rank || 0)).map((t) => t.name)
        : [];

    const relacionesMapeadas = Array.isArray(item.relations?.edges)
        ? item.relations.edges.map((edge) => ({
            titulo: edge.node?.title?.romaji || edge.node?.title?.english || 'Por definir',
            tipoRelacion: edge.relationType || 'Por definir',
            imagenUrl: edge.node?.coverImage?.large || '',
            idAnilist: edge.node?.id ?? null
        }))
        : [];

    const portada = item.coverImage?.large || '';

    return {
        titulo: tituloPrincipal,
        titulosAlternativos: {
            ingles: item.title?.english || '',
            romaji: item.title?.romaji || '',
            japones: item.title?.native || '',
            espanol: ''
        },
        tipo: mapearFormato(item.format),
        anio: typeof anioValor === 'number' ? anioValor : undefined,
        temporada: temporadaTexto,
        temporadaEstreno: temporadaTexto !== 'Por definir' && anioValor ? `${temporadaTexto} ${anioValor}` : '',
        fechaSalida: fechaInicio,
        fechaEstreno: fechaInicio,
        fechaFinalizacion: fechaFin,
        estado: mapearEstado(item.status),
        episodios: episodiosNum,
        episodiosTotales: episodiosNum || 0,
        puntuacion: puntuacionNum,
        sinopsis: sinopsisLimpia,
        estudio: estudioTexto,
        estudioAnimacion: estudioTexto,
        generos: Array.isArray(item.genres) ? item.genres : [],
        tags: tagsOrdenados,
        relaciones: relacionesMapeadas,
        openings: [],
        endings: [],
        imagenPortada: portada,
        imagenUrl: portada,
        imagenBanner: item.bannerImage || ''
    };
}

function leerFaltantesGuardados() {
    if (!fs.existsSync(ARCHIVO_FALTANTES)) return [];
    try {
        const raw = fs.readFileSync(ARCHIVO_FALTANTES, 'utf8');
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
        console.error(`❌ Error leyendo ${ARCHIVO_FALTANTES}: ${error.message}`);
        return [];
    }
}

function guardarFaltantes(lista) {
    try {
        fs.writeFileSync(ARCHIVO_FALTANTES, JSON.stringify(lista, null, 2), 'utf8');
    } catch (error) {
        console.error(`❌ Error guardando ${ARCHIVO_FALTANTES}: ${error.message}`);
    }
}

function fusionarFaltantes(existentes = [], nuevos = []) {
    const mapa = new Map();
    for (const item of existentes) {
        const clave = item.idAnilist != null
            ? `id:${item.idAnilist}`
            : `titulo:${normalizarTitulo(item.titulo)}:${item.motivo || ''}`;
        mapa.set(clave, item);
    }
    for (const item of nuevos) {
        const clave = item.idAnilist != null
            ? `id:${item.idAnilist}`
            : `titulo:${normalizarTitulo(item.titulo)}:${item.motivo || ''}`;
        mapa.set(clave, item);
    }
    return Array.from(mapa.values());
}

async function guardarAnimePersistente(doc, tituloRef = '') {
    let esperaActual = 2500;
    let intento = 1;

    while (true) {
        try {
            const existente = await Anime.findOne({ titulo: doc.titulo }, { _id: 1 }).lean();
            if (existente) {
                await Anime.updateOne({ _id: existente._id }, { $set: doc });
                return 'actualizado';
            }
            await Anime.updateOne({ titulo: doc.titulo }, { $set: doc }, { upsert: true });
            return 'insertado';
        } catch (error) {
            const esErrorValidacion =
                error?.name === 'ValidationError' ||
                error?.name === 'CastError';

            if (esErrorValidacion) {
                throw new Error(`Error de validación/esquema en MongoDB para "${tituloRef || doc.titulo}": ${error.message}`);
            }

            console.error(
                `   🔁 [MongoDB Reintento #${intento}] Fallo guardando "${tituloRef || doc.titulo}": ${error.message}. Reintentando en ${Math.round(esperaActual / 1000)}s...`
            );
            await dormir(esperaActual);
            intento++;
            esperaActual = Math.min(esperaActual * 1.4, 25000);
        }
    }
}

function imprimirReporteFinalNoEntrados(noEntrados = [], totalInsertados = 0, totalActualizados = 0, totalYaExistentes = 0) {
    console.log('\n============================================================');
    console.log('🏁 RESUMEN FINAL DE LA IMPORTACIÓN (SOLO ANILIST)');
    console.log(`   ✅ Nuevos insertados:      ${totalInsertados}`);
    console.log(`   🔄 Ya existentes/omitidos: ${totalYaExistentes} (actualizados si aplicaba: ${totalActualizados})`);
    console.log(`   ❌ No entraron / con error: ${noEntrados.length}`);
    console.log('============================================================');

    if (noEntrados.length === 0) {
        console.log('✨ Todos los animes revisados/procesados entraron sin errores.');
        return;
    }

    console.log('\n📋 ANIMES QUE NO ENTRARON O TUVIERON ERROR:');
    noEntrados.forEach((item, idx) => {
        const idTxt = item.idAnilist != null ? `ID AniList: ${item.idAnilist}` : 'Sin ID';
        const anioTxt = item.anio ? ` | Año: ${item.anio}` : '';
        console.log(`   ${idx + 1}. "${item.titulo}" (${idTxt}${anioTxt}) -> Motivo: ${item.motivo}`);
    });
}

async function revisarOImportarPorAnios({ anioInicio = 1980, soloRevision = false, anosAdelante = 2 }) {
    const anioFin = new Date().getFullYear() + anosAdelante;
    const titulosExistentes = await cargarSetTitulosExistentes();
    const faltantesPrevios = leerFaltantesGuardados();

    let totalInsertados = 0;
    let totalActualizados = 0;
    let totalYaExistentes = 0;
    const noEntrados = [];
    const registrosFaltantes = [];

    console.log(`🚀 Importando directo desde AniList año por año (${anioInicio} -> ${anioFin}) sin repetir existentes...`);

    for (let anio = anioInicio; anio <= anioFin; anio++) {
        let pagina = 1;
        let insertadosAnio = 0;
        let omitidosAnio = 0;
        let noEntradosAnio = 0;

        console.log(`\n📦 ==================== AÑO ${anio} ====================`);

        while (true) {
            const data = await consultarGraphQL(
                QUERY_POR_ANIO,
                { page: pagina, perPage: 50, seasonYear: anio },
                `año ${anio} pág ${pagina}`
            );
            const pageData = data?.Page;
            if (!pageData || !Array.isArray(pageData.media) || pageData.media.length === 0) {
                if (pagina === 1) {
                    console.log(`   ℹ️ No hay animes listados en AniList para el año ${anio}.`);
                }
                break;
            }

            for (let i = 0; i < pageData.media.length; i++) {
                const item = pageData.media[i];
                const tituloCandidato = String(
                    item?.title?.romaji || item?.title?.english || item?.title?.native || ''
                ).trim();
                const candidatos = [
                    item?.title?.romaji,
                    item?.title?.english,
                    item?.title?.native
                ].filter(Boolean);

                const esHentai =
                    Boolean(item?.isAdult) ||
                    (Array.isArray(item?.genres) &&
                        item.genres.some((g) => String(g).toLowerCase().includes('hentai')));

                if (esHentai) {
                    const motivo = 'filtrado_contenido_adulto_o_hentai';
                    noEntradosAnio++;
                    noEntrados.push({
                        idAnilist: item?.id ?? null,
                        titulo: tituloCandidato || 'Por definir',
                        anio,
                        motivo
                    });
                    registrosFaltantes.push({
                        idAnilist: item?.id ?? null,
                        titulo: tituloCandidato || 'Por definir',
                        anioDetectado: item?.seasonYear || anio,
                        motivo: 'contenido_adulto_o_hentai'
                    });
                    console.log(`   🚫 [${anio}] "${tituloCandidato || 'Por definir'}" -> NO ENTRO (${motivo})`);
                    continue;
                }

                if (!tituloCandidato) {
                    const motivo = 'sin_titulo_valido';
                    noEntradosAnio++;
                    noEntrados.push({
                        idAnilist: item?.id ?? null,
                        titulo: 'Sin título',
                        anio,
                        motivo
                    });
                    console.error(`   ❌ [${anio}] Anime sin título (ID ${item?.id ?? 'N/A'}) -> NO ENTRO (${motivo})`);
                    continue;
                }

                if (yaExisteEnSet(titulosExistentes, candidatos)) {
                    totalYaExistentes++;
                    omitidosAnio++;
                    registrarTitulosEnSet(titulosExistentes, candidatos);
                    console.log(`   ⏭️ [${anio}] "${tituloCandidato}" -> Ya existe en la base de datos (no se repite).`);
                    continue;
                }

                if (soloRevision) {
                    registrosFaltantes.push({
                        idAnilist: item.id,
                        titulo: tituloCandidato,
                        anioDetectado: item?.seasonYear || anio,
                        motivo: 'faltante_en_bd'
                    });
                    console.log(`   🔎 [${anio}] "${tituloCandidato}" -> Detectado como faltante (modo revisar).`);
                    continue;
                }

                try {
                    const doc = construirDocumento(item, anio);
                    const resultado = await guardarAnimePersistente(doc, tituloCandidato);

                    registrarTitulosEnSet(titulosExistentes, [
                        ...candidatos,
                        doc.titulo
                    ]);

                    if (resultado === 'insertado') {
                        totalInsertados++;
                        insertadosAnio++;
                        console.log(`   ✅ [${anio}] "${doc.titulo}" -> ENTRO (nuevo desde AniList)`);
                    } else {
                        totalActualizados++;
                        console.log(`   🔄 [${anio}] "${doc.titulo}" -> Actualizado sin duplicar`);
                    }
                } catch (errorAnime) {
                    noEntradosAnio++;
                    noEntrados.push({
                        idAnilist: item?.id ?? null,
                        titulo: tituloCandidato,
                        anio,
                        motivo: errorAnime.message || 'error_inesperado'
                    });
                    registrosFaltantes.push({
                        idAnilist: item?.id ?? null,
                        titulo: tituloCandidato,
                        anioDetectado: item?.seasonYear || anio,
                        motivo: 'error_importacion'
                    });
                    console.error(`   ❌ [${anio}] "${tituloCandidato}" -> NO ENTRO (${errorAnime.message})`);
                }
            }

            if (!pageData.pageInfo?.hasNextPage) break;
            pagina++;
            await dormir(450);
        }

        console.log(
            `📊 Resumen ${anio}: nuevos = ${insertadosAnio} | ya existentes/saltados = ${omitidosAnio} | no entraron/con error = ${noEntradosAnio}`
        );
    }

    guardarFaltantes(fusionarFaltantes(faltantesPrevios, registrosFaltantes));
    imprimirReporteFinalNoEntrados(noEntrados, totalInsertados, totalActualizados, totalYaExistentes);
}

async function procesarFaltantes(modo = 'bloque', idEspecifico = null) {
    const actual = leerFaltantesGuardados();
    const titulosExistentes = await cargarSetTitulosExistentes();
    let objetivos = [];

    if (modo === 'individual') {
        if (!idEspecifico) {
            console.error('❌ Indica un idAnilist: node importarTodos.js individual <idAnilist>');
            return;
        }
        objetivos = [{ idAnilist: Number(idEspecifico), titulo: 'Consulta directa' }];
    } else {
        objetivos = actual.filter((f) => f.idAnilist != null && f.motivo === 'faltante_en_bd');
    }

    const idsExitosos = new Set();
    const noEntrados = [];
    let insertados = 0;
    let yaExistentes = 0;

    console.log(`🎯 Procesando ${objetivos.length} objetivo(s) directo desde AniList en modo "${modo}"...`);

    for (const obj of objetivos) {
        try {
            const data = await consultarGraphQL(QUERY_POR_ID, { id: Number(obj.idAnilist) }, `ID ${obj.idAnilist}`);
            const media = data?.Media;
            if (!media) {
                noEntrados.push({
                    idAnilist: obj.idAnilist,
                    titulo: obj.titulo || `ID ${obj.idAnilist}`,
                    motivo: 'no_encontrado_en_anilist'
                });
                console.warn(`   ⚠️ ID ${obj.idAnilist} no encontrado en AniList.`);
                continue;
            }

            const tituloRef = String(
                media.title?.romaji || media.title?.english || media.title?.native || `ID ${obj.idAnilist}`
            ).trim();
            const candidatos = [media.title?.romaji, media.title?.english, media.title?.native].filter(Boolean);

            if (yaExisteEnSet(titulosExistentes, candidatos)) {
                yaExistentes++;
                idsExitosos.add(String(obj.idAnilist));
                console.log(`   ⏭️ [ID ${obj.idAnilist}] "${tituloRef}" -> Ya estaba en la base de datos (no se repite).`);
                continue;
            }

            const doc = construirDocumento(media, media.seasonYear || new Date().getFullYear());
            await guardarAnimePersistente(doc, tituloRef);

            registrarTitulosEnSet(titulosExistentes, [...candidatos, doc.titulo]);
            idsExitosos.add(String(obj.idAnilist));
            insertados++;
            console.log(`   ✅ [ID ${obj.idAnilist}] "${doc.titulo}" -> ENTRO (desde AniList)`);
            await dormir(450);
        } catch (errObj) {
            noEntrados.push({
                idAnilist: obj.idAnilist,
                titulo: obj.titulo || `ID ${obj.idAnilist}`,
                motivo: errObj.message || 'error_procesando_faltante'
            });
            console.error(`   ❌ [ID ${obj.idAnilist}] -> NO ENTRO (${errObj.message})`);
        }
    }

    if (modo !== 'individual') {
        const restantes = actual.filter((f) => !idsExitosos.has(String(f.idAnilist)));
        guardarFaltantes(restantes);
    }

    imprimirReporteFinalNoEntrados(noEntrados, insertados, 0, yaExistentes);
}

async function main() {
    if (!MONGO_URI) {
        console.error('❌ Falta MONGO_URI o MONGODB_URI en .env');
        process.exit(1);
    }

    const args = process.argv.slice(2);
    const soloRevision = args.includes('revisar') || args.includes('--revisar');
    const comando = args.find((a) => !['revisar', '--revisar'].includes(a) && Number.isNaN(Number(a)));
    const primerNum = args.find((a) => !Number.isNaN(Number(a)));

    try {
        await mongoose.connect(MONGO_URI);
        console.log('✅ Conectado a MongoDB.');

        if (comando === 'bloque') {
            await procesarFaltantes('bloque', null);
        } else if (comando === 'individual') {
            const idArg = args.find((a) => a !== 'individual' && !Number.isNaN(Number(a)));
            await procesarFaltantes('individual', idArg);
        } else {
            const anioInicio = primerNum ? Number(primerNum) : 1980;
            await revisarOImportarPorAnios({ anioInicio, soloRevision });
        }

        await mongoose.disconnect();
        process.exit(0);
    } catch (err) {
        console.error('❌ Error fatal:', err.message);
        try { await mongoose.disconnect(); } catch (_) {}
        process.exit(1);
    }
}

if (require.main === module) {
    main();
}

module.exports = { revisarOImportarPorAnios, procesarFaltantes };