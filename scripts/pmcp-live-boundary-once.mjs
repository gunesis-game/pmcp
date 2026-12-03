import https from 'node:https';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const config = JSON.parse(readFileSync('wrangler.json','utf8'));
assert.equal(config.vars.PMCP_FREE_TIER_VERIFIED,'false');
assert.equal(config.workers_dev,false);
assert.equal(config.preview_urls,false);
const origin='https://pmcp.gunesis.net';
const issuer='https://black-surf-581c.cloudflareaccess.com';
const cases=[
 ['resource',origin+'/.well-known/oauth-protected-resource/mcp','GET'],
 ['issuer',origin+'/.well-known/oauth-authorization-server','GET'],
 ['mcp',origin+'/mcp','POST'],
 ['alternate','https://pmcp.gunesis-game.workers.dev/mcp','GET'],
 ['preview','https://71692651-pmcp.gunesis-game.workers.dev/mcp','GET']
];
for(const [label,url,method] of cases){
 const result=await new Promise(resolve=>{
  const body=method==='POST'?JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params:{}}):undefined;
  const req=https.request(url,{method,headers:{accept:'application/json, text/event-stream',...(body?{'content-type':'application/json','content-length':Buffer.byteLength(body)}:{})}},res=>{
   let size=0;const chunks=[];
   res.on('data',chunk=>{size+=chunk.length;if(size>65536){res.destroy();resolve({outcome:'body_limit',status:res.statusCode});}else chunks.push(chunk);});
   res.on('error',()=>resolve({outcome:'response_error',status:res.statusCode}));
   res.on('end',()=>{
    let data;try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{}
    const challenge=String(res.headers['www-authenticate']||'');
    resolve({outcome:'response',status:res.statusCode,redirect:res.statusCode>=300&&res.statusCode<400,bearerChallenge:/^Bearer\b/i.test(challenge),resourceMetadataExact:challenge.includes(origin+'/.well-known/oauth-protected-resource/mcp'),resourceExact:data?.resource===origin+'/mcp',issuerExact:data?.issuer===issuer,authorizationServerExact:Array.isArray(data?.authorization_servers)&&data.authorization_servers.includes(issuer),toolListPresent:Array.isArray(data?.result?.tools),toolCount:Array.isArray(data?.result?.tools)?data.result.tools.length:undefined});
   });
  });
  const timer=setTimeout(()=>{req.destroy();resolve({outcome:'timeout'});},10000);
  req.on('close',()=>clearTimeout(timer));
  req.on('error',()=>resolve({outcome:'transport_error'}));
  req.end(body);
 });
 console.log('PMCP_BOUNDARY '+JSON.stringify({label,...result}));
}
