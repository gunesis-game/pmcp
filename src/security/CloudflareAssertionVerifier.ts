import { TrustedJwt } from "./TrustedJwt.ts";
import { OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";

/** Gmail addresses only: PMCP identities must always be Gmail mailboxes. */
const gmail=/^[a-z0-9]+(?:\.[a-z0-9]+)*@gmail\.com$/;

/** Cloudflare application assertion verifier. Edge audience must be supplied
 * by the Worker invocation context, never by caller headers. Every identity the
 * Access application policy admits receives repository-wide read and write; the
 * Access policy is the sole membership decision. Every admitted assertion must
 * carry an email claim that is a Gmail address, otherwise it is rejected. This
 * component alone does not establish Managed OAuth revocation or ingress provenance.
 */
export class CloudflareAssertionVerifier {
  readonly #issuer:string;
  readonly #audience:string;
  readonly #jwt:TrustedJwt;

  constructor(config:{issuer:string;audience:string},clock?:()=>number){
    const issuer=new URL(config.issuer);
    if(issuer.protocol!=="https:"||issuer.origin!==config.issuer||!(/^[a-z0-9-]+\.cloudflareaccess\.com$/).test(issuer.hostname)||
      !(/^[a-f0-9]{64}$/).test(config.audience))
      throw new Error("Invalid Cloudflare Access configuration.");
    this.#issuer=config.issuer;
    this.#audience=config.audience;
    this.#jwt=new TrustedJwt(issuer.origin+"/cdn-cgi/access/certs",clock);
  }

  async verify(assertion:string,edgeAudience:unknown){
    const invalid=()=>new OAuthError(OAuthErrorCode.InvalidToken,"Invalid access token");
    if(edgeAudience!==this.#audience)throw invalid();
    const payload=await this.#jwt.verify(assertion,{
      issuer:this.#issuer,audience:this.#audience,algorithms:["RS256"],
      requiredClaims:["exp","iat","sub","type","email"]
    });
    const {sub,exp,iat,aud,type,email}=payload;
    if(type!=="app"||!Array.isArray(aud)||aud.length!==1||aud[0]!==this.#audience||
      typeof sub!=="string"||!sub.length||sub.length>128||
      typeof email!=="string"||email.length>254||!gmail.test(email.toLowerCase())||
      typeof exp!=="number"||typeof iat!=="number"||!Number.isSafeInteger(exp)||!Number.isSafeInteger(iat)||
      iat>Date.now()/1000||exp<=iat||exp<=Date.now()/1000)throw invalid();
    const principal=await TrustedJwt.principal(this.#issuer,sub);
    if(exp<=Date.now()/1000)throw invalid();
    return {principal,scopes:["pmcp:read","pmcp:write"],expiresAt:exp};
  }
}
