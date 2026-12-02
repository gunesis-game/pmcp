import { WorkerApplication } from "./src/application/WorkerApplication.ts";
import { WorkerInstance } from "./src/application/WorkerInstance.ts";
import { CloudflareIngress } from "./src/transport/CloudflareIngress.ts";
import { SyntheticBrowserAcceptance } from "./src/transport/SyntheticBrowserAcceptance.ts";

// Module scope is isolate-local. No network I/O occurs during module evaluation.
const ingress=new CloudflareIngress(new WorkerInstance((env,signal)=>WorkerApplication.create(env,signal)));
const synthetic=new SyntheticBrowserAcceptance();
export default {
  async fetch(request:Request,env:Readonly<Record<string,string|undefined>>,ctx?:{access?:{aud?:unknown}}):Promise<Response>{
    return await synthetic.fetch(request,env,ctx?.access?.aud) ?? ingress.fetch(request,env,ctx?.access?.aud);
  }
};
