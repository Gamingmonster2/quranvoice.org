export function getQueryRedirect(url, map) {
  const p = url.searchParams.get('p');
  if (p && map.byId && map.byId[p]) return map.byId[p];
  const pageId = url.searchParams.get('page_id');
  if (pageId && map.byPageId && map.byPageId[pageId]) return map.byPageId[pageId];
  return null;
}
