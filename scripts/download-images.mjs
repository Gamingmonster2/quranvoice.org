import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

const attachments = JSON.parse(fs.readFileSync('data/attachments.json', 'utf8'));
const outBase = path.join(process.cwd(), 'public');
let ok = 0, skip = 0, fail = 0;

async function download(a) {
  const url = a.url;
  if (!url) { skip++; return; }
  let rel;
  try {
    const u = new URL(url);
    rel = decodeURIComponent(u.pathname); // /wp-content/uploads/...
  } catch { skip++; return; }
  const dest = path.join(outBase, rel.replace(/^\/+/, ''));
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) { skip++; return; }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    const res = await fetch(url, { headers: { 'user-agent': 'quranvoice-migration/1.0' }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(dest, buf);
    ok++;
  } catch (e) {
    fail++;
    console.error('FAIL', url, e.message);
  }
}

const concurrency = 8;
let i = 0;
async function worker() {
  while (i < attachments.length) {
    const idx = i++;
    await download(attachments[idx]);
  }
}
await Promise.all(Array.from({ length: concurrency }, worker));
console.log(JSON.stringify({ total: attachments.length, ok, skip, fail }));
