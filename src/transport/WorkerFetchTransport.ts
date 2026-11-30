import { isIP } from "node:net";
import { BoundedResponse } from "../security/BoundedResponse.ts";
import { TransportLimits } from "./TransportLimits.ts";

type Application={fetch(request:Request,trustedPeer:string,prepare:(request:Request)=>Promise<Request|Response>,edgeAudience?:unknown):Promise<Response>};

/** Fetch transport boundary. Only the deployment host may supply the verified peer.
 * This adapter does not establish Cloudflare header provenance or global admission.
 */
export class WorkerFetchTransport {
  readonly #app:Application;
  readonly #origin:string;
  constructor(app:Application,resource:string){
    const url=new URL(resource);
    if(url.protocol!=="https:"||url.pathname!=="/mcp"||url.username||url.password||url.search||url.hash)throw new Error("Invalid HTTPS resource.");
    this.#app=app;this.#origin=url.origin;
  }
  async fetch(request:Request,trustedPeer:string,edgeAudience?:unknown):Promise<Response>{
    const reject=(status:number)=>new Response("Request unavailable.",{status,headers:{"Cache-Control":"no-store","Content-Type":"text/plain; charset=utf-8"}});
    try{
      if(typeof trustedPeer!=="string"||!isIP(trustedPeer)||trustedPeer.includes("%"))return reject(503);
      const url=new URL(request.url);
      if(url.origin!==this.#origin||url.hash||url.pathname.length+url.search.length>2048)return reject(400);
      if(!["GET","POST","DELETE"].includes(request.method))return reject(405);
      const headers=new Headers(request.headers);
      if(headers.has("upgrade")||headers.has("expect"))return reject(400);
      let headerBytes=0;
      for(const [name,value] of [...headers]){
        headerBytes+=Buffer.byteLength(name)+Buffer.byteLength(value)+4;
        if(headerBytes>16384)return reject(400);
        if(name==="forwarded"||name.startsWith("x-forwarded-")||name==="x-real-ip"||name==="cf-connecting-ip")headers.delete(name);
      }
      for(const name of ["host","authorization","cf-access-jwt-assertion","content-length","content-type","transfer-encoding","mcp-session-id","mcp-protocol-version","origin"]){
        if(headers.get(name)?.includes(","))return reject(400);
      }
      const declared=headers.get("content-length");
      if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>TransportLimits.requestBytes))return reject(413);
      if(headers.has("content-encoding")&&headers.get("content-encoding")!=="identity")return reject(415);
      request.signal.throwIfAborted();
      const response=await this.#app.fetch(request,trustedPeer,async admitted=>{
        try{
      const inbound=AbortSignal.any([admitted.signal,AbortSignal.timeout(10000)]);
      const bytes=admitted.body?await BoundedResponse.bytes(admitted.body,TransportLimits.requestBytes,inbound):Buffer.alloc(0);
      if(bytes===undefined)return reject(413);
      inbound.throwIfAborted();
      if(declared!==null&&Number(declared)!==bytes.length)return reject(400);
      if(request.method==="GET"&&bytes.length)return reject(400);
      return new Request(url,{method:admitted.method,headers,signal:admitted.signal,...(bytes.length?{body:bytes}:{})});
        }catch{return reject(503);}
      },edgeAudience);
      const body=response.body?await BoundedResponse.bytes(response.body,TransportLimits.responseBytes):null;
      if(body===undefined)return reject(503);
      const output=new Headers(response.headers);
      for(const name of ["connection","transfer-encoding","content-length","keep-alive","upgrade","set-cookie"])output.delete(name);
      output.set("Cache-Control","no-store");
      return new Response(body,{status:response.status,headers:output});
    }catch{return reject(503);}
  }
}
