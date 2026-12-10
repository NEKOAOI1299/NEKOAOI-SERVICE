const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const axios = require('axios');
const cron = require('node-cron');
require('dotenv').config();

const Anime = require('./models/anime');

const MONGO_URI = process.env.MONGO_URI || process.env.MONGODB_URI;
const ARCHIVO_REPORTE_BOT = path.join(__dirname, 'reporte-bot-diario.json');
const ZONA_HORARIA = process.env.TZ_BOT || 'America/Mexico_City';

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

const dormir = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function normalizarTitulo(texto) {
    return String(texto || '')
        .toLowerCase()
        .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf]+/g, ' ')
        .trim();
}

function esContenidoAdulto(item) {
    return (
        Boolean(item?.isAdult) ||
        (Array.isArray(item?.genres) &&
            item.genres.some((g) => String(g).toLowerCase().includes('hentai')))
    );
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

async function consultarAniList(query, variables, etiqueta = 'AniList') {
    let espera = 2500;
    while (true) {
        try {
            const res = await axios.post(
                'https://graphql.anilist.co',
                { query, variables },
                {
                    headers: {
                        'Content-Type': 'application/json',
                        'Accept': 'application/json'
                    },
                    timeout: 15000
                }
            );
            if (res.data?.errors?.length) {
                throw new Error(res.data.errors[0].message || 'Error GraphQL AniList');
            }
            return res.data?.data || null;
        } catch (err) {
            const status = err.response?.status;
            const pausa = status === 429 ? Math.max(espera, 10000) : espera;
            console.warn(`⚠️ ${etiqueta}${status ? ` (HTTP ${status})` : ''}: ${err.message}. Reintentando en ${Math.round(pausa / 1000)}s...`);
            await dormir(pausa);
            espera = Math.min(espera * 1.5, 25000);
        }
    }
}

function formatearCancionYArtista(textoCrudo) {
    if (!textoCrudo) return null;

    const limpio = String(textoCrudo)
        .replace(/\s+/g, ' ')
        .replace(/^(?:OP|ED)?\s*\d+\s*:\s*/i, '')
        .replace(/\s*\((?:eps?|episodes?)\b[^)]*\)\s*$/i, '')
        .trim();

    if (!limpio) return null;

    const matchBy = limpio.match(/^["“']?(.+?)["”']?\s+\bby\b\s+(.+)$/i);
    if (matchBy) {
        const cancion = matchBy[1].replace(/^["“']+|["”']+$/g, '').trim();
        const artista = matchBy[2].replace(/^["“']+|["”']+$/g, '').trim();
        if (cancion && artista) return `${cancion} — ${artista}`;
        if (cancion) return cancion;
    }

    const matchGuion = limpio.match(/^["“']?(.+?)["”']?\s+[-–—]\s+(.+)$/);
    if (matchGuion) {
        const cancion = matchGuion[1].replace(/^["“']+|["”']+$/g, '').trim();
        const artista = matchGuion[2].replace(/^["“']+|["”']+$/g, '').trim();
        if (cancion && artista) return `${cancion} — ${artista}`;
        if (cancion) return cancion;
    }

    const soloTitulo = limpio.replace(/^["“']+|["”']+$/g, '').trim();
    return soloTitulo || null;
}

async function obtenerTemasMusicales(idMal) {
    if (!idMal) return { openings: [], endings: [] };

    try {
        await dormir(450);
        const res = await axios.get(`https://api.jikan.moe/v4/anime/${idMal}/themes`, {
            timeout: 10000
        });
        const data = res.data?.data;
        if (!data) return { openings: [], endings: [] };

        const limpiarLista = (arr) => {
            if (!Array.isArray(arr)) return [];
            const resultados = [];
            const vistos = new Set();

            for (const item of arr) {
                const crudo = typeof item === 'string'
                    ? item
                    : (item?.title || item?.name || '');
                const formateado = formatearCancionYArtista(crudo);
                if (formateado && !vistos.has(formateado.toLowerCase())) {
                    vistos.add(formateado.toLowerCase());
                    resultados.push(formateado);
                }
            }
            return resultados;
        };

        return {
            openings: limpiarLista(data.openings),
            endings: limpiarLista(data.endings)
        };
    } catch (_) {
        return { openings: [], endings: [] };
    }
}

async function cargarSetTitulosExistentes() {
    const docs = await Anime.find({}, {
        titulo: 1,
        'titulosAlternativos.romaji': 1,
        'titulosAlternativos.english': 1,
        'titulosAlternativos.japones': 1
    }).lean();

    const set = new Set();
    for (const d of docs) {
        if (d.titulo) set.add(normalizarTitulo(d.titulo));
        if (d.titulosAlternativos?.romaji) set.add(normalizarTitulo(d.titulosAlternativos.romaji));
        if (d.titulosAlternativos?.english) set.add(normalizarTitulo(d.titulosAlternativos.english));
        if (d.titulosAlternativos?.japones) set.add(normalizarTitulo(d.titulosAlternativos.japones));
    }
    return set;
}

function construirDocumento(item, anioFallback, temas = { openings: [], endings: [] }) {
    const tituloPrincipal = String(item.title?.romaji || item.title?.english || item.title?.native || '').trim();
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
        openings: temas.openings || [],
        endings: temas.endings || [],
        imagenPortada: portada,
        imagenUrl: portada,
        imagenBanner: item.bannerImage || ''
    };
}

async function ejecutarRondaDiaria({ soloRevision = false, incluirTemas = true, aniosExtra = 1 }) {
    const anioActual = new Date().getFullYear();
    const aniosARevisar = [anioActual - 1, anioActual, anioActual + aniosExtra].filter(
        (v, idx, arr) => arr.indexOf(v) === idx
    );

    console.log(`\n🕒 [${new Date().toISOString()}] Ejecutando ronda del bot (${aniosARevisar.join(', ')})...`);

    const titulosExistentes = await cargarSetTitulosExistentes();
    let nuevosAgregados = 0;
    const detectados = [];

    for (const anio of aniosARevisar) {
        let pagina = 1;

        while (true) {
            const data = await consultarAniList(
                QUERY_POR_ANIO,
                { page: pagina, perPage: 50, seasonYear: anio },
                `Bot ${anio} pág ${pagina}`
            );

            const pageData = data?.Page;
            if (!pageData || !Array.isArray(pageData.media) || pageData.media.length === 0) {
                break;
            }

            const operaciones = [];

            for (const item of pageData.media) {
                if (esContenidoAdulto(item)) continue;

                const candidatos = [
                    item.title?.romaji,
                    item.title?.english,
                    item.title?.native
                ].filter(Boolean);

                const tituloBase = candidatos[0];
                if (!tituloBase) continue;

                const yaExiste = candidatos.some((t) => titulosExistentes.has(normalizarTitulo(t)));
                if (yaExiste) continue;

                detectados.push({ idAnilist: item.id, titulo: tituloBase, anio });

                if (!soloRevision) {
                    const temas = incluirTemas
                        ? await obtenerTemasMusicales(item.idMal)
                        : { openings: [], endings: [] };

                    const doc = construirDocumento(item, anio, temas);
                    operaciones.push({
                        updateOne: {
                            filter: { titulo: doc.titulo },
                            update: { $set: doc },
                            upsert: true
                        }
                    });
                    candidatos.forEach((t) => titulosExistentes.add(normalizarTitulo(t)));
                }
            }

            if (!soloRevision && operaciones.length > 0) {
                await Anime.bulkWrite(operaciones, { ordered: false });
                nuevosAgregados += operaciones.length;
                console.log(`   ➕ ${anio} pág ${pagina}: +${operaciones.length} animes nuevos agregados.`);
            }

            if (!pageData.pageInfo?.hasNextPage) break;
            pagina++;
            await dormir(700);
        }
    }

    fs.writeFileSync(
        ARCHIVO_REPORTE_BOT,
        JSON.stringify(
            {
                actualizadoEn: new Date().toISOString(),
                soloRevision,
                detectadosCount: detectados.length,
                agregadosCount: nuevosAgregados,
                detectados
            },
            null,
            2
        ),
        'utf8'
    );

    console.log(`✅ Ronda terminada. Detectados: ${detectados.length} | Agregados: ${nuevosAgregados}`);
}

async function iniciar() {
    if (!MONGO_URI) {
        console.error('❌ Falta MONGO_URI o MONGODB_URI en .env');
        process.exit(1);
    }

    const args = process.argv.slice(2);
    const soloRevision = args.includes('revisar') || args.includes('--revisar');
    const incluirTemas = !args.includes('sin-temas') && !args.includes('--sin-temas');

    await mongoose.connect(MONGO_URI);
    console.log('✅ Bot conectado a MongoDB.');

    if (soloRevision) {
        await ejecutarRondaDiaria({ soloRevision: true, incluirTemas });
        await mongoose.disconnect();
        process.exit(0);
    }

    console.log(`⏰ Programado todos los días a las 03:00 AM (${ZONA_HORARIA}). Mantén este proceso abierto.`);
    cron.schedule(
        '0 3 * * *',
        async () => {
            try {
                await ejecutarRondaDiaria({ soloRevision: false, incluirTemas });
            } catch (err) {
                console.error('❌ Error en tarea de las 3:00 AM:', err.message);
            }
        },
        { timezone: ZONA_HORARIA }
    );
}

if (require.main === module) {
    iniciar().catch((err) => {
        console.error('❌ Error fatal en botScraper:', err.message);
        process.exit(1);
    });
}

module.exports = { ejecutarRondaDiaria, obtenerTemasMusicales, formatearCancionYArtista };