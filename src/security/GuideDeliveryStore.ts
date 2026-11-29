/** Only server-established, authenticated identities may be supplied here. */
export type GuideScope = Readonly<{
  principal: string;
  credentialId: string;
}>;

export interface GuideDeliveryStore {
  has(scope: GuideScope, version: string): Promise<boolean>;
  record(scope: GuideScope, version: string): Promise<void>;
  invalidateCredential(principal: string, credentialId: string): Promise<void>;
}
