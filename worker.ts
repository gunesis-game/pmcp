import { WorkerApplication } from "./src/application/WorkerApplication.ts";
import { WorkerInstance } from "./src/application/WorkerInstance.ts";
import { CloudflareIngress } from "./src/transport/CloudflareIngress.ts";

// Module scope is isolate-local. No network I/O occurs during module evaluation.
const ingress=new CloudflareIngress(new WorkerInstance((env,signal)=>WorkerApplication.create(env,signal)));
export default {
  fetch(request:Request,env:Readonly<Record<string,string|undefined>>,ctx?:{access?:{aud?:unknown}}):Promise<Response>{
    return ingress.fetch(request,env,ctx?.access?.aud);
  }
};
