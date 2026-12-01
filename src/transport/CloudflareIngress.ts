import { isIP } from "node:net";
import { AuthenticationAcceptance } from "../security/AuthenticationAcceptance.ts";
import type { WorkerInstance } from "../application/WorkerInstance.ts";

type Environment=Readonly<Record<string,string|undefined>>;
type EdgeRequest=Request & {readonly cf?:unknown};

/** Public Cloudflare Fetch boundary. Peer is used for traffic limits, never OAuth identity.
 * Cloudflare must supply the ingress metadata; no service bindings or alternate ingress.
 */
export class CloudflareIngress {
  readonly #instance:Pick<WorkerInstance,"fetch">;
  readonly #acceptance=new AuthenticationAcceptance();
  constructor(instance:Pick<WorkerInstance,"fetch">){this.#instance=instance;}
  async fetch(request:EdgeRequest,env:Environment,edgeAudience?:unknown):Promise<Response>{
    // Fixed temporary feedback only when the operator has supplied a deadline.
    // Ordinary closed production responses remain unchanged.
    const diagnostic=env.PMCP_FREE_TIER_VERIFIED==="false"&&env.PMCP_AUTH_ACCEPTANCE_UNTIL!==undefined&&
      ["GET","POST"].includes(request.method)&&new URL(request.url).pathname==="/mcp"&&!new URL(request.url).search;
    const reject=(status:number,stage="INGRESS_UNAVAILABLE")=>new Response(diagnostic&&status===503?stage:"Request unavailable.",{status,headers:{"Cache-Control":"no-store","Content-Type":"text/plain; charset=utf-8"}});
    try{
      if(request.signal.aborted)return reject(503);
      const acceptance=AuthenticationAcceptance.enabled(env);
      if(!acceptance&&env.PMCP_FREE_TIER_VERIFIED!=="true")return reject(503,"WINDOW_INACTIVE");
      let configured:URL;
      try{configured=new URL(env.PMCP_RESOURCE_URL??"");}catch{return reject(503,"CONFIG_UNAVAILABLE");}
      if(configured.protocol!=="https:"||configured.pathname!=="/mcp"||configured.username||configured.password||configured.search||configured.hash)return reject(503,"CONFIG_UNAVAILABLE");
      const url=new URL(request.url);
      if(url.origin!==configured.origin||url.hash||url.pathname.length+url.search.length>2048)return reject(400);
      if(!["/mcp","/.well-known/oauth-protected-resource/mcp"].includes(url.pathname))return reject(404);
      if(!["GET","POST","DELETE"].includes(request.method))return reject(405);
      if(!request.cf||typeof request.cf!=="object"||Array.isArray(request.cf))return reject(503);
      const ip=request.headers.get("cf-connecting-ip");
      if(!ip||!isIP(ip)||ip.includes("%"))return reject(503);
      // Same-zone Worker subrequests can change the IP. All marked subrequests
      // share one conservative peer bucket, including cross-zone requests.
      const peer=request.headers.has("cf-worker")||request.headers.has("x-real-ip")
        ?"2a06:98c0:3600::103"
        :isIP(ip)===6?new URL("http://["+ip+"]/").hostname.slice(1,-1):ip;
      if(acceptance)return await this.#acceptance.fetch(request,env,peer,edgeAudience);
      return await this.#instance.fetch(request,env,peer,edgeAudience);
    }catch{return reject(503);}
  }
}
