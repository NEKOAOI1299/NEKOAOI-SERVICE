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

const QUERY_POR_ID = `
    query ($id: Int) {
      Media(id: $id, type: ANIME) {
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
`;

const dormir = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
                    timeout: 15000
                }
            );

            if (response.data?.errors?.length) {
                throw new Error(response.data.errors[0].message || 'Error GraphQL en AniList');
            }

            return response.data?.data || null;
        } catch (error) {
            const status = error.response?.status;
            const mensaje = error.response?.data?.errors?.[0]?.message || error.message;
            const pausaMs = status === 429 ? Math.max(esperaActual, 10000) : esperaActual;

            console.error(
                `⚠️ Fallo en ${etiqueta}${status ? ` (HTTP ${status})` : ''}: ${mensaje}. Reintentando en ${Math.round(pausaMs / 1000)}s...`
            );
            await dormir(pausaMs);
            esperaActual = Math.min(esperaActual * 1.5, 25000);
        }
    }
}

function evaluarYMapearItem(item, anioMaximo, anioFallback = null, forzarInclusion = false) {
    const idAnilist = item?.id ?? null;
    const anioDetectado = item?.seasonYear || item?.startDate?.year || null;
    const tituloCandidato = item?.title?.romaji || item?.title?.english || item?.title?.native || '';

    const esHentai =
        Boolean(item?.isAdult) ||
        (Array.isArray(item?.genres) &&
            item.genres.some((g) => String(g).toLowerCase().includes('hentai')));

    if (esHentai && !forzarInclusion) {
        return {
            ok: false,
            faltante: {
                idAnilist,
                titulo: tituloCandidato || 'Por definir',
                anioDetectado: anioDetectado ?? anioFallback ?? 'Por definir',
                motivo: 'contenido_adulto_o_hentai',
                detalle: 'Marcado como isAdult o género Hentai en AniList.'
            }
        };
    }

    if (!forzarInclusion && typeof anioDetectado === 'number' && anioDetectado > anioMaximo) {
        return {
            ok: false,
            faltante: {
                idAnilist,
                titulo: tituloCandidato || 'Por definir',
                anioDetectado,
                motivo: 'fuera_rango_anio',
                detalle: `Año ${anioDetectado} supera el límite permitido (${anioMaximo}).`
            }
        };
    }

    if (!tituloCandidato || !String(tituloCandidato).trim()) {
        return {
            ok: false,
            faltante: {
                idAnilist,
                titulo: 'Por definir',
                anioDetectado: anioDetectado ?? anioFallback ?? 'Por definir',
                motivo: 'sin_titulo_valido',
                detalle: 'AniList no devolvió título en romaji, english ni native.'
            }
        };
    }

    const tituloAnime = String(tituloCandidato).trim();
    const formatoMapeado = mapearFormato(item.format);
    const estadoMapeado = mapearEstado(item.status);
    const estudioNombre =
        item.studios?.nodes?.[0]?.name && String(item.studios.nodes[0].name).trim()
            ? String(item.studios.nodes[0].name).trim()
            : 'Por definir';

    const puntuacionReal =
        typeof item.averageScore === 'number' && item.averageScore > 0
            ? Number((item.averageScore / 10).toFixed(1))
            : 0;

    const fechaInicioStr = formatearFecha(item.startDate);
    let fechaFinStr = 'Por definir';
    if (item.status === 'FINISHED') {
        fechaFinStr =
            formatearFecha(item.endDate) ||
            (item.startDate?.year ? String(item.startDate.year) : 'Finalizado');
    } else if (item.status === 'NOT_YET_RELEASED') {
        fechaFinStr = 'Próximamente';
    } else if (item.status === 'RELEASING') {
        fechaFinStr = 'En emisión';
    }

    const anioValor = anioDetectado ?? anioFallback ?? 'Por definir';
    const fechaEstrenoValor =
        fechaInicioStr ||
        (anioDetectado ? String(anioDetectado) : (anioFallback ? String(anioFallback) : 'Por definir'));

    const temporadaEspanol =
        item.season && ESTACIONES[item.season] ? ESTACIONES[item.season] : 'Por definir';

    const episodiosValor =
        typeof item.episodes === 'number' && item.episodes > 0 ? item.episodes : 'Por definir';

    const sinopsisLimpia =
        item.description && String(item.description).trim()
            ? String(item.description).replace(/<[^>]*>?/gm, '').trim()
            : 'Por definir';

    const tagsExtraidos = Array.isArray(item.tags)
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

    const doc = {
        titulo: tituloAnime,
        titulosAlternativos: {
            ingles: item.title?.english || '',
            romaji: item.title?.romaji || '',
            japones: item.title?.native || ''
        },
        sinopsis: sinopsisLimpia,
        imagenUrl: item.coverImage?.large || '',
        estado: estadoMapeado,
        tipo: formatoMapeado,
        puntuacion: puntuacionReal,
        episodios: episodiosValor,
        generos: Array.isArray(item.genres) ? item.genres : [],
        tags: tagsExtraidos,
        relaciones: relacionesMapeadas,
        anio: anioValor,
        temporada: temporadaEspanol,
        estudio: estudioNombre,
        fechaEstreno: fechaEstrenoValor,
        fechaFinalizacion: fechaFinStr,
        esAdulto: Boolean(item.isAdult)
    };

    return {
        ok: true,
        operacion: {
            updateOne: {
                filter: { titulo: tituloAnime },
                update: { $set: doc },
                upsert: true
            }
        }
    };
}

function leerFaltantesGuardados() {
    if (!fs.existsSync(ARCHIVO_FALTANTES)) return [];
    try {
        const raw = fs.readFileSync(ARCHIVO_FALTANTES, 'utf8');
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
        return [];
    }
}

function guardarFaltantes(lista) {
    fs.writeFileSync(ARCHIVO_FALTANTES, JSON.stringify(lista, null, 2), 'utf8');
}

function imprimirResumenAnio(anio, guardadosAnio, faltantesAnio) {
    console.log(`\n📌 Cierre del año ${anio}:`);
    console.log(`   - Guardados en ${anio}: ${guardadosAnio}`);
    console.log(`   - Faltantes en ${anio}: ${faltantesAnio.length}`);

    if (faltantesAnio.length > 0) {
        const porMotivo = faltantesAnio.reduce((acc, item) => {
            acc[item.motivo] = (acc[item.motivo] || 0) + 1;
            return acc;
        }, {});
        for (const [motivo, cant] of Object.entries(porMotivo)) {
            console.log(`     • ${motivo}: ${cant}`);
        }
    }
}

function imprimirResumenGeneralFinal(totalGuardados, faltantesTotales, anioInicio, anioFin) {
    console.log('\n==================================================');
    console.log(`📊 RESUMEN GENERAL FINAL (${anioInicio} - ${anioFin})`);
    console.log('==================================================');
    console.log(`✅ Total procesados/guardados: ${totalGuardados}`);
    console.log(`📋 Total faltantes acumulados: ${faltantesTotales.length}`);

    if (faltantesTotales.length === 0) {
        console.log('🎉 ¡Se importaron TODOS los animes del rango sin faltantes pendientes!');
    } else {
        console.log('⚠️ NO se importaron todos los títulos; quedó un listado con sus motivos:');
        const porMotivo = faltantesTotales.reduce((acc, item) => {
            acc[item.motivo] = (acc[item.motivo] || 0) + 1;
            return acc;
        }, {});
        for (const [motivo, cantidad] of Object.entries(porMotivo)) {
            console.log(`   - ${motivo}: ${cantidad}`);
        }
        const muestra = faltantesTotales.slice(0, 20);
        for (const f of muestra) {
            console.log(
                `     • [ID ${f.idAnilist ?? 'Por definir'}] "${f.titulo}" (${f.anioDetectado}) -> ${f.motivo}: ${f.detalle}`
            );
        }
        if (faltantesTotales.length > muestra.length) {
            console.log(`     ... y ${faltantesTotales.length - muestra.length} más en ${ARCHIVO_FALTANTES}`);
        }
    }
    console.log(`📁 Archivo de faltantes: ${ARCHIVO_FALTANTES}`);
    console.log('==================================================\n');
}

async function importarPorAnios(anioInicio = 1980, anosAdelante = 2) {
    const anioActual = new Date().getFullYear();
    const anioFin = anioActual + anosAdelante;
    let totalGlobalGuardados = 0;
    const faltantesGlobales = [];

    console.log(`🚀 Iniciando importación año por año desde ${anioInicio} hasta ${anioFin}...`);

    for (let anio = anioInicio; anio <= anioFin; anio++) {
        let paginaActual = 1;
        let guardadosEnAnio = 0;
        const faltantesEnAnio = [];

        console.log(`\n📅 --- Año ${anio} ---`);

        while (true) {
            const data = await consultarGraphQL(
                QUERY_POR_ANIO,
                { page: paginaActual, perPage: 50, seasonYear: anio },
                `año ${anio} pág ${paginaActual}`
            );
            const pageData = data?.Page;
            if (!pageData || !Array.isArray(pageData.media) || pageData.media.length === 0) {
                break;
            }

            const operaciones = [];
            const candidatosConOp = [];

            for (const item of pageData.media) {
                const evaluacion = evaluarYMapearItem(item, anioFin, anio, false);
                if (evaluacion.ok) {
                    operaciones.push(evaluacion.operacion);
                    candidatosConOp.push({ item, operacion: evaluacion.operacion });
                } else {
                    faltantesEnAnio.push(evaluacion.faltante);
                }
            }

            if (operaciones.length > 0) {
                try {
                    await Anime.bulkWrite(operaciones, { ordered: false });
                    guardadosEnAnio += operaciones.length;
                    totalGlobalGuardados += operaciones.length;
                } catch (errDb) {
                    for (const { item, operacion } of candidatosConOp) {
                        try {
                            await Anime.bulkWrite([operacion], { ordered: false });
                            guardadosEnAnio++;
                            totalGlobalGuardados++;
                        } catch (errUno) {
                            faltantesEnAnio.push({
                                idAnilist: item?.id ?? null,
                                titulo: item?.title?.romaji || item?.title?.english || 'Por definir',
                                anioDetectado: item?.seasonYear || item?.startDate?.year || anio,
                                motivo: 'error_db',
                                detalle: errUno.message
                            });
                        }
                    }
                }
            }

            const ultimaPag = pageData.pageInfo?.lastPage || 'Por definir';
            console.log(
                `   📄 Año ${anio} | Pág ${paginaActual}/${ultimaPag} | Guardados año: ${guardadosEnAnio} | Faltantes año: ${faltantesEnAnio.length}`
            );

            if (!pageData.pageInfo?.hasNextPage) {
                break;
            }

            paginaActual++;
            await dormir(700);
        }

        imprimirResumenAnio(anio, guardadosEnAnio, faltantesEnAnio);
        faltantesGlobales.push(...faltantesEnAnio);
    }

    guardarFaltantes(faltantesGlobales);
    imprimirResumenGeneralFinal(totalGlobalGuardados, faltantesGlobales, anioInicio, anioFin);
}

async function revisarFaltantesRapido(anosAdelante = 2) {
    let abrioConexionAqui = false;
    if (mongoose.connection.readyState === 0) {
        if (!MONGO_URI) {
            throw new Error('Falta MONGO_URI o MONGODB_URI en las variables de entorno.');
        }
        await mongoose.connect(MONGO_URI);
        abrioConexionAqui = true;
    }

    try {
        const anioActual = new Date().getFullYear();
        const anioFin = anioActual + anosAdelante;
        const aniosARevisar = [anioActual - 1, anioActual, anioActual + 1, anioFin].filter(
            (v, i, arr) => arr.indexOf(v) === i
        );

        console.log(`🔎 [REVISIÓN DIARIA] Verificando solo faltantes en años: ${aniosARevisar.join(', ')}...`);
        let nuevosAgregados = 0;

        for (const anio of aniosARevisar) {
            let paginaActual = 1;

            while (true) {
                const data = await consultarGraphQL(
                    QUERY_POR_ANIO,
                    { page: paginaActual, perPage: 50, seasonYear: anio },
                    `revisión ${anio} pág ${paginaActual}`
                );
                const pageData = data?.Page;
                if (!pageData || !Array.isArray(pageData.media) || pageData.media.length === 0) {
                    break;
                }

                for (const item of pageData.media) {
                    const esHentai =
                        Boolean(item?.isAdult) ||
                        (Array.isArray(item?.genres) &&
                            item.genres.some((g) => String(g).toLowerCase().includes('hentai')));
                    if (esHentai) continue;

                    const tituloAnime = item?.title?.romaji || item?.title?.english || '';
                    if (!tituloAnime) continue;

                    const yaExiste = await Anime.exists({ titulo: tituloAnime });
                    if (yaExiste) continue;

                    const evalItem = evaluarYMapearItem(item, anioFin, anio, false);
                    if (evalItem.ok) {
                        await Anime.bulkWrite([evalItem.operacion], { ordered: false });
                        nuevosAgregados++;
                        console.log(`   ➕ Faltante recuperado: "${tituloAnime}" (${anio})`);
                    }
                }

                if (!pageData.pageInfo?.hasNextPage) break;
                paginaActual++;
                await dormir(700);
            }
        }

        console.log(`✅ [REVISIÓN DIARIA] Terminada. Animes faltantes agregados hoy: ${nuevosAgregados}.`);
    } finally {
        if (abrioConexionAqui) {
            await mongoose.connection.close();
        }
    }
}

async function procesarFaltantes(modo = 'bloque', idEspecifico = null, anosAdelante = 2) {
    const actual = leerFaltantesGuardados();
    if (actual.length === 0 && modo !== 'individual') {
        console.log('ℹ️ No hay registros en faltantes-anilist.json para procesar.');
        return;
    }

    const anioMaximo = new Date().getFullYear() + anosAdelante;
    let objetivos = [];

    if (modo === 'individual') {
        if (!idEspecifico) {
            console.error('❌ Indica un idAnilist: node importarTodos.js individual <idAnilist>');
            return;
        }
        objetivos = actual.filter((f) => String(f.idAnilist) === String(idEspecifico));
        if (objetivos.length === 0) {
            objetivos = [{ idAnilist: Number(idEspecifico), titulo: 'Consulta directa' }];
        }
    } else {
        objetivos = actual.filter((f) => f.idAnilist != null);
    }

    console.log(`🔄 Procesando en modo "${modo}" (${objetivos.length} elemento(s))...`);

    const idsExitosos = new Set();
    const restantes = [...actual];

    for (const obj of objetivos) {
        const data = await consultarGraphQL(
            QUERY_POR_ID,
            { id: Number(obj.idAnilist) },
            `ID ${obj.idAnilist}`
        );
        const media = data?.Media;
        if (!media) continue;

        const evaluacion = evaluarYMapearItem(media, anioMaximo, null, true);
        if (!evaluacion.ok) continue;

        try {
            await Anime.bulkWrite([evaluacion.operacion], { ordered: false });
            idsExitosos.add(String(obj.idAnilist));
            console.log(`✅ Guardado: [ID ${obj.idAnilist}] "${evaluacion.operacion.updateOne.update.$set.titulo}"`);
        } catch (err) {
            console.error(`❌ Error al guardar ID ${obj.idAnilist}: ${err.message}`);
        }

        await dormir(750);
    }

    const filtrados = restantes.filter((f) => !idsExitosos.has(String(f.idAnilist)));
    guardarFaltantes(filtrados);
    console.log(`\n✅ Proceso "${modo}" finalizado. Recuperados: ${idsExitosos.size} | Pendientes: ${filtrados.length}`);
}

async function main() {
    if (!MONGO_URI) {
        console.error('❌ Falta MONGO_URI o MONGODB_URI en las variables de entorno.');
        process.exit(1);
    }

    const [, , comando, parametro] = process.argv;

    try {
        console.log('🔌 Conectando a MongoDB...');
        await mongoose.connect(MONGO_URI);
        console.log('✅ Conectado a MongoDB.');

        if (comando === 'bloque') {
            await procesarFaltantes('bloque');
        } else if (comando === 'individual') {
            await procesarFaltantes('individual', parametro);
        } else if (comando === 'revisar') {
            await revisarFaltantesRapido(2);
        } else {
            const anioInicio = comando && !Number.isNaN(Number(comando)) ? Number(comando) : 1980;
            await importarPorAnios(anioInicio, 2);
        }

        await mongoose.connection.close();
        process.exit(0);
    } catch (err) {
        console.error('❌ Error fatal:', err.message);
        try {
            await mongoose.connection.close();
        } catch (_) {}
        process.exit(1);
    }
}

if (require.main === module) {
    main();
}

module.exports = { revisarFaltantesRapido };