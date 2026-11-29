// Fetch the archived Quran Gateway data files and convert the PHP arrays into
// a compact JSON file used by the static build. We do NOT install the plugin:
// WordPress closed it on 2025-12-16 for a security issue. Only the static data
// output is reproduced here, with source/attribution recorded in the JSON.
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const base = 'https://raw.githubusercontent.com/wp-plugins/quran-gateway/master/';
const files = {
  setting: 'setting.php',
  arabic: 'files/ayat.php',
  languages: {
    1: 'files/English_Sahih_International.php',
    2: 'files/French.php',
    3: 'files/German.php',
  },
};

const labels = {
  1: 'English — Sahih International',
  2: 'Français',
  3: 'Deutsch',
};

async function fetchText(rel) {
  const res = await fetch(base + rel, { headers: { 'user-agent': 'quranvoice-static-migration/1.0' } });
  if (!res.ok) throw new Error(`${rel}: HTTP ${res.status}`);
  return res.text();
}

// PHP single-quoted strings only escape \\ and \'. Preserve any other
// backslash literally, which matches PHP semantics for these data files.
function phpSingle(value) {
  return value.replace(/\\(.)/g, (_, ch) => (ch === "'" ? "'" : ch === '\\' ? '\\' : `\\${ch}`));
}

function parseAssignments(text, variable) {
  const out = [];
  const re = new RegExp(`^\\$${variable}\\['(\\d+)'\\]\\['(\\d+)'\\]\\s*=\\s*'((?:\\\\.|[^'\\\\])*)';?\\s*$`);
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(re);
    if (m) out.push({ surah: Number(m[1]), ayah: Number(m[2]), text: phpSingle(m[3]) });
  }
  return out;
}

function parseArray(text, name) {
  const m = text.match(new RegExp(`^\\$${name}\\s*=\\s*array\\(([\\s\\S]*?)\\);`, 'm'));
  if (!m) throw new Error(`Missing $${name} array`);
  return [...m[1].matchAll(/'((?:\\.|[^'\\])*)'/g)].map(x => phpSingle(x[1]));
}

const [setting, arabicText, ...translationTexts] = await Promise.all([
  fetchText(files.setting),
  fetchText(files.arabic),
  ...Object.values(files.languages).map(fetchText),
]);

const soraAr = parseArray(setting, 'sora_ar');
const soraEn = parseArray(setting, 'sora_en');
if (soraAr.length !== 115 || soraEn.length !== 115) {
  throw new Error(`Unexpected surah name counts: ${soraAr.length}/${soraEn.length}`);
}

const surahs = Array.from({ length: 114 }, (_, i) => ({
  n: i + 1,
  ar: soraAr[i + 1],
  en: soraEn[i + 1].replace(/&amp;/g, '&'),
}));

const arabic = Array.from({ length: 114 }, () => []);
for (const row of parseAssignments(arabicText, 'QURAN')) {
  arabic[row.surah - 1][row.ayah - 1] = row.text;
}

const translations = {};
const langIds = Object.keys(files.languages).map(Number);
for (const [i, id] of langIds.entries()) {
  const verses = Array.from({ length: 114 }, () => []);
  for (const row of parseAssignments(translationTexts[i], 'TRANSLATE')) {
    verses[row.surah - 1][row.ayah - 1] = row.text;
  }
  translations[String(id)] = { label: labels[id], dir: id === 1 ? 'ltr' : 'ltr', verses };
}

const arCount = arabic.flat().filter(Boolean).length;
if (arCount !== 6236) throw new Error(`Unexpected Arabic verse count: ${arCount}`);
for (const id of langIds) {
  const count = translations[String(id)].verses.flat().filter(Boolean).length;
  if (count !== 6236) throw new Error(`Unexpected translation count for ${id}: ${count}`);
}

const data = {
  meta: {
    name: 'Quran Gateway static data',
    source: 'https://github.com/wp-plugins/quran-gateway',
    pluginPage: 'https://wordpress.org/plugins/quran-gateway/',
    fetchedAt: new Date().toISOString(),
    note: 'Data extracted from the archived plugin. Plugin itself is not installed or executed.',
    audio: {
      arabic: 'https://www.qurantranslations.net/sound/versebyversequran/Arabic_Alafasy',
      english: 'https://www.qurantranslations.net/sound/versebyversequran/English_Translated_by_Sahih_International_Recited_by_Ibrahim_Walk',
    },
  },
  surahs,
  arabic,
  translations,
};

const outFile = path.join(root, 'data', 'quran-gateway.json');
fs.writeFileSync(outFile, JSON.stringify(data) + '\n', 'utf8');
console.log(`Wrote ${outFile}: ${surahs.length} surahs, ${arCount} verses, ${langIds.length} translations, ${fs.statSync(outFile).size} bytes`);
