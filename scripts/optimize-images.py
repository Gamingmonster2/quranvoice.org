#!/usr/bin/env python3
"""Download external article images and build optimized local WebP copies.

The original WXR uploads are already stored under public/wp-content/uploads.
This script keeps those originals for link compatibility, but generates smaller
WebP versions for every image used in the static pages and records a URL -> file
map in data/image-map.json. The build rewrites image URLs to those local files
and adds lazy loading plus intrinsic dimensions.
"""
from __future__ import annotations

import hashlib
import html
import io
import json
import re
import shutil
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = None
ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / 'public'
UPLOADS = PUBLIC / 'wp-content' / 'uploads'
OUT_DIR = PUBLIC / 'media' / 'img'
MAP_FILE = ROOT / 'data' / 'image-map.json'
DATA_DIR = ROOT / 'data'
MAX_SIDE = 1280
QUALITY = 82

URL_RE = re.compile(
    r'https?://[^\s"\'<>\\\)\}]+?\.(?:jpe?g|png|webp|gif)(?:\?[^\s"\'<>\\\)\}]*)?',
    re.I,
)
REL_RE = re.compile(r'(?<![\w/])/(?:wp-content/uploads|media)/[^\s"\'<>\\\)\}]+?\.(?:jpe?g|png|webp|gif)', re.I)
IMG_TAG_RE = re.compile(r'<img\b[^>]*>', re.I)
IMG_URL_ATTR_RE = re.compile(r'\b(?:src|srcset|data-src|data-original)=["\']([^"\']+)["\']', re.I)
IMG_EXT = {'.jpg', '.jpeg', '.png', '.webp', '.gif', '.ico'}
LOCAL_HOSTS = {'quranvoice.org', 'www.quranvoice.org'}

mapping: dict[str, dict] = {}
if MAP_FILE.exists():
    mapping = json.loads(MAP_FILE.read_text(encoding='utf-8'))

stats = {'candidates': 0, 'local': 0, 'external': 0, 'created': 0, 'reused': 0, 'failed': 0, 'skipped': 0}


def clean_url(raw: str) -> str:
    value = html.unescape(raw.strip())
    return value.rstrip('.,;:)]}\'')


def local_file_for_url(url: str) -> Path | None:
    parts = urllib.parse.urlsplit(url)
    if not parts.netloc:
        path = urllib.parse.unquote(parts.path)
        if path.startswith('/wp-content/uploads/'):
            return PUBLIC / path.lstrip('/')
        return None
    host = parts.netloc.lower()
    if host not in LOCAL_HOSTS:
        return None
    path = urllib.parse.unquote(parts.path)
    if not path.startswith('/wp-content/uploads/'):
        return None
    return PUBLIC / path.lstrip('/')


def download(url: str) -> bytes:
    # urllib requires an ASCII URL; percent-encode non-ASCII path characters
    # (many WXR upload filenames are Arabic) while keeping URL delimiters.
    parts = urllib.parse.urlsplit(url)
    safe_url = urllib.parse.urlunsplit((
        parts.scheme,
        parts.netloc,
        urllib.parse.quote(parts.path, safe="/%:@&=+$,;~!*'()"),
        parts.query,
        parts.fragment,
    ))
    req = urllib.request.Request(safe_url, headers={'User-Agent': 'Mozilla/5.0 (quranvoice static migration)'})
    last = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as res:
                return res.read()
        except Exception as exc:  # noqa: BLE001 - report after retries
            last = exc
            time.sleep(1 + attempt)
    raise RuntimeError(str(last))


def output_path(source_key: str, filename: str) -> Path:
    digest = hashlib.sha256(source_key.encode('utf-8')).hexdigest()[:16]
    stem = Path(urllib.parse.unquote(filename)).stem
    slug = re.sub(r'[^A-Za-z0-9_-]+', '-', stem).strip('-')[:48] or 'image'
    return OUT_DIR / f'{slug}-{digest}.webp'


def optimize(data: bytes, dest: Path) -> dict | None:
    with Image.open(io.BytesIO(data)) as opened:
        img = ImageOps.exif_transpose(opened)
        has_alpha = 'A' in img.getbands() or 'transparency' in img.info
        img = img.convert('RGBA' if has_alpha else 'RGB')
        img.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
        dest.parent.mkdir(parents=True, exist_ok=True)
        img.save(dest, 'WEBP', quality=QUALITY, method=5)
        return {'width': img.width, 'height': img.height}


def add_mapping(keys: set[str], dest: Path, dims: dict) -> None:
    web_path = '/' + dest.relative_to(PUBLIC).as_posix()
    entry = {'path': web_path, 'width': dims['width'], 'height': dims['height']}
    for key in keys:
        if key:
            mapping[key] = entry
            mapping[html.unescape(key)] = entry
            if '&' in key:
                mapping[key.replace('&', '&amp;')] = entry
    if 'captured-at-daybreak' in dest.name.lower():
        shutil.copyfile(dest, OUT_DIR / 'home-hero.webp')


def with_webp_suffix(urls: set[str]) -> set[str]:
    return {url + '.webp' for url in urls if url and not url.lower().endswith('.webp')}


def process(source_key: str, source: bytes | Path, filename: str, extra_keys: set[str] | None = None) -> None:
    keys = [source_key]
    for key in extra_keys or []:
        if key not in keys:
            keys.append(key)
    cached = mapping.get(source_key)
    cached_path = cached.get('path') if isinstance(cached, dict) else None
    if cached_path and Path(PUBLIC / str(cached_path).lstrip('/')).is_file():
        cached_file = PUBLIC / str(cached_path).lstrip('/')
        with Image.open(cached_file) as existing:
            dims = {'width': existing.width, 'height': existing.height}
        add_mapping(keys, cached_file, dims)
        stats['reused'] += 1
        return
    dest = output_path(source_key, filename)
    try:
        if isinstance(source, Path):
            if not source.is_file():
                stats['failed'] += 1
                print(f'MISSING {source}')
                return
            data = source.read_bytes()
        else:
            data = source
        if dest.exists():
            with Image.open(dest) as existing:
                dims = {'width': existing.width, 'height': existing.height}
            stats['reused'] += 1
        else:
            dims = optimize(data, dest)
            if not dims:
                stats['failed'] += 1
                return
            stats['created'] += 1
        add_mapping(keys, dest, dims)
    except Exception as exc:  # noqa: BLE001
        stats['failed'] += 1
        print(f'FAILED {source_key[:120]}: {exc}')


# 1) Every original WXR upload gets a stable optimized copy.
for file in sorted(UPLOADS.rglob('*')):
    if not file.is_file() or file.suffix.lower() not in IMG_EXT:
        continue
    rel = '/' + file.relative_to(PUBLIC).as_posix()
    abs_url = 'https://quranvoice.org' + rel
    www_url = 'https://www.quranvoice.org' + rel
    aliases = {rel, www_url} | with_webp_suffix({rel, abs_url, www_url})
    process(abs_url, file, file.name, aliases)

# 2) External images referenced by published posts/pages are fetched once.
content = ''
for name in ('posts.json', 'pages.json'):
    items = json.loads((DATA_DIR / name).read_text(encoding='utf-8'))
    for item in items:
        if item.get('status') == 'publish':
            content += '\n' + str(item.get('content') or '')
external: set[str] = set()
missing_uploads: set[str] = set()
tag_urls: set[str] = set()
# URL_RE only sees file extensions, so extensionless CDN images (picsum,
# archive.org thumbnails, Google thumbnails) used to be skipped. Read the
# actual <img> attributes as well, including every srcset candidate.
for tag in IMG_TAG_RE.finditer(content):
    for attr in IMG_URL_ATTR_RE.finditer(tag.group(0)):
        name = attr.group(0).split('=', 1)[0].strip().lower()
        value = clean_url(attr.group(1))
        if not value:
            continue
        if name == 'srcset':
            for part in value.split(','):
                pieces = part.strip().split()
                if pieces:
                    tag_urls.add(clean_url(pieces[0]))
        else:
            tag_urls.add(value)

for raw in list(URL_RE.findall(content)) + list(REL_RE.findall(content)) + sorted(tag_urls):
    url = clean_url(raw)
    if not url.startswith('http') and not url.startswith('/'):
        continue
    local = local_file_for_url(url)
    if local:
        # WordPress intermediate sizes (e.g. -1024x615.png) are not always part
        # of the WXR attachment list. Fetch any that are missing from the live
        # origin so the static site does not serve broken images.
        if not local.is_file():
            missing_uploads.add(url)
        continue
    if url.startswith('/'):
        continue
    external.add(url)

for url in sorted(missing_uploads):
    rel = url if url.startswith('/') else urllib.parse.urlsplit(url).path
    abs_url = 'https://quranvoice.org' + rel
    www_url = 'https://www.quranvoice.org' + rel
    local = PUBLIC / rel.lstrip('/')
    stats['external'] += 1
    try:
        local.parent.mkdir(parents=True, exist_ok=True)
        local.write_bytes(download(abs_url))
        aliases = {rel, www_url} | with_webp_suffix({rel, abs_url, www_url})
        process(abs_url, local, local.name, aliases)
    except Exception as exc:  # noqa: BLE001
        stats['failed'] += 1
        print(f'UPLOAD FAILED {abs_url[:120]}: {exc}')

for url in sorted(external):
    stats['external'] += 1
    if url in mapping and Path(PUBLIC / str(mapping[url]['path']).lstrip('/')).exists():
        stats['reused'] += 1
        continue
    try:
        process(url, download(url), urllib.parse.urlsplit(url).path.rsplit('/', 1)[-1])
    except Exception as exc:  # noqa: BLE001
        stats['failed'] += 1
        print(f'DOWNLOAD FAILED {url[:120]}: {exc}')

# Some WXR content points to a WebP copy while keeping the original extension
# (image.jpg.webp). Reuse the already optimized original for that URL spelling.
for key, entry in list(mapping.items()):
    if not isinstance(entry, dict) or not entry.get('path'):
        continue
    match = re.search(r'(\.(?:jpe?g|png|gif|ico))(?=\?|$)', key, re.I)
    if not match:
        continue
    alias = key[:match.end(1)] + '.webp' + key[match.end(1):]
    mapping[alias] = entry
    if '&' in alias:
        mapping[alias.replace('&', '&amp;')] = entry

stats['candidates'] = len(list(UPLOADS.rglob('*'))) + len(external) + len(missing_uploads)
MAP_FILE.write_text(json.dumps(mapping, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
print(json.dumps(stats, ensure_ascii=False))
print(f'Wrote {MAP_FILE} with {len(mapping)} URL variants')
