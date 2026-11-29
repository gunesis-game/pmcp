type Credential = {
  principal: string;
  credentialId: string;
  expiresAt: number;
  revoked: boolean;
};

/** Verifies high-entropy opaque bearer tokens via a digest-indexed credential store.
 * Store only SHA-256 digests of randomly generated 256-bit tokens, never raw tokens.
 * This is for explicitly configured private credentials, not an OAuth authorization server.
 */
export class BearerCredentialVerifier {
  readonly #lookup: (digest: string) => Promise<Credential | undefined>;
  readonly #clock: () => number;

  constructor(lookup: (digest: string) => Promise<Credential | undefined>, clock = Date.now) {
    if (typeof lookup !== "function") throw new Error("Credential lookup required.");
    this.#lookup = lookup;
    this.#clock = clock;
  }

  async authenticate(request: Request) {
    const authorization = request.headers.get("Authorization") ?? "";
    // 32 random bytes encoded as 64 lowercase hexadecimal characters.
    const match = /^Bearer ([a-f0-9]{64})$/i.exec(authorization);
    if (!match || match[1] !== match[1].toLowerCase()) return undefined;
    const bytes = new TextEncoder().encode(match[1]);
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const digest = Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
    const record = await this.#lookup(digest);
    if (!record || record.revoked !== false || !Number.isFinite(record.expiresAt) ||
        record.expiresAt <= this.#clock() || typeof record.principal !== "string" ||
        !record.principal.length || record.principal.length > 256 ||
        typeof record.credentialId !== "string" || !record.credentialId.length ||
        record.credentialId.length > 256) return undefined;
    return { principal: record.principal, credentialId: record.credentialId };
  }
}
