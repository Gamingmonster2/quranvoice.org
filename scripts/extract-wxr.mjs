import fs from 'node:fs';
import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';

const src = process.argv[2] || 'C:\\quranvoice\\quranvoice.WordPress.2026-11-26.xml';
const outDir = path.resolve('data');
fs.mkdirSync(outDir, { recursive: true });

const xml = fs.readFileSync(src, 'utf8');
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  cdataPropName: '__cdata',
  preserveOrder: false,
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
  removeNSPrefix: false,
});
const doc = parser.parse(xml);
const channel = doc?.rss?.channel;
if (!channel) throw new Error('Invalid WXR: missing rss.channel');

const items = asArray(channel.item);
const site = {
  title: textOf(channel.title),
  link: textOf(channel.link),
  description: textOf(channel.description),
  base_site_url: textOf(channel['wp:base_site_url']),
  base_blog_url: textOf(channel['wp:base_blog_url']),
};

function asArray(v) { return v == null ? [] : Array.isArray(v) ? v : [v]; }
function textOf(v) {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (typeof v === 'object') {
    if ('__cdata' in v) return asArray(v.__cdata).map(textOf).join('');
    if ('#text' in v) return textOf(v['#text']);
  }
  return '';
}
function decodeEntities(s) {
  return s.replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16)));
}
function cleanSlug(raw) {
  let s = decodeURIComponentSafe(raw || '');
  s = s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, '');
  s = s.replace(/[^\p{L}\p{N}\-]+/gu, '-');
  s = s.replace(/-+/g, '-').replace(/^-|-$/g, '');
  return s || 'post';
}
function decodeURIComponentSafe(s) {
  try { return decodeURIComponent(String(s).replace(/\+/g, '%2B')); } catch { return String(s); }
}
function urlPath(u) {
  try { const x = new URL(u); return x.pathname + (x.search||''); } catch { return u || ''; }
}
function normalizePath(p) {
  if (!p) return '/';
  let s = p.replace(/\/+/g, '/');
  if (!s.startsWith('/')) s = '/' + s;
  if (!s.includes('.') && !s.endsWith('/')) s += '/';
  return s;
}
// Cloudflare decodes percent-encoded paths before matching _redirects. A rule
// from an encoded path to the same decoded path creates an endless 301 loop.
function samePath(a, b) {
  return decodeURIComponentSafe(a).toLowerCase() === decodeURIComponentSafe(b).toLowerCase();
}

const categories = [];
const tags = [];
const posts = [];
const pages = [];
const attachments = [];
const redirects = [];

for (const it of items) {
  const postType = textOf(it['wp:post_type']).trim();
  const status = textOf(it['wp:status']).trim();
  const id = textOf(it['wp:post_id']).trim();
  const title = decodeEntities(textOf(it.title)).trim();
  const slugRaw = textOf(it['wp:post_name']).trim();
  const link = textOf(it.link).trim();
  const date = textOf(it['wp:post_date']).trim();
  const modified = textOf(it['wp:post_modified']).trim() || date;
  const content = textOf(it['content:encoded']);
  const excerpt = textOf(it['excerpt:encoded']);
  const creator = textOf(it['dc:creator']).trim();
  const parent = textOf(it['wp:post_parent']).trim();

  const cats = [];
  const postTags = [];
  for (const c of asArray(it.category)) {
    const domain = c?.['@_domain'] || '';
    const nicename = c?.['@_nicename'] || '';
    const name = decodeEntities(textOf(c)).trim();
    if (domain === 'category') cats.push({ nicename, name });
    else if (domain === 'post_tag') postTags.push({ nicename, name });
  }

  if (postType === 'attachment') {
    attachments.push({
      id, title, slug: slugRaw, link, status, parent,
      url: textOf(it['wp:attachment_url']).trim(),
      mime: textOf(it['wp:post_mime_type']).trim(),
    });
    continue;
  }

  if (!['post', 'page'].includes(postType)) continue;
  if (!['publish', 'draft'].includes(status)) continue;

  const oldPath = normalizePath(urlPath(link));
  const clean = cleanSlug(slugRaw || title || id);
  // WordPress exposes the static front page at "/" even though its slug is "home".
  // Keep that original root URL instead of inventing a "/home/" destination.
  const isFrontPage = postType === 'page' && oldPath === '/';
  // Preserve flat root-level URLs to minimize redirects; handle collisions later.
  const newPath = isFrontPage ? '/' : `/${clean}/`;
  const entry = {
    id, postType, status, title,
    slug: clean,
    oldSlug: slugRaw,
    oldPath,
    link,
    path: newPath,
    date, modified,
    creator,
    excerpt: excerpt.trim(),
    content: content,
    categories: cats,
    tags: postTags,
    parent,
  };

  // redirects for old id-based URLs
  if (status === 'publish') {
    if (postType === 'post') redirects.push({ from: `/?p=${id}`, to: newPath, status: 301, type: 'query' });
    if (postType === 'page') redirects.push({ from: `/?page_id=${id}`, to: newPath, status: 301, type: 'query' });
    if (oldPath !== newPath && !samePath(oldPath, newPath)) redirects.push({ from: oldPath, to: newPath, status: 301, type: 'path' });
    // also redirect encoded old slug form as-is
    const rawPath = normalizePath('/' + slugRaw.replace(/^\/+|\/+$/g,'') + '/');
    if (rawPath !== oldPath && rawPath !== newPath && !samePath(rawPath, newPath)) redirects.push({ from: rawPath, to: newPath, status: 301, type: 'path' });
  }

  if (postType === 'post') posts.push(entry);
  if (postType === 'page') pages.push(entry);
}

const publishedPosts = posts.filter(p => p.status === 'publish');
const publishedPages = pages.filter(p => p.status === 'publish');

// de-duplicate redirects
const seen = new Set();
const uniqRedirects = [];
for (const r of redirects) {
  const k = r.type + '|' + r.from + '|' + r.to;
  if (seen.has(k) || r.from === r.to) continue;
  seen.add(k);
  uniqRedirects.push(r);
}

const meta = {
  generatedAt: new Date().toISOString(),
  source: path.basename(src),
  site,
  counts: {
    totalItems: items.length,
    posts: posts.length,
    postsPublished: publishedPosts.length,
    pages: pages.length,
    pagesPublished: publishedPages.length,
    attachments: attachments.length,
    redirects: uniqRedirects.length,
  },
};

fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
fs.writeFileSync(path.join(outDir, 'posts.json'), JSON.stringify(posts, null, 2), 'utf8');
fs.writeFileSync(path.join(outDir, 'pages.json'), JSON.stringify(pages, null, 2), 'utf8');
fs.writeFileSync(path.join(outDir, 'attachments.json'), JSON.stringify(attachments, null, 2), 'utf8');
fs.writeFileSync(path.join(outDir, 'redirects.json'), JSON.stringify(uniqRedirects, null, 2), 'utf8');

const catMap = new Map();
for (const p of publishedPosts) for (const c of p.categories) {
  const k = c.nicename || c.name;
  if (!catMap.has(k)) catMap.set(k, { ...c, count: 0 });
  catMap.get(k).count++;
}
fs.writeFileSync(path.join(outDir, 'categories.json'), JSON.stringify([...catMap.values()].sort((a,b)=>b.count-a.count), null, 2), 'utf8');

console.log(JSON.stringify(meta.counts, null, 2));
