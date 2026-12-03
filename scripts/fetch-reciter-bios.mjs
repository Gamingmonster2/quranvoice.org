import fs from 'node:fs';
import path from 'node:path';

// Collect Arabic Wikipedia summaries for reciter names that appear on the site.
// Only pages that clearly describe a reciter/imam/preacher are kept, so unrelated
// namesakes are skipped. Run: node scripts/fetch-reciter-bios.mjs [--force]
// Then run scripts/fetch-known-bios.mjs to fill gaps for famous reciters.

const root = process.cwd();
const dataDir = path.join(root, 'data');
const outPath = path.join(dataDir, 'reciter-bios.json');
const knownPath = path.join(dataDir, 'known-reciters.json');
const posts = JSON.parse(fs.readFileSync(path.join(dataDir, 'posts.json'), 'utf8'));
const tvq = fs.existsSync(path.join(dataDir, 'tvquran.json'))
  ? JSON.parse(fs.readFileSync(path.join(dataDir, 'tvquran.json'), 'utf8'))
  : {};
const known = fs.existsSync(knownPath) ? JSON.parse(fs.readFileSync(knownPath, 'utf8')) : {};
const force = process.argv.includes('--force');
const cache = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : {};

const TOPICAL = /القرآن|القران|تلاوات|أذكار|اذكار|أذان|اذان|التكبير|رقية|تحميل|mp3|download|app|صوت|الموذن|مختارات|المصحف|ترجمة|تفسير|خطب|دعاء|أناشيد|اناشيد|رمضان|الحرم|مكة|المدينة/i;

const candidates = new Set();
for (const [canon, aliases] of Object.entries(known)) {
  candidates.add(canon);
  for (const alias of aliases) candidates.add(alias);
}
for (const entry of Object.values(tvq)) {
  if (entry.reciter) candidates.add(cleanName(entry.reciter));
  for (const track of entry.tracks || []) if (track.reciter) candidates.add(cleanName(track.reciter));
}
for (const post of posts.filter(p => p.status === 'publish' && p.postType === 'post')) {
  for (const category of post.categories || []) {
    const name = cleanName(category.name);
    if (name && !TOPICAL.test(name)) candidates.add(name);
  }
  const prefix = cleanName(String(post.title || '').split(/\s*[|∆]\s*/)[0]);
  if (prefix && prefix.length <= 40 && !TOPICAL.test(prefix)) candidates.add(prefix);
}

const pending = [...candidates].filter(name => name && (force || !cache[name]));
console.log(`candidates: ${candidates.size}; cached: ${candidates.size - pending.length}; pending: ${pending.length}`);

let done = 0;
const queue = pending.slice();
await Promise.all(Array.from({ length: 3 }, async () => {
  while (queue.length) {
    const name = queue.shift();
    done += 1;
    try {
      const found = await lookup(name);
      cache[name] = found || { name, missing: true, fetchedAt: new Date().toISOString() };
    } catch (error) {
      cache[name] = { name, error: String(error.message || error), fetchedAt: new Date().toISOString() };
    }
    if (done % 25 === 0 || done === pending.length) {
      fs.writeFileSync(outPath, JSON.stringify(sortObject(cache), null, 1) + '\n', 'utf8');
      console.log(`progress ${done}/${pending.length}`);
    }
    await sleep(120);
  }
}));

fs.writeFileSync(outPath, JSON.stringify(sortObject(cache), null, 1) + '\n', 'utf8');
const found = Object.values(cache).filter(x => x.extract).length;
console.log(`saved ${outPath}: names=${Object.keys(cache).length}, with extract=${found}`);

async function lookup(name) {
  const knownTitle = Object.keys(known).find(canon => canon === name || (known[canon] || []).includes(name));
  if (knownTitle) {
    const direct = await summary(knownTitle);
    if (direct?.extract) return { ...direct, name };
  }
  const searchUrl = 'https://ar.wikipedia.org/w/api.php?' + new URLSearchParams({
    action: 'query', format: 'json', generator: 'search', gsrsearch: `${name} قارئ قرآن`,
    gsrlimit: '4', prop: 'extracts|pageimages', exintro: '1', explaintext: '1',
    exlimit: 'max', piprop: 'thumbnail', pithumbsize: '240', redirects: '1',
  });
  const json = await getJson(searchUrl);
  const pages = Object.values(json?.query?.pages || {});
  const nameNorm = norm(name);
  const ranked = pages
    .filter(page => page.extract)
    .map(page => ({ page, score: score(nameNorm, page.title || '', page.extract || '') }))
    .filter(item => item.score >= 2)
    .sort((a, b) => b.score - a.score);
  if (!ranked.length) return null;
  const best = ranked[0].page;
  const extract = trimExtract(best.extract);
  if (!extract) return null;
  return {
    name,
    title: best.title,
    extract,
    description: 'قارئ قرآن',
    url: `https://ar.wikipedia.org/wiki/${encodeURIComponent(String(best.title).replace(/ /g, '_'))}`,
    thumbnail: best.thumbnail?.source || '',
    fetchedAt: new Date().toISOString(),
  };
}

async function summary(title) {
  const url = `https://ar.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`;
  try {
    const json = await getJson(url);
    if (json?.type === 'disambiguation' || !json?.extract) return null;
    return {
      title: json.title || title,
      extract: trimExtract(json.extract),
      description: json.description || 'قارئ قرآن',
      url: json.content_urls?.desktop?.page || `https://ar.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
      thumbnail: json.thumbnail?.source || '',
      fetchedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

async function getJson(url) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20_000);
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { 'user-agent': 'QuranVoiceStaticBuild/1.0 (https://quranvoice.org/)' },
      });
      clearTimeout(timer);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      lastError = error;
      await sleep(300 * attempt);
    }
  }
  throw lastError;
}

function score(nameNorm, title, extract) {
  const titleNorm = norm(title);
  let value = 0;
  if (titleNorm === nameNorm) value += 4;
  else if (titleNorm.includes(nameNorm) || nameNorm.includes(titleNorm)) value += 3;
  else {
    const tokens = nameNorm.split(' ').filter(token => token.length >= 3);
    if (tokens.length && tokens.every(token => titleNorm.includes(token))) value += 3;
    else if (tokens.filter(token => titleNorm.includes(token)).length >= Math.ceil(tokens.length / 2)) value += 1;
  }
  if (/(قارئ|شيخ|إمام|منشد|خطيب|مقرئ|حافظ)/.test(extract)) value += 2;
  if (/(لاعب|سياسي|ممثل|مغني|شركة|فيلم|كرة القدم|عسكري)/.test(extract)) value -= 4;
  return value;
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

function cleanName(raw) {
  return String(raw || '')
    .replace(/^القارئ\s+/i, '')
    .replace(/^الشيخ\s+/i, '')
    .replace(/\s*[|∆].*$/i, '')
    .replace(/\s*(قارئ|منشد|دولة|mp3|download|app|القرآن|القران)[\s\S]*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function norm(value) {
  return String(value || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function sortObject(obj) { return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b))); }
function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
