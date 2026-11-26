import xml.etree.ElementTree as ET
import json, sys, collections, re
from urllib.parse import urlparse, parse_qs

src = sys.argv[1] if len(sys.argv) > 1 else r'C:\quranvoice\quranvoice.WordPress.2026-11-26.xml'
ns = {
    'wp': 'http://wordpress.org/export/1.2/',
    'content': 'http://purl.org/rss/1.0/modules/content/',
    'excerpt': 'http://wordpress.org/export/1.2/excerpt/',
    'dc': 'http://purl.org/dc/elements/1.1/',
}

tree = ET.parse(src)
root = tree.getroot()
channel = root.find('channel')
site_title = (channel.findtext('title') or '').strip()
site_link = (channel.findtext('link') or '').strip()
base_site = (channel.findtext('{http://wordpress.org/export/1.2/}base_site_url') or '').strip()
base_blog = (channel.findtext('{http://wordpress.org/export/1.2/}base_blog_url') or '').strip()

items = channel.findall('item')
type_status = collections.Counter()
cats = collections.Counter()
tags = collections.Counter()
post_samples = []
page_samples = []
attachments = []
old_links = []
for it in items:
    pt = (it.findtext('wp:post_type', default='', namespaces=ns) or '').strip()
    st = (it.findtext('wp:status', default='', namespaces=ns) or '').strip()
    type_status[(pt, st)] += 1
    title = (it.findtext('title') or '').strip()
    link = (it.findtext('link') or '').strip()
    pid = (it.findtext('wp:post_id', default='', namespaces=ns) or '').strip()
    name = (it.findtext('wp:post_name', default='', namespaces=ns) or '').strip()
    post_date = (it.findtext('wp:post_date', default='', namespaces=ns) or '').strip()
    for c in it.findall('category'):
        domain = c.attrib.get('domain','')
        nicename = c.attrib.get('nicename','')
        text = (c.text or '').strip()
        if domain == 'category':
            cats[(nicename,text)] += 1
        elif domain == 'post_tag':
            tags[(nicename,text)] += 1
    if pt == 'post' and st == 'publish':
        content = it.findtext('content:encoded', default='', namespaces=ns) or ''
        old_links.append({'id':pid,'name':name,'link':link,'title':title})
        if len(post_samples) < 5:
            post_samples.append({'id':pid,'name':name,'link':link,'title':title,'date':post_date,'content_len':len(content),'content_head':content[:300]})
    if pt == 'page' and st == 'publish':
        content = it.findtext('content:encoded', default='', namespaces=ns) or ''
        if len(page_samples) < 10:
            page_samples.append({'id':pid,'name':name,'link':link,'title':title,'date':post_date,'content_len':len(content)})
    if pt == 'attachment':
        att_url = (it.findtext('wp:attachment_url', default='', namespaces=ns) or '').strip()
        parent = (it.findtext('wp:post_parent', default='', namespaces=ns) or '').strip()
        if len(attachments) < 10:
            attachments.append({'id':pid,'name':name,'link':link,'att_url':att_url,'parent':parent,'status':st})

# old url patterns
patterns = collections.Counter()
for l in old_links:
    u = urlparse(l['link'])
    q = parse_qs(u.query)
    if 'p' in q: patterns['?p='] += 1
    if 'page_id' in q: patterns['?page_id='] += 1
    if u.path and not u.query: patterns['path'] += 1
    if '/?p=' in l['link'] or '?p=' in l['link']:
        pass

summary = {
    'site_title': site_title,
    'site_link': site_link,
    'base_site_url': base_site,
    'base_blog_url': base_blog,
    'total_items': len(items),
    'type_status': {f'{k[0]}:{k[1]}':v for k,v in type_status.most_common()},
    'categories': [{'nicename':k[0],'name':k[1],'count':v} for k,v in cats.most_common()],
    'tags_count': len(tags),
    'post_samples': post_samples,
    'page_samples': page_samples,
    'attachments_count': type_status.get(('attachment','inherit'),0)+type_status.get(('attachment','publish'),0),
    'attachment_samples': attachments,
    'old_link_patterns': dict(patterns),
    'sample_old_links': old_links[:15],
}
out = json.dumps(summary, ensure_ascii=False, indent=2)
if len(sys.argv) > 2:
    with open(sys.argv[2], 'w', encoding='utf-8') as f:
        f.write(out)
else:
    print(out)
