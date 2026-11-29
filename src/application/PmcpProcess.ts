import { PmcpApplication } from "./PmcpApplication.ts";

type Config=Parameters<typeof PmcpApplication.listen>[0];

/** Own one process lifecycle. The concrete client owner closes its resources after run settles. */
export class PmcpProcess {
  async run(config:Config,port:number):Promise<void>{
    const controller=new AbortController();
    let notify:()=>void=()=>{};
    const stopped=new Promise<void>(resolve=>{notify=resolve;});
    const stop=()=>{controller.abort();notify();};
    process.on("SIGINT",stop);
    process.on("SIGTERM",stop);
    let listener:Awaited<ReturnType<typeof PmcpApplication.listen>>["listener"]|undefined;
    try{
      try{
        const started=await PmcpApplication.listen(config,port,controller.signal);
        listener=started.listener;
      }catch(error){
        if(controller.signal.aborted&&error instanceof DOMException&&error.name==="AbortError")return;
        throw error;
      }
      await stopped;
    }finally{
      try{await listener?.close();}
      finally{
        process.off("SIGINT",stop);
        process.off("SIGTERM",stop);
      }
    }
  }
}
