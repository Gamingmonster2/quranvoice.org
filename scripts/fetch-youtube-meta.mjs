import fs from 'node:fs';
import path from 'node:path';

// Cache YouTube oEmbed metadata (title/author/thumbnail) for every video linked
// or embedded in the published posts. The build then embeds plain links and
// captions them without any runtime network request. Run:
// node scripts/fetch-youtube-meta.mjs [--force]

const root = process.cwd();
const dataDir = path.join(root, 'data');
const outPath = path.join(dataDir, 'youtube-meta.json');
const posts = JSON.parse(fs.readFileSync(path.join(dataDir, 'posts.json'), 'utf8'));
const force = process.argv.includes('--force');
const cache = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : {};

const ids = new Set();
for (const post of posts) {
  if (post.status !== 'publish' || post.postType !== 'post') continue;
  for (const m of String(post.content || '').matchAll(/(?:youtube\.com\/(?:embed\/|watch\?v=|live\/)|youtu\.be\/)([\w-]{11})/gi)) {
    ids.add(m[1]);
  }
}

const pending = [...ids].filter(id => force || !cache[id]);
console.log(`YouTube ids: ${ids.size}; cached: ${ids.size - pending.length}; pending: ${pending.length}`);

let done = 0;
let failed = 0;
const queue = pending.slice();
await Promise.all(Array.from({ length: 4 }, async () => {
  while (queue.length) {
    const id = queue.shift();
    done += 1;
    try {
      cache[id] = await fetchMeta(id);
      if (!cache[id].title) failed += 1;
    } catch (error) {
      failed += 1;
      cache[id] = { id, error: String(error.message || error), fetchedAt: new Date().toISOString() };
    }
    if (done % 20 === 0 || done === pending.length) {
      fs.writeFileSync(outPath, JSON.stringify(sortObject(cache), null, 1) + '\n', 'utf8');
      console.log(`progress ${done}/${pending.length}, failed=${failed}`);
    }
    await sleep(100);
  }
}));

fs.writeFileSync(outPath, JSON.stringify(sortObject(cache), null, 1) + '\n', 'utf8');
console.log(`saved ${outPath}: ids=${Object.keys(cache).length}, failed=${failed}`);

async function fetchMeta(id) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20_000);
      const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`;
      const response = await fetch(url, { signal: controller.signal, headers: { 'user-agent': 'Mozilla/5.0' } });
      clearTimeout(timer);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const json = await response.json();
      return {
        id,
        title: String(json.title || '').trim(),
        author: String(json.author_name || '').trim(),
        authorUrl: String(json.author_url || '').trim(),
        thumbnail: String(json.thumbnail_url || '').trim(),
        fetchedAt: new Date().toISOString(),
      };
    } catch (error) {
      lastError = error;
      await sleep(300 * attempt);
    }
  }
  throw lastError;
}

function sortObject(obj) { return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b))); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
