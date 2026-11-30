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
const comments = readJsonOptional('comments.json');
const quran = readJsonOptional('quran-gateway.json');
const asma = readJsonOptional('asma.json');
const imageMap = readJsonOptional('image-map.json');
const imageLookup = new Map(Object.entries(imageMap));
const imagePathLookup = new Map([...imageLookup.values()].filter(x => x?.path && x?.width && x?.height).map(x => [x.path, x]));
let asmaInstance = 0;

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
  include: ['/', '/api/*'],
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
  const oldComments = kind === 'post' ? (comments[String(item.id)] || []) : [];
  const article = `
    ${breadcrumb}
    <article class="article${isHome ? ' page-home' : ''}">
      ${strip}
      ${isHome ? '' : `<h1>${title}</h1>`}
      ${metaLine}
      <div class="prose">${contentHtml || '<p class="empty">لا يوجد محتوى.</p>'}</div>
      ${kind === 'post' ? commentsSection(oldComments) : ''}
      ${kind === 'post' ? commentForm(displayTitle, canonical) : ''}
    </article>`;
  const ld = kind === 'post' ? {
    '@context':'https://schema.org', '@type':'Article', headline:displayTitle,
    description:desc, datePublished:item.date, dateModified:modifiedDate,
    mainEntityOfPage: canonical, url: canonical,
    ...(oldComments.length ? { commentCount: oldComments.length } : {}),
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

function commentForm(title, pageUrl) {
  return `<section class="comment-form" aria-labelledby="comment-form-title">
    <div class="comment-form__intro">
      <span class="comment-form__icon" aria-hidden="true">💬</span>
      <div>
        <p class="comment-form__eyebrow">التعليقات</p>
        <h2 id="comment-form-title">شارك تعليقك</h2>
        <p>اكتب رأيك أو سؤالك عن المقال. يصل مباشرة إلى إدارة الموقع دون تسجيل، والرد يكون لاحقاً عند الحاجة.</p>
      </div>
    </div>
    <form action="/api/contact" method="post">
      <input type="hidden" name="kind" value="comment">
      <input type="hidden" name="pageTitle" value="${esc(title)}">
      <input type="hidden" name="pageUrl" value="${esc(pageUrl)}">
      <div class="form-row">
        <label>الاسم (اختياري)<input type="text" name="identity" maxlength="120" autocomplete="name"></label>
        <label>البريد أو وسيلة الرد (اختياري)<input type="text" name="email" maxlength="200" autocomplete="email"></label>
      </div>
      <label>تعليقك<textarea name="message" rows="4" maxlength="4000" required placeholder="اكتب رأيك أو مؤيدتك أو سؤالك..."></textarea></label>
      <div class="form-honey" aria-hidden="true"><label>اترك هذا فارغاً<input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
      <div class="form-actions">
        <button type="submit" class="form-submit">إرسال التعليق</button>
        <span class="form-note">لن يظهر بريدك أو وسيلة تواصلك علناً.</span>
      </div>
    </form>
  </section>`;
}

function commentsSection(comments) {
  const items = (comments || [])
    .map(comment => ({ ...comment, body: commentBody(comment.content) }))
    .filter(comment => comment.body);
  if (!items.length) return '';

  const list = items.map(comment => {
    const author = comment.author && comment.author !== 'Unknown' ? comment.author : 'زائر';
    const date = fmtDate(comment.date);
    return `<article class="comment" id="comment-${esc(comment.id)}">
      <header class="comment__head">
        <strong>${esc(author)}</strong>
        ${date ? `<time datetime="${esc(date)}">${esc(date)}</time>` : ''}
      </header>
      <div class="comment__body">${comment.body}</div>
    </article>`;
  }).join('');

  return `<section class="comments-list" aria-labelledby="comments-title">
    <div class="comments-list__head">
      <div>
        <p class="comments-list__eyebrow">أرشيف التعليقات</p>
        <h2 id="comments-title">التعليقات <span>${items.length}</span></h2>
      </div>
      <p>تعليقات الزوار السابقة على هذا المقال.</p>
    </div>
    <div class="comments-list__items">${list}</div>
  </section>`;
}

function commentBody(raw) {
  let text = String(raw || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p\s*>/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ');
  text = decodeHtmlEntities(text).replace(/\u0000/g, '').trim().slice(0, 4000);
  if (!text) return '';
  return text.split(/\n{2,}/).map(part => {
    const safe = esc(part.trim()).replace(/\n/g, '<br>');
    return safe ? `<p>${safe}</p>` : '';
  }).join('');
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
  const player = `<div class="qg-player-bar">
    <audio class="qg-player" controls preload="none" aria-label="مشغّل التلاوة"></audio>
    <span class="qg-player__label" aria-live="polite">اضغط على 🔊 عند أي آية للاستماع هنا داخل الموقع</span>
  </div>`;
  return `<section class="quran-gateway quran-gateway--surah" data-surah="${n}" data-lang="${id}">
    <header class="qg-head">
      <h2 class="sora_title">${esc(info.en)} — ${esc(info.ar)}</h2>
      <p class="qg-source">آيات مضبوطة بصيغة ثابتة · ${esc(translation.label)} · <a href="/quran/${id}/">كل السور</a></p>
    </header>
    ${player}
    <div class="qg-verses">${rows}</div>
  </section>`;
}

function audioLink(base, surah, ayah, label) {
  const file = `${String(surah).padStart(3, '0')}${String(ayah).padStart(3, '0')}.mp3`;
  const src = `${base}/${file}`;
  return ` <a class="qg-audio" href="${esc(src)}" data-src="${esc(src)}" data-label="${esc(label)}" aria-label="${esc(label)}" title="${esc(label)} — استماع داخل الموقع"><span aria-hidden="true">🔊</span><span class="sr-only">${esc(label)}</span></a>`;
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
  const id = `asma-app-${++asmaInstance}`;
  const names = asma.names || [];
  const cards = names.map((n, i) => `
        <li class="asma-item" data-asma-item data-index="${i + 1}" data-ar="${esc(n.ar)}" data-en="${esc(n.en)}" data-mean="${esc(n.mean)}">
          <span class="asma-item__num" aria-hidden="true">${i + 1}</span>
          <span class="asma-item__text">
            <span class="asma-item__ar" lang="ar" dir="rtl">${plain(n.ar)}</span>
            <span class="asma-item__en" lang="en" dir="ltr">${plain(n.en)}</span>
            <span class="asma-item__mean" lang="en" dir="ltr">${plain(n.mean)}</span>
          </span>
        </li>`).join('');
  return `<section class="asma-app" id="${id}" style="--asma-color:${esc(color)}" data-asma data-asma-view="grid" data-asma-lang="both" aria-labelledby="${id}-title">
    <header class="asma-app__head">
      <div>
        <span class="asma-app__eyebrow">تأمّل · Translate · Recite</span>
        <h2 id="${id}-title">أسماء الله الحسنى</h2>
        <p>The 99 Names of Allah — العربية والإنجليزية مع المعنى</p>
      </div>
      <div class="asma-app__badge" aria-label="عدد الأسماء"><strong>${names.length}</strong><span>اسمًا</span></div>
    </header>

    <div class="asma-toolbar" role="group" aria-label="أدوات عرض الأسماء">
      <label class="asma-control asma-control--search">
        <span>بحث سريع</span>
        <input type="search" data-asma-search placeholder="مثال: الرحمن / Merciful" autocomplete="off">
      </label>
      <div class="asma-control">
        <span>طريقة العرض</span>
        <div class="asma-segment" role="group" aria-label="طريقة العرض">
          <button type="button" data-asma-view="grid" class="is-active" aria-pressed="true">شبكة</button>
          <button type="button" data-asma-view="list" aria-pressed="false">قائمة</button>
          <button type="button" data-asma-view="large" aria-pressed="false">كبير</button>
        </div>
      </div>
      <label class="asma-control">
        <span>اللغة</span>
        <select data-asma-lang>
          <option value="both">العربية + English</option>
          <option value="ar">العربية فقط</option>
          <option value="en">English only</option>
        </select>
      </label>
      <label class="asma-control">
        <span>الخط</span>
        <select data-asma-font>
          <option value="amiri">أميري — Amiri</option>
          <option value="naskh">نسخ — Noto Naskh</option>
          <option value="scheherazade">الشرح — Scheherazade</option>
          <option value="ruqaa">رقعة — Aref Ruqaa</option>
          <option value="tajawal">طجوال — Tajawal</option>
          <option value="cairo">القاهرة — Cairo</option>
        </select>
      </label>
      <label class="asma-control asma-control--size">
        <span>الحجم <output data-asma-size-output>24</output>px</span>
        <input type="range" data-asma-size min="18" max="36" step="1" value="24">
      </label>
      <label class="asma-check">
        <input type="checkbox" data-asma-mean checked>
        <span>إظهار المعاني</span>
      </label>
      <button type="button" class="asma-reset" data-asma-reset>إعادة الضبط</button>
    </div>

    <div class="asma-status" aria-live="polite">عرض <strong data-asma-count>${names.length}</strong> من ${names.length} اسمًا</div>
    <ol class="asma-app__list" data-asma-list>${cards}</ol>
    <p class="asma-app__empty" data-asma-empty hidden>لا توجد أسماء مطابقة. جرّب كلمة أخرى.</p>
    <footer class="asma-app__foot">الأسماء الكاملة مضمّنة في الصفحة وتعمل بدون JavaScript؛ الأدوات أعلاه تُحسّن العرض فقط.</footer>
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
  // Replace whole URLs only. Prefix replacement used to turn *.jpg.webp into
  // /media/img/....webp.webp because the map contained only the *.jpg key.
  s = s.replace(/(?:https?:\/\/|\/)[\p{L}\p{N}\-._~:\/?#\[\]@!$&'()*+,;=%]+/gu, raw => imageTarget(raw) || raw);
  s = s.replace(/<img\b([^>]*)>/gi, (tag, attrs) => {
    const src = (attrs.match(/\bsrc="([^"]+)"/i) || [])[1];
    const info = src && imagePathLookup.get(src);
    const add = [];
    if (info?.width && info?.height && !/\bwidth\s*=/.test(attrs)) {
      add.push(` width="${info.width}" height="${info.height}"`);
    }
    if (!/\bloading\s*=/.test(attrs)) add.push(' loading="lazy"');
    if (!/\bdecoding\s*=/.test(attrs)) add.push(' decoding="async"');
    const clean = attrs.replace(/\s*\/\s*$/, '');
    return `<img${clean}${add.join('')}>`;
  });
  return s;
}

function imageTarget(raw) {
  const value = String(raw || '');
  const candidates = new Set([value, decodeHtmlEntities(value)]);
  for (const item of [...candidates]) {
    candidates.add(item.replace(/&/g, '&amp;'));
    candidates.add(decodeHtmlEntities(item));
    // WordPress occasionally stored a WebP copy with the original extension
    // still present: image.jpg.webp / image.png.webp. Map that to the same
    // optimized WebP as the original upload instead of leaving a double suffix.
    const stripped = item.replace(/\.(jpe?g|png|gif)\.webp$/i, '$1');
    if (stripped !== item) {
      candidates.add(stripped);
      candidates.add(stripped.replace(/&/g, '&amp;'));
    }
  }
  for (const key of candidates) {
    const info = imageLookup.get(key);
    if (info?.path) return info.path;
  }
  return null;
}

function decodeHtmlEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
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
