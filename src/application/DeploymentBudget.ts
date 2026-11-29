import { DatabaseConsumptionBudget } from "../storage/DatabaseConsumptionBudget.ts";
import type { ConsumptionLimits } from "../storage/DatabaseConsumptionBudget.ts";

/** Explicit operator allocation; no provider management credentials in the server. */
export class DeploymentBudget {
  read(env:Readonly<Record<string,string|undefined>>):DatabaseConsumptionBudget{
    const limit=(key:string)=>{
      const raw=env[key];
      if(!raw||!/^[1-9][0-9]{0,14}$/.test(raw))throw new Error("Explicit database allowance required.");
      const value=Number(raw);
      if(!Number.isSafeInteger(value)||value>Number.MAX_SAFE_INTEGER/2)throw new Error("Invalid database allowance.");
      return value;
    };
    const limits:ConsumptionLimits={
      transactions:limit("PMCP_DB_MAX_TRANSACTIONS"),
      statements:limit("PMCP_DB_MAX_STATEMENTS"),
      returnedRows:limit("PMCP_DB_MAX_RETURNED_ROWS"),
      affectedRows:limit("PMCP_DB_MAX_AFFECTED_ROWS"),
      bytes:limit("PMCP_DB_MAX_ACCOUNTED_BYTES")
    };
    return new DatabaseConsumptionBudget(limits);
  }
}
