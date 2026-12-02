import { WorkerApplication } from "./src/application/WorkerApplication.ts";
import { WorkerInstance } from "./src/application/WorkerInstance.ts";
import { CloudflareIngress } from "./src/transport/CloudflareIngress.ts";
import { SyntheticAdmissionDiagnostic } from "./src/transport/SyntheticAdmissionDiagnostic.ts";

// Module scope is isolate-local. No network I/O occurs during module evaluation.
const ingress=new CloudflareIngress(new WorkerInstance((env,signal)=>WorkerApplication.create(env,signal)));
const diagnostic=new SyntheticAdmissionDiagnostic();
export default {
  async fetch(request:Request,env:Readonly<Record<string,string|undefined>>,ctx?:{access?:{aud?:unknown}}):Promise<Response>{
    try{await diagnostic.inspect(request,env,ctx?.access?.aud);}catch{/* Never affect production dispatch. */}
    return ingress.fetch(request,env,ctx?.access?.aud);
  }
};
