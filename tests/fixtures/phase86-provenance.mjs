// Offline response classification; no network or raw evidence retention.
export function classifyAccess(response, expectedMetadata) {
  if (!response || response.redirected !== false) return 'unexpected';
  if (response.status === 503 && response.body === 'Request unavailable.' &&
      response.cacheControl === 'no-store') return 'worker-admitted';
  // Deliberately conservative subset of Bearer challenge syntax.
  if (response.status !== 401 || typeof response.challenge !== 'string' ||
      typeof expectedMetadata !== 'string') return 'unexpected';
  let url;
  try {url=new URL(expectedMetadata);} catch {return 'unexpected';}
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      url.pathname !== '/.well-known/cloudflare-access-protected-resource/') return 'unexpected';
  const match=/^Bearer\s+error="invalid_token",\s*resource_metadata="([^"\r\n]+)"$/i.exec(response.challenge);
  return match && match[1]===expectedMetadata ? 'access-rejected':'unexpected';
}
export function classifyRefresh(response) {
  if (!response || response.redirected !== false || response.status !== 400 ||
      response.body?.error !== 'invalid_grant' ||
      Object.hasOwn(response.body,'access_token') || Object.hasOwn(response.body,'refresh_token')) return 'ambiguous';
  return 'invalid_grant';
}
