try {
  require('dotenv').config();
} catch (_) {
  // Usa las variables de entorno del sistema si dotenv no está instalado
}

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

function cargarModeloAnime() {
  const posiblesRutas = [
    './models/anime',
    './models/Anime',
    '../models/anime',
    '../models/Anime',
    './anime',
    './Anime',
  ];

  for (const ruta of posiblesRutas) {
    try {
      return require(ruta);
    } catch (err) {
      if (err.code !== 'MODULE_NOT_FOUND') throw err;
    }
  }

  throw new Error(
    'No se encontró el modelo de anime. Verifica que exista ./models/anime.js o ajusta la ruta.'
  );
}

const Anime = cargarModeloAnime();

const CACHE_PATH = path.join(__dirname, 'cache-traducciones.json');
const LIBRETRANSLATE_URL = process.env.LIBRETRANSLATE_URL || 'http://localhost:5000/translate';
const LIBRETRANSLATE_API_KEY = process.env.LIBRETRANSLATE_API_KEY || '';
const TAMANO_BLOQUE = Number(process.env.TAMANO_BLOQUE || 15);
const REINTENTOS_POR_PETICION = Number(process.env.REINTENTOS_POR_PETICION || 3);
const DELAY_ENTRE_PETICIONES_MS = Number(process.env.DELAY_ENTRE_PETICIONES_MS || 150);
const PAUSA_ENTRE_BLOQUES_MS = Number(process.env.PAUSA_ENTRE_BLOQUES_MS || 500);
const MAX_CHARS_POR_TROZO = 1200;

const DICCIONARIO_GENEROS = {
  action: 'Acción',
  adventure: 'Aventura',
  comedy: 'Comedia',
  drama: 'Drama',
  ecchi: 'Ecchi',
  fantasy: 'Fantasía',
  horror: 'Terror',
  'mahou shoujo': 'Mahou Shoujo',
  mecha: 'Mecha',
  music: 'Música',
  mystery: 'Misterio',
  psychological: 'Psicológico',
  romance: 'Romance',
  'sci-fi': 'Ciencia ficción',
  'slice of life': 'Recuentos de la vida',
  sports: 'Deportes',
  supernatural: 'Sobrenatural',
  thriller: 'Suspenso',
  isekai: 'Isekai',
  iyashikei: 'Iyashikei',
  gourmet: 'Gastronomía',
  'mahou shounen': 'Mahou Shounen',
};

const TAGS_SIN_TRADUCIR = {
  football: 'Fútbol',
  soccer: 'Fútbol',
  gods: 'Dioses',
  god: 'Dios',
  space: 'Espacio',
  'female protagonist': 'Protagonista femenina',
  'male protagonist': 'Protagonista masculino',
  'time travel': 'Viajes en el tiempo',
  reincarnation: 'Reencarnación',
  'magic school': 'Escuela de magia',
  'video games': 'Videojuegos',
  'virtual reality': 'Realidad virtual',
  demons: 'Demonios',
  vampires: 'Vampiros',
  zombies: 'Zombis',
  samurai: 'Samuráis',
  ninja: 'Ninjas',
  'martial arts': 'Artes marciales',
  survival: 'Supervivencia',
  post_apocalyptic: 'Postapocalíptico',
  'post-apocalyptic': 'Postapocalíptico',
  cyberpunk: 'Cyberpunk',
  steampunk: 'Steampunk',
  dungeon: 'Mazmorras',
  guild: 'Gremio',
  harem: 'Harén',
  'reverse harem': 'Harén inverso',
  shounen: 'Shonen',
  shoujo: 'Shojo',
  seinen: 'Seinen',
  josei: 'Josei',
  yuri: 'Yuri',
  yaoi: 'Yaoi',
  'boys love': 'Boys Love',
  'girls love': 'Girls Love',
  cute_girls_doing_cute_things: 'Chicas lindas haciendo cosas lindas',
  'cute girls doing cute things': 'Chicas lindas haciendo cosas lindas',
  school: 'Escolar',
  school_life: 'Vida escolar',
  'school life': 'Vida escolar',
  military: 'Militar',
  police: 'Policía',
  detective: 'Detective',
  noir: 'Noir',
  gore: 'Gore',
  psychological_horror: 'Terror psicológico',
  'psychological horror': 'Terror psicológico',
  tragedy: 'Tragedia',
  parody: 'Parodia',
  satire: 'Sátira',
  anthology: 'Antología',
  episodic: 'Episódico',
  ensemble_cast: 'Reparto coral',
  'ensemble cast': 'Reparto coral',
  adopted_children: 'Hijos adoptivos',
  'adopted children': 'Hijos adoptivos',
  found_family: 'Familia elegida',
  'found family': 'Familia elegida',
  overpowered: 'Poderoso',
  'weak to strong': 'De débil a fuerte',
  villainess: 'Villana',
  transmigration: 'Transmigración',
  summoned_hero: 'Héroe invocado',
  'summoned hero': 'Héroe invocado',
  cultivation: 'Cultivación',
  murim: 'Murim',
  wuxia: 'Wuxia',
  xianxia: 'Xianxia',
  isekai_non_humans: 'Isekai no humano',
  non_human_protagonist: 'Protagonista no humano',
  'non-human protagonist': 'Protagonista no humano',
  monster_girl: 'Chica monstruo',
  'monster girl': 'Chica monstruo',
  kemonomimi: 'Kemonomimi',
  androids: 'Androides',
  cyborgs: 'Cíborgs',
  robots: 'Robots',
  ai: 'IA',
  space_opera: 'Ópera espacial',
  'space opera': 'Ópera espacial',
  mecha_pilot: 'Piloto de mecha',
  'mecha pilot': 'Piloto de mecha',
  idol: 'Ídolo',
  idols: 'Ídolos',
  band: 'Banda',
  rock: 'Rock',
  classical_music: 'Música clásica',
  'classical music': 'Música clásica',
  baseball: 'Béisbol',
  basketball: 'Baloncesto',
  volleyball: 'Voleibol',
  tennis: 'Tenis',
  boxing: 'Boxeo',
  cycling: 'Ciclismo',
  swimming: 'Natación',
  esports: 'Esports',
  gambling: 'Apuestas',
  crime: 'Crimen',
  mafia: 'Mafia',
  yakuza: 'Yakuza',
  gangs: 'Pandillas',
  revenge: 'Venganza',
  espionage: 'Espionaje',
  war: 'Guerra',
  historical: 'Histórico',
  mythology: 'Mitología',
  folklore: 'Folclore',
  pirates: 'Piratas',
  wild_west: 'Lejano Oeste',
  'wild west': 'Lejano Oeste',
  steampunk_world: 'Mundo steampunk',
  cooking: 'Cocina',
  tea_ceremony: 'Ceremonia del té',
  camping: 'Acampada',
  travel: 'Viajes',
  workplace: 'Entorno laboral',
  office_workers: 'Oficinistas',
  otaku_culture: 'Cultura otaku',
  'otaku culture': 'Cultura otaku',
  cosplay: 'Cosplay',
  photography: 'Fotografía',
  painting: 'Pintura',
  writing: 'Escritura',
  acting: 'Actuación',
  magic: 'Magia',
  alchemy: 'Alquimia',
  necromancy: 'Nigromancia',
  curses: 'Maldiciones',
  exorcism: 'Exorcismo',
  spirits: 'Espíritus',
  youkai: 'Yokai',
  dragons: 'Dragones',
  angels: 'Ángeles',
  faries: 'Hadas',
  fairies: 'Hadas',
  elves: 'Elfos',
  dwarves: 'Enanos',
  knights: 'Caballeros',
  royalty: 'Realeza',
  nobility: 'Nobleza',
  politics: 'Política',
  economics: 'Economía',
  medicine: 'Medicina',
  science: 'Ciencia',
  time_loop: 'Bucle temporal',
  'time loop': 'Bucle temporal',
  alternate_universe: 'Universo alternativo',
  'alternate universe': 'Universo alternativo',
  coming_of_age: 'Paso a la madurez',
  'coming of age': 'Paso a la madurez',
  childhood_friends: 'Amigos de la infancia',
  'childhood friends': 'Amigos de la infancia',
  love_triangle: 'Triángulo amoroso',
  'love triangle': 'Triángulo amoroso',
  unrequited_love: 'Amor no correspondido',
  'unrequited love': 'Amor no correspondido',
  marriage: 'Matrimonio',
  divorce: 'Divorcio',
  family_life: 'Vida familiar',
  'family life': 'Vida familiar',
  sibling_rivalry: 'Rivalidad entre hermanos',
  bullying: 'Acoso escolar',
  mental_health: 'Salud mental',
  'mental health': 'Salud mental',
  disability: 'Discapacidad',
  lgbtq: 'LGBTQ+',
  crossdressing: 'Travestismo',
  femboy: 'Femboy',
  tomboy: 'Tomboy',
  tsundere: 'Tsundere',
  kuudere: 'Kuudere',
  yandere: 'Yandere',
  dandere: 'Dandere',
  ojousama: 'Ojousama',
  delinquents: 'Delincuentes',
  anti_hero: 'Antihéroe',
  'anti-hero': 'Antihéroe',
  villain: 'Villano',
  monster_taming: 'Domar monstruos',
  'monster taming': 'Domar monstruos',
  card_games: 'Juegos de cartas',
  'card games': 'Juegos de cartas',
  board_games: 'Juegos de mesa',
  'board games': 'Juegos de mesa',
  shogi: 'Shogi',
  mahjong: 'Mahjong',
  go: 'Go',
  racing: 'Carreras',
  cars: 'Autos',
  motorcycles: 'Motocicletas',
  aviation: 'Aviación',
  naval: 'Naval',
  trains: 'Trenes',
  food: 'Comida',
  drinks: 'Bebidas',
  alcohol: 'Alcohol',
  coffee: 'Café',
  slapstick: 'Humor físico',
  dark_comedy: 'Comedia negra',
  'dark comedy': 'Comedia negra',
  surreal_comedy: 'Comedia surrealista',
  'surreal comedy': 'Comedia surrealista',
  gag: 'Gags',
  meta: 'Meta',
  fourth_wall: 'Cuarta pared',
  'fourth wall': 'Cuarta pared',
  short_episodes: 'Episodios cortos',
  'short episodes': 'Episodios cortos',
  music_video: 'Video musical',
  'music video': 'Video musical',
  promo: 'Promocional',
  special: 'Especial',
  ova: 'OVA',
  ona: 'ONA',
  movie: 'Película',
  tv: 'TV',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function cargarCache() {
  try {
    if (!fs.existsSync(CACHE_PATH)) return {};
    const raw = fs.readFileSync(CACHE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    console.warn('No se pudo leer cache-traducciones.json, iniciando vacío:', err.message);
    return {};
  }
}

function guardarCache(cache) {
  try {
    fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2), 'utf8');
  } catch (err) {
    console.error('Error guardando cache-traducciones.json:', err.message);
  }
}

function esTraduccionValida(texto, original = '') {
  if (typeof texto !== 'string') return false;
  const limpio = texto.trim();
  if (!limpio) return false;
  if (/QUERY LENGTH LIMIT EXCEEDED/i.test(limpio)) return false;
  if (/MAX ALLOWED QUERY/i.test(limpio)) return false;
  if (/^msgstr\b/i.test(limpio)) return false;
  if (original && limpio.length > Math.max(original.length * 3, 250) && /msgstr/i.test(limpio)) {
    return false;
  }
  return true;
}

function dividirTextoEnTrozos(texto, maxLen = MAX_CHARS_POR_TROZO) {
  const limpio = (texto || '').replace(/\s+/g, ' ').trim();
  if (!limpio) return [];
  if (limpio.length <= maxLen) return [limpio];

  const trozos = [];
  let actual = '';
  const oraciones = limpio.match(/[^.!?]+[.!?]*\s*/g) || [limpio];

  for (const oracion of oraciones) {
    const parte = oracion.trim();
    if (!parte) continue;

    if (parte.length > maxLen) {
      if (actual) {
        trozos.push(actual.trim());
        actual = '';
      }
      const palabras = parte.split(/\s+/);
      let subTrozo = '';
      for (const palabra of palabras) {
        if ((subTrozo + ' ' + palabra).trim().length > maxLen) {
          if (subTrozo) trozos.push(subTrozo.trim());
          subTrozo = palabra;
        } else {
          subTrozo = (subTrozo + ' ' + palabra).trim();
        }
      }
      if (subTrozo) trozos.push(subTrozo.trim());
      continue;
    }

    const candidato = actual ? `${actual} ${parte}` : parte;
    if (candidato.length <= maxLen) {
      actual = candidato;
    } else {
      trozos.push(actual.trim());
      actual = parte;
    }
  }

  if (actual.trim()) {
    trozos.push(actual.trim());
  }

  return trozos;
}

async function consultarMotorLocal(texto, sourceLang = 'en', targetLang = 'es') {
  const body = {
    q: texto,
    source: sourceLang,
    target: targetLang,
    format: 'text',
  };

  if (LIBRETRANSLATE_API_KEY) {
    body.api_key = LIBRETRANSLATE_API_KEY;
  }

  const res = await fetch(LIBRETRANSLATE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} en traductor local (${LIBRETRANSLATE_URL})`);
  }

  const data = await res.json();
  const traducido = data?.translatedText;

  if (!esTraduccionValida(traducido, texto)) {
    throw new Error(`Respuesta inválida del traductor local: ${traducido}`);
  }

  return traducido.trim();
}

async function traducirTexto(texto, cache, options = {}) {
  const { sourceLang = 'en', targetLang = 'es', usarCache = true } = options;
  if (!texto || typeof texto !== 'string') return '';

  const normalizado = texto.trim();
  if (!normalizado) return '';

  const cacheKey = `${sourceLang}->${targetLang}:${normalizado}`;
  if (usarCache && cache && esTraduccionValida(cache[cacheKey], normalizado)) {
    return cache[cacheKey];
  }

  const trozos = dividirTextoEnTrozos(normalizado, MAX_CHARS_POR_TROZO);
  const traducciones = [];

  for (const trozo of trozos) {
    let traducidoTrozo = null;
    let ultimoError = null;

    for (let intento = 1; intento <= REINTENTOS_POR_PETICION; intento++) {
      try {
        traducidoTrozo = await consultarMotorLocal(trozo, sourceLang, targetLang);
        ultimoError = null;
        break;
      } catch (err) {
        ultimoError = err;
        if (intento < REINTENTOS_POR_PETICION) {
          await sleep(DELAY_ENTRE_PETICIONES_MS * intento * 2);
        }
      }
    }

    if (ultimoError || !traducidoTrozo) {
      throw new Error(
        ultimoError ? ultimoError.message : 'No se obtuvo traducción válida para el trozo'
      );
    }

    traducciones.push(traducidoTrozo);
    await sleep(DELAY_ENTRE_PETICIONES_MS);
  }

  const resultadoFinal = traducciones.join(' ').replace(/\s+/g, ' ').trim();

  if (!esTraduccionValida(resultadoFinal, normalizado)) {
    throw new Error('La traducción final no pasó la validación');
  }

  if (usarCache && cache) {
    cache[cacheKey] = resultadoFinal;
  }

  return resultadoFinal;
}

function normalizarClaveEtiqueta(etiqueta) {
  return String(etiqueta || '')
    .toLowerCase()
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function capitalizar(texto) {
  const s = String(texto || '').trim();
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

async function traducirEtiquetas(lista = [], cache, esGenero = false) {
  if (!Array.isArray(lista) || lista.length === 0) return [];

  const resultado = [];

  for (const item of lista) {
    if (!item || typeof item !== 'string') continue;
    const raw = item.trim();
    if (!raw) continue;

    const clave = normalizarClaveEtiqueta(raw);

    if (esGenero && DICCIONARIO_GENEROS[clave]) {
      resultado.push(DICCIONARIO_GENEROS[clave]);
      continue;
    }

    if (TAGS_SIN_TRADUCIR[clave]) {
      resultado.push(TAGS_SIN_TRADUCIR[clave]);
      continue;
    }

    if (DICCIONARIO_GENEROS[clave]) {
      resultado.push(DICCIONARIO_GENEROS[clave]);
      continue;
    }

    const traducido = await traducirTexto(raw, cache, { sourceLang: 'en', targetLang: 'es' });
    resultado.push(capitalizar(traducido || raw));
  }

  return [...new Set(resultado)];
}

function construirFiltro({ soloPendientes = true, soloErrores = false } = {}) {
  if (soloErrores) {
    return { errorTraduccion: true };
  }

  if (!soloPendientes) {
    return {};
  }

  return {
    $or: [
      { traduccionCompleta: { $ne: true } },
      { errorTraduccion: true },
      { sinopsisEs: { $exists: false } },
      { sinopsisEs: '' },
      { sinopsisEs: /QUERY LENGTH LIMIT EXCEEDED|msgstr/i },
    ],
  };
}

async function traducirCatalogoDesdeMongo({
  limite = 0,
  soloPendientes = true,
  soloErrores = false,
  tamanoBloque = TAMANO_BLOQUE,
} = {}) {
  const cache = cargarCache();
  const filtro = construirFiltro({ soloPendientes, soloErrores });

  let query = Anime.find(filtro);
  if (limite > 0) {
    query = query.limit(limite);
  }

  const animes = await query.exec();
  console.log(`Animes encontrados para traducir: ${animes.length}`);
  console.log(`Motor configurado en: ${LIBRETRANSLATE_URL} | Bloques de: ${tamanoBloque}`);

  let procesados = 0;
  let exitosos = 0;
  let conError = 0;

  for (let i = 0; i < animes.length; i += tamanoBloque) {
    const bloque = animes.slice(i, i + tamanoBloque);
    const numBloque = Math.floor(i / tamanoBloque) + 1;
    const totalBloques = Math.ceil(animes.length / tamanoBloque);

    console.log(`\n--- Bloque ${numBloque}/${totalBloques} (${bloque.length} animes) ---`);

    for (const anime of bloque) {
      try {
        const baseSinopsis = anime.sinopsisEn || anime.sinopsis || anime.synopsis || '';
        const sinopsisEs = baseSinopsis
          ? await traducirTexto(baseSinopsis, cache, { sourceLang: 'en', targetLang: 'es' })
          : '';

        const generosBase = anime.generosEn || anime.generos || anime.genres || [];
        const tagsBase = anime.tagsEn || anime.tags || [];

        const generosEs = await traducirEtiquetas(generosBase, cache, true);
        const tagsEs = await traducirEtiquetas(tagsBase, cache, false);

        if (baseSinopsis && !esTraduccionValida(sinopsisEs, baseSinopsis)) {
          throw new Error('La sinopsis traducida no pasó la validación');
        }

        anime.sinopsisEs = sinopsisEs;
        anime.generosEs = generosEs;
        anime.tagsEs = tagsEs;
        anime.traduccionCompleta = true;
        anime.errorTraduccion = false;
        anime.motivoError = '';

        await anime.save();
        procesados++;
        exitosos++;
      } catch (err) {
        anime.traduccionCompleta = false;
        anime.errorTraduccion = true;
        anime.motivoError = String(err && err.message ? err.message : err).slice(0, 300);

        try {
          await anime.save();
        } catch (saveErr) {
          console.error(
            `No se pudo guardar marca de error en "${anime.titulo || anime._id}":`,
            saveErr.message
          );
        }

        procesados++;
        conError++;
        console.warn(
          `Marcado con error "${anime.titulo || anime._id}": ${anime.motivoError}`
        );
      }
    }

    guardarCache(cache);
    console.log(
      `Progreso total: ${procesados}/${animes.length} | Correctos: ${exitosos} | Con error: ${conError}`
    );

    if (i + tamanoBloque < animes.length) {
      await sleep(PAUSA_ENTRE_BLOQUES_MS);
    }
  }

  guardarCache(cache);
  console.log(
    `\nTraducción finalizada. Procesados: ${procesados} | Correctos: ${exitosos} | Con error: ${conError}`
  );
  return { procesados, exitosos, conError };
}

const esEjecucionDirecta = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (esEjecucionDirecta) {
  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!mongoUri) {
    console.error('Falta MONGODB_URI o MONGO_URI en las variables de entorno.');
    process.exit(1);
  }

  const soloErrores = process.argv.includes('--errores');

  mongoose
    .connect(mongoUri)
    .then(async () => {
      console.log('Conectado a MongoDB.');
      await traducirCatalogoDesdeMongo({ soloErrores });
      await mongoose.disconnect();
    })
    .catch((err) => {
      console.error('Error de conexión a MongoDB:', err);
      process.exit(1);
    });
}

module.exports = {
  traducirTexto,
  traducirEtiquetas,
  traducirCatalogoDesdeMongo,
};