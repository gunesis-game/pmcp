import { KnowledgeFailure } from "./KnowledgeFailure.ts";

/** Collect bounded, caller-sanitized validation diagnostics. */
export class ValidationProblems {
  readonly #problems:string[]=[];
  #omitted=false;
  add(problem:string):void {
    if(this.#problems.length>=16){this.#omitted=true;return;}
    this.#problems.push(problem);
  }
  throwIfAny():void {
    if(this.#problems.length)throw new KnowledgeFailure("VALIDATION_FAILED",this.#problems.join("\nProblem: ")+(this.#omitted?"\nMore errors not shown.":""));
  }
}
