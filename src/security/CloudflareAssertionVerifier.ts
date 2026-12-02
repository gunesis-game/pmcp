import { TrustedJwt } from "./TrustedJwt.ts";
import { IdentityPermissions } from "./IdentityPermissions.ts";
import { OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";

/** Cloudflare application assertion verifier. Edge audience must be supplied
 * by the Worker invocation context, never by caller headers. This component
 * alone does not establish Managed OAuth revocation or ingress provenance.
 */
export class CloudflareAssertionVerifier {
  readonly #issuer:string;
  readonly #audience:string;
  readonly #jwt:TrustedJwt;
  readonly #permissions:IdentityPermissions;
  readonly #observe?:(stage:"KEY_FETCH"|"KEY_RESPONSE"|"KEY_DECODE"|"KEY_READY"|"PRINCIPAL_DERIVATION")=>void;

  constructor(config:{issuer:string;audience:string;permissions:IdentityPermissions},clock?:()=>number,observe?:(stage:"KEY_FETCH"|"KEY_RESPONSE"|"KEY_DECODE"|"KEY_READY"|"PRINCIPAL_DERIVATION")=>void){
    const issuer=new URL(config.issuer);
    if(issuer.protocol!=="https:"||issuer.origin!==config.issuer||!(/^[a-z0-9-]+\.cloudflareaccess\.com$/).test(issuer.hostname)||
      !(/^[a-f0-9]{64}$/).test(config.audience)||!config.permissions)
      throw new Error("Invalid Cloudflare Access configuration.");
    this.#issuer=config.issuer;
    this.#audience=config.audience;
    this.#observe=observe;
    this.#jwt=new TrustedJwt(issuer.origin+"/cdn-cgi/access/certs",clock,observe);
    this.#permissions=config.permissions;
  }

  async verify(assertion:string,edgeAudience:unknown){
    const invalid=()=>new OAuthError(OAuthErrorCode.InvalidToken,"Invalid access token");
    if(edgeAudience!==this.#audience)throw invalid();
    const payload=await this.#jwt.verify(assertion,{
      issuer:this.#issuer,audience:this.#audience,algorithms:["RS256"],
      requiredClaims:["exp","iat","sub","type"]
    });
    const {sub,exp,iat,aud,type}=payload;
    if(type!=="app"||!Array.isArray(aud)||aud.length!==1||aud[0]!==this.#audience||
      typeof sub!=="string"||!sub.length||sub.length>128||
      typeof exp!=="number"||typeof iat!=="number"||!Number.isSafeInteger(exp)||!Number.isSafeInteger(iat)||
      iat>Date.now()/1000||exp<=iat||exp<=Date.now()/1000)throw invalid();
    this.#observe?.("PRINCIPAL_DERIVATION");
    const principal=await TrustedJwt.principal(this.#issuer,sub);
    const scopes=this.#permissions.forPrincipal(principal);
    if(!scopes.length||exp<=Date.now()/1000)throw invalid();
    return {principal,scopes,expiresAt:exp};
  }
}
