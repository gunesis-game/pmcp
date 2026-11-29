export type KnowledgeCode="INVALID_REQUEST"|"NOT_FOUND"|"FORBIDDEN"|"CONFLICT"|"REVISION_UNAVAILABLE"|"VALIDATION_FAILED"|"RESPONSE_LIMIT"|"RESOURCE_LIMIT"|"UNAVAILABLE";

/** Only trusted application code may construct a public failure. No raw exception text. */
export class KnowledgeFailure extends Error {
  readonly code:KnowledgeCode;
  readonly problem:string;
  constructor(code:KnowledgeCode,message:string){super(code+": "+message);this.code=code;this.problem=message;}
}
