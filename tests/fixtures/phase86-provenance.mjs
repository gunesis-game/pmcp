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

// A JSON-RPC result for request id 1 from the PMCP server, or null.
// The MCP SDK answers a 2025 protocol request as JSON or as one SSE event,
// even in JSON response mode; either must carry exactly one JSON-RPC message.
function rpcMessage(response) {
  if (!/^text\/event-stream(?:[ \t]*;|$)/i.test(response.contentType ?? '')) return response.body;
  const data = response.body.replace(/\r\n/g, '\n').split('\n').filter(line => line.startsWith('data:'));
  if (data.length !== 1) throw Error('sse');
  return data[0].slice(5).trimStart();
}
function rpcResult(response) {
  if (response?.status !== 200 || response.redirected !== false || typeof response.body !== 'string') return null;
  try {
    const body = JSON.parse(rpcMessage(response));
    return body?.jsonrpc === '2.0' && body.id === 1 && !Object.hasOwn(body, 'error') &&
      body.result && typeof body.result === 'object' ? body.result : null;
  } catch { return null; }
}

// Admitted: Access let the bearer through and the Worker answered a real MCP
// initialize as the PMCP server (e2e-oauth2, #24). Rejected: Access refused it.
export function classifyAccess(response, expectedMetadata) {
  if (!response || response.redirected !== false) return 'unexpected';
  if (response.status === 200) {
    const result = rpcResult(response);
    return result?.serverInfo?.name === 'pmcp' && typeof result.protocolVersion === 'string' &&
      result.capabilities?.tools ? 'worker-admitted' : 'unexpected';
  }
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
// Real MCP calls with the issued token: tools/list must name exactly PMCP's
// five tools, and tools/call search_guide must return content without an error.
export const toolNames = ['get_knowledge', 'search_guide', 'search_knowledge', 'write_guide', 'write_knowledge'];
export function classifyCalls(list, call) {
  const tools = rpcResult(list)?.tools;
  const names = Array.isArray(tools) ? tools.map(tool => tool?.name).sort() : [];
  const result = rpcResult(call);
  return names.join(',') === toolNames.join(',') && result?.isError !== true &&
    Array.isArray(result?.content) && result.content.length > 0 ? 'mcp-calls-passed' : 'mcp-calls-failed';
}
export function classifyRefresh(response) {
  if (!response || response.redirected !== false || response.status !== 400 ||
      response.body?.error !== 'invalid_grant' ||
      Object.hasOwn(response.body,'access_token') || Object.hasOwn(response.body,'refresh_token')) return 'ambiguous';
  return 'invalid_grant';
}
