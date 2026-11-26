import { redirectMap } from './_lib/redirect-map.js';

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
