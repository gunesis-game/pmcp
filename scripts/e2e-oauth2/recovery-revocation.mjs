const accountIdPattern = /^[a-f0-9]{32}$/;
const appIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const tokenPattern = /^[A-Za-z0-9_-]{20,512}$/;
const maxResponseBytes = 8192;

async function acknowledged(response, signal) {
  if (response?.status !== 200 || response.redirected !== false ||
      !/^application\/json(?:[ \t]*;|$)/i.test(response.headers.get('content-type') ?? '') ||
      !response.body) {
    void response?.body?.cancel().catch(() => {});
    return false;
  }

  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, {once:true});
  try {
    const chunks = [];
    let size = 0;
    for (;;) {
      signal.throwIfAborted();
      const {done, value} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxResponseBytes) return false;
      chunks.push(value);
    }
    signal.throwIfAborted();
    const result = JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
    return result?.success === true && result.result === null &&
      Array.isArray(result.errors) && result.errors.length === 0 &&
      Array.isArray(result.messages) && result.messages.length === 0;
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}

// A separate runner can construct this boundary for one approved recovery request.
// The fixed acknowledgement says only that Cloudflare accepted the operation.
export class RecoveryRevocation {
  #endpoint;
  #token;
  #send;

  constructor({accountId, appId, token, approved} = {}, send = fetch) {
    if (approved !== true || typeof accountId !== 'string' || !accountIdPattern.test(accountId) ||
        typeof appId !== 'string' || !appIdPattern.test(appId) ||
        typeof token !== 'string' || !tokenPattern.test(token) || typeof send !== 'function') {
      throw Error('e2e-oauth2-recovery-configuration-rejected');
    }
    this.#endpoint = 'https://api.cloudflare.com/client/v4/accounts/' +
      accountId + '/access/apps/' + appId + '/revoke_tokens';
    this.#token = token;
    this.#send = send;
  }

  async revoke(signal) {
    if (!this.#token) throw Error('e2e-oauth2-recovery-attempt-used');
    const token = this.#token;
    this.#token = undefined;
    if (!(signal instanceof AbortSignal) || signal.aborted) {
      throw Error('e2e-oauth2-recovery-cancelled');
    }

    const deadline = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
    try {
      const response = await this.#send(this.#endpoint, {
        method:'POST', redirect:'error', credentials:'omit', signal:deadline,
        headers:{Authorization:'Bearer ' + token, Accept:'application/json'},
      });
      if (await acknowledged(response, deadline)) return true;
    } catch {
      // Provider bodies and transport exceptions can contain sensitive data.
    }
    throw Error(deadline.aborted ? 'e2e-oauth2-recovery-cancelled' : 'e2e-oauth2-recovery-unconfirmed');
  }
}
