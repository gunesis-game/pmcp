/** Shared byte budgets, enforced independently at each transport boundary. */
export class TransportLimits {
  static readonly requestBytes=262144;
  static readonly responseBytes=1048576;
}
