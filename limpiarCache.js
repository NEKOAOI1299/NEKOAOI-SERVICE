const fs = require('fs');
const path = require('path');

const CACHE_PATH = path.join(__dirname, 'cache-traducciones.json');

if (!fs.existsSync(CACHE_PATH)) {
  console.log('No existe cache-traducciones.json');
  process.exit(0);
}

const raw = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
const limpio = {};
let eliminadas = 0;

for (const [clave, valor] of Object.entries(raw)) {
  const texto = String(valor || '');
  const esMala =
    /QUERY LENGTH LIMIT EXCEEDED|MAX ALLOWED QUERY/i.test(texto) ||
    /^msgstr\b/i.test(texto.trim()) ||
    !texto.trim();

  if (esMala) {
    eliminadas++;
  } else {
    limpio[clave] = valor;
  }
}

fs.writeFileSync(CACHE_PATH, JSON.stringify(limpio, null, 2), 'utf8');
console.log(`Limpieza lista. Entradas eliminadas: ${eliminadas}, válidas conservadas: ${Object.keys(limpio).length}`);