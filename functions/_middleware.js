import { redirectMap } from './_lib/redirect-map.js';

// Targeted middleware for legacy paths that use lowercase percent escapes.
// Pages' _redirects matcher does not see those raw lowercase forms, so the
// generated _routes.json sends only those paths here. Everything else stays
// static and does not consume Pages Functions quota.
const legacyArchivePrefixes = ['/tag/', '/author/', '/page/', '/المدونه/page/'];

export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);
  let pathname = url.pathname;
  try { pathname = decodeURI(pathname); } catch {}

  // Old WordPress archives (tags, authors, deep pagination) are not rebuilt.
  // Send them to the blog index instead of a dead 404.
  if (legacyArchivePrefixes.some(prefix => pathname === prefix.slice(0, -1) || pathname.startsWith(prefix))) {
    const dest = new URL('/blog/', url.origin);
    if (!dest.search && url.search) dest.search = url.search;
    return Response.redirect(dest.toString(), 301);
  }

  const target = redirectMap.path[pathname];
  if (target) {
    const dest = new URL(target, url.origin);
    if (!dest.search && url.search) dest.search = url.search;
    return Response.redirect(dest.toString(), 301);
  }
  return context.next();
}
