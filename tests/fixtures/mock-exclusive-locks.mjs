// Synthetic non-queuing exclusive lock model. No real browser or provider access.
export class MockExclusiveLocks {
 #held=new Set();
 async request(name,options,callback){
  if(options?.mode!=="exclusive"||options.ifAvailable!==true)throw Error("synthetic-lock-options");
  if(this.#held.has(name))return callback(null);
  this.#held.add(name);
  try{return await callback({name,mode:"exclusive"});}
  finally{this.#held.delete(name);}
 }
}
