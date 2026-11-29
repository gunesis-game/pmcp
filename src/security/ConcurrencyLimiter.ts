import type { ConcurrencyStore } from "./ConcurrencyStore.ts";

/** One shared instance per deployment; keys are established by trusted adapters. */
export class ConcurrencyLimiter {
  readonly #store: ConcurrencyStore;
  readonly #global: number;
  readonly #principal: number;
  readonly #ingress: number;

  constructor(store: ConcurrencyStore, limits = { global: 128, principal: 4, ingress: 256 }) {
    if (Object.values(limits).some(n => !Number.isSafeInteger(n) || n < 1)) {
      throw new Error("Invalid concurrency limits.");
    }
    this.#store = store;
    this.#global = limits.global;
    this.#principal = limits.principal;
    this.#ingress = limits.ingress;
  }

  ingress() {
    return this.#store.acquire([{ key: "concurrency:ingress", limit: this.#ingress }]);
  }

  principal(identity: string) {
    if (typeof identity !== "string" || !identity.length || identity.length > 256) {
      throw new Error("Invalid trusted identity.");
    }
    return this.#store.acquire([
      { key: "concurrency:authenticated", limit: this.#global },
      { key: JSON.stringify(["concurrency:principal", identity]), limit: this.#principal }
    ]);
  }
}
