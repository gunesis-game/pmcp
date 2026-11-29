import { ProviderBackoff } from "./ProviderBackoff.ts";
import { StrictJson } from "../schema/StrictJson.ts";
import { createRemoteJWKSet, customFetch, jwtVerify, errors } from "jose";
import { OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";
import type { AuthInfo } from "@modelcontextprotocol/server";
import type { TokenIntrospection } from "./TokenIntrospection.ts";

/** Resource-bound RFC 9068 JWT access tokens from one explicitly trusted issuer. */
export class OAuthTokenVerifier {
  readonly #introspection: TokenIntrospection;
  readonly #issuer: string;
  readonly #resource: string;
  readonly #maxAge: number;
  readonly #backoff:ProviderBackoff;
  readonly #keys: ReturnType<typeof createRemoteJWKSet>;

  constructor(config: { issuer: string; resource: string; jwksUri: string; maxTokenAgeSeconds?: number; introspection: TokenIntrospection }, clock?:()=>number) {
    this.#backoff=new ProviderBackoff(clock);
    for (const value of [config.issuer, config.resource, config.jwksUri]) {
      const url = new URL(value);
      if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search) {
        throw new Error("OAuth configuration requires trusted HTTPS URLs.");
      }
    }
    if (!config.introspection || typeof config.introspection.active !== "function") throw new Error("Token introspection is required.");
    this.#introspection = config.introspection;
    this.#maxAge = config.maxTokenAgeSeconds ?? 900;
    if (!Number.isSafeInteger(this.#maxAge) || this.#maxAge < 1 || this.#maxAge > 3600) throw new Error("Invalid access token lifetime.");
    this.#issuer = config.issuer;
    this.#resource = config.resource;
    this.#keys = createRemoteJWKSet(new URL(config.jwksUri), {
      timeoutDuration: 3000, cooldownDuration: 30000, cacheMaxAge: 300000,
      [customFetch]: async (url,options)=>this.#backoff.run(()=>this.#fetchKeys(url,options))
    });
  }

  async #fetchKeys(url:string,options:{headers:Headers;method:"GET";redirect:"manual";signal:AbortSignal}):Promise<Response>{
    const signal=options.signal;
    const response=await fetch(url,{...options,redirect:"error",cache:"no-store"});
    signal.throwIfAborted();
    const limit=65536;
    if(response.status!==200||!response.body||!/^application\/(?:json|jwk-set\+json)(?:\s*;|$)/i.test(response.headers.get("Content-Type")??"")){
      await response.body?.cancel();
      throw new Error("Invalid key provider response.");
    }
    const reader=response.body.getReader();
    const decoder=new TextDecoder("utf-8",{fatal:true});
    let size=0,text="";
    try{
      while(true){
        signal.throwIfAborted();
        const {done,value}=await reader.read();
        signal.throwIfAborted();
        if(done)break;
        size+=value.byteLength;
        if(size>limit)throw new Error("Key provider response too large.");
        text+=decoder.decode(value,{stream:true});
      }
      text+=decoder.decode();
    }finally{
      try{await reader.cancel();}finally{reader.releaseLock();}
    }
    const set=new StrictJson().decode(text,limit) as {keys?:unknown[]};
    if(!set||!Array.isArray(set.keys)||set.keys.length===0||set.keys.length>64||
      set.keys.some(key=>!key||typeof key!=="object"||Array.isArray(key)))throw new Error("Invalid key set.");
    signal.throwIfAborted();
    return Response.json(set);
  }

  // Reject ambiguous JSON and noncanonical base64url before remote key retrieval.
  // These decoded values are untrusted; JOSE alone establishes authenticity.
  #validateEncoding(token:string):void{
    const parts=token.split(".");
    const json=new StrictJson();
    for(const [index,part] of parts.entries()){
      const bytes=Buffer.from(part,"base64url");
      if(bytes.toString("base64url")!==part)throw new Error("Invalid token encoding.");
      if(index<2){
        const decoded=json.decode(new TextDecoder("utf-8",{fatal:true}).decode(bytes),8192);
        if(!decoded||typeof decoded!=="object"||Array.isArray(decoded))throw new Error("Invalid token object.");
        if(index===0&&Object.hasOwn(decoded,"crit"))throw new Error("Unsupported critical token extension.");
        // Sender-constrained tokens must not be downgraded to bearer tokens.
        if(index===1&&Object.hasOwn(decoded,"cnf"))throw new Error("Unsupported token confirmation.");
      }
    }
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const invalid = () => new OAuthError(OAuthErrorCode.InvalidToken, "Invalid access token");
    if (typeof token !== "string" || token.length > 8192 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) throw invalid();
    try{this.#validateEncoding(token);}catch{throw invalid();}
    let payload;
    try {
      ({ payload } = await jwtVerify(token, this.#keys, {
        issuer: this.#issuer, audience: this.#resource, algorithms: ["RS256", "ES256"],
        typ: "at+jwt", maxTokenAge: this.#maxAge, requiredClaims: ["exp", "iat", "sub", "client_id", "jti"]
      }));
    } catch (error) {
      if (error instanceof errors.JWKSTimeout || !(error instanceof errors.JOSEError)) {
        throw new OAuthError(OAuthErrorCode.ServerError, "Token verification unavailable");
      }
      throw invalid();
    }
    const { sub, client_id, exp, scope, iat, jti } = payload;
    if (typeof sub !== "string" || !sub.length || sub.length > 128 ||
        typeof client_id !== "string" || !client_id.length || client_id.length > 128 ||
        typeof jti !== "string" || !jti.length || typeof exp !== "number" ||
        !Number.isSafeInteger(exp) || !Number.isSafeInteger(iat) || iat > Date.now() / 1000 || exp <= iat || exp - iat > this.#maxAge ||
        typeof scope !== "string" || scope.length > 2048 || !/^[\x21\x23-\x5B\x5D-\x7E]+(?: [\x21\x23-\x5B\x5D-\x7E]+)*$/.test(scope)) throw invalid();
    if (!await this.#introspection.active(token)) throw invalid();
    if (exp <= Date.now() / 1000) throw invalid();
    // Stable issuer/subject identity; refresh or a different client does not reset the principal quota.
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([this.#issuer, sub])));
    const principal = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
    return { token, clientId: client_id, scopes: scope.split(" ").filter(Boolean),
      expiresAt: exp, resource: new URL(this.#resource), extra: { principal, issuer: this.#issuer, subject: sub, tokenId: jti } };
  }
}
