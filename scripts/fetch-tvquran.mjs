import fs from 'node:fs';
import path from 'node:path';

// Fetch and cache the public TVQuran embeddable pages used by the migrated posts.
// The embeddable iframe is a fixed 825px sky-blue player that disappears on
// phones; instead we store its public playlist metadata and render a native,
// responsive player at build time. Run with: node scripts/fetch-tvquran.mjs
// Add --force to refetch pages that are already cached.

const root = process.cwd();
const dataDir = path.join(root, 'data');
const cachePath = path.join(dataDir, 'tvquran.json');
const posts = JSON.parse(fs.readFileSync(path.join(dataDir, 'posts.json'), 'utf8'));

const force = process.argv.includes('--force');
const cache = fs.existsSync(cachePath) ? JSON.parse(fs.readFileSync(cachePath, 'utf8')) : {};

const sources = new Map();
for (const post of posts) {
  if (post.status !== 'publish' || post.postType !== 'post') continue;
  for (const m of String(post.content || '').matchAll(/<iframe\b[^>]*\bsrc\s*=\s*["']([^"']*tvquran\.com[^"']+)["']/gi)) {
    const url = normalizeUrl(m[1]);
    if (!url) continue;
    const key = new URL(url).pathname;
    if (!sources.has(key)) sources.set(key, url);
  }
}

const pending = [...sources.entries()].filter(([key]) => force || !cache[key]?.tracks?.length);
console.log(`TVQuran sources: ${sources.size}; cached: ${sources.size - pending.length}; pending: ${pending.length}`);

let done = 0;
let failed = 0;
const queue = pending.slice();
const concurrency = 4;

await Promise.all(Array.from({ length: concurrency }, async () => {
  while (queue.length) {
    const [key, url] = queue.shift();
    done += 1;
    try {
      const parsed = await fetchPage(url);
      if (!parsed.tracks.length) parsed.warning = 'no tracks parsed';
      cache[key] = parsed;
    } catch (error) {
      failed += 1;
      cache[key] = { ...(cache[key] || {}), url, error: String(error.message || error), fetchedAt: new Date().toISOString() };
    }
    if (done % 20 === 0 || done === pending.length) {
      fs.writeFileSync(cachePath, JSON.stringify(sortObject(cache), null, 1) + '\n', 'utf8');
      console.log(`progress ${done}/${pending.length}, failed=${failed}`);
    }
    await sleep(120);
  }
}));

fs.writeFileSync(cachePath, JSON.stringify(sortObject(cache), null, 1) + '\n', 'utf8');
const ok = Object.values(cache).filter(x => x.tracks?.length).length;
const tracks = Object.values(cache).reduce((n, x) => n + (x.tracks?.length || 0), 0);
console.log(`saved ${cachePath}: pages=${Object.keys(cache).length}, playable=${ok}, tracks=${tracks}, failed=${failed}`);

async function fetchPage(url) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30_000);
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          'user-agent': 'Mozilla/5.0 (compatible; QuranVoiceStaticBuild/1.0; +https://quranvoice.org/)',
          'accept-language': 'ar,en;q=0.8',
        },
      });
      clearTimeout(timer);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return parsePage(await response.text(), url);
    } catch (error) {
      lastError = error;
      await sleep(400 * attempt);
    }
  }
  throw lastError;
}

function parsePage(html, url) {
  const kind = /collection_embeddable/i.test(url) ? 'collection'
    : /selections\/author\//i.test(url) ? 'author'
    : 'selection';

  const h2 = text(h2Match(html));
  const docTitle = text((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1])
    .replace(/\s*-\s*القرآن الكريم[\s\S]*$/i, '')
    .trim();

  const tracks = [];
  const articleRe = /<article\b[^>]*id="playercell-(\d+)"[^>]*>([\s\S]*?)<\/article>/gi;
  let m;
  while ((m = articleRe.exec(html))) {
    const block = m[2];
    const title = text((block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i) || [])[1])
      || text((block.match(/<h4[^>]*>\s*<span[^>]*>([\s\S]*?)<\/span>/i) || [])[1]);
    const fileMatch = block.match(/data-file="([^"]+\.mp3)"/i) || block.match(/href="([^"]+\.mp3)"/i);
    if (!fileMatch) continue;
    const h4 = block.match(/<h4[^>]*>([\s\S]*?)<\/h4>/i);
    const h4Links = h4 ? [...h4[1].matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].map(x => text(x[1])) : [];
    const listens = Number((block.match(/<span class="font-eng">(\d+)<\/span>\s*استماع/i) || [])[1] || 0);
    const likes = Number((block.match(/id="upVotes_\d+"[^>]*>(\d+)</i) || [])[1] || 0);
    tracks.push({
      id: m[1],
      title: title || docTitle,
      src: normalizeFile(fileMatch[1]),
      reciter: kind === 'collection' ? '' : h4Links[0] || '',
      category: kind === 'collection' ? '' : h4Links[1] || '',
      listens,
      likes,
      page: pageUrlFor(url, m[1], kind),
    });
  }

  const reciter = kind === 'collection'
    ? (h2.split(/\s+-\s+/)[0] || '').trim()
    : tracks[0]?.reciter || reciterFromTitle(docTitle);
  const riwayah = kind === 'collection' && h2.includes(' - ') ? h2.split(/\s+-\s+/).slice(1).join(' - ').trim() : '';
  const title = kind === 'collection' ? (h2 || docTitle) : (tracks[0]?.title || docTitle);

  return {
    kind,
    title,
    reciter,
    riwayah,
    category: tracks[0]?.category || '',
    sourceUrl: pageUrlFor(url, '', kind),
    fetchedAt: new Date().toISOString(),
    tracks,
  };
}

function pageUrlFor(url, trackId, kind) {
  const u = new URL(url);
  const p = u.pathname
    .replace(/\/embeddable\/?$/i, '')
    .replace(/\/collection_embeddable\/?$/i, '');
  return `https://www.tvquran.com${p}`;
}

function normalizeUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('//')) s = `https:${s}`;
  if (!/^https?:/i.test(s)) return '';
  try { return new URL(s).href; } catch { return ''; }
}

function normalizeFile(raw) {
  let s = String(raw || '').trim();
  if (s.startsWith('//')) s = `https:${s}`;
  return s.replace(/^http:\/\//i, 'https://');
}

function reciterFromTitle(title) {
  const clean = String(title || '').replace(/^مختارات القارىء\s*/i, '').trim();
  return clean.split(/\s*[-–|]\s*/)[0].trim();
}

function text(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function h2Match(html) {
  return (html.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i) || [])[1];
}

function sortObject(obj) {
  return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)));
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
