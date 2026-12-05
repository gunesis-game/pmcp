import {redirect} from '../tests/fixtures/phase86-client-wire.mjs';
import {qualifiedCiNote} from './ci/evidence-note.mjs';

// Pure comparison of independently observed and explicitly approved state.
// No default approval, provider transport, or credential handling.
const sha=value=>typeof value==='string' && /^[a-f0-9]{40}$/.test(value);
const uuid=value=>typeof value==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const fingerprint=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const exactList=(actual,expected)=>Array.isArray(actual) && actual.length===expected.length &&
  new Set(actual).size===actual.length && expected.every(v=>actual.includes(v));

export function livePreflight(expected,observed){
  if(!expected || !observed || !sha(expected.main) || !uuid(expected.activeVersion) ||
     !fingerprint(expected.mailboxFingerprint) || !Array.isArray(expected.admittedMailboxes) ||
     expected.admittedMailboxes.length<1 || !expected.admittedMailboxes.every(fingerprint) ||
     new Set(expected.admittedMailboxes).size!==expected.admittedMailboxes.length ||
     // The workflow signs in as an ordinary admitted identity, never a special one.
     !expected.admittedMailboxes.includes(expected.mailboxFingerprint) ||
     !Array.isArray(expected.callbacks) || expected.callbacks.length!==3 ||
     new Set(expected.callbacks).size!==3 || !expected.callbacks.includes(redirect) ||
     !expected.callbacks.includes('https://oauth-callbacks.cloudflareaccess.com/cdn-cgi/access/outbound-oauth-callback')) return false;
  // The account-specific dashboard callback is supplied by the approved
  // configuration, not guessed from a historical observation.
  const dashboard=expected.callbacks.find(v=>v!==redirect &&
    v!=='https://oauth-callbacks.cloudflareaccess.com/cdn-cgi/access/outbound-oauth-callback');
  if(typeof dashboard!=='string' ||
     !/^https:\/\/dash\.cloudflare\.com\/[a-f0-9]{32}\/one\/access-controls\/ai-controls\/mcp-server\/oauth-callback\/pmcp$/.test(dashboard)) return false;
  return expected.approved===true && observed.main===expected.main &&
    observed.checkout===expected.main &&
    qualifiedCiNote(observed.ciNote,expected.main,'gunesis-game/pmcp') &&
    observed.activeVersion===expected.activeVersion && observed.activeTraffic===100 &&
    observed.freeTierVerified==='false' && observed.securityGateClosed===true &&
    observed.activationGateClosed===true &&
    observed.managedOAuth===true && observed.dynamicRegistration===true &&
    observed.allowAnyLocalhost===false && observed.allowAnyLoopback===false &&
    observed.accountMembersOnly===false && observed.identityProvider==='onetimepin' &&
    exactList(observed.mailboxFingerprints,expected.admittedMailboxes) &&
    // Per-identity S1: no Access application but PMCP admits the workflow identity.
    observed.workflowExclusive===true &&
    exactList(observed.callbacks,expected.callbacks) && observed.workersDev===false &&
    observed.previewUrls===false;
}

// Re-read on every invocation; an exception or incomplete observation denies.
// The reader must be independently qualified before live wiring is enabled.
export function createLivePreflight(expected,read){
  return async request=>{
    try{
      if(request?.redirect!==redirect || typeof read!=='function') return false;
      return livePreflight(expected,await read());
    }catch{return false;}
  };
}
