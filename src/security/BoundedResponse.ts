/** Read a bounded UTF-8 provider response without abandoning stream cleanup. */
export class BoundedResponse {
  static async bytes(body:ReadableStream<Uint8Array>,limit:number,signal?:AbortSignal):Promise<Buffer|undefined>{
    const reader=body.getReader();
    const chunks:Uint8Array[]=[];
    let size=0;
    let cancellation:Promise<void>|undefined;
    const cancel=()=>{cancellation??=reader.cancel();return cancellation;};
    const abort=()=>{void cancel().catch(()=>{});};
    signal?.addEventListener("abort",abort,{once:true});
    try{
      while(true){
        signal?.throwIfAborted();
        const {done,value}=await reader.read();
        signal?.throwIfAborted();
        if(done)break;
        size+=value.byteLength;
        if(size>limit)return undefined;
        chunks.push(value);
      }
      return Buffer.concat(chunks,size);
    }finally{
      signal?.removeEventListener("abort",abort);
      try{await cancel();}finally{reader.releaseLock();}
    }
  }
  static async text(body:ReadableStream<Uint8Array>,limit:number,signal:AbortSignal):Promise<string>{
    const bytes=await this.bytes(body,limit,signal);
    if(!bytes)throw new Error("Provider response too large.");
    return new TextDecoder("utf-8",{fatal:true}).decode(bytes);
  }
}
