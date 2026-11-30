/** Shared byte budgets, enforced independently at each transport boundary. */
export class TransportLimits {
  static get requestBytes(){return 262144;}
  static get responseBytes(){return 1048576;}
}
