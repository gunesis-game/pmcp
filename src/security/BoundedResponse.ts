/** Read a bounded UTF-8 provider response without abandoning stream cleanup. */
export class BoundedResponse {
  static async text(body:ReadableStream<Uint8Array>,limit:number,signal:AbortSignal):Promise<string>{
    const reader=body.getReader();
    const decoder=new TextDecoder("utf-8",{fatal:true});
    let size=0,text="";
    try{
      while(true){
        signal.throwIfAborted();
        const {done,value}=await reader.read();
        signal.throwIfAborted();
        if(done)break;
        size+=value.byteLength;
        if(size>limit)throw new Error("Provider response too large.");
        text+=decoder.decode(value,{stream:true});
      }
      return text+decoder.decode();
    }finally{
      try{await reader.cancel();}finally{reader.releaseLock();}
    }
  }
}
