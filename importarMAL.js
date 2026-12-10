const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

require('dotenv').config({ path: path.resolve(__dirname, '.env') });

const Anime = require('./models/anime');
const UserAnime = require('./models/milista');

const RUTA_XML = 'C:\\Users\\joper\\OneDrive\\Desktop\\animelist_1796605076_-_21671286.xml';

// Pon aquí tu ObjectId de usuario en MongoDB (colección users)
const TU_USUARIO_ID = '6ad2a38d2dfb132737f52d72';

function mapearEstadoMAL(estadoRaw) {
  const valor = String(estadoRaw || '')
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .trim()
    .toLowerCase();

  if (valor === 'plan to watch' || valor === 'plantowatch') {
    return 'planeo_ver';
  }

  if (valor === 'completed') {
    return 'ya_vi';
  }

  return null;
}

function limpiarTextoXML(texto) {
  return String(texto || '')
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function escaparRegex(texto) {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Convierte guiones, dos puntos, apóstrofes o espacios múltiples en un patrón flexible
function crearRegexFlexible(titulo) {
  const limpio = titulo
    .replace(/[-–—:：'".,!?()[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!limpio) return null;
  const partes = limpio.split(' ').map(escaparRegex);
  return new RegExp(partes.join('[\\s\\-–—:：\'\".,!?()[\\]]*'), 'i');
}

function extraerTag(bloqueXML, tag) {
  const regex = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const match = bloqueXML.match(regex);
  return match ? limpiarTextoXML(match[1]) : '';
}

async function buscarAnimeEnCatalogo(titulo) {
  const regexExacto = new RegExp(`^${escaparRegex(titulo)}$`, 'i');

  const camposBusqueda = [
    'titulo',
    'titulosAlternativos.ingles',
    'titulosAlternativos.romaji',
    'titulosAlternativos.japones',
    'titulosAlternativos.espanol'
  ];

  // 1. Intento exacto
  let doc = await Anime.findOne({
    $or: camposBusqueda.map((campo) => ({ [campo]: regexExacto }))
  }).select('_id titulo');

  if (doc) return doc;

  // 2. Intento flexible (ignora diferencias de guiones, signos o espacios)
  const regexFlexible = crearRegexFlexible(titulo);
  if (regexFlexible) {
    doc = await Anime.findOne({
      $or: camposBusqueda.map((campo) => ({ [campo]: regexFlexible }))
    }).select('_id titulo');
  }

  return doc;
}

async function importarListaCompletaMAL() {
  try {
    if (!process.env.MONGO_URI) {
      throw new Error('No se encontró MONGO_URI en el archivo .env');
    }

    if (!mongoose.Types.ObjectId.isValid(TU_USUARIO_ID)) {
      throw new Error('Debes colocar un TU_USUARIO_ID válido en la configuración del script.');
    }

    await mongoose.connect(process.env.MONGO_URI);
    console.log('Conectado a MongoDB Atlas...');

    const contenidoXML = fs.readFileSync(RUTA_XML, 'utf8');
    const bloquesAnime = contenidoXML.match(/<anime>[\s\S]*?<\/anime>/gi) || [];

    let importados = 0;
    let planeoVerCount = 0;
    let yaViCount = 0;
    let noEncontrados = 0;
    let ignoradosPorEstado = 0;

    for (const bloque of bloquesAnime) {
      const titulo = extraerTag(bloque, 'series_title');
      const estadoMAL = extraerTag(bloque, 'my_status');
      const estadoNekoaoi = mapearEstadoMAL(estadoMAL);

      if (!estadoNekoaoi) {
        ignoradosPorEstado++;
        continue;
      }

      if (!titulo) continue;

      const animeDoc = await buscarAnimeEnCatalogo(titulo);

      if (!animeDoc) {
        noEncontrados++;
        console.log(`Sin match en catálogo [${estadoNekoaoi}]: ${titulo}`);
        continue;
      }

      await UserAnime.findOneAndUpdate(
        { usuario: TU_USUARIO_ID, anime: animeDoc._id },
        {
          $set: {
            usuario: TU_USUARIO_ID,
            anime: animeDoc._id,
            estadoLista: estadoNekoaoi
          }
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      importados++;
      if (estadoNekoaoi === 'planeo_ver') planeoVerCount++;
      if (estadoNekoaoi === 'ya_vi') yaViCount++;
    }

    console.log('=== Resumen de Importación ===');
    console.log(`Total <anime> en XML: ${bloquesAnime.length}`);
    console.log(`Ignorados por estado: ${ignoradosPorEstado}`);
    console.log(`Guardados/actualizados en tu lista: ${importados}`);
    console.log(`  - planeo_ver: ${planeoVerCount}`);
    console.log(`  - ya_vi: ${yaViCount}`);
    console.log(`No encontrados en catálogo Anime: ${noEncontrados}`);
  } catch (err) {
    console.error('Error en importación:', err.message);
  } finally {
    await mongoose.disconnect();
  }
}

importarListaCompletaMAL();
