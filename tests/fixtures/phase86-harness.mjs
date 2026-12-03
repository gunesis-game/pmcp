import {run} from './phase86-controller.mjs';
import {scheduler} from './phase86-scheduler.mjs';

// Self-contained synthetic execution only. No external transport or credentials.
export async function simulate(options = {}) {
  const checks = ['singlePrincipal','inactive','configVerified','clockVerified','cleanupReady'];
  const preflight = checks.every(k => options[k] === true);
  let clock=0, probes=0, issued=0, refreshed=0, revoked=0, destroyed=0;
  const schedule=scheduler(()=>clock,async ms=>{clock+=ms/1000;});
  const evidence=await run({
    now:schedule.now,waitUntil:schedule.waitUntil,
    preflight:async()=>preflight,
    tokenSignal:()=>AbortSignal.timeout(30000),
    issue:async()=>{issued++;return {expiresIn:900,access:Buffer.from('synthetic-access'),refresh:Buffer.from('synthetic-refresh')};},
    baseline:async()=> 'worker-admitted',
    revoke:async()=>{revoked++;return true;},
    probe:async()=> ++probes>=4?'access-rejected':'worker-admitted',
    refresh:async()=>{refreshed++;return 'invalid_grant';},
    destroy:async()=>{destroyed++;return true;}
  });
  return {mode:'synthetic-only',preflight,evidence,counts:{issued,refreshed,revoked,destroyed,probes}};
}
