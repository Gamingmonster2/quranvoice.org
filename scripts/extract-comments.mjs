import fs from 'node:fs';
import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';

const src = process.argv[2] || 'C:\\quranvoice\\quranvoice.WordPress.2026-11-26.xml';
const outDir = path.resolve('data');
fs.mkdirSync(outDir, { recursive: true });

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  cdataPropName: '__cdata',
  preserveOrder: false,
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
  removeNSPrefix: false
});

const doc = parser.parse(fs.readFileSync(src, 'utf8'));
const channel = doc?.rss?.channel;
if (!channel) throw new Error('Invalid WXR: missing rss.channel');

const items = asArray(channel.item);
const byPost = new Map();
let approved = 0;

for (const item of items) {
  const postId = textOf(item['wp:post_id']).trim();
  const postStatus = textOf(item['wp:status']).trim();
  if (!postId || postStatus !== 'publish') continue;

  for (const raw of asArray(item['wp:comment'])) {
    const status = textOf(raw['wp:comment_approved']).trim();
    const type = textOf(raw['wp:comment_type']).trim() || 'comment';
    const content = textOf(raw['wp:comment_content']).trim();
    if (status !== '1' || type !== 'comment' || !content) continue;

    const comment = {
      id: textOf(raw['wp:comment_id']).trim(),
      author: textOf(raw['wp:comment_author']).trim(),
      date: textOf(raw['wp:comment_date']).trim(),
      parent: textOf(raw['wp:comment_parent']).trim(),
      content
    };
    if (!byPost.has(postId)) byPost.set(postId, []);
    byPost.get(postId).push(comment);
    approved++;
  }
}

const output = {};
for (const [postId, comments] of byPost) {
  comments.sort((a, b) => (a.date || '').localeCompare(b.date || '') || Number(a.id) - Number(b.id));
  output[postId] = comments;
}

fs.writeFileSync(path.join(outDir, 'comments.json'), JSON.stringify(output, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({
  approvedComments: approved,
  postsWithComments: byPost.size,
  output: path.join(outDir, 'comments.json')
}, null, 2));

function asArray(value) {
  return value == null ? [] : Array.isArray(value) ? value : [value];
}

function textOf(value) {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (typeof value === 'object') {
    if ('__cdata' in value) return asArray(value.__cdata).map(textOf).join('');
    if ('#text' in value) return textOf(value['#text']);
  }
  return '';
}
