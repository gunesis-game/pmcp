/** Process-local provider outage protection. Never stores tokens or authorization decisions. */
export class ProviderBackoff {
  readonly #clock:()=>number;
  #until=0;
  #generation=0;
  #probe=false;
  #failures=0;
  constructor(clock=()=>performance.now()){this.#clock=clock;}
  async run<T>(work:()=>Promise<T>):Promise<T>{
    const now=this.#clock();
    if(now<this.#until||this.#probe)throw new Error("Provider temporarily unavailable.");
    const generation=this.#generation;
    const probe=this.#failures>0;
    if(probe)this.#probe=true;
    try{
      const result=await work();
      if(generation===this.#generation){
        this.#failures=0;this.#until=0;
      }
      return result;
    }catch(error){
      // A late completion from an older generation cannot reset or extend
      // the current outage. Only a fresh probe advances the backoff.
      if(generation===this.#generation){
        this.#generation++;
        this.#failures=Math.min(5,this.#failures+1);
        this.#until=this.#clock()+Math.min(30000,1000*2**(this.#failures-1));
      }
      throw error;
    }finally{if(probe)this.#probe=false;}
  }
}
