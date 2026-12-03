import fs from 'node:fs';
import path from 'node:path';

// Fill gaps in data/reciter-bios.json for the famous reciters listed in
// data/known-reciters.json. The general scraper intentionally drops ambiguous
// matches; this pass asks Wikipedia for each known title directly and keeps the
// summary only when it clearly describes a reciter/imam. Run:
// node scripts/fetch-known-bios.mjs

const root = process.cwd();
const dataDir = path.join(root, 'data');
const biosPath = path.join(dataDir, 'reciter-bios.json');
const knownPath = path.join(dataDir, 'known-reciters.json');
const bios = JSON.parse(fs.readFileSync(biosPath, 'utf8'));
const known = JSON.parse(fs.readFileSync(knownPath, 'utf8'));
const GOOD = /(قارئ|مقرئ|منشد|إمام|خطيب|حافظ|داعية|شيخ)/;
const BAD = /(لاعب|سياسي|ممثل|مغني|شركة|فيلم|كرة القدم|عسكري)/;

let added = 0;
let updated = 0;
for (const [canon, aliases] of Object.entries(known)) {
  if (bios[canon]?.extract) continue;
  const names = [canon, ...aliases];
  let found = null;
  for (const name of names) {
    const data = await summary(name);
    if (!data) continue;
    if (!GOOD.test(data.extract) || BAD.test(data.extract) || data.extract.length < 50) continue;
    found = data;
    break;
  }
  if (!found) {
    console.log(`missing ${canon}`);
    continue;
  }
  const entry = {
    name: canon,
    title: found.title,
    extract: found.extract,
    description: found.description || 'قارئ قرآن',
    url: found.url,
    thumbnail: found.thumbnail || '',
    fetchedAt: new Date().toISOString(),
  };
  if (bios[canon]) updated += 1;
  else added += 1;
  bios[canon] = entry;
  await sleep(250);
}

const sorted = Object.fromEntries(Object.entries(bios).sort(([a], [b]) => a.localeCompare(b)));
fs.writeFileSync(biosPath, JSON.stringify(sorted, null, 1) + '\n', 'utf8');
console.log(`known bios: added=${added}, updated=${updated}, total=${Object.keys(sorted).length}`);

async function summary(title) {
  const url = `https://ar.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20_000);
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { 'user-agent': 'QuranVoiceStaticBuild/1.0 (https://quranvoice.org/)' },
      });
      clearTimeout(timer);
      if (!response.ok) return null;
      const json = await response.json();
      if (json?.type === 'disambiguation' || !json?.extract) return null;
      return {
        title: json.title || title,
        extract: trimExtract(json.extract),
        description: json.description || 'قارئ قرآن',
        url: json.content_urls?.desktop?.page || `https://ar.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
        thumbnail: json.thumbnail?.source || '',
      };
    } catch {
      await sleep(300 * attempt);
    }
  }
  return null;
}

function trimExtract(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const sentences = clean.match(/[^.!؟]+[.!؟]?/g) || [clean];
  let out = '';
  for (const sentence of sentences) {
    if ((out + sentence).length > 650) break;
    out += sentence;
  }
  return (out || clean.slice(0, 650)).trim();
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
