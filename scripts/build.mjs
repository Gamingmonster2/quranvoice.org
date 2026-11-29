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
const quran = readJsonOptional('quran-gateway.json');
const asma = readJsonOptional('asma.json');
const imageMap = readJsonOptional('image-map.json');
const imageLookup = new Map(Object.entries(imageMap));
const imagePathLookup = new Map([...imageLookup.values()].filter(x => x?.path && x?.width && x?.height).map(x => [x.path, x]));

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
generateQuranPages();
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

function generateQuranPages() {
  if (!quran.surahs) return;
  const langs = [1, 2, 3].filter(id => quran.translations?.[String(id)]);

  const langNav = langs.map(id => `<a class="qg-lang" href="/quran/${id}/">${esc(quran.translations[String(id)].label)}</a>`).join('');
  const lists = langs.map(id => `
    <section class="qg-index-section" id="lang-${id}">
      <h2>${esc(quran.translations[String(id)].label)}</h2>
      ${renderSurahList(id)}
    </section>`).join('');
  const indexContent = `
    <section class="hero"><h1>القرآن الكريم</h1><p>اقرأ السور آيةً بآية مع الترجمة، واستمع إلى التلاوة عبر روابط مباشرة.</p></section>
    <nav class="qg-lang-nav" aria-label="الترجمات">${langNav}</nav>
    ${lists}`;
  const indexPath = '/quran/';
  const indexHtml = render({
    title: `القرآن الكريم | ${siteName}`, description: 'القرآن الكريم آية بآية مع الترجمات والتلاوة',
    canonical: siteUrl + indexPath, ogType: 'website', content: indexContent,
    jsonLd: { '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'القرآن الكريم', url: siteUrl + indexPath }
  });
  writePage(indexPath, indexHtml);
  allPages.push({ loc: siteUrl + indexPath, lastmod: '' });

  // Language landing pages give stable URLs without query strings, so every
  // surah stays a static file and never invokes a Pages Function.
  for (const id of langs) {
    const langPath = `/quran/${id}/`;
    const langHtml = render({
      title: `${quran.translations[String(id)].label} | ${siteName}`,
      description: `القرآن الكريم مع ترجمة ${quran.translations[String(id)].label}`,
      canonical: siteUrl + langPath, ogType: 'website',
      content: `<section class="hero"><h1>${esc(quran.translations[String(id)].label)}</h1><p>اختر السورة لعرض الآيات مع الترجمة.</p></section>${renderSurahList(id)}`,
      jsonLd: { '@context': 'https://schema.org', '@type': 'CollectionPage', name: quran.translations[String(id)].label, url: siteUrl + langPath }
    });
    writePage(langPath, langHtml);
    allPages.push({ loc: siteUrl + langPath, lastmod: '' });
  }

  for (const id of langs) {
    for (const info of quran.surahs) {
      const pth = `/quran/${id}/${info.n}/`;
      const label = quran.translations[String(id)].label;
      const title = `${info.ar} — ${info.en} (${label})`;
      const content = `
        <nav class="breadcrumbs"><a href="/">الرئيسية</a> / <a href="/quran/">القرآن الكريم</a> / <a href="/quran/${id}/">${esc(label)}</a> / <span>${esc(info.ar)}</span></nav>
        <article class="article quran-page">
          ${renderSurah(info.n, id)}
        </article>`;
      const html = render({
        title: `${title} | ${siteName}`,
        description: `سورة ${info.ar} مكتوبة آية بآية مع ترجمة ${label}`,
        canonical: siteUrl + pth, ogType: 'article', content,
        jsonLd: {
          '@context': 'https://schema.org', '@type': 'WebPage', name: title, url: siteUrl + pth,
          isPartOf: { '@type': 'WebSite', name: siteName, url: siteUrl }
        }
      });
      writePage(pth, html);
      allPages.push({ loc: siteUrl + pth, lastmod: '' });
    }
  }
}

function renderSurahList(langId) {
  if (!quran.surahs) return '<p class="empty">بيانات القرآن غير متاحة.</p>';
  const id = quran.translations?.[String(langId)] ? langId : 1;
  const items = quran.surahs.map(s => `
    <li><a href="/quran/${id}/${s.n}/"><span class="qg-num">${s.n}</span><span class="qg-en">${esc(s.en)}</span><span class="qg-ar" lang="ar">${esc(s.ar)}</span></a></li>`).join('');
  return `<section class="quran-gateway quran-gateway--index" data-lang="${id}">
    <h2 class="sora_title">The Noble Qur'an — القرآن الكريم</h2>
    <ol class="qg-sorah-list">${items}</ol>
  </section>`;
}

function renderSurah(surahNo, langId) {
  if (!quran.surahs) return '<p class="empty">بيانات القرآن غير متاحة.</p>';
  const n = Number(surahNo);
  const info = quran.surahs[n - 1];
  if (!info) return `<p class="empty">السورة رقم ${esc(n)} غير موجودة.</p>`;
  const id = quran.translations?.[String(langId)] ? Number(langId) : 1;
  const translation = quran.translations[String(id)];
  const arVerses = quran.arabic[n - 1] || [];
  const trVerses = translation.verses[n - 1] || [];
  const arAudio = quran.meta?.audio?.arabic || '';
  const enAudio = id === 1 ? (quran.meta?.audio?.english || '') : '';
  const langCode = id === 1 ? 'en' : id === 2 ? 'fr' : 'de';
  const rows = arVerses.map((aya, i) => {
    const a = i + 1;
    const arLink = arAudio ? audioLink(arAudio, n, a, 'الاستماع بالعربية') : '';
    const trLink = enAudio ? audioLink(enAudio, n, a, 'Listen (English)') : '';
    return `<div class="quran_gateway_by_sora" id="ayah-${n}-${a}">
      <div class="aya_ar_by_sora" lang="ar" dir="rtl">${plain(aya)} <span class="sora_name_by_sora">${esc(info.ar)} [${a}]</span>${arLink}</div>
      <div class="aya_en_by_sora" lang="${langCode}" dir="ltr">${plain(trVerses[i] || '')} <span class="sora_name_by_sora">${esc(info.en)} [${a}]</span>${trLink}</div>
    </div>`;
  }).join('');
  return `<section class="quran-gateway quran-gateway--surah" data-surah="${n}" data-lang="${id}">
    <header class="qg-head">
      <h2 class="sora_title">${esc(info.en)} — ${esc(info.ar)}</h2>
      <p class="qg-source">آيات مضبوطة بصيغة ثابتة · ${esc(translation.label)} · <a href="/quran/${id}/">كل السور</a></p>
    </header>
    <div class="qg-verses">${rows}</div>
  </section>`;
}

function audioLink(base, surah, ayah, label) {
  const file = `${String(surah).padStart(3, '0')}${String(ayah).padStart(3, '0')}.mp3`;
  return ` <a class="qg-audio" href="${esc(`${base}/${file}`)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(label)}">🔊</a>`;
}

function plain(s) {
  return esc(String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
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
  s = renderEmbeddedWidgets(s);
  // remove blogger clear divs
  s = s.replace(/<div[^>]*style="[^"]*clear:\s*both;?[^"]*"[^>]*>\s*(?:&nbsp;|\s|<a[^>]*>\s*<\/a>)*<\/div>/gi, '');
  // convert absolute site links to relative
  s = s.replace(/https?:\/\/(?:www\.)?quranvoice\.org/gi, '');
  // remove empty anchors
  s = s.replace(/<a[^>]*>\s*<\/a>/gi, '');
  return s.trim();
}

function renderEmbeddedWidgets(html) {
  let s = String(html || '');
  s = replaceAsmaWidgets(s);
  s = renderQuranShortcodes(s);
  s = rewriteImages(s);
  return s;
}

function replaceAsmaWidgets(html) {
  if (!asma.names) return html;
  let shown = 0;
  return html.replace(/<a\b[^>]*class="[^"]*asma-widget-embed[^"]*"[^>]*>[\s\S]*?<\/a>\s*/gi, () => {
    shown += 1;
    if (shown > 1) return renderAsmaLink();
    const color = (html.match(/data-color="(#[0-9a-f]{6})"/i) || [])[1] || '#40645c';
    return renderAsmaWidget(color);
  });
}

function renderAsmaWidget(color) {
  const cards = asma.names.map((n, i) => `
    <li class="asma-card">
      <span class="asma-card__num">${i + 1}</span>
      <span class="asma-card__ar" lang="ar">${plain(n.ar)}</span>
      <span class="asma-card__en">${plain(n.en)}</span>
      <span class="asma-card__mean">${plain(n.mean)}</span>
    </li>`).join('');
  return `<section class="asma-widget" style="--asma-color:${esc(color)}">
    <header class="asma-widget__head"><h2>أسماء الله الحسنى</h2><p>The 99 Names of Allah</p></header>
    <ol class="asma-widget__list">${cards}</ol>
  </section>`;
}

function renderAsmaLink() {
  const href = asma.meta?.targetPath || '/%d8%a3%d8%b3%d9%85%d8%a7%d8%a1-%d8%a7%d9%84%d9%84%d9%87-%d8%a7%d9%84%d8%ad%d8%b3%d9%86%d9%89/';
  return `<aside class="asma-widget asma-widget--link">
    <h2>أسماء الله الحسنى</h2>
    <p>الأسماء التسعة والتسعون مع المعنى بالإنجليزية، مضمّنة في صفحة مستقلة سريعة.</p>
    <a class="kb-button" href="${esc(href)}">عرض الأسماء</a>
  </aside>`;
}

function renderQuranShortcodes(html) {
  let s = html;
  s = s.replace(/get_sorah\[(\d+)\s*,\s*(\d+)\]/gi, (_, n, lang) => renderSurah(n, lang));
  s = s.replace(/get_sorah\[(\d+)\]/gi, (_, n) => renderSurah(n, 1));
  s = s.replace(/get_all_sorah\[(\d+)\]/gi, (_, lang) => renderSurahList(lang));
  return s;
}

function rewriteImages(html) {
  let s = String(html || '');
  const entries = [...imageLookup.entries()].sort((a, b) => b[0].length - a[0].length);
  for (const [url, info] of entries) {
    if (!info?.path) continue;
    const altUrl = url.replace(/&/g, '&amp;');
    for (const key of new Set([url, altUrl])) {
      s = s.split(key).join(info.path);
    }
  }
  s = s.replace(/<img\b([^>]*)>/gi, (tag, attrs) => {
    if (/\bloading\s*=/.test(attrs)) return tag;
    const src = (attrs.match(/\bsrc="([^"]+)"/i) || [])[1];
    const info = src && imagePathLookup.get(src);
    const dims = info?.width && info?.height ? ` width="${info.width}" height="${info.height}"` : '';
    const clean = attrs.replace(/\s*\/\s*$/, '');
    return `<img${clean}${dims} loading="lazy" decoding="async">`;
  });
  return s;
}

function makeDesc(item) {
  let src = String(item.excerpt || item.content || '');
  src = src.replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/get_sorah\s*\[[^\]]*\]/gi, ' ')
    .replace(/get_all_sorah\s*\[[^\]]*\]/gi, ' ')
    .replace(/أسماء الله الحسنى Widget Loading[\s\S]*/i, ' ')
    .replace(/!function\s*\(d[\s\S]*/i, ' ')
    .replace(/@import\s+url[\s\S]*/i, ' ');
  src = stripHtml(src).replace(/\s+/g,' ').trim();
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
