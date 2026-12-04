import {phase86Client,oauth,resource,redirect} from './phase86-client-wire.mjs';
import {phase86Https} from './phase86-https.mjs';
import {EventEmitter} from 'node:events';
import {run} from './phase86-controller.mjs';
import {scheduler} from './phase86-scheduler.mjs';

// Self-contained synthetic execution only. No external transport or credentials.
export async function simulate(options = {}) {
  const checks = ['singlePrincipal','inactive','configVerified','clockVerified','cleanupReady'];
  const preflight = checks.every(k => options[k] === true);
  let clock=0, probes=0, issued=0, refreshed=0, revoked=0, destroyed=0;
  const schedule=scheduler(()=>clock,async ms=>{clock+=ms/1000;});
  const metadata='https://pmcp.gunesis.net/.well-known/cloudflare-access-protected-resource/mcp';
  const admitted={status:503,body:'Request unavailable.',cacheControl:'no-store',redirected:false};
  const rejected={status:401,challenge:'Bearer realm="OAuth", error="invalid_token", error_description="Missing or invalid access token", resource_metadata="'+metadata+'"',redirected:false};
  // Inject a fake HTTPS request implementation; no sockets or credentials.
  const client=phase86Client(phase86Https((url,requestOptions,receive)=>{
    const outgoing=new EventEmitter();
    outgoing.end=body=>{
      let reply;
      if(url===oauth+'registration') reply={status:201,body:{client_id:'synthetic-client',redirect_uris:[redirect],token_endpoint_auth_method:'none',grant_types:['authorization_code','refresh_token'],response_types:['code']}};
      else if(url===oauth+'token' && new URLSearchParams(body).get('grant_type')==='authorization_code') reply={status:200,body:{access_token:'synthetic-access',refresh_token:'synthetic-refresh',expires_in:900,token_type:'Bearer'}};
      else if(url===oauth+'token') {refreshed++;reply={status:400,body:{error:options.invalidRefresh===true?'unknown':'invalid_grant'}};}
      else if(url===resource) {
        if(requestOptions.headers.Authorization!=='Bearer synthetic-access') throw Error('synthetic continuity');
        reply=revoked===0?(options.invalidBaseline===true?{...admitted,body:'unexpected'}:admitted):(++probes>=4?(options.invalidRejection===true?{...rejected,challenge:''}:rejected):admitted);
      } else throw Error('synthetic destination');
      const response=new EventEmitter();
      response.statusCode=reply.status;
      response.complete=true;
      response.headers={'content-type':'application/json','www-authenticate':reply.challenge,'cache-control':reply.cacheControl};
      response.destroy=()=>{};
      receive(response);
      response.emit('data',Buffer.from(typeof reply.body==='string'?reply.body:JSON.stringify(reply.body??{})));
      response.emit('end');
    };
    outgoing.destroy=()=>{};
    return outgoing;
  }));
  const evidence=await run({
    now:schedule.now,waitUntil:schedule.waitUntil,
    preflight:async()=>preflight,
    tokenSignal:()=>AbortSignal.timeout(30000),
    issue:async signal=>{issued++;await client.register(signal);client.authorizationUrl('s'.repeat(43),'c'.repeat(43));return client.exchange('synthetic-code','v'.repeat(43),signal);},
    baseline:access=>client.probe(access),
    revoke:async()=>{revoked++;return true;},
    probe:access=>client.probe(access),
    refresh:(signal,original)=>client.refresh(original,signal),
    destroy:async()=>{destroyed++;return true;}
  });
  return {mode:'synthetic-only',preflight,evidence,counts:{issued,refreshed,revoked,destroyed,probes}};
}
