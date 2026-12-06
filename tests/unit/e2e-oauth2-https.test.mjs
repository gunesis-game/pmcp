import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {oauthHttps} from '../fixtures/e2e-oauth2/https.mjs';
import {mcpRequestHeaders} from '../fixtures/e2e-oauth2/client-wire.mjs';

const pmcp = 'https://pmcp-rc.gunesis.net/mcp';
const tokenUrl = 'https://black-surf-581c.cloudflareaccess.com/cdn-cgi/access/oauth/token';
const probe = {url:pmcp, method:'POST', redirect:'error', credentials:'omit',
  headers:{'Content-Type':'application/json', Authorization:'Bearer dummy-access'}, body:'{}'};
const token = {...probe, url:tokenUrl, headers:{'Content-Type':'application/x-www-form-urlencoded'}, body:'dummy=true'};

function fake({statusCode=503, headers={'cache-control':'no-store'}, body='Request unavailable.', complete=true}={}) {
  const calls = [];
  function request(url, options, onResponse) {
    const outgoing = new EventEmitter();
    outgoing.end = value => {
      calls.push({url, options, value});
      const response = Object.assign(new PassThrough(), {statusCode, headers, complete});
      onResponse(response);
      response.end(body);
    };
    return outgoing;
  }
  return {calls, send:oauthHttps(request)};
}

test('e2e-oauth2 HTTPS sender opens one direct request and retains only needed response fields', async () => {
  const t = fake({statusCode:401, headers:{'www-authenticate':'Bearer dummy','set-cookie':['dummy-cookie']}, body:''});
  assert.deepEqual(await t.send(probe),{status:401,redirected:false,body:'',challenge:'Bearer dummy',cacheControl:undefined,contentType:undefined});
  assert.equal(t.calls.length,1);
  assert.equal(t.calls[0].options.agent,false);
  assert.equal(t.calls[0].options.rejectUnauthorized,true);
  assert.equal(t.calls[0].options.method,'POST');
  assert.equal(t.calls[0].options.headers['Content-Length'],'2');
  assert.equal(t.calls[0].options.signal.aborted,false);

  const refresh = fake({statusCode:400,headers:{'content-type':'application/json; charset=utf-8'},body:'{"error":"invalid_grant"}'});
  assert.deepEqual(await refresh.send(token),{status:400,redirected:false,body:{error:'invalid_grant'}});
  assert.equal(refresh.calls.length,1);
});

test('e2e-oauth2 HTTPS sender dispatches the client\'s own MCP request headers', async () => {
  const t = fake({statusCode:200, headers:{'content-type':'text/event-stream'}, body:'event: message\ndata: {}\n\n'});
  const answer = await t.send({...probe, headers:{...mcpRequestHeaders, Authorization:'Bearer dummy-access'}});
  assert.equal(answer.contentType, 'text/event-stream');
  assert.equal(t.calls[0].options.headers['MCP-Protocol-Version'], '2025-11-25');
});

test('e2e-oauth2 HTTPS sender never dispatches an unpinned, cookie-bearing or already cancelled request', async () => {
  const t = fake();
  for (const value of [
    {...probe,url:pmcp+'?unexpected=1'},
    {...probe,headers:{...probe.headers,Cookie:'dummy-cookie'}},
    {...token,headers:{...token.headers,Authorization:'Bearer wrong-destination'}},
    {...token,headers:{...token.headers,'MCP-Protocol-Version':'2025-11-25'}},
    {...probe,signal:AbortSignal.abort()}
  ]) await assert.rejects(t.send(value), /e2e-oauth2-request-/);
  assert.equal(t.calls.length,0);
});

test('e2e-oauth2 HTTPS sender rejects redirect, incomplete and oversized responses without retry', async () => {
  for (const config of [
    {statusCode:302,headers:{location:'https://example.invalid/'}},
    {complete:false},
    {body:'x'.repeat(1024 * 1024 + 1)}
  ]) {
    const t = fake(config);
    await assert.rejects(t.send(probe), /^Error: e2e-oauth2-response-unavailable$/);
    assert.equal(t.calls.length,1);
  }
});
