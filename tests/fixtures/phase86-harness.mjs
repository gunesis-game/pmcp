import {phase86Client,oauth,resource,redirect} from './phase86-client-wire.mjs';
import {phase86Https} from './phase86-https.mjs';
import {listenForPhase86Code} from './phase86-callback.mjs';
import {createHash, randomBytes} from 'node:crypto';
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
  let callback, code, verifier;
  // Mock administrative boundary accepts operation names only, never OAuth credentials.
  const admin = async operation => {
    if (operation !== (revoked === 0 ? 'initial' : 'cleanup') && operation !== 'cleanup') throw Error('admin-operation');
    revoked++;
    return options.unacknowledgedRevoke !== true || operation === 'cleanup';
  };
  const evidence=await run({
    now:schedule.now,waitUntil:schedule.waitUntil,
    preflight:async()=>{
      if (!preflight) return false;
      try {
        await client.register(AbortSignal.timeout(30000));
        const state=randomBytes(32).toString('base64url');
        verifier=randomBytes(32);
        const challenge=createHash('sha256').update(verifier.toString('base64url')).digest('base64url');
        const authorization=new URL(client.authorizationUrl(state,challenge));
        callback=await listenForPhase86Code(state,{port:0,timeout:2000});
        const target=new URL('/pmcp-oauth/callback',callback.origin);
        target.searchParams.set('state',authorization.searchParams.get('state'));
        target.searchParams.set('code','synthetic-code');
        if(options.invalidCallback===true) target.searchParams.set('state','x'.repeat(43));
        const response=await fetch(target,{redirect:'follow',signal:AbortSignal.timeout(2000)});
        await response.text();
        if(!response.ok) throw Error('callback');
        code=await callback.takeCode();
        return true;
      } catch {
        callback?.close();
        code?.fill(0);
        verifier?.fill(0);
        return false;
      }
    },
    tokenSignal:()=>AbortSignal.timeout(30000),
    issue:async signal=>{issued++;try{return await client.exchange(code.toString(),verifier.toString('base64url'),signal);}finally{code.fill(0);verifier.fill(0);callback.close();}},
    baseline:access=>client.probe(access),
    identify:async()=>true,
    revoke:async()=>admin(revoked===0?'initial':'cleanup'),
    probe:access=>client.probe(access),
    refresh:(signal,original)=>client.refresh(original,signal),
    destroy:async()=>{callback?.close();code?.fill(0);verifier?.fill(0);destroyed++;return true;}
  });
  return {mode:'synthetic-only',preflight,evidence,counts:{issued,refreshed,revoked,destroyed,probes}};
}
