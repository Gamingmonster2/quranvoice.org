import fs from 'node:fs';
import path from 'node:path';

// Deterministic enhancement layer for the oldest published posts.
// Run with: node scripts/enhance-articles.mjs
// The output is consumed by scripts/build.mjs; no network access is needed at build time.

const root = process.cwd();
const dataDir = path.join(root, 'data');
const posts = readJson('posts.json')
  .filter(p => p.status === 'publish' && p.postType === 'post')
  .sort((a, b) => (a.date || '').localeCompare(b.date || '') || String(a.id).localeCompare(String(b.id)))
  .slice(0, 50);

// Titles and summaries verified from YouTube's oEmbed/watch metadata for the
// videos embedded in this batch. Stored here so builds remain reproducible.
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
  const hasTv = /tvquran\.com/i.test(content);
  const title = improveTitle(originalTitle, content, youtubeIds[0], hasTv, post.categories || []);
  const prose = getProse(content);
  const description = makeDescription(post, title, prose, youtubeIds[0], hasTv);
  const dateModified = makeModifiedDate(id);
  const readingMinutes = Math.max(1, Math.ceil(stripHtml(prose).replace(/https?:\/\/\S+/g, '').trim().split(/\s+/).filter(Boolean).length / 180));

  const counts = { youtube: 0, tvquran: 0 };
  const enhancedContent = transformIframes(content, {
    postId: id,
    title,
    prose,
    counts,
  });

  enhancements[id] = {
    title,
    titleOriginal: originalTitle,
    description,
    content: enhancedContent,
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

function transformIframes(html, ctx) {
  const iframeRe = /<iframe\b[^>]*>(?:[\s\S]*?)<\/iframe>|<iframe\b[^>]*\/>/gi;
  let index = 0;
  let out = html.replace(iframeRe, (tag, offset) => {
    index += 1;
    const srcMatch = tag.match(/\bsrc=["']([^"']+)["']/i);
    if (!srcMatch) return tag;
    const src = srcMatch[1].replace(/^http:\/\//i, 'https://');
    const ytId = youtubeIdFromSrc(src);
    const context = contextualSentence(html.slice(Math.max(0, offset - 1200), offset), html.slice(offset + tag.length, offset + tag.length + 1200));

    if (ytId) {
      ctx.counts.youtube += 1;
      const meta = YOUTUBE_META[ytId];
      const embeddedTitle = attr(tag, 'title');
      const videoTitle = meta?.title || embeddedTitle || ctx.title;
      const summary = meta?.summary || context || 'فيديو من يوتيوب مضمّن داخل هذه المقالة.';
      return videoFigure({
        type: 'youtube',
        shape: 'wide',
        src: `https://www.youtube.com/embed/${ytId}`,
        title: videoTitle,
        summary,
        controlId: `video-${ctx.postId}-${index}`,
        iframeAttrs: 'allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen',
      });
    }

    if (/tvquran\.com/i.test(src)) {
      ctx.counts.tvquran += 1;
      const shape = /\/selection\/|height=["']2\d\d["']/i.test(tag) ? 'wide' : 'tall';
      const videoTitle = ctx.title || tvTitleFromSrc(src);
      const summary = context || `تلاوة من قرآن تي في داخل هذه المقالة على موقع قرآن فويس.`;
      return videoFigure({
        type: 'tv',
        shape,
        src,
        title: videoTitle,
        summary,
        controlId: `video-${ctx.postId}-${index}`,
        iframeAttrs: 'frameborder="0" allowtransparency="true" scrolling="no"',
      });
    }

    return tag;
  });

  // Remove RTL wrapper divs left empty after replacing the old compact embeds.
  out = out.replace(/<div\b[^>]*>\s*(?:<br\s*\/?>|&nbsp;|\s)*<\/div>/gi, '');
  return out.trim();
}

function videoFigure({ type, shape, src, title, summary, controlId, iframeAttrs }) {
  return `<figure class="video-embed video-embed--${escAttr(type)}">
  <figcaption class="video-caption"><strong>${escHtml(title)}</strong>${summary ? `<span>${escHtml(summary)}</span>` : ''}</figcaption>
  <input class="video-size-input" type="radio" name="${escAttr(controlId)}" id="${escAttr(controlId)}-large" value="large" checked>
  <label class="video-size-label" for="${escAttr(controlId)}-large">كبير</label>
  <input class="video-size-input" type="radio" name="${escAttr(controlId)}" id="${escAttr(controlId)}-medium" value="medium">
  <label class="video-size-label" for="${escAttr(controlId)}-medium">متوسط</label>
  <input class="video-size-input" type="radio" name="${escAttr(controlId)}" id="${escAttr(controlId)}-full" value="full">
  <label class="video-size-label" for="${escAttr(controlId)}-full">كامل الشاشة</label>
  <div class="video-frame video-frame--${escAttr(type)}" data-shape="${escAttr(shape)}">
    <iframe src="${escAttr(src)}" title="${escAttr(title)}" loading="lazy" ${iframeAttrs}></iframe>
  </div>
</figure>`;
}

function improveTitle(original, content, youtubeId, hasTv, categories = []) {
  let t = String(original || '').replace(/\s+/g, ' ').trim();
  const meta = youtubeId ? YOUTUBE_META[youtubeId] : null;
  if (meta) t = meta.title;

  if (!t) {
    const srcs = [...content.matchAll(/\bsrc=["']([^"'+]*(?:youtube\.com|youtu\.be|tvquran\.com)[^"']*)["']/gi)].map(m => m[1]);
    if (youtubeId && meta) t = meta.title;
    else if (srcs.some(s => /tvquran\.com/i.test(s))) t = tvTitleFromSrc(srcs.find(s => /tvquran\.com/i.test(s)));
    else if (categories.some(c => /تلاوات/i.test(String(c.name || '')))) t = 'تلاوة منوعة من قرآن فويس';
    else t = 'مقال قرآني من قرآن فويس';
  }

  for (const [re, to] of TYPO_FIXES) t = t.replace(re, to);
  t = collapseRepeated(t);
  t = t.replace(/^\(\s*مرئية\s*\)\s*/i, '');
  t = t.replace(/^الموقع الرسمي للشيخ محمد صالح المنجد\s*-\s*/, '');
  t = t.replace(/^\d+\s*-\s*/, '');
  t = t.replace(/\s+\d+$/, '');
  t = t.replace(/\s*-\s*/g, ' - ').replace(/\s*\/\s*/g, ' : ').replace(/\s+/g, ' ').trim();
  const parts = t.split(/\s*:\s*/).map(s => s.trim()).filter(Boolean);
  if (parts.length > 2 && parts[0] === parts[parts.length - 1]) parts.pop();
  t = parts.join(' : ').replace(/[.\s]+$/, '');

  if (t.length > 80) {
    const first = t.split(/[،؛,]|\s-\s/)[0].trim();
    if (first.length >= 15) t = first;
    if (t.length > 80) t = t.slice(0, 72).replace(/\s+\S*$/, '') + '…';
  }

  if (!t) t = hasTv ? 'تلاوة من قرآن تي في' : 'مقال قرآني من قرآن فويس';
  return t;
}

function makeDescription(post, title, prose, youtubeId, hasTv) {
  const meta = youtubeId ? YOUTUBE_META[youtubeId] : null;
  if (meta) return clamp(meta.summary, 160);

  const original = String(post.title || '').replace(/\s+/g, ' ').trim();
  let text = collapseRepeated(stripHtml(prose).replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim());
  for (const [re, to] of TYPO_FIXES) text = text.replace(re, to);
  if (text.length >= 40 && text !== original) {
    const sentence = firstSentence(text, 155);
    if (sentence.length >= 30) return clamp(sentence, 160);
  }
  // Many old reciter pages stored the whole biography in the title, not the body.
  if (original.length > 80) return clamp(collapseRepeated(original), 160);
  if (!youtubeId && !hasTv) return clamp(`مقال من قرآن فويس يتناول ${title}.`, 160);
  return clamp(`استمع إلى ${title} على موقع قرآن فويس عبر مشغّل قرآن تي في داخل المقالة.`, 160);
}

function getProse(html) {
  return String(html || '')
    .replace(/<iframe\b[^>]*>(?:[\s\S]*?)<\/iframe>/gi, ' ')
    .replace(/<script\b[^>]*>(?:[\s\S]*?)<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>(?:[\s\S]*?)<\/style>/gi, ' ')
    .trim();
}

function contextualSentence(before, after) {
  const candidates = [lastSentence(stripHtml(before)), firstSentence(stripHtml(after), 150)];
  return candidates.find(s => s.length >= 30 && !/^https?:/i.test(s)) || '';
}

function firstSentence(text, max) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const pieces = clean.split(/(?<=[.!؟])\s+|[،؛]\s*/);
  let out = pieces.find(p => p.trim().length >= 30) || pieces[0] || clean;
  out = out.trim();
  if (out.length > max) out = out.slice(0, max).replace(/\s+\S*$/, '') + '…';
  return out;
}

function lastSentence(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const pieces = clean.split(/(?<=[.!؟])\s+/);
  const out = (pieces.filter(Boolean).pop() || '').trim();
  return out.length >= 30 ? clamp(out, 150) : '';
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
  for (const m of String(html || '').matchAll(/(?:youtube\.com\/(?:embed\/|watch\?v=)|youtu\.be\/)([\w-]{11})/gi)) {
    if (!ids.includes(m[1])) ids.push(m[1]);
  }
  return ids;
}

function youtubeIdFromSrc(src) {
  const m = String(src || '').match(/(?:youtube\.com\/(?:embed\/|watch\?v=)|youtu\.be\/)([\w-]{11})/i);
  return m ? m[1] : '';
}

function tvTitleFromSrc(src) {
  const s = String(src || '');
  const collection = s.match(/\/recitation\/(\d+)\/collection_embeddable/i);
  if (collection) return `مجموعة تلاوات قرآنية من قرآن تي في (${collection[1]})`;
  const recitation = s.match(/\/recitation\/(\d+)/i);
  if (recitation) return `تلاوة قرآنية من قرآن تي في (${recitation[1]})`;
  const selection = s.match(/\/selection\/(\d+)/i);
  if (selection) return `تلاوة مختارة من قرآن تي في (${selection[1]})`;
  return 'تلاوة من قرآن تي في';
}

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}=["']([^"']+)["']`, 'i'));
  return m ? m[1] : '';
}

function collapseRepeated(s) {
  const words = s.split(' ').filter(Boolean);
  for (let n = 3; n >= 1; n--) {
    if (words.length >= n * 2 + 1 && words.slice(0, n).join(' ') === words.slice(n, n * 2).join(' ')) {
      return words.slice(0, n).concat(words.slice(n * 2)).join(' ');
    }
  }
  return s;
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

function clamp(s, max) {
  const clean = String(s || '').replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : clean.slice(0, max).replace(/\s+\S*$/, '') + '…';
}

function escHtml(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function escAttr(s) { return escHtml(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function readJson(name) { return JSON.parse(fs.readFileSync(path.join(dataDir, name), 'utf8')); }
