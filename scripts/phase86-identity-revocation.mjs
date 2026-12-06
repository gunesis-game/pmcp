import {apiRoot, cloudflareResult, mailboxFingerprint, policyEmails} from './phase86-access-api.mjs';

const tokenPattern = /^[A-Za-z0-9_-]{20,512}$/;
const fingerprintPattern = /^[a-f0-9]{64}$/;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const maxBytes = 256 * 1024;
const maxUsers = 1000;
const maxReads = 16;

// Per-identity S1–S3 boundary for the independent recovery runner
// (https://github.com/gunesis-game/pmcp/blob/6cf82d4e3ac8f290c3e277d2826b5232cf24e802/docs/records/phase-86-per-identity-revocation-2026-12-05.md).
// - identities(): reads the PMCP Allow policy and selects the approved workflow
//   identity by fingerprint, so no mailbox secret reaches this runner.
// - sessions(): read-only; fingerprints of active sessions covering PMCP.
// - revokeWorkflow(): one `revoke_user` call for the workflow identity only.
// Email addresses, session nonces and provider bodies never leave this class.
export class Phase86IdentityRevocation {
  #token;
  #policyToken;
  #appId;
  #send;
  #workflowFingerprint;
  #workflow;
  #others;
  #reads = 0;
  #revoked = false;

  // e2e-oauth2 passes one per-run token for both reads (policyToken defaults to
  // it) and the stage application's id, read at run time.
  constructor({token, policyToken = token, appId, approved, workflowFingerprint} = {}, send = fetch) {
    if (approved !== true || typeof token !== 'string' || !tokenPattern.test(token) ||
        typeof policyToken !== 'string' || !tokenPattern.test(policyToken) ||
        typeof appId !== 'string' || !uuidPattern.test(appId) ||
        typeof workflowFingerprint !== 'string' || !fingerprintPattern.test(workflowFingerprint) ||
        typeof send !== 'function') {
      throw Error('phase86-identity-configuration-rejected');
    }
    this.#token = token;
    this.#policyToken = policyToken;
    this.#appId = appId;
    this.#send = send;
    this.#workflowFingerprint = workflowFingerprint;
  }

  async #get(path, signal, token = this.#token) {
    if (++this.#reads > maxReads) throw Error('read-budget');
    signal.throwIfAborted();
    return cloudflareResult(await this.#send(apiRoot + path, {
      method:'GET', redirect:'error', credentials:'omit', signal,
      headers:{Authorization:'Bearer ' + token, Accept:'application/json'},
    }), maxBytes);
  }

  #deadline(signal, ms) {
    if (!(signal instanceof AbortSignal) || signal.aborted) throw Error('phase86-identity-cancelled');
    return AbortSignal.any([signal, AbortSignal.timeout(ms)]);
  }

  async identities(signal) {
    const deadline = this.#deadline(signal, 15000);
    try {
      const app = await this.#get('/access/apps/' + this.#appId, deadline, this.#policyToken);
      if (app?.id !== this.#appId) throw Error('app');
      const emails = policyEmails(app);
      const workflow = emails.filter(email => mailboxFingerprint(email) === this.#workflowFingerprint);
      if (workflow.length !== 1) throw Error('workflow-identity');
      this.#workflow = workflow[0];
      this.#others = emails.filter(email => email !== this.#workflow);
      return {workflow:this.#workflowFingerprint, others:this.#others.map(mailboxFingerprint).sort()};
    } catch {
      throw Error(deadline.aborted ? 'phase86-identity-cancelled' : 'phase86-identity-unavailable');
    }
  }

  // which: 'workflow' or 'others'. Returns, per identity fingerprint, the sorted
  // fingerprints of that identity's active sessions that cover the PMCP app.
  // An admitted identity with no Access user record has no sessions.
  async sessions(which, signal) {
    const deadline = this.#deadline(signal, 30000);
    try {
      if (!this.#workflow || !['workflow','others'].includes(which)) throw Error('identities');
      const emails = which === 'workflow' ? [this.#workflow] : this.#others;
      // The full list is read and matched here so no address enters a URL.
      const users = await this.#get('/access/users?per_page=' + maxUsers, deadline);
      if (!Array.isArray(users) || users.length >= maxUsers) throw Error('users');
      const result = {};
      for (const email of emails) {
        const matches = users.filter(user => user?.email === email);
        if (matches.length > 1) throw Error('users');
        const sessions = [];
        if (matches.length === 1) {
          const id = matches[0].id ?? matches[0].uid;
          if (typeof id !== 'string' || !uuidPattern.test(id)) throw Error('users');
          const listed = await this.#get('/access/users/' + id + '/active_sessions', deadline);
          if (!Array.isArray(listed)) throw Error('sessions');
          for (const session of listed) {
            const {nonce, apps} = session?.metadata ?? {};
            if (typeof nonce !== 'string' || nonce.length === 0 || apps === null || typeof apps !== 'object') {
              throw Error('sessions');
            }
            if (Object.values(apps).some(app => app?.uid === this.#appId)) sessions.push(mailboxFingerprint(nonce));
          }
        }
        result[mailboxFingerprint(email)] = sessions.sort();
      }
      return result;
    } catch {
      throw Error(deadline.aborted ? 'phase86-identity-cancelled' : 'phase86-identity-unavailable');
    }
  }

  async revokeWorkflow(signal) {
    if (this.#revoked) throw Error('phase86-identity-attempt-used');
    this.#revoked = true;
    const deadline = this.#deadline(signal, 30000);
    try {
      if (!this.#workflow) throw Error('identities');
      const result = await cloudflareResult(await this.#send(apiRoot + '/access/organizations/revoke_user', {
        method:'POST', redirect:'error', credentials:'omit', signal:deadline,
        headers:{Authorization:'Bearer ' + this.#token, Accept:'application/json',
          'Content-Type':'application/json'},
        body:JSON.stringify({email:this.#workflow}),
      }), 8192);
      if (result === true) return true;
    } catch {
      // Provider bodies and transport exceptions can contain sensitive data.
    }
    throw Error(deadline.aborted ? 'phase86-identity-cancelled' : 'phase86-identity-unconfirmed');
  }
}
