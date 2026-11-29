import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const dataDir = path.join(root, 'data');
const dist = path.join(root, 'dist');
const template = fs.readFileSync(path.join(root, 'src', 'template.html'), 'utf8');

const meta = readJson('meta.json');
const posts = readJson('posts.json').filter(p => p.status === 'publish' && p.postType === 'post');
const pages = readJson('pages.json').filter(p => p.status === 'publish' && p.postType === 'page');
const redirects = readJson('redirects.json');
const categories = readJson('categories.json');
const enhancements = readJsonOptional('enhancements.json');

posts.sort((a,b) => (b.date || '').localeCompare(a.date || ''));

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

copyDir(path.join(root, 'assets'), path.join(dist, 'assets'));
copyDir(path.join(root, 'public'), dist);

// Query redirect map for Cloudflare Function
const byId = {};
const byPageId = {};
for (const r of redirects) {
  if (r.type !== 'query') continue;
  const m = r.from.match(/^\/?\?p=(.+)$/);
  if (m) byId[m[1]] = r.to;
  const m2 = r.from.match(/^\/?\?page_id=(.+)$/);
  if (m2) byPageId[m2[1]] = r.to;
}
const redirectMapJs = `export const redirectMap = ${JSON.stringify({ byId, byPageId })};\n`;
fs.mkdirSync(path.join(root, 'functions', '_lib'), { recursive: true });
fs.writeFileSync(path.join(root, 'functions', '_lib', 'redirect-map.js'), redirectMapJs, 'utf8');

// Static path redirects (_redirects) - only path type, no query strings
const pathRedirects = redirects.filter(r => r.type === 'path' && r.from !== r.to);
const redirectsLines = ['# Generated path redirects', ...pathRedirects.map(r => `${r.from} ${r.to} ${r.status}`)];
fs.writeFileSync(path.join(dist, '_redirects'), redirectsLines.join('\n') + '\n', 'utf8');

// Invoke Pages Functions only on the site root. Cloudflare generates the same rule
// from functions/index.js, but writing it explicitly protects the shared Workers
// quota (100,000 requests/day on Free) if another function is added later.
// Articles, images, CSS, audio and every other static asset stay free/unlimited.
fs.writeFileSync(path.join(dist, '_routes.json'), JSON.stringify({
  version: 1,
  include: ['/'],
  exclude: []
}, null, 2) + '\n', 'utf8');

// robots & sitemap helpers
const siteUrl = (meta.site.base_site_url || 'https://quranvoice.org').replace(/\/$/, '');
const siteName = meta.site.title || 'Quran Voice';

const allPages = [];
for (const p of pages) generateContentPage(p, 'page');
for (const p of posts) generateContentPage(p, 'post');
generateBlogIndex();
generateCategoryPages();
generate404();
generateRobots();
generateSitemap();

console.log(`Built ${allPages.length} URLs, posts=${posts.length}, pages=${pages.length}`);

function generateContentPage(item, kind) {
  const enh = kind === 'post' ? (enhancements[String(item.id)] || null) : null;
  const displayTitle = enh?.title || item.title || siteName;
  const title = esc(displayTitle);
  const desc = enh?.description || makeDesc(item);
  const canonical = siteUrl + item.path;
  const ogType = kind === 'post' ? 'article' : 'website';
  const contentHtml = cleanContent(enh?.content || item.content || '');
  const dateStr = fmtDate(item.date);
  const modifiedDate = enh?.dateModified || item.modified || item.date;
  const cats = (item.categories || []).map(c => `<a href="/category/${catSlug(c)}/">${esc(c.name)}</a>`).join('، ');
  const isHome = kind === 'page' && item.path === '/';
  const breadcrumb = kind === 'post'
    ? `<nav class="breadcrumbs"><a href="/">الرئيسية</a> / <a href="/blog/">المدونة</a> / <span>${esc(displayTitle)}</span></nav>`
    : isHome ? '' : `<nav class="breadcrumbs"><a href="/">الرئيسية</a> / <span>${esc(displayTitle)}</span></nav>`;
  const metaLine = kind === 'post'
    ? `<div class="meta">${enh ? '' : `<span>📅 ${dateStr}</span>`}${cats ? `<span>🏷️ ${cats}</span>` : ''}</div>`
    : '';
  const strip = enh ? articleStrip(enh, dateStr) : '';
  const article = `
    ${breadcrumb}
    <article class="article${isHome ? ' page-home' : ''}">
      ${strip}
      ${isHome ? '' : `<h1>${title}</h1>`}
      ${metaLine}
      <div class="prose">${contentHtml || '<p class="empty">لا يوجد محتوى.</p>'}</div>
    </article>`;
  const ld = kind === 'post' ? {
    '@context':'https://schema.org', '@type':'Article', headline:displayTitle,
    description:desc, datePublished:item.date, dateModified:modifiedDate,
    mainEntityOfPage: canonical, url: canonical,
    publisher:{'@type':'Organization', name:siteName}, author:{'@type':'Organization', name:siteName}
  } : {
    '@context':'https://schema.org', '@type':'WebPage', name:displayTitle, url: canonical,
    datePublished:item.date, dateModified:modifiedDate,
    isPartOf:{'@type':'WebSite', name:siteName, url:siteUrl}
  };
  const html = render({ title: `${title} | ${siteName}`, description: desc, canonical, ogType, content: article, jsonLd: ld });
  writePage(item.path, html);
  allPages.push({ loc: canonical, lastmod: (modifiedDate || '').slice(0,10) });
}

function articleStrip(enh, publishedDate) {
  return `<div class="article-strip" aria-label="معلومات المقالة">
      <span class="article-strip__brand">📖 قرآن فويس</span>
      <span class="article-strip__sep" aria-hidden="true">•</span>
      <span>⏱️ مدة القراءة ${esc(enh.readingMinutes || 1)} دقيقة</span>
      <span class="article-strip__sep" aria-hidden="true">•</span>
      <span>نُشرت في ${esc(publishedDate)}</span>
      <span class="article-strip__updated">تم التحديث ${esc(fmtDate(enh.dateModified))}</span>
    </div>`;
}

function generateBlogIndex() {
  const perPage = 24;
  const total = Math.max(1, Math.ceil(posts.length / perPage));
  for (let i = 1; i <= total; i++) {
    const slice = posts.slice((i-1)*perPage, i*perPage);
    const cards = slice.map(card).join('\n');
    const pagination = paginate(i, total, p => p === 1 ? '/blog/' : `/blog/page/${p}/`);
    const content = `
      <section class="hero"><h1>المدونة</h1><p>أرشيف المقالات والتلاوات والمحتوى القرآني (${posts.length} مادة).</p></section>
      <section class="grid">${cards || '<div class="empty">لا توجد مقالات.</div>'}</section>
      ${pagination}`;
    const pth = i === 1 ? '/blog/' : `/blog/page/${i}/`;
    const canonical = siteUrl + pth;
    const html = render({ title: i===1 ? `المدونة | ${siteName}` : `المدونة - صفحة ${i} | ${siteName}`, description: `أرشيف مقالات ${siteName} - صفحة ${i}`, canonical, ogType: 'website', content, jsonLd: {'@context':'https://schema.org','@type':'CollectionPage',name:'المدونة',url:canonical} });
    writePage(pth, html);
    allPages.push({ loc: canonical, lastmod: posts[0]?.modified?.slice(0,10) || '' });
  }
}

function generateCategoryPages() {
  const byCat = new Map();
  for (const p of posts) {
    for (const c of (p.categories || [])) {
      const key = catKey(c);
      if (!byCat.has(key)) byCat.set(key, { cat: c, posts: [] });
      byCat.get(key).posts.push(p);
    }
  }
  for (const { cat, posts: cps } of byCat.values()) {
    const slug = catSlug(cat);
    const pth = `/category/${slug}/`;
    const cards = cps.map(card).join('\n');
    const content = `
      <nav class="breadcrumbs"><a href="/">الرئيسية</a> / <span>${esc(cat.name)}</span></nav>
      <section class="hero"><h1>${esc(cat.name)}</h1><p>${cps.length} مادة في هذا التصنيف.</p></section>
      <section class="grid">${cards}</section>`;
    const canonical = siteUrl + pth;
    const html = render({ title: `${esc(cat.name)} | ${siteName}`, description: `مواد تصنيف ${cat.name} على ${siteName}`, canonical, ogType: 'website', content, jsonLd: {'@context':'https://schema.org','@type':'CollectionPage',name:cat.name,url:canonical} });
    writePage(pth, html);
    allPages.push({ loc: canonical, lastmod: cps[0]?.modified?.slice(0,10) || '' });
  }
}
function catKey(c){ return (c.nicename || c.name || '').toLowerCase(); }
function catSlug(c){
  const raw = decodeURIComponentSafe(c.nicename || '') || c.name || 'category';
  return raw.replace(/[^\p{L}\p{N}\-]+/gu,'-').replace(/-+/g,'-').replace(/^-|-$/g,'') || 'category';
}
function decodeURIComponentSafe(s){ try { return decodeURIComponent(String(s).replace(/\+/g,'%2B')); } catch { return String(s); } }

function generate404() {
  const content = `<section class="article"><h1>الصفحة غير موجودة</h1><p>عذراً، الصفحة المطلوبة غير موجودة. يمكنك العودة إلى <a href="/">الرئيسية</a> أو تصفح <a href="/blog/">المدونة</a>.</p></section>`;
  const html = render({ title: `404 | ${siteName}`, description: 'الصفحة غير موجودة', canonical: siteUrl + '/404/', ogType: 'website', content, jsonLd: {'@context':'https://schema.org','@type':'WebPage',name:'404'} });
  fs.writeFileSync(path.join(dist, '404.html'), html, 'utf8');
}

function generateRobots() {
  fs.writeFileSync(path.join(dist, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${siteUrl}/sitemap.xml\n`, 'utf8');
}

function generateSitemap() {
  const urls = allPages.map(p => `  <url><loc>${esc(p.loc)}</loc>${p.lastmod?`<lastmod>${p.lastmod}</lastmod>`:''}</url>`).join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  fs.writeFileSync(path.join(dist, 'sitemap.xml'), xml, 'utf8');
}

function card(p) {
  const enh = enhancements[String(p.id)] || null;
  const cardTitle = enh?.title || p.title;
  const desc = enh?.description || makeDesc(p);
  return `<article class="card"><h3><a href="${p.path}">${esc(cardTitle)}</a></h3><div class="meta"><span>${fmtDate(p.date)}</span></div><p>${esc(desc)}</p></article>`;
}

function paginate(current, total, href) {
  if (total <= 1) return '';
  let out = '<nav class="pagination" aria-label="ترقيم الصفحات">';
  for (let i=1;i<=total;i++) {
    if (i===current) out += `<span class="current">${i}</span>`;
    else out += `<a href="${href(i)}">${i}</a>`;
  }
  out += '</nav>';
  return out;
}

function render({ title, description, canonical, ogType, content, jsonLd }) {
  return template
    .replaceAll('{{TITLE}}', esc(title))
    .replaceAll('{{DESCRIPTION}}', esc(description))
    .replaceAll('{{CANONICAL}}', esc(canonical))
    .replaceAll('{{OG_TYPE}}', esc(ogType))
    .replaceAll('{{SITE_NAME}}', esc(siteName))
    .replaceAll('{{OG_IMAGE}}', '')
    .replaceAll('{{TW_IMAGE}}', '')
    .replaceAll('{{EXTRA_HEAD}}', '')
    .replaceAll('{{JSON_LD}}', JSON.stringify(jsonLd).replace(/</g,'\\u003c'))
    .replaceAll('{{CONTENT}}', content)
    .replaceAll('{{YEAR}}', String(new Date().getFullYear()));
}

function cleanContent(html) {
  let s = String(html || '');
  // Editor-only comments and embedded widget CSS/JS must not leak into the
  // static theme or override the global Kadence-style design tokens.
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  s = s.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  // remove blogger clear divs
  s = s.replace(/<div[^>]*style="[^"]*clear:\s*both;?[^"]*"[^>]*>\s*(?:&nbsp;|\s|<a[^>]*>\s*<\/a>)*<\/div>/gi, '');
  // convert absolute site links to relative
  s = s.replace(/https?:\/\/(?:www\.)?quranvoice\.org/gi, '');
  // remove empty anchors
  s = s.replace(/<a[^>]*>\s*<\/a>/gi, '');
  return s.trim();
}

function makeDesc(item) {
  const src = stripHtml(item.excerpt || item.content || '').replace(/\s+/g,' ').trim();
  return src.slice(0, 160);
}
function stripHtml(s) { return String(s||'').replace(/<[^>]+>/g,' ').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&#39;/g,"'").replace(/&quot;/g,'"'); }
function esc(s) { return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
function fmtDate(d) { if(!d) return ''; const m = String(d).match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[1]}-${m[2]}-${m[3]}` : String(d).slice(0,10); }
function slugify(s) { return String(s||'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'-').replace(/^-|-$/g,''); }

function writePage(pth, html) {
  const dir = path.join(dist, pth.replace(/^\/+|\/+$/g,''));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), html, 'utf8');
}
function copyDir(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) copyDir(s,d); else fs.copyFileSync(s,d);
  }
}
function readJson(name) { return JSON.parse(fs.readFileSync(path.join(dataDir, name), 'utf8')); }
function readJsonOptional(name) {
  const file = path.join(dataDir, name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}
