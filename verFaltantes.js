require('dotenv').config();
const fs = require('fs');
const mongoose = require('mongoose');
const Anime = require('./models/anime');

const RUTA_XML = 'C:\\Users\\joper\\OneDrive\\Desktop\\animelist_1796605076_-_21671286.xml';

const limpiar = (t) =>
  String(t || '')
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();

const tag = (b, k) => {
  const m = b.match(new RegExp(`<${k}>([\\s\\S]*?)<\\/${k}>`, 'i'));
  return m ? limpiar(m[1]) : '';
};

const mapEst = (s) => {
  const v = limpiar(s).toLowerCase();
  if (v === 'plan to watch' || v === 'plantowatch') return 'planeo_ver';
  if (v === 'completed') return 'ya_vi';
  return null;
};

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const flex = (t) => {
  const l = t.replace(/[-–—:：'".,!?()[\]]+/g, ' ').replace(/\s+/g, ' ').trim();
  return l ? new RegExp(l.split(' ').map(esc).join('[\\s\\-–—:：\'\".,!?()[\\]]*'), 'i') : null;
};

async function run() {
  await mongoose.connect(process.env.MONGO_URI);
  const xml = fs.readFileSync(RUTA_XML, 'utf8');
  const bloques = xml.match(/<anime>[\s\S]*?<\/anime>/gi) || [];
  const campos = [
    'titulo',
    'titulosAlternativos.ingles',
    'titulosAlternativos.romaji',
    'titulosAlternativos.japones',
    'titulosAlternativos.espanol'
  ];

  let i = 0;
  for (const b of bloques) {
    const est = mapEst(tag(b, 'my_status'));
    if (!est) continue;
    const titulo = tag(b, 'series_title');
    if (!titulo) continue;

    const ex = new RegExp(`^${esc(titulo)}$`, 'i');
    let doc = await Anime.findOne({ $or: campos.map((c) => ({ [c]: ex })) }).select('_id');

    if (!doc) {
      const fx = flex(titulo);
      if (fx) doc = await Anime.findOne({ $or: campos.map((c) => ({ [c]: fx })) }).select('_id');
    }

    if (!doc) {
      i++;
      console.log(`${i}. [${est}] ${titulo}`);
    }
  }

  console.log('Total faltantes:', i);
  await mongoose.disconnect();
}

run();