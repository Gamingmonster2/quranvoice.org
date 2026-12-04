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
const reciters = Array.isArray(readJsonOptional('reciters.json')) ? readJsonOptional('reciters.json') : [];
const tvquranCache = readJsonOptional('tvquran.json') || {};
const youtubeMeta = readJsonOptional('youtube-meta.json') || {};
const attachments = readJsonOptional('attachments.json');
const attachmentsByParent = new Map();
if (Array.isArray(attachments)) {
  for (const attachment of attachments) {
    if (!attachment?.parent) continue;
    const key = String(attachment.parent);
    if (!attachmentsByParent.has(key)) attachmentsByParent.set(key, []);
    attachmentsByParent.get(key).push(attachment);
  }
}
let asmaInstance = 0;

posts.sort((a,b) => (b.date || '').localeCompare(a.date || ''));

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

copyDir(path.join(root, 'assets'), path.join(dist, 'assets'));
copyDir(path.join(root, 'public'), dist);

// Query/path redirect map for Cloudflare Functions
const byId = {};
const byPageId = {};
const byPath = {};
for (const r of redirects) {
  if (r.type === 'query') {
    const m = r.from.match(/^\/?\?p=(.+)$/);
    if (m) byId[m[1]] = r.to;
    const m2 = r.from.match(/^\/?\?page_id=(.+)$/);
    if (m2) byPageId[m2[1]] = r.to;
  }
  if (r.type === 'path' && r.from !== r.to) {
    try { byPath[decodeURI(r.from)] = r.to; } catch {}
  }
}
const redirectMapJs = `export const redirectMap = ${JSON.stringify({ byId, byPageId, path: byPath })};\n`;
fs.mkdirSync(path.join(root, 'functions', '_lib'), { recursive: true });
fs.writeFileSync(path.join(root, 'functions', '_lib', 'redirect-map.js'), redirectMapJs, 'utf8');

// Static path redirects (_redirects) - only path type, no query strings
const pathRedirects = redirects.filter(r => r.type === 'path' && r.from !== r.to);
const redirectsLines = ['# Generated path redirects'];
const seenRedirectFrom = new Set();
for (const r of pathRedirects) {
  for (const from of redirectSourceVariants(r.from)) {
    if (seenRedirectFrom.has(from)) continue;
    seenRedirectFrom.add(from);
    redirectsLines.push(`${from} ${r.to} ${r.status}`);
  }
}
fs.writeFileSync(path.join(dist, '_redirects'), redirectsLines.join('\n') + '\n', 'utf8');

// Cloudflare Pages matches _redirects literally, so legacy paths that use
// lowercase percent escapes (%d8%aa...) do not match the uppercased rule form
// used by Pages' router. Send those specific requests through a middleware
// function; all other static pages/assets remain outside Functions and keep
// their unlimited static request handling.
const legacyArchivePrefixes = ['/tag/*', '/author/*', '/page/*', '/المدونه/page/*'];
const legacyArchivePatterns = legacyArchivePrefixes.flatMap(pattern => {
  const encoded = encodeURI(pattern).replace(/%[0-9A-F]{2}/g, m => m.toLowerCase());
  return [...new Set([
    pattern,
    encoded,
    encoded.replace(/%[0-9a-f]{2}/g, m => m.toUpperCase()),
  ])];
});
const legacyRoutePatterns = [...new Set([
  ...pathRedirects
    .filter(r => /%[0-9a-fA-F]{2}/.test(r.from))
    .map(r => redirectRoutePattern(r.from)),
  ...legacyArchivePatterns,
])];
fs.writeFileSync(path.join(dist, '_routes.json'), JSON.stringify({
  version: 1,
  include: ['/', '/api/*', ...legacyRoutePatterns],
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

function redirectRoutePattern(from, max = 90) {
  if (from.length <= max) return from;
  let cut = max;
  while (cut > 1 && (from[cut - 1] === '%' || (from[cut - 2] === '%' && /[0-9a-fA-F]/.test(from[cut - 1])))) cut--;
  return from.slice(0, cut) + '*';
}

function redirectSourceVariants(from) {
  const out = new Set([from]);
  if (/%[0-9a-fA-F]{2}/.test(from)) {
    out.add(from.replace(/%[0-9a-fA-F]{2}/g, m => m.toUpperCase()));
    out.add(from.replace(/%[0-9a-fA-F]{2}/g, m => m.toLowerCase()));
  }
  try {
    const decoded = decodeURI(from);
    if (decoded && decoded !== from) out.add(decoded);
  } catch {}
  return [...out];
}

function generateContentPage(item, kind) {
  const enh = kind === 'post' ? (enhancements[String(item.id)] || null) : null;
  const isBuilder = kind === 'page' && (String(item.id) === '7416' || item.path === '/أسماء-الله-الحسنى-api/');
  const isReciterHub = kind === 'page' && (String(item.id) === '7342' || item.path === '/الأصوات-القرآنية/');
  const displayTitle = isBuilder ? 'منشئ ودجت أسماء الله الحسنى' : (enh?.title || item.title || siteName);
  const title = esc(displayTitle);
  const desc = isBuilder
    ? 'أنشئ ودجت أسماء الله الحسنى وخصص اللون والخط وطريقة العرض، مع معاينة حية وكود تضمين جاهز.'
    : (enh?.description || makeDesc(item));
  const canonical = siteUrl + item.path;
  const ogType = kind === 'post' ? 'article' : 'website';
  const contentHtml = isBuilder ? renderAsmaBuilder() : isReciterHub ? renderReciterHub() : cleanContent(enh?.content || item.content || '', { title: displayTitle });
  const dateStr = fmtDate(item.date);
  const modifiedDate = enh?.dateModified || item.modified || item.date;
  const cats = (item.categories || []).map(c => `<a href="/category/${catSlug(c)}/">${esc(c.name)}</a>`).join('، ');
  const isHome = kind === 'page' && item.path === '/';
  const hideTitle = isBuilder || isReciterHub;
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
    <article class="article${isHome ? ' page-home' : ''}${isBuilder ? ' page-builder' : ''}${isReciterHub ? ' page-reciter-hub' : ''}">
      ${strip}
      ${isHome || hideTitle ? '' : `<h1>${title}</h1>`}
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
  const enAudio = id === 1 ? (quran.meta?.audio?.english || '') : '';
  const langCode = id === 1 ? 'en' : id === 2 ? 'fr' : 'de';
  const rows = arVerses.map((aya, i) => {
    const a = i + 1;
    const arLink = arabicAudioLink(n, a);
    const trLink = enAudio ? audioLink(enAudio, n, a, 'Listen (English)') : '';
    return `<div class="quran_gateway_by_sora" id="ayah-${n}-${a}">
      <div class="aya_ar_by_sora" lang="ar" dir="rtl">${plain(aya)} <span class="sora_name_by_sora">${esc(info.ar)} [${a}]</span>${arLink}</div>
      <div class="aya_en_by_sora" lang="${langCode}" dir="ltr">${plain(trVerses[i] || '')} <span class="sora_name_by_sora">${esc(info.en)} [${a}]</span>${trLink}</div>
    </div>`;
  }).join('');
  const reciterOptions = reciters.length
    ? reciters.map((r, i) => `<option value="${esc(r.base)}"${i === 0 ? ' selected' : ''}>${esc(r.ar)}</option>`).join('')
    : '<option value="https://everyayah.com/data/Alafasy_128kbps" selected>مشاري العفاسي</option>';
  const player = `<div class="qg-player-bar">
    <label class="qg-reciter">
      <span>القارئ</span>
      <select data-qg-reciter aria-label="اختيار القارئ">${reciterOptions}</select>
    </label>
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

function arabicAudioLink(surah, ayah) {
  const file = `${String(surah).padStart(3, '0')}${String(ayah).padStart(3, '0')}.mp3`;
  const base = reciters[0]?.base || 'https://everyayah.com/data/Alafasy_128kbps';
  const src = `${base}/${file}`;
  return ` <a class="qg-audio qg-audio--ar" href="${esc(src)}" data-src="${esc(src)}" data-file="${esc(file)}" data-label="الاستماع بالعربية" aria-label="الاستماع بالعربية" title="الاستماع بالعربية داخل الموقع"><span aria-hidden="true">🔊</span><span class="sr-only">الاستماع بالعربية</span></a>`;
}

function audioLink(base, surah, ayah, label) {
  const file = `${String(surah).padStart(3, '0')}${String(ayah).padStart(3, '0')}.mp3`;
  const src = `${base}/${file}`;
  return ` <a class="qg-audio qg-audio--tr" href="${esc(src)}" data-src="${esc(src)}" data-file="${esc(file)}" data-label="${esc(label)}" aria-label="${esc(label)}" title="${esc(label)} — استماع داخل الموقع"><span aria-hidden="true">🔊</span><span class="sr-only">${esc(label)}</span></a>`;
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
  const latest = posts.slice(0, 3).map(card).join('\n');
  const content = `<section class="not-found" aria-labelledby="not-found-title">
    <div class="not-found__ornament" aria-hidden="true">۞</div>
    <p class="not-found__eyebrow">خطأ 404</p>
    <h1 id="not-found-title">لم نجد هذه الصفحة</h1>
    <p class="not-found__lead">قد يكون الرابط قديمًا أو تغيّر مساره. لا بأس، يمكنك متابعة التصفح من هنا، أو مراسلتنا إن وصلت من رابط لا يعمل.</p>
    <div class="not-found__actions">
      <a class="not-found__btn not-found__btn--primary" href="/">العودة للرئيسية</a>
      <a class="not-found__btn" href="/blog/">تصفح المقالات</a>
      <a class="not-found__btn" href="/quran/">القرآن الكريم</a>
    </div>
    <nav class="not-found__links" aria-label="روابط سريعة">
      <a href="/أسماء-الله-الحسنى/">أسماء الله الحسنى</a>
      <a href="/قراء-القران-الكريم/">قراء القرآن</a>
      <a href="/المدونه/">المدونة</a>
      <a href="/من-نحن/">من نحن</a>
      <a href="/#site-contact">اكتب لنا رسالة</a>
    </nav>
    <p class="not-found__help">هل وصلت من رابط قديم؟ <a href="/#site-contact">أخبرنا بالرابط</a> وسنعمل على إعادته أو توجيهه إلى المحتوى المناسب.</p>
  </section>
  ${latest ? `<section class="not-found__latest"><div class="section-title"><h2>أحدث ما أضفناه</h2><a href="/blog/">كل المقالات</a></div><div class="grid">${latest}</div></section>` : ''}`;
  const html = render({
    title: `404 | ${siteName}`,
    description: 'الصفحة غير موجودة - يمكنك العودة للرئيسية أو تصفح المقالات أو مراسلتنا.',
    canonical: siteUrl + '/404/',
    ogType: 'website',
    content,
    extraHead: '<meta name="robots" content="noindex,follow">',
    jsonLd: {'@context':'https://schema.org','@type':'WebPage',name:'404'}
  });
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
  const thumb = thumbFor(p);
  const media = thumb
    ? `<a class="card__thumb" href="${p.path}" tabindex="-1" aria-hidden="true"><img src="${esc(thumb.path)}" alt="" width="${thumb.width || 640}" height="${thumb.height || 360}" loading="lazy" decoding="async"></a>`
    : `<span class="card__thumb card__thumb--fallback" aria-hidden="true"><span>📖</span></span>`;
  return `<article class="card card--media">${media}<div class="card__body"><h3><a href="${p.path}">${esc(cardTitle)}</a></h3><div class="meta"><span>${fmtDate(p.date)}</span></div><p>${esc(desc)}</p></div></article>`;
}

function thumbFor(item) {
  const enh = enhancements[String(item.id)] || null;
  const source = enh?.content || item.content || '';
  const match = source.match(/<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
  const raw = match ? (match[1] || match[2] || match[3]) : '';
  const fromContent = raw && imageTarget(decodeHtmlEntities(raw));
  if (fromContent) return imageInfoFor(fromContent);

  for (const attachment of attachmentsByParent.get(String(item.id)) || []) {
    const fromAttachment = attachment?.url && imageTarget(decodeHtmlEntities(attachment.url));
    if (fromAttachment) return imageInfoFor(fromAttachment);
  }
  return null;
}

function imageInfoFor(imagePath) {
  const info = imagePathLookup.get(imagePath);
  return info ? { path: imagePath, width: info.width, height: info.height } : { path: imagePath, width: 0, height: 0 };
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

function render({ title, description, canonical, ogType, content, jsonLd, extraHead = '' }) {
  return template
    .replaceAll('{{TITLE}}', esc(title))
    .replaceAll('{{DESCRIPTION}}', esc(description))
    .replaceAll('{{CANONICAL}}', esc(canonical))
    .replaceAll('{{OG_TYPE}}', esc(ogType))
    .replaceAll('{{SITE_NAME}}', esc(siteName))
    .replaceAll('{{OG_IMAGE}}', '')
    .replaceAll('{{TW_IMAGE}}', '')
    .replaceAll('{{EXTRA_HEAD}}', extraHead)
    .replaceAll('{{JSON_LD}}', JSON.stringify(jsonLd).replace(/</g,'\\u003c'))
    .replaceAll('{{CONTENT}}', content)
    .replaceAll('{{YEAR}}', String(new Date().getFullYear()));
}

function cleanContent(html, opts = {}) {
  let s = String(html || '');
  // The homepage embedded the entire builder as a nested HTML document. It
  // must be replaced before editor comments are stripped, because the wrapper
  // is marked by WordPress comments.
  s = replaceEmbeddedBuilderDocs(s);
  // Editor-only comments and embedded widget CSS/JS must not leak into the
  // static theme or override the global Kadence-style design tokens.
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  s = s.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  s = renderEmbeddedWidgets(s);
  s = renderMediaEmbeds(s, opts);
  // remove blogger clear divs
  s = s.replace(/<div[^>]*style="[^"]*clear:\s*both;?[^"]*"[^>]*>\s*(?:&nbsp;|\s|<a[^>]*>\s*<\/a>)*<\/div>/gi, '');
  // convert absolute site links to relative
  s = s.replace(/https?:\/\/(?:www\.)?quranvoice\.org/gi, '');
  // remove empty anchors
  s = s.replace(/<a[^>]*>\s*<\/a>/gi, '');
  return s.trim();
}

function renderMediaEmbeds(html, opts = {}) {
  const pageTitle = String(opts.title || '');
  const chunks = String(html || '').split(/(<figure\b[^>]*class="[^"]*video-embed[^"]*"[\s\S]*?<\/figure>)/i);
  let seq = 0;
  return chunks.map(chunk => {
    // Enhanced posts already contain a finished, responsive video figure.
    if (/^<figure\b[^>]*video-embed/i.test(chunk)) return chunk;
    let out = chunk;

    out = out.replace(/<iframe\b[^>]*\bsrc\s*=\s*["']([^"']*tvquran\.com[^"']*)["'][^>]*>[\s\S]*?<\/iframe>|<iframe\b[^>]*\bsrc\s*=\s*["']([^"']*tvquran\.com[^"']*)["'][^>]*\/>/gi,
      (tag, srcA, srcB) => {
        seq += 1;
        return renderTvquranEmbed(tag, srcA || srcB, pageTitle, seq);
      });

    out = out.replace(/<iframe\b[^>]*\bsrc\s*=\s*["']([^"']*(?:youtube\.com|youtu\.be)[^"']*)["'][^>]*>[\s\S]*?<\/iframe>|<iframe\b[^>]*\bsrc\s*=\s*["']([^"']*(?:youtube\.com|youtu\.be)[^"']*)["'][^>]*\/>/gi,
      (tag, srcA, srcB) => {
        seq += 1;
        return renderYoutubeEmbed(srcA || srcB, pageTitle, seq);
      });

    // WordPress embed blocks stored the provider URL as plain text.
    out = out.replace(/<figure\b[^>]*class="[^"]*wp-block-embed[^"]*"[\s\S]*?<\/figure>/gi, (figure) => {
      const id = youtubeIdFrom(figure);
      if (!id) return figure;
      seq += 1;
      return renderYoutubeEmbed(`https://www.youtube.com/embed/${id}`, pageTitle, seq);
    });

    // Plain links to YouTube.
    out = out.replace(/<a\b[^>]*href=["']([^"']*(?:youtube\.com|youtu\.be)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (tag, href) => {
        const id = youtubeIdFrom(href);
        if (!id) return tag;
        seq += 1;
        return renderYoutubeEmbed(`https://www.youtube.com/embed/${id}`, pageTitle, seq);
      });

    // Bare YouTube URLs in the text.
    out = out.replace(/(?<!["'=])(https?:\/\/(?:www\.)?(?:youtube\.com\/(?:watch\?v=|live\/|embed\/|shorts\/)|youtu\.be\/)[\w-]{11}[^\s<"']*)/gi,
      (url) => {
        const id = youtubeIdFrom(url);
        if (!id) return url;
        seq += 1;
        return renderYoutubeEmbed(`https://www.youtube.com/embed/${id}`, pageTitle, seq);
      });

    return out;
  }).join('');
}

function renderYoutubeEmbed(src, pageTitle, seq) {
  const id = youtubeIdFrom(src);
  const meta = youtubeMeta[id] || null;
  const title = meta?.title || pageTitle || 'فيديو من يوتيوب';
  const summary = meta?.author
    ? `فيديو من قناة ${meta.author} على يوتيوب، اخترناه لكم ضمن محتوى الموقع.`
    : 'فيديو من يوتيوب مضمّن داخل هذه الصفحة.';
  return videoFigure({
    type: 'youtube',
    shape: 'wide',
    src: `https://www.youtube.com/embed/${id}`,
    title,
    summary,
    controlId: `media-${seq}-yt`,
  });
}

function renderTvquranEmbed(tag, src, pageTitle, seq) {
  const normalized = normalizeEmbedUrl(src);
  const key = normalized ? new URL(normalized).pathname : '';
  let entry = (key && (tvquranCache[key] || tvquranCache[key.replace(/\/$/, '')])) || null;
  const shape = /\/selection\/|height=["']2\d\d["']/i.test(tag) ? 'wide' : 'tall';

  // A handful of cached TVQuran pages expose no playable tracks. When the same
  // reciter has another working collection, use it instead of falling back to
  // the external (sky-blue) player.
  if (!entry?.tracks?.length) {
    const substitute = findTvquranSubstitute(entry, key, pageTitle);
    if (substitute) entry = substitute;
  }

  if (!entry?.tracks?.length) {
    return videoFigure({
      type: 'tv',
      shape,
      src: normalized || src,
      title: pageTitle || 'تلاوة من قرآن تي في',
      summary: 'مشغل تلاوات من قرآن تي في. اختر السورة أو التلاوة من داخل المشغل.',
      controlId: `media-${seq}-tv`,
    });
  }

  const tracks = entry.tracks;
  const isCollection = entry.kind === 'collection';
  const first = tracks[0];
  const heading = entry.title || (entry.reciter ? `${entry.reciter}${entry.riwayah ? ` — ${entry.riwayah}` : ''}` : pageTitle || 'تلاوات قرآنية');
  const metaBits = [
    entry.reciter && !heading.includes(entry.reciter) ? entry.reciter : '',
    entry.riwayah ? `رواية ${entry.riwayah}` : '',
    entry.category || '',
  ].filter(Boolean);
  const unit = isCollection ? 'سورة' : 'تلاوة';
  const options = tracks.map((track, index) => {
    const label = track.title || `${unit} ${index + 1}`;
    return `<option value="${index}" data-src="${esc(track.src)}" data-title="${esc(label)}" data-page="${esc(track.page || '')}"${index === 0 ? ' selected' : ''}>${esc(label)}</option>`;
  }).join('');
  const picker = tracks.length > 1 ? `
      <div class="tvq-player__picker">
        <button type="button" class="tvq-nav" data-tvq-prev aria-label="التلاوة السابقة">السابق</button>
        <label class="tvq-select"><span>اختر ${isCollection ? 'السورة' : 'التلاوة'}</span><select data-tvq-select>${options}</select></label>
        <button type="button" class="tvq-nav" data-tvq-next aria-label="التلاوة التالية">التالي</button>
      </div>` : '';

  return `<section class="tvq-player" data-tvq-player aria-label="مشغل ${esc(unit)}">
  <div class="tvq-player__head">
    <div class="tvq-player__headtext">
      <span class="tvq-player__eyebrow">مشغل قرآن فويس</span>
      <h2 class="tvq-player__title">${esc(heading)}</h2>
      ${metaBits.length ? `<p class="tvq-player__sub">${esc(metaBits.join(' · '))}</p>` : ''}
    </div>
    <span class="tvq-player__count">${tracks.length} ${unit}</span>
  </div>
  <div class="tvq-player__body">
    <audio class="tvq-player__audio" controls preload="none" data-tvq-audio src="${esc(first.src)}"></audio>
    <div class="tvq-player__bar">
      <p class="tvq-player__now"><span>يُستمع الآن</span> <strong data-tvq-now>${esc(first.title || heading)}</strong></p>
      <div class="tvq-player__actions">
        <a class="tvq-btn" data-tvq-download href="${esc(first.src)}" download>تحميل ${unit === 'سورة' ? 'السورة' : 'التلاوة'}</a>
        ${entry.sourceUrl ? `<a class="tvq-btn tvq-btn--ghost" href="${esc(entry.sourceUrl)}" target="_blank" rel="noopener nofollow">صفحة المصدر</a>` : ''}
      </div>
    </div>
    ${picker}
  </div>
</section>`;
}

function findTvquranSubstitute(entry, key, pageTitle) {
  let reciter = String(entry?.reciter || '').trim();
  if (!reciter) {
    // The failing page sometimes yields no metadata at all; recover the reciter
    // name from the article heading, then look for their working collection.
    reciter = [...new Set(Object.values(tvquranCache).map(candidate => String(candidate?.reciter || '').trim()).filter(Boolean))]
      .filter(name => name.length >= 6 && String(pageTitle || '').includes(name))
      .sort((a, b) => b.length - a.length)[0] || '';
  }
  if (!reciter) return null;
  const candidates = Object.entries(tvquranCache).filter(([candidateKey, candidate]) => {
    if (candidateKey === key) return false;
    if (String(candidate?.reciter || '').trim() !== reciter) return false;
    if (!candidate?.tracks?.length) return false;
    return candidate.kind === entry?.kind || entry?.kind === 'collection';
  });
  // Prefer complete collections, then the largest available collection.
  candidates.sort((a, b) => {
    const ac = a[1].kind === 'collection' ? 1 : 0;
    const bc = b[1].kind === 'collection' ? 1 : 0;
    if (ac !== bc) return bc - ac;
    return (b[1].tracks?.length || 0) - (a[1].tracks?.length || 0);
  });
  return candidates.length ? candidates[0][1] : null;
}

function videoFigure({ type, shape, src, title, summary, controlId }) {
  return `<figure class="video-embed video-embed--${esc(type)}">
  <figcaption class="video-caption"><strong>${esc(title)}</strong>${summary ? `<span>${esc(summary)}</span>` : ''}</figcaption>
  <input class="video-size-input" type="radio" name="${esc(controlId)}" id="${esc(controlId)}-large" value="large" checked>
  <label class="video-size-label" for="${esc(controlId)}-large">كبير</label>
  <input class="video-size-input" type="radio" name="${esc(controlId)}" id="${esc(controlId)}-medium" value="medium">
  <label class="video-size-label" for="${esc(controlId)}-medium">متوسط</label>
  <input class="video-size-input" type="radio" name="${esc(controlId)}" id="${esc(controlId)}-full" value="full">
  <label class="video-size-label" for="${esc(controlId)}-full">كامل الشاشة</label>
  <div class="video-frame video-frame--${esc(type)}" data-shape="${esc(shape)}">
    <iframe src="${esc(src)}" title="${esc(title)}" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
  </div>
</figure>`;
}

function youtubeIdFrom(value) {
  const match = String(value || '').match(/(?:youtube\.com\/(?:embed\/|watch\?v=|live\/|shorts\/)|youtu\.be\/)([\w-]{11})/i);
  return match ? match[1] : '';
}

function normalizeEmbedUrl(raw) {
  let value = String(raw || '').trim();
  if (!value) return '';
  if (value.startsWith('//')) value = `https:${value}`;
  if (!/^https?:/i.test(value)) return '';
  try { return new URL(value).href; } catch { return ''; }
}

function renderEmbeddedWidgets(html) {
  let s = String(html || '');
  s = replaceAsmaWidgets(s);
  s = renderQuranShortcodes(s);
  s = renderReciterWidgets(s);
  s = rewriteImages(s);
  return s;
}

function replaceEmbeddedBuilderDocs(html) {
  // The homepage used to embed the whole widget builder as a nested HTML
  // document. Scripts and styles are stripped for security, so the shell is
  // useless there; replace it with a clear link to the working builder.
  return html.replace(/<!--\s*wp:html\s*-->\s*<!DOCTYPE html>\s*<html\b[^>]*lang="ar"[\s\S]*?<\/html>\s*<!--\s*\/wp:html\s*-->/i, renderBuilderCta());
}

function renderBuilderCta() {
  return `<section class="builder-cta">
    <div class="builder-cta__icon" aria-hidden="true">🎛️</div>
    <div class="builder-cta__body">
      <span class="builder-cta__eyebrow">منشئ الودجت</span>
      <h2>اصنع ودجت أسماء الله الحسنى بلونك المفضل</h2>
      <p>خصص اللون والخط وطريقة العرض، عاين النتيجة مباشرة، ثم انسخ كود التضمين لموقعك.</p>
    </div>
    <a class="kb-button" href="/أسماء-الله-الحسنى-api/">افتح منشئ الودجت</a>
  </section>`;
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
    <footer class="asma-app__foot">
      <span>الأسماء الكاملة مضمّنة في الصفحة وتعمل بدون JavaScript؛ الأدوات أعلاه تُحسّن العرض فقط.</span>
      <a class="asma-app__builder-link" href="/أسماء-الله-الحسنى-api/">تخصيص المظهر ونسخ كود التضمين ↗</a>
    </footer>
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

function renderAsmaBuilder() {
  const names = asma.names || [];
  const targetPath = asma.meta?.targetPath || '/%d8%a3%d8%b3%d9%85%d8%a7%d8%a1-%d8%a7%d9%84%d9%84%d9%87-%d8%a7%d9%84%d8%ad%d8%b3%d9%86%d9%89/';
  const embedUrl = siteUrl + targetPath;
  const swatches = ['#0f766e', '#1d4ed8', '#d97706', '#be123c', '#7c3aed', '#047857', '#b45309', '#1e293b'];
  const items = names.map((n, i) => `<li class="builder-name" data-builder-name>
      <span class="builder-name__num" aria-hidden="true">${i + 1}</span>
      <span class="builder-name__ar" lang="ar" dir="rtl">${plain(n.ar)}</span>
      <span class="builder-name__en" lang="en" dir="ltr">${plain(n.en)}</span>
      <span class="builder-name__mean" lang="en" dir="ltr">${plain(n.mean)}</span>
    </li>`).join('');
  const swatchButtons = swatches.map((color, i) => `<button type="button" class="builder-swatch${i === 0 ? ' is-active' : ''}" data-builder-swatch="${color}" style="--swatch:${color}" aria-label="اللون ${color}" aria-pressed="${i === 0}"></button>`).join('');
  return `<section class="builder" data-builder data-builder-embed-url="${esc(embedUrl)}">
    <header class="builder__hero">
      <div>
        <span class="builder__eyebrow">أسماء الله الحسنى API · v1.1</span>
        <h2>منشئ ودجت أسماء الله الحسنى</h2>
        <p>خصص اللون والخط وطريقة العرض، شاهد النتيجة فوراً، ثم انسخ كود التضمين لموقعك على Blogger أو WordPress.</p>
      </div>
      <div class="builder__hero-badge" aria-hidden="true"><strong>99</strong><span>اسمًا</span></div>
    </header>

    <div class="builder__workspace">
      <aside class="builder__panel" aria-label="تخصيص المظهر">
        <button type="button" class="builder__panel-toggle" data-builder-toggle aria-expanded="true" aria-controls="builder-controls">
          <span><span aria-hidden="true">⚙️</span> تخصيص المظهر</span>
          <span class="builder__chevron" aria-hidden="true">⌃</span>
        </button>
        <div class="builder__controls" id="builder-controls" data-builder-controls>
          <fieldset class="builder-field">
            <legend>اللون الأساسي</legend>
            <div class="builder-swatches">${swatchButtons}
              <label class="builder-swatch builder-swatch--custom" title="اختر أي لون">
                <input type="color" value="#0f766e" data-builder-color aria-label="لون مخصص">
                <span aria-hidden="true">+</span>
              </label>
            </div>
            <p class="builder-field__hint">اختر لوناً جاهزاً أو اضغط <strong>+</strong> لاختيار أي لون تريده.</p>
          </fieldset>

          <fieldset class="builder-field">
            <legend>طريقة العرض</legend>
            <div class="builder-segment" role="group" aria-label="طريقة العرض">
              <button type="button" class="is-active" data-builder-layout="grid" aria-pressed="true">شبكة</button>
              <button type="button" data-builder-layout="list" aria-pressed="false">قائمة</button>
            </div>
          </fieldset>

          <label class="builder-field">
            <span class="builder-field__label">الخط</span>
            <select data-builder-font>
              <option value="amiri" selected>أميري — Amiri</option>
              <option value="naskh">نسخ — Noto Naskh</option>
              <option value="scheherazade">الشرح — Scheherazade</option>
              <option value="ruqaa">رقعة — Aref Ruqaa</option>
              <option value="tajawal">طجوال — Tajawal</option>
              <option value="cairo">القاهرة — Cairo</option>
            </select>
          </label>

          <label class="builder-field">
            <span class="builder-field__label">حجم الخط <output data-builder-size-output>100</output>%</span>
            <input type="range" min="80" max="150" step="5" value="100" data-builder-size>
          </label>

          <label class="builder-toggle">
            <input type="checkbox" data-builder-trans checked>
            <span>إظهار الترجمة (English)</span>
          </label>
          <label class="builder-toggle">
            <input type="checkbox" data-builder-mean checked>
            <span>إظهار المعنى</span>
          </label>

          <button type="button" class="builder-generate" data-builder-generate>توليد كود التضمين</button>
        </div>
      </aside>

      <div class="builder__preview-wrap">
        <div class="builder__preview-head">
          <h3>معاينة حية <span>Live Preview</span></h3>
          <span class="builder__preview-note">تتغير مباشرة مع كل خيار</span>
        </div>
        <div class="builder__preview" data-builder-preview data-layout="grid" style="--builder-color:#0f766e;--builder-size:1">
          <div class="builder__preview-heading">
            <strong>أسماء الله الحسنى</strong>
            <span>The 99 Names of Allah</span>
          </div>
          <ol class="builder__names" data-builder-list>${items}</ol>
        </div>
      </div>
    </div>

    <section class="builder__code" data-builder-code hidden aria-labelledby="builder-code-title">
      <div class="builder__code-head">
        <div>
          <h3 id="builder-code-title">كود التضمين</h3>
          <p>انسخ الكود التالي وضعه في موقعك (Blogger أو WordPress). يعمل بدون أي مكتبات خارجية.</p>
        </div>
        <button type="button" class="builder__code-close" data-builder-close aria-label="إغلاق">✕</button>
      </div>
      <textarea class="builder__code-area" data-builder-output readonly rows="5" aria-label="كود التضمين"></textarea>
      <div class="builder__code-actions">
        <button type="button" class="builder-generate" data-builder-copy>نسخ الكود</button>
        <span class="builder__copy-status" data-builder-copy-status aria-live="polite"></span>
      </div>
    </section>
  </section>`;
}

function renderReciterHub() {
  if (!reciters.length) return '<p class="empty">قائمة القراء غير متاحة حالياً.</p>';
  const cards = reciters.map(r => {
    const src = `${r.base}/001001.mp3`;
    const initial = (r.ar || r.en || '?').trim().charAt(0);
    return `<article class="reciter-hub-card">
      <span class="reciter-hub-card__avatar" aria-hidden="true">${esc(initial)}</span>
      <div class="reciter-hub-card__info">
        <h3>${esc(r.ar)}</h3>
        <p>${esc(r.en)} · ${esc(String(r.bitrate))} kbps</p>
      </div>
      <div class="reciter-hub-card__actions">
        <button type="button" class="reciter-hub-card__play" data-hub-play data-src="${esc(src)}" data-name="${esc(r.ar)}">▶ استمع للفاتحة</button>
        <a class="reciter-hub-card__download" href="${esc(src)}" download rel="noopener">تحميل</a>
      </div>
    </article>`;
  }).join('');
  return `<section class="reciter-hub" data-reciter-hub>
    <div class="reciter-hub__head">
      <div>
        <span class="reciter-hub__eyebrow">أصوات قرآنية</span>
        <h2>اختر القارئ واستمع</h2>
        <p>${reciters.length} قارئاً. اضغط زر الاستماع لتشغيل سورة الفاتحة، أو حمّل التلاوة مباشرة.</p>
      </div>
      <span class="reciter-hub__badge"><strong>${reciters.length}</strong><span>قارئاً</span></span>
    </div>
    <div class="reciter-hub__player-bar">
      <audio class="reciter-hub__player" data-hub-player controls preload="none" aria-label="مشغل أصوات القراء"></audio>
      <span class="reciter-hub__now" data-hub-now>اختر قارئاً لبدء الاستماع</span>
    </div>
    <div class="reciter-hub__grid">${cards}</div>
  </section>`;
}

function renderQuranShortcodes(html) {
  let s = html;
  s = s.replace(/get_sorah\[(\d+)\s*,\s*(\d+)\]/gi, (_, n, lang) => renderSurah(n, lang));
  s = s.replace(/get_sorah\[(\d+)\]/gi, (_, n) => renderSurah(n, 1));
  s = s.replace(/get_all_sorah\[(\d+)\]/gi, (_, lang) => renderSurahList(lang));
  s = s.replace(/\[quran_reciters\]/gi, () => renderReciterHub());
  return s;
}

function renderReciterWidgets(html) {
  let s = String(html || '');
  const selectPattern = /(?:<form\b[^>]*>\s*)?<select\b[^>]*\bid\s*=\s*["']?reciter_ayates[^>]*>([\s\S]*?)<\/select>\s*(?:<\/form>)?/gi;
  if (!selectPattern.test(s)) return s;

  // The legacy scripts that used to wire these dropdowns were stripped with
  // the rest of the inline JavaScript. Remove their old players and labels;
  // the static widget below replaces them with one dependable player.
  s = s.replace(/<audio\b[^>]*\bid\s*=\s*["']?(?:player|audio-player|audio-player-s\d+)["']?[^>]*>[\s\S]*?<\/audio>/gi, '');
  s = s.replace(/<div\b[^>]*\bid\s*=\s*["']?current-reciter-name[^>]*>[\s\S]*?<\/div>/gi, '');
  s = s.replace(/<a\b[^>]*\bid\s*=\s*["']?download-link[^>]*>[\s\S]*?<\/a>/gi, '');

  let output = '';
  let lastIndex = 0;
  let index = 0;
  let match;
  const pattern = /(?:<form\b[^>]*>\s*)?<select\b[^>]*\bid\s*=\s*["']?reciter_ayates[^>]*>([\s\S]*?)<\/select>\s*(?:<\/form>)?/gi;
  while ((match = pattern.exec(s))) {
    const options = parseReciterOptions(match[1]);
    if (options.length < 2) continue;
    const selected = options.find(option => option.selected) || options[0];
    output += s.slice(lastIndex, match.index);
    output += renderReciterWidget(options, selected, index++);
    lastIndex = pattern.lastIndex;
  }
  output += s.slice(lastIndex);
  return output || s;
}

function parseReciterOptions(inner) {
  const options = [];
  const optionPattern = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
  let match;
  while ((match = optionPattern.exec(inner))) {
    const attrs = match[1] || '';
    const valueMatch = attrs.match(/\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawValue = valueMatch ? (valueMatch[1] ?? valueMatch[2] ?? valueMatch[3]) : '';
    const value = decodeHtmlEntities(rawValue).trim();
    const label = decodeHtmlEntities(stripHtml(match[2])).replace(/\s+/g, ' ').trim();
    if (!value || !label || !/^https?:\/\//i.test(value)) continue;
    options.push({ value, label, selected: /\bselected\b/i.test(attrs) });
  }
  return options;
}

function renderReciterWidget(options, selected, index) {
  const list = options.map(option => `<option value="${esc(option.value)}"${option === selected ? ' selected' : ''}>${esc(option.label)}</option>`).join('');
  return `<div class="reciter-player" data-reciter-player>
    <div class="reciter-player__head">
      <span class="reciter-player__icon" aria-hidden="true">🎧</span>
      <div class="reciter-player__intro">
        <span class="reciter-player__eyebrow">الاستماع والتلاوة</span>
        <h3 class="reciter-player__title">اختر القارئ واستمع</h3>
      </div>
      <span class="reciter-player__badge">${options.length} قارئاً</span>
    </div>
    <label class="reciter-player__field">
      <span>القارئ</span>
      <select class="reciter-player__select" id="reciter-widget-${index + 1}" data-reciter-select>${list}</select>
    </label>
    <audio class="reciter-player__audio" data-reciter-audio controls preload="none" src="${esc(selected.value)}"></audio>
    <div class="reciter-player__foot">
      <span class="reciter-player__now" data-reciter-name>الآن تستمع إلى: ${esc(selected.label)}</span>
      <a class="reciter-player__download" data-reciter-download href="${esc(selected.value)}" download target="_blank" rel="noopener">⬇️ تحميل السورة MP3</a>
    </div>
  </div>`;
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
  src = stripHtml(src).replace(/https?:\/\/\S+/gi, ' ').replace(/\s+/g,' ').trim();
  const desc = src.slice(0, 160).trim();
  // Posts that only embedded a video have nothing but the provider URL left;
  // fall back to the title so the meta description stays meaningful.
  if (desc.length < 40) {
    return `${String(item.title || '').replace(/\s+/g, ' ').trim()} — استمع وشاهد على قرآن فويس.`.slice(0, 160);
  }
  return desc;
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
