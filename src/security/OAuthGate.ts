import { requireBearerAuth, getOAuthProtectedResourceMetadataUrl, oauthMetadataResponse,
  buildOAuthProtectedResourceMetadata, bearerAuthChallengeResponse, OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";
import type { AuthMetadataOptions, OAuthTokenVerifier } from "@modelcontextprotocol/server";

/** Standard MCP OAuth discovery and bearer gate. Metadata is the only anonymous route. */
export class OAuthGate {
  readonly #metadata: AuthMetadataOptions;
  readonly #metadataUrl: string;
  readonly #gate: ReturnType<typeof requireBearerAuth>;

  constructor(metadata: AuthMetadataOptions, verifier: OAuthTokenVerifier) {
    const resource = new URL(metadata.resourceServerUrl.href);
    if (resource.protocol !== "https:" || resource.username || resource.password || resource.search || resource.hash) {
      throw new Error("OAuth resource requires HTTPS.");
    }
    this.#metadata = { oauthMetadata: structuredClone(metadata.oauthMetadata), resourceServerUrl: resource,
      scopesSupported: ["pmcp:read", "pmcp:write"], resourceName: "PMCP" };
    buildOAuthProtectedResourceMetadata(this.#metadata);
    this.#metadataUrl = getOAuthProtectedResourceMetadataUrl(resource);
    this.#gate = requireBearerAuth({ verifier, expectedResource: resource,
      resourceMetadataUrl: this.#metadataUrl });
  }

  metadata(request: Request) {
    // Publish only SDK-generated protected resource metadata, not arbitrary AS metadata.
    if (new URL(request.url).pathname !== new URL(getOAuthProtectedResourceMetadataUrl(this.#metadata.resourceServerUrl)).pathname) return undefined;
    return oauthMetadataResponse(request, this.#metadata);
  }

  async authenticate(request: Request) {
    const header = request.headers.get("Authorization");
    if (header !== null && (header.length > 8200 || !/^Bearer [A-Za-z0-9._~+\\/-]+=*$/i.test(header))) {
      return this.#challenge();
    }
    const result = await this.#gate(request);
    if (result instanceof Response) {
      // The SDK represents OAuth server errors as HTTP 500. At this
      // resource server, an unavailable verifier must fail closed with 503.
      if(result.status>=500){
        try{await result.body?.cancel();}catch{/* Never expose SDK error details. */}
        return Response.json({error:"server_error",error_description:"Authentication unavailable"},{status:503,headers:{"Cache-Control":"no-store"}});
      }
      result.headers.set("Cache-Control", "no-store");
      return result;
    }
    const principal = result.extra?.principal;
    if (typeof principal !== "string" || !principal.length || principal.length > 256) {
      return this.#challenge();
    }
    return { principal, scopes: [...result.scopes], authInfo: result };
  }

  #challenge() {
    const response = bearerAuthChallengeResponse(new OAuthError(OAuthErrorCode.InvalidToken, "Invalid access token"),
      { resourceMetadataUrl: this.#metadataUrl });
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
