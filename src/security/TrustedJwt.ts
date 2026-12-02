import { BoundedResponse } from "./BoundedResponse.ts";
import { ProviderBackoff } from "./ProviderBackoff.ts";
import { StrictJson } from "../schema/StrictJson.ts";
import { createRemoteJWKSet, customFetch, jwtVerify, errors } from "jose";
import type { JWTVerifyOptions } from "jose";
import { OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";

/** Shared strict signature verification and bounded trusted key retrieval. */
export class TrustedJwt {
  readonly #backoff:ProviderBackoff;
  readonly #keys:ReturnType<typeof createRemoteJWKSet>;
  readonly #observe?:(stage:"KEY_FETCH"|"KEY_RESPONSE"|"KEY_DECODE"|"KEY_READY")=>void;

  constructor(jwksUri:string,clock?:()=>number,observe?:(stage:"KEY_FETCH"|"KEY_RESPONSE"|"KEY_DECODE"|"KEY_READY")=>void){
    this.#observe=observe;
    const url=new URL(jwksUri);
    if(url.protocol!=="https:"||url.username||url.password||url.hash||url.search)throw new Error("Trusted HTTPS key URL required.");
    this.#backoff=new ProviderBackoff(clock);
    this.#keys=createRemoteJWKSet(url,{
      timeoutDuration:3000,cooldownDuration:30000,cacheMaxAge:300000,
      [customFetch]:async(url,options)=>this.#backoff.run(()=>this.#fetchKeys(url,options))
    });
  }

  async #fetchKeys(url:string,options:{headers:Headers;method:"GET";redirect:"manual";signal:AbortSignal}):Promise<Response>{
    const signal=options.signal;
    this.#observe?.("KEY_FETCH");
    // Older Workers compatibility dates do not enable redirect:error. Manual
    // mode never follows redirects; the exact 200 check below rejects every 3xx.
    const response=await fetch(url,{...options,redirect:"manual",cache:"no-store"});
    signal.throwIfAborted();
    this.#observe?.("KEY_RESPONSE");
    const limit=65536;
    if(response.status!==200||!response.body||!/^application\/(?:json|jwk-set\+json)(?:\s*;|$)/i.test(response.headers.get("Content-Type")??"")){
      await response.body?.cancel();
      throw new Error("Invalid key provider response.");
    }
    this.#observe?.("KEY_DECODE");
    const text=await BoundedResponse.text(response.body,limit,signal);
    const set=new StrictJson().decode(text,limit) as {keys?:unknown[]};
    if(!set||!Array.isArray(set.keys)||set.keys.length===0||set.keys.length>64||
      set.keys.some(key=>!key||typeof key!=="object"||Array.isArray(key)))throw new Error("Invalid key set.");
    signal.throwIfAborted();
    this.#observe?.("KEY_READY");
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

  async verify(token:string,options:JWTVerifyOptions){
    const invalid=()=>new OAuthError(OAuthErrorCode.InvalidToken,"Invalid access token");
    if(typeof token!=="string"||token.length>8192||!/^[-\w]+\.[-\w]+\.[-\w]+$/.test(token))throw invalid();
    try{this.#validateEncoding(token);}catch{throw invalid();}
    try{return (await jwtVerify(token,this.#keys,options)).payload;}
    catch(error){
      if(error instanceof errors.JWKSTimeout||!(error instanceof errors.JOSEError))
        throw new OAuthError(OAuthErrorCode.ServerError,"Token verification unavailable");
      throw invalid();
    }
  }

  static async principal(issuer:string,subject:string):Promise<string>{
    const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([issuer,subject])));
    return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,"0")).join("");
  }
}
