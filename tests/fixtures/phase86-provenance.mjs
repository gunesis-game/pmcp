// Offline response classification; no network or raw evidence retention.
function bearerParameters(header) {
  const bearer=/^Bearer[ \t]+([^\r\n]+)$/i.exec(header);
  if (!bearer) return null;
  const attributes=new Map();
  const value=/[ \t]*(realm|error|error_description|resource_metadata)[ \t]*=[ \t]*"([^"\\\x00-\x1f\x7f]*)"[ \t]*(,|$)/iy;
  const parameters=bearer[1];
  while (value.lastIndex<parameters.length) {
    const match=value.exec(parameters);
    if (!match) return null;
    const key=match[1].toLowerCase();
    if (attributes.has(key) || (match[3]===',' && value.lastIndex===parameters.length)) return null;
    attributes.set(key,match[2]);
  }
  return attributes;
}

export function classifyAccess(response, expectedMetadata) {
  if (!response || response.redirected !== false) return 'unexpected';
  if (response.status === 503 && response.body === 'Request unavailable.' &&
      response.cacheControl === 'no-store') return 'worker-admitted';
  if (response.status !== 401 || typeof response.challenge !== 'string' ||
      typeof expectedMetadata !== 'string') return 'unexpected';
  let url;
  try {url=new URL(expectedMetadata);} catch {return 'unexpected';}
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      !['/.well-known/cloudflare-access-protected-resource/',
        '/.well-known/cloudflare-access-protected-resource/mcp'].includes(url.pathname)) return 'unexpected';
  const attributes=bearerParameters(response.challenge);
  return attributes?.get('error')==='invalid_token' && attributes.get('resource_metadata')===expectedMetadata
    ? 'access-rejected':'unexpected';
}
export function classifyRefresh(response) {
  if (!response || response.redirected !== false || response.status !== 400 ||
      response.body?.error !== 'invalid_grant' ||
      Object.hasOwn(response.body,'access_token') || Object.hasOwn(response.body,'refresh_token')) return 'ambiguous';
  return 'invalid_grant';
}
