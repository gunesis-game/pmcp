import { requireBearerAuth, getOAuthProtectedResourceMetadataUrl, oauthMetadataResponse,
  buildOAuthProtectedResourceMetadata } from "@modelcontextprotocol/server";
import type { AuthMetadataOptions, OAuthTokenVerifier } from "@modelcontextprotocol/server";

/** Standard MCP OAuth discovery and bearer gate. Metadata is the only anonymous route. */
export class OAuthGate {
  readonly #metadata: AuthMetadataOptions;
  readonly #gate: ReturnType<typeof requireBearerAuth>;

  constructor(metadata: AuthMetadataOptions, verifier: OAuthTokenVerifier) {
    const resource = new URL(metadata.resourceServerUrl.href);
    if (resource.protocol !== "https:" || resource.username || resource.password || resource.search || resource.hash) {
      throw new Error("OAuth resource requires HTTPS.");
    }
    this.#metadata = { oauthMetadata: structuredClone(metadata.oauthMetadata), resourceServerUrl: resource,
      scopesSupported: ["pmcp:read", "pmcp:write"], resourceName: "PMCP" };
    buildOAuthProtectedResourceMetadata(this.#metadata);
    this.#gate = requireBearerAuth({ verifier, expectedResource: resource,
      resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(resource) });
  }

  metadata(request: Request) {
    // Publish only SDK-generated protected resource metadata, not arbitrary AS metadata.
    if (new URL(request.url).pathname !== new URL(getOAuthProtectedResourceMetadataUrl(this.#metadata.resourceServerUrl)).pathname) return undefined;
    return oauthMetadataResponse(request, this.#metadata);
  }

  async authenticate(request: Request) {
    const result = await this.#gate(request);
    if (result instanceof Response) return result;
    const principal = result.extra?.principal;
    if (typeof principal !== "string" || !principal.length || principal.length > 256) {
      return new Response(null, { status: 401, headers: { "WWW-Authenticate": "Bearer", "Cache-Control": "no-store" } });
    }
    return { principal, credentialId: result.clientId, scopes: [...result.scopes], authInfo: result };
  }
}
