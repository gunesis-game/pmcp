import { WorkerOutboundBudget } from "./WorkerOutboundBudget.ts";
import { DeploymentConfig } from "./DeploymentConfig.ts";
import { DeploymentBudget } from "./DeploymentBudget.ts";
import { PmcpApplication } from "./PmcpApplication.ts";
import { TursoKnowledgeDatabase } from "../storage/TursoKnowledgeDatabase.ts";
import { TursoSessionClient } from "../storage/TursoSessionClient.ts";
import { WorkerFetchTransport } from "../transport/WorkerFetchTransport.ts";

/** Portable composition boundary, not a deployable Worker handler.
 * The caller must establish one application owner per isolate and trusted ingress.
 * No isolate-local singleton is represented as a global security guarantee.
 */
export class WorkerApplication {
  static async create(env:Readonly<Record<string,string|undefined>>,signal?:AbortSignal){
    signal?.throwIfAborted();
    if(env.PMCP_FREE_TIER_VERIFIED!=="true")throw new Error("Free-tier verification required.");
    const {turso,...application}=new DeploymentConfig().readWorker(env);
    const consumption=new DeploymentBudget().read(env);
    const outbound=new WorkerOutboundBudget();
    const database=new TursoKnowledgeDatabase(new TursoSessionClient(turso,undefined,undefined,outbound));
    const app=PmcpApplication.forWorker({...application,database,consumption});
    signal?.throwIfAborted();
    const transport=new WorkerFetchTransport(app,application.resource);
    return {
      fetch:(request:Request,trustedPeer:string,edgeAudience?:unknown)=>outbound.run(()=>transport.fetch(request,trustedPeer,edgeAudience)),
      close:()=>app.close()
    };
  }
}
