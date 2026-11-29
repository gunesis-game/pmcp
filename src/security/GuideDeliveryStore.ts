/** Only server-established, authenticated identities may be supplied here. */
export type GuideScope = Readonly<{
  transport: "mcp" | "http";
  principal: string;
  credentialId: string;
  sessionId?: string;
}>;

export interface GuideDeliveryStore {
  has(scope: GuideScope, version: string): Promise<boolean>;
  record(scope: GuideScope, version: string): Promise<void>;
  invalidateCredential(principal: string, credentialId: string): Promise<void>;
  invalidateSession(scope: GuideScope): Promise<void>;
}
