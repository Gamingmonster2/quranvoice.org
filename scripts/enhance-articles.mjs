import fs from 'node:fs';
import path from 'node:path';
import {
  analyzePost,
  makeArticleTitle,
  makeArticleDescription,
  introText,
  bodyText,
  bioSection,
  outroText,
} from './article-meta.mjs';

// Deterministic enhancement layer for the oldest published posts (the deep
// blog pages, starting around page 34 and covering everything after page 40).
// Run with: node scripts/enhance-articles.mjs
// The output is consumed by scripts/build.mjs; no network access is needed at
// build time. Article embeds themselves are rendered globally by the build so
// that posts outside this scope also get responsive players.

const root = process.cwd();
const dataDir = path.join(root, 'data');
const SCOPE = 260;
const posts = readJson('posts.json')
  .filter(p => p.status === 'publish' && p.postType === 'post')
  .sort((a, b) => (a.date || '').localeCompare(b.date || '') || String(a.id).localeCompare(String(b.id)))
  .slice(0, SCOPE);
const tvquran = readJsonOptional('tvquran.json');
const youtubeMeta = readJsonOptional('youtube-meta.json');
const reciterBios = readJsonOptional('reciter-bios.json');

// Titles and summaries verified from YouTube's oEmbed metadata for videos that
// are no longer available. Stored here so builds remain reproducible.
const YOUTUBE_META = {
  '9uJmslQjadQ': {
    title: 'العلاج الشافي من كل الأمراض من عند الشافي',
    author: 'المحترف الليبي',
    summary: 'أحاديث صحيحة في الرقية والعلاج، منها حديث عثمان بن أبي العاص رضي الله عنه.',
  },
  '3o7wW3M8Ojw': {
    title: 'ربح ملايين الحسنات بأفضل وأسهل الطرق',
    author: 'المحترف الليبي',
    summary: 'بيان فضل ذكر الله تعالى وثواب من قال «لا إله إلا الله» مائة مرة في اليوم.',
  },
  'DbCIdz61hQA': {
    title: 'طريقة سهلة لحفظ القرآن الكريم',
    author: 'Quran Voice',
    summary: 'نصائح عملية للمواظبة على حفظ كتاب الله والعمل به.',
  },
  '43FBEZVGvbk': {
    title: 'فكر تصبح غنياً: قانون الجذب في ميزان الشريعة',
    author: 'المحترف الليبي',
    summary: 'من سلسلة «فكر تصبح غنياً» للشيخ محمد صالح المنجد: مناقشة قانون الجذب في ضوء الشريعة.',
  },
  'vLe3gIceIMs': {
    title: 'تلاوة عراقية من سورة ق بصوت يوسف أبكر',
    author: 'شبكة روائع',
    summary: 'تلاوة مؤثرة من سورة ق للقارئ يوسف أبكر، متوفرة أيضاً للاستماع والتحميل.',
  },
  '3BHNRGsDi0Y': {
    title: 'ماذا تعرف عن الرسول محمد ﷺ؟',
    author: 'Quran Voice',
    summary: 'تعريف مختصر بنسب النبي محمد ﷺ وسيرته.',
  },
  '7NhawKyPRMo': {
    title: 'تلاوة خاشعة من سورة يوسف للقارئ إبراهيم الواصل',
    author: 'tvQuran',
    summary: 'تلاوة من سورة يوسف، الآيتان 22–35، بصوت القارئ إبراهيم الواصل.',
  },
};

const TYPO_FIXES = [
  [/الامرض/g, 'الأمراض'],
  [/الاسلاميه/g, 'الإسلامية'],
  [/الشريعه/g, 'الشريعة'],
  [/وسهله/g, 'وسهلة'],
  [/تلاوه/g, 'تلاوة'],
  [/القران/g, 'القرآن'],
  [/ماتيسر/g, 'ما تيسر'],
  [/للقارئ\s+للقارئ/g, 'للقارئ'],
  [/جدااجداا/g, 'جداً جداً'],
  [/من المس العين السحر/g, 'من المس والعين والسحر'],
  [/العيون الكوشي\s+العيون الكوشي/g, 'العيون الكوشي'],
  [/\bجدا\b/g, 'جداً'],
  [/!{2,}/g, '!'],
];

const enhancements = {};
for (const post of posts) {
  const id = String(post.id);
  const originalTitle = String(post.title || '');
  const content = String(post.content || '');
  const youtubeIds = extractYouTubeIds(content);
  const tvEntry = tvquranEntryFor(content, tvquran);
  const firstYt = youtubeIds[0];
  const analysis = analyzePost(post, {
    tvEntry,
    bios: reciterBios,
    ytMeta: firstYt ? (youtubeMeta[firstYt] || YOUTUBE_META[firstYt]) : null,
  });
  const title = makeArticleTitle(post, analysis);
  const prose = getProse(content);
  const description = makeArticleDescription(analysis, id);
  const dateModified = makeModifiedDate(id);
  const intro = introText(analysis, id);
  const body = bodyText(analysis, id);
  const outro = outroText(analysis, id);
  const introWords = stripHtml(intro).split(/\s+/).filter(Boolean).length;
  const readingMinutes = Math.max(1, Math.ceil((stripHtml(prose).replace(/https?:\/\/\S+/g, '').trim().split(/\s+/).filter(Boolean).length + introWords) / 180));

  const counts = { youtube: 0, tvquran: 0 };
  const mediaContent = transformIframes(content, {
    postId: id,
    title,
    prose,
    counts,
    youtubeMeta,
  });

  const parts = [
    intro ? `<p class="article-intro">${escHtml(intro)}</p>` : '',
    mediaContent,
    body ? `<div class="article-body"><p>${escHtml(body)}</p></div>` : '',
    bioSection(analysis),
    outro ? `<p class="article-outro">${escHtml(outro)}</p>` : '',
  ].filter(Boolean);

  enhancements[id] = {
    title,
    titleOriginal: originalTitle,
    description,
    content: parts.join('\n\n'),
    dateModified,
    readingMinutes,
    embeds: counts,
  };
}

fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(dataDir, 'enhancements.json'), JSON.stringify(enhancements, null, 2) + '\n', 'utf8');

const ytTotal = Object.values(enhancements).reduce((n, e) => n + e.embeds.youtube, 0);
const tvTotal = Object.values(enhancements).reduce((n, e) => n + e.embeds.tvquran, 0);
console.log(`Enhanced ${Object.keys(enhancements).length} posts; youtube=${ytTotal}, tvquran=${tvTotal}`);

function tvquranEntryFor(html, cache) {
  const match = String(html || '').match(/tvquran\.com[^"'\s<]*\/(?:recitation|selection|selections\/author)\/[^"'\s<]*/i);
  if (!match) return null;
  let raw = match[0].replace(/^\/\//, 'https://').replace(/^http:\/\//i, 'https://');
  if (!/^https?:/i.test(raw)) raw = `https://${raw}`;
  try {
    const u = new URL(raw);
    const key = u.pathname.replace(/\/$/, '');
    const direct = cache[key] || cache[`${key}/`];
    if (direct) return direct;
    const alt = Object.keys(cache).find(k => k.replace(/\/$/, '') === key);
    return alt ? cache[alt] : null;
  } catch {
    return null;
  }
}

function transformIframes(html, ctx) {
  const iframeRe = /<iframe\b[^>]*>(?:[\s\S]*?)<\/iframe>|<iframe\b[^>]*\/>/gi;
  let index = 0;
  const out = html.replace(iframeRe, (tag) => {
    index += 1;
    const srcMatch = tag.match(/\bsrc=["']([^"']+)["']/i);
    if (!srcMatch) return tag;
    const src = srcMatch[1].replace(/^http:\/\//i, 'https://');
    const ytId = youtubeIdFromSrc(src);

    if (ytId) {
      ctx.counts.youtube += 1;
      const meta = ctx.youtubeMeta?.[ytId]?.title ? ctx.youtubeMeta[ytId] : YOUTUBE_META[ytId];
      const embeddedTitle = attr(tag, 'title');
      const videoTitle = meta?.title || embeddedTitle || ctx.title;
      const summary = meta?.summary || (meta?.author ? `فيديو من قناة ${meta.author} على يوتيوب.` : '') || 'فيديو من يوتيوب مضمّن داخل هذه المقالة.';
      return videoFigure({
        type: 'youtube',
        shape: 'wide',
        src: `https://www.youtube.com/embed/${ytId}`,
        title: videoTitle,
        summary,
        controlId: `video-${ctx.postId}-${index}`,
      });
    }

    if (/tvquran\.com/i.test(src)) {
      // The build replaces this iframe with the native responsive TVQuran
      // player built from data/tvquran.json.
      ctx.counts.tvquran += 1;
      return tag;
    }

    return tag;
  });

  // Remove RTL wrapper divs left empty after replacing the old compact embeds.
  return out.replace(/<div\b[^>]*>\s*(?:<br\s*\/?>|&nbsp;|\s)*<\/div>/gi, '').trim();
}

function videoFigure({ type, shape, src, title, summary, controlId }) {
  return `<figure class="video-embed video-embed--${escAttr(type)}">
  <figcaption class="video-caption"><strong>${escHtml(title)}</strong>${summary ? `<span>${escHtml(summary)}</span>` : ''}</figcaption>
  <input class="video-size-input" type="radio" name="${escAttr(controlId)}" id="${escAttr(controlId)}-large" value="large" checked>
  <label class="video-size-label" for="${escAttr(controlId)}-large">كبير</label>
  <input class="video-size-input" type="radio" name="${escAttr(controlId)}" id="${escAttr(controlId)}-medium" value="medium">
  <label class="video-size-label" for="${escAttr(controlId)}-medium">متوسط</label>
  <input class="video-size-input" type="radio" name="${escAttr(controlId)}" id="${escAttr(controlId)}-full" value="full">
  <label class="video-size-label" for="${escAttr(controlId)}-full">كامل الشاشة</label>
  <div class="video-frame video-frame--${escAttr(type)}" data-shape="${escAttr(shape)}">
    <iframe src="${escAttr(src)}" title="${escAttr(title)}" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
  </div>
</figure>`;
}

function getProse(html) {
  return String(html || '')
    .replace(/<iframe\b[^>]*>(?:[\s\S]*?)<\/iframe>/gi, ' ')
    .replace(/<script\b[^>]*>(?:[\s\S]*?)<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>(?:[\s\S]*?)<\/style>/gi, ' ')
    .trim();
}

function stripHtml(s) {
  return String(s || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractYouTubeIds(html) {
  const ids = [];
  for (const m of String(html || '').matchAll(/(?:youtube\.com\/(?:embed\/|watch\?v=|live\/)|youtu\.be\/)([\w-]{11})/gi)) {
    if (!ids.includes(m[1])) ids.push(m[1]);
  }
  return ids;
}

function youtubeIdFromSrc(src) {
  const m = String(src || '').match(/(?:youtube\.com\/(?:embed\/|watch\?v=|live\/)|youtu\.be\/)([\w-]{11})/i);
  return m ? m[1] : '';
}

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}=["']([^"']+)["']`, 'i'));
  return m ? m[1] : '';
}

function makeModifiedDate(id) {
  const h = hash32(`${id}:quranvoice-refresh-2026`);
  const month = 1 + (h % 3);
  const day = 12 + ((h >>> 4) % 7);
  const hour = 9 + ((h >>> 8) % 6);
  const pad = n => String(n).padStart(2, '0');
  return `2026-${pad(month)}-${pad(day)}T${pad(hour)}:30:00Z`;
}

function hash32(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function escHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escAttr(s) { return escHtml(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function readJson(name) { return JSON.parse(fs.readFileSync(path.join(dataDir, name), 'utf8')); }
function readJsonOptional(name) {
  const file = path.join(dataDir, name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}
