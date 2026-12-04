import { redirectMap } from './_lib/redirect-map.js';

// Targeted middleware for legacy paths that use lowercase percent escapes.
// Pages' _redirects matcher does not see those raw lowercase forms, so the
// generated _routes.json sends only those paths here. Everything else stays
// static and does not consume Pages Functions quota.
export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);
  let pathname = url.pathname;
  try { pathname = decodeURI(pathname); } catch {}
  const target = redirectMap.path[pathname];
  if (target) {
    const dest = new URL(target, url.origin);
    if (!dest.search && url.search) dest.search = url.search;
    return Response.redirect(dest.toString(), 301);
  }
  return context.next();
}
