/** Atomic admission across all supplied scopes. Release must be idempotent. */
export interface ConcurrencyStore {
  acquire(scopes: readonly { key: string; limit: number }[]): Promise<(() => Promise<void>) | undefined>;
}
