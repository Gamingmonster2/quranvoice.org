// Extract the 99 names from the custom widget code embedded in the WXR data.
// The original widget depends on inline JavaScript + iframe doc.write(), so the
// names are stored here for a fully static, crawlable replacement.
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const dataDir = path.join(root, 'data');
const posts = read('posts.json');
const pages = read('pages.json');

function read(name) {
  return JSON.parse(fs.readFileSync(path.join(dataDir, name), 'utf8'));
}
function decode(s) {
  return s.replace(/\\(.)/g, (_, ch) => {
    if (ch === "'" || ch === '"' || ch === '\\') return ch;
    if (ch === 'n') return '\n';
    return ch;
  });
}

const re = /\{\s*ar:\s*"((?:\\.|[^"\\])*)"\s*,\s*en:\s*"((?:\\.|[^"\\])*)"\s*,\s*mean:\s*"((?:\\.|[^"\\])*)"\s*\}/g;
const byArabic = new Map();
for (const item of [...posts, ...pages]) {
  if (item.status !== 'publish') continue;
  for (const m of String(item.content || '').matchAll(re)) {
    const entry = { ar: decode(m[1]), en: decode(m[2]), mean: decode(m[3]) };
    if (!byArabic.has(entry.ar)) byArabic.set(entry.ar, entry);
  }
}

const names = [...byArabic.values()];
if (names.length !== 99) throw new Error(`Expected 99 names, found ${names.length}`);
const asmaPage = pages.find(p => String(p.id) === '7412');
const data = {
  meta: {
    source: 'Embedded custom widget data in quranvoice.WordPress.2026-11-26.xml',
    widgetClass: 'asma-widget-embed',
    targetPath: asmaPage?.path || '/%d8%a3%d8%b3%d9%85%d8%a7%d8%a1-%d8%a7%d9%84%d9%84%d9%87-%d8%a7%d9%84%d8%ad%d8%b3%d9%86%d9%89/',
  },
  names,
};
const out = path.join(dataDir, 'asma.json');
fs.writeFileSync(out, JSON.stringify(data, null, 2) + '\n', 'utf8');
console.log(`Wrote ${out}: ${names.length} names, ${fs.statSync(out).size} bytes`);
