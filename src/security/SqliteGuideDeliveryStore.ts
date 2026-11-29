import { DatabaseSync } from "node:sqlite";
import type { GuideDeliveryStore, GuideScope } from "./GuideDeliveryStore.ts";

/** Temporary proof of delivery, never proof of authorization or comprehension. */
export class SqliteGuideDeliveryStore implements GuideDeliveryStore {
  readonly #db: DatabaseSync;
  readonly #capacity: number;
  readonly #clock: () => number;

  constructor(path: string, capacity = 10000, clock = Date.now) {
    if (typeof path !== "string" || !path.length || !Number.isSafeInteger(capacity) ||
        capacity < 1 || capacity > 100000 || typeof clock !== "function") throw new Error("Invalid guide storage configuration.");
    this.#capacity = capacity;
    this.#clock = clock;
    this.#db = new DatabaseSync(path);
    try {
      this.#db.exec(`
        PRAGMA busy_timeout = 50;
        PRAGMA trusted_schema = OFF;
        CREATE TABLE IF NOT EXISTS credential_guide_delivery (
          principal TEXT NOT NULL,
          credential TEXT NOT NULL,
          version TEXT NOT NULL,
          expires INTEGER NOT NULL,
          PRIMARY KEY (principal, credential, version)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS credential_guide_delivery_expiry ON credential_guide_delivery(expires);
        CREATE INDEX IF NOT EXISTS credential_guide_delivery_credential ON credential_guide_delivery(principal, credential);
      `);
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  async has(scope: GuideScope, version: string): Promise<boolean> {
    const key = this.#key(scope, version);
    const now = this.#now();
    return this.#db.prepare(`
      SELECT 1 FROM credential_guide_delivery
      WHERE principal = ? AND credential = ? AND version = ? AND expires > ?
    `).get(...key, now) !== undefined;
  }

  async record(scope: GuideScope, version: string): Promise<void> {
    const key = this.#key(scope, version);
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const now = this.#now();
      this.#db.prepare("DELETE FROM credential_guide_delivery WHERE expires <= ?").run(now);
      const existing = this.#db.prepare(`
        SELECT 1 FROM credential_guide_delivery WHERE principal = ? AND credential = ? AND version = ?
      `).get(...key);
      const count = this.#db.prepare("SELECT COUNT(*) AS total FROM credential_guide_delivery").get() as { total: number };
      if (!existing && count.total >= this.#capacity) throw new Error("Guide storage capacity reached.");
      // Expire since actual delivery, never since an ordinary write.
      this.#db.prepare(`
        INSERT INTO credential_guide_delivery VALUES (?, ?, ?, ?)
        ON CONFLICT(principal, credential, version)
        DO UPDATE SET expires = excluded.expires
      `).run(...key, now + 86400000);
      this.#db.exec("COMMIT");
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  async invalidateCredential(principal: string, credentialId: string): Promise<void> {
    this.#identity(principal);
    this.#identity(credentialId);
    this.#db.prepare("DELETE FROM credential_guide_delivery WHERE principal = ? AND credential = ?").run(principal, credentialId);
  }

  close() { this.#db.close(); }

  #identity(value: string) {
    if (typeof value !== "string" || !value.length || value.length > 256) throw new Error("Invalid guide identity.");
    return value;
  }

  #key(scope: GuideScope, version: string): [string, string, string] {
    return [this.#identity(scope.principal),this.#identity(scope.credentialId),this.#identity(version)];
  }

  #now() {
    const now = this.#clock();
    if (!Number.isSafeInteger(now) || now < 0 || now > Number.MAX_SAFE_INTEGER - 86400000) throw new Error("Invalid guide clock.");
    return now;
  }
}
