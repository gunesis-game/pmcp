/** Deny-by-default policy seam. Call before reading or changing each collection,
 * including historical, dependency, usage, and search result access.
 * Persistence must enforce the same decision in the transaction.
 */
export class CollectionAuthorization {
  readonly #lookup: (principal: string, collection: string, action: "read" | "write") => Promise<boolean>;

  constructor(lookup: (principal: string, collection: string, action: "read" | "write") => Promise<boolean>) {
    if (typeof lookup !== "function") throw new Error("Permission lookup required.");
    this.#lookup = lookup;
  }

  async allows(identity: { principal: string; scopes: readonly string[] }, collection: string, action: "read" | "write") {
    if (action !== "read" && action !== "write") return false;
    if (!identity.principal || !identity.scopes.includes("pmcp:" + action) ||
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(collection)) return false;
    return (await this.#lookup(identity.principal, collection, action)) === true;
  }
}
