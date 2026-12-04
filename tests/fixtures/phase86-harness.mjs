import {classifyAccess,classifyRefresh} from './phase86-provenance.mjs';
import {run} from './phase86-controller.mjs';
import {scheduler} from './phase86-scheduler.mjs';

// Self-contained synthetic execution only. No external transport or credentials.
export async function simulate(options = {}) {
  const checks = ['singlePrincipal','inactive','configVerified','clockVerified','cleanupReady'];
  const preflight = checks.every(k => options[k] === true);
  let clock=0, probes=0, issued=0, refreshed=0, revoked=0, destroyed=0;
  const schedule=scheduler(()=>clock,async ms=>{clock+=ms/1000;});
  const metadata='https://synthetic.example/.well-known/cloudflare-access-protected-resource/mcp';
  const admitted={status:503,body:'Request unavailable.',cacheControl:'no-store',redirected:false};
  const rejected={status:401,challenge:'Bearer realm="OAuth", error="invalid_token", error_description="Missing or invalid access token", resource_metadata="'+metadata+'"',redirected:false};
  const evidence=await run({
    now:schedule.now,waitUntil:schedule.waitUntil,
    preflight:async()=>preflight,
    tokenSignal:()=>AbortSignal.timeout(30000),
    issue:async()=>{issued++;return {expiresIn:900,access:Buffer.from('synthetic-access'),refresh:Buffer.from('synthetic-refresh')};},
    baseline:async()=> classifyAccess(options.invalidBaseline===true?{...admitted,body:'unexpected'}:admitted,metadata),
    revoke:async()=>{revoked++;return true;},
    probe:async()=> classifyAccess(++probes>=4?(options.invalidRejection===true?{...rejected,challenge:''}:rejected):admitted,metadata),
    refresh:async()=>{refreshed++;return classifyRefresh({status:400,redirected:false,body:{error:options.invalidRefresh===true?'unknown':'invalid_grant'}});},
    destroy:async()=>{destroyed++;return true;}
  });
  return {mode:'synthetic-only',preflight,evidence,counts:{issued,refreshed,revoked,destroyed,probes}};
}
