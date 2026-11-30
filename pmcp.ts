import { writeSync } from "node:fs";
import { DeploymentBudget } from "./src/application/DeploymentBudget.ts";
import { DeploymentConfig } from "./src/application/DeploymentConfig.ts";
import { PmcpProcess } from "./src/application/PmcpProcess.ts";
import { TursoKnowledgeDatabase } from "./src/storage/TursoKnowledgeDatabase.ts";
import { TursoSessionClient } from "./src/storage/TursoSessionClient.ts";

try {
  const config=new DeploymentConfig().read(process.env);
  const portText=process.env.PMCP_PORT;
  if(!portText||!/^[1-9][0-9]{0,4}$/.test(portText)||Number(portText)>65535)throw new Error("Invalid listener port.");
  // Explicit operator confirmation, not a provider quota or billing guarantee.
  if(process.env.PMCP_FREE_TIER_VERIFIED!=="true")throw new Error("Free-tier verification required.");
  const consumption=new DeploymentBudget().read(process.env);
  const {turso,...application}=config;
  const database=new TursoKnowledgeDatabase(new TursoSessionClient(turso));
  await new PmcpProcess().run({...application,database,consumption},Number(portText));
  // Application work has drained. Abandoned SDK sockets must not keep this executable alive.
  process.exit(0);
} catch {
  // Never print SDK exceptions, connection strings or environment values.
  writeSync(2,"PMCP startup or shutdown failed. Verify deployment configuration, Free-tier confirmation, database availability and schema compatibility.\n");
  process.exit(1);
}
