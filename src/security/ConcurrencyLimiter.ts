/** Atomic single-process admission. Active work never expires or gets evicted. */
export class ConcurrencyLimiter {
  readonly #limits:{global:number;principal:number;ingress:number;authentication:number};
  readonly #principals=new Map<string,number>();
  #ingress=0;
  #active=0;
  #authentication=0;
  constructor(limits:{global:number;principal:number;ingress:number;authentication?:number}={global:128,principal:4,ingress:256}){
    const authentication=limits.authentication??Math.min(16,limits.ingress);
    if([limits.global,limits.principal,limits.ingress,authentication].some(n=>!Number.isSafeInteger(n)||n<1))throw new Error("Invalid concurrency limits.");
    this.#limits={...limits,authentication};
  }
  async ingress(){
    if(this.#ingress>=this.#limits.ingress)return undefined;
    this.#ingress++;
    let released=false;
    return async()=>{if(!released){released=true;this.#ingress--;}};
  }
  async authentication(){
    if(this.#authentication>=this.#limits.authentication)return undefined;
    this.#authentication++;
    let released=false;
    return async()=>{if(!released){released=true;this.#authentication--;}};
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
