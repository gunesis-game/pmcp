type Event = "ingress_limited" | "operation_limited" | "concurrency_limited" | "authentication_denied" |
  "authentication_unavailable" | "host_denied" | "origin_denied" | "permission_denied" |
  "request_invalid" |
  "protection_unavailable" | "handler_unavailable" | "execution_timeout" | "schema_denied" | "resource_limited" | "response_limited" | "execution_cancelled" | "knowledge_validation_denied";
const events = new Set<string>(["ingress_limited","operation_limited","concurrency_limited","authentication_denied",
  "authentication_unavailable","host_denied","origin_denied","permission_denied","request_invalid",
  "protection_unavailable",
  "handler_unavailable","execution_timeout","schema_denied","resource_limited","response_limited","execution_cancelled","knowledge_validation_denied"]);
const operations = new Set(["search_guide","search_knowledge","get_knowledge","write_guide","write_knowledge"]);

/** Bounded best-effort diagnostics. No local database or arbitrary input. */
export class SecurityLog {
  readonly #sink:(line:string)=>void;
  #window=0;
  #count=0;
  constructor(sink:(line:string)=>void=line=>{if(!process.stderr.writableNeedDrain)console.error(line);}){this.#sink=sink;}
  record(event:Event,operation?:string):void{
    try{
      if(!events.has(event))return;
      const now=performance.now();
      if(now-this.#window>=60000){this.#window=now;this.#count=0;}
      if(this.#count>=60)return;
      this.#count++;
      this.#sink(JSON.stringify({timestamp_ms:Date.now(),event,operation:operation===undefined?"":operations.has(operation)?operation:"unknown"}));
    }catch{/* Diagnostics cannot affect admission. */}
  }
}
