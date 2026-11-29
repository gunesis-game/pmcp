import { createServer } from "node:http";
import type { Server, IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";

type Application={fetch(request:Request,trustedPeer:string):Promise<Response>;close():void|Promise<void>};

/** Loopback-only HTTP behind a trusted TLS terminator. No forwarded identity is trusted. */
export class NodeHttpListener {
  readonly #app:Application;
  readonly #origin:string;
  readonly #server:Server;
  readonly #pending=new Set<Promise<void>>();
  #closing=false;
  #shutdown?:Promise<void>;
  constructor(app:Application,resource:string){
    const url=new URL(resource);
    if(url.protocol!=="https:"||url.pathname!=="/mcp"||url.username||url.password||url.search||url.hash)throw new Error("Invalid HTTPS resource.");
    this.#app=app;this.#origin=url.origin;
    this.#server=createServer({maxHeaderSize:16384,requestTimeout:10000,headersTimeout:5000,keepAliveTimeout:1000},(req,res)=>this.#dispatch(req,res));
    this.#server.maxConnections=256;
    this.#server.maxRequestsPerSocket=100;
    this.#server.on("checkContinue",(_req,res)=>this.#reject(res,417));
    this.#server.on("checkExpectation",(_req,res)=>this.#reject(res,417));
    this.#server.on("upgrade",(_req,socket)=>socket.destroy());
    this.#server.on("connect",(_req,socket)=>socket.destroy());
  }

  async listen(port:number):Promise<number>{
    if(this.#closing||!Number.isSafeInteger(port)||port<0||port>65535)throw new Error("Invalid listener configuration.");
    await new Promise<void>((resolve,reject)=>{
      const failure=()=>reject(new Error("Listener unavailable."));
      this.#server.once("error",failure);
      this.#server.listen(port,"127.0.0.1",()=>{this.#server.off("error",failure);resolve();});
    });
    const address=this.#server.address();
    if(!address||typeof address==="string")throw new Error("Listener unavailable.");
    return address.port;
  }

  close():Promise<void>{
    if(this.#shutdown)return this.#shutdown;
    this.#closing=true;
    this.#shutdown=(async()=>{
      // Stop accepting connections, then wait for dispatched operations to settle.
      // Closing a client socket does not establish that its transaction stopped.
      await new Promise<void>((resolve,reject)=>this.#server.close(error=>error&&error.code!=="ERR_SERVER_NOT_RUNNING"?reject(new Error("Listener shutdown failed.")):resolve()));
      while(this.#pending.size)await Promise.allSettled([...this.#pending]);
      await this.#app.close();
    })();
    return this.#shutdown;
  }

  #dispatch(req:IncomingMessage,res:ServerResponse){
    if(this.#closing||this.#pending.size>=256){this.#reject(res,503);return;}
    const work=this.#handle(req,res);
    this.#pending.add(work);
    void work.then(()=>this.#pending.delete(work),()=>this.#pending.delete(work));
  }

  async #handle(req:IncomingMessage,res:ServerResponse){
    const abort=new AbortController();
    const cancel=()=>abort.abort();
    req.once("aborted",cancel);
    res.once("close",cancel);
    const timeout=setTimeout(cancel,10000);
    try{
      const peer=req.socket.remoteAddress;
      if(!peer){this.#reject(res,503);return;}
      const path=req.url??"";
      if(!path.startsWith("/")||path.startsWith("//")||path.includes("\\")||path.length>2048){this.#reject(res,400);return;}
      const target=new URL(path,this.#origin);
      if(target.origin!==this.#origin||target.hash){this.#reject(res,400);return;}
      if(!["GET","POST","DELETE"].includes(req.method??"")){this.#reject(res,405);return;}
      const headers=new Headers();
      const single=new Set(["host","authorization","content-length","content-type","transfer-encoding","mcp-session-id","mcp-protocol-version","origin"]);
      const seen=new Set<string>();
      for(let i=0;i<req.rawHeaders.length;i+=2){
        const name=req.rawHeaders[i]!.toLowerCase();
        if(single.has(name)&&seen.has(name)){this.#reject(res,400);return;}
        seen.add(name);
        if(name==="forwarded"||name.startsWith("x-forwarded-")||name==="x-real-ip"||name==="cf-connecting-ip")continue;
        headers.append(name,req.rawHeaders[i+1]!);
      }
      const declared=headers.get("content-length");
      if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>262144)){this.#reject(res,413);return;}
      if(headers.has("content-encoding")&&headers.get("content-encoding")!=="identity"){this.#reject(res,415);return;}
      const chunks:Buffer[]=[];
      let size=0;
      // The timeout destroys stalled inbound streams, but never frees active work early.
      const stop=()=>req.destroy();
      abort.signal.addEventListener("abort",stop,{once:true});
      try{
        for await(const chunk of req){
          const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
          size+=bytes.length;
          if(size>262144){this.#reject(res,413);return;}
          chunks.push(bytes);
        }
      }finally{abort.signal.removeEventListener("abort",stop);}
      clearTimeout(timeout);
      abort.signal.throwIfAborted();
      if(req.method==="GET"&&size){this.#reject(res,400);return;}
      const request=new Request(target,{method:req.method,headers,signal:abort.signal,...(size?{body:Buffer.concat(chunks,size)}:{})});
      const response=await this.#app.fetch(request,peer);
      // MCP is finite-response only in the current implementation.
      const reader=response.body?.getReader();
      const output:Uint8Array[]=[];
      let length=0;
      if(reader){
        try{
          while(true){
            const {done,value}=await reader.read();
            if(done)break;
            length+=value.byteLength;
            if(length>1048576){this.#reject(res,503);return;}
            output.push(value);
          }
        }finally{await reader.cancel();reader.releaseLock();}
      }
      if(res.destroyed)return;
      res.statusCode=response.status;
      for(const [name,value] of response.headers){
        if(!["connection","transfer-encoding","content-length","keep-alive","upgrade","set-cookie"].includes(name))res.setHeader(name,value);
      }
      res.setHeader("Cache-Control","no-store");
      res.setHeader("Content-Length",length);
      res.end(Buffer.concat(output,length));
    }catch{if(!res.destroyed&&!res.headersSent)this.#reject(res,503);else res.destroy();}
    finally{clearTimeout(timeout);req.off("aborted",cancel);res.off("close",cancel);}
  }

  #reject(res:ServerResponse,status:number){
    if(res.destroyed)return;
    if(res.headersSent){res.destroy();return;}
    res.writeHead(status,{"Cache-Control":"no-store","Content-Type":"text/plain; charset=utf-8","Connection":"close"});
    res.end("Request unavailable.");
  }
}
