import { DatabaseSync } from "node:sqlite";

type Event = "ingress_limited" | "operation_limited" | "concurrency_limited" | "authentication_denied" |
  "authentication_unavailable" | "host_denied" | "origin_denied" | "permission_denied" |
  "request_invalid" | "session_denied" | "session_limited" | "session_unavailable" |
  "protection_unavailable" | "guide_unavailable" | "handler_unavailable" | "execution_timeout" | "schema_denied";
const events = new Set<string>(["ingress_limited","operation_limited","concurrency_limited","authentication_denied",
  "authentication_unavailable","host_denied","origin_denied","permission_denied","request_invalid",
  "session_denied","session_limited","session_unavailable","protection_unavailable","guide_unavailable",
  "handler_unavailable","execution_timeout","schema_denied"]);
const operations = new Set(["search_guide","search_knowledge","get_knowledge","write_guide","write_knowledge"]);

/** Best-effort bounded diagnostics, never an authorization or durable audit authority. */
export class SqliteTelemetryStore {
  readonly #db: DatabaseSync;
  readonly #capacity: number;
  #dropped = 0;

  constructor(path: string, capacity = 10000) {
    if (typeof path !== "string" || !path.length || !Number.isSafeInteger(capacity) ||
        capacity < 1 || capacity > 100000) throw new Error("Invalid telemetry configuration.");
    this.#capacity = capacity;
    this.#db = new DatabaseSync(path);
    try {
      this.#db.exec(`
        PRAGMA busy_timeout = 0;
        PRAGMA trusted_schema = OFF;
        CREATE TABLE IF NOT EXISTS security_events (
          id INTEGER PRIMARY KEY,
          timestamp_ms INTEGER NOT NULL,
          event TEXT NOT NULL,
          operation TEXT NOT NULL
        ) STRICT;
      `);
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  record(event: Event, operation?: string): void {
    try {
      if (!events.has(event)) throw new Error("Invalid telemetry event.");
      const safeOperation = operation === undefined ? "" : operations.has(operation) ? operation : "unknown";
      this.#db.exec("BEGIN IMMEDIATE");
      try {
        this.#db.prepare("INSERT INTO security_events(timestamp_ms,event,operation) VALUES (?,?,?)")
          .run(Date.now(), event, safeOperation);
        this.#db.prepare(`
          DELETE FROM security_events WHERE id <= (
            SELECT id FROM security_events ORDER BY id DESC LIMIT 1 OFFSET ?
          )
        `).run(this.#capacity);
        this.#db.exec("COMMIT");
      } catch (error) {
        if (this.#db.isTransaction) this.#db.exec("ROLLBACK");
        throw error;
      }
    } catch {
      this.#dropped = Math.min(Number.MAX_SAFE_INTEGER, this.#dropped + 1);
    }
  }

  get droppedEvents() { return this.#dropped; }
  close() { this.#db.close(); }
}
