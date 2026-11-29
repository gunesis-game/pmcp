/** Atomic single-process admission. Active work never expires or gets evicted. */
export class ConcurrencyLimiter {
  readonly #limits:{global:number;principal:number;ingress:number};
  readonly #principals=new Map<string,number>();
  #ingress=0;
  #active=0;
  constructor(limits={global:128,principal:4,ingress:256}){
    if([limits.global,limits.principal,limits.ingress].some(n=>!Number.isSafeInteger(n)||n<1))throw new Error("Invalid concurrency limits.");
    this.#limits={...limits};
  }
  async ingress(){
    if(this.#ingress>=this.#limits.ingress)return undefined;
    this.#ingress++;
    let released=false;
    return async()=>{if(!released){released=true;this.#ingress--;}};
  }
  async principal(identity:string){
    if(typeof identity!=="string"||!identity.length||identity.length>256)throw new Error("Invalid trusted identity.");
    const count=this.#principals.get(identity)??0;
    if(this.#active>=this.#limits.global||count>=this.#limits.principal)return undefined;
    this.#active++;this.#principals.set(identity,count+1);
    let released=false;
    return async()=>{
      if(released)return;
      released=true;this.#active--;
      const remaining=this.#principals.get(identity)!-1;
      if(remaining)this.#principals.set(identity,remaining);else this.#principals.delete(identity);
    };
  }
}
