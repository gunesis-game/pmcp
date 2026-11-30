type Application={fetch(request:Request,peer:string,edgeAudience?:unknown):Promise<Response>;close():Promise<void>};
type Environment=Readonly<Record<string,string|undefined>>;

/** One completed application per runtime instance. Never share startup I/O across requests. */
export class WorkerInstance {
  readonly #create:(env:Environment,signal:AbortSignal)=>Promise<Application>;
  #application?:Application;
  #starting=false;
  constructor(create:(env:Environment,signal:AbortSignal)=>Promise<Application>){this.#create=create;}
  async fetch(request:Request,env:Environment,peer:string,edgeAudience?:unknown):Promise<Response>{
    const unavailable=()=>new Response("Service unavailable.",{status:503,headers:{"Cache-Control":"no-store"}});
    if(request.signal.aborted)return unavailable();
    if(!this.#application){
      if(this.#starting)return unavailable();
      this.#starting=true;
      try{
        const app=await this.#create(env,request.signal);
        if(request.signal.aborted){await app.close();return unavailable();}
        this.#application=app;
      }catch{return unavailable();}
      finally{this.#starting=false;}
    }
    try{return await this.#application.fetch(request,peer,edgeAudience);}
    catch{return unavailable();}
  }
}
