import { redirectMap } from './_lib/redirect-map.js';

// Scoped to the site root only (functions/index.js => "/").
// Legacy WordPress links such as "/?p=123" and "/?page_id=12" live at the root.
// Keeping this out of [[path]].js means article, image, CSS and audio requests
// never invoke a Pages Function, so they do not consume the shared
// Workers/Pages Functions daily request quota (100,000/day on Free).
export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);
  const p = url.searchParams.get('p');
  const pageId = url.searchParams.get('page_id');
  const target = (p && redirectMap.byId[p]) || (pageId && redirectMap.byPageId[pageId]);
  if (target) {
    const dest = new URL(target, url.origin);
    return Response.redirect(dest.toString(), 301);
  }
  return context.next();
}
