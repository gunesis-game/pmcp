/** Repository-wide permissions for an already verified issuer/subject identity.
 * This class does not authenticate callers. Only trusted deployment configuration
 * may supply grants; callers cannot select their own permission set.
 */
export class IdentityPermissions {
  readonly #read:Set<string>;
  readonly #write:Set<string>;

  constructor(read:readonly string[],write:readonly string[]){
    this.#read=this.#validated(read);
    this.#write=this.#validated(write);
  }

  #validated(values:readonly string[]):Set<string>{
    // Keys are the canonical SHA-256 issuer/subject principal identifiers.
    if(!Array.isArray(values)||values.length>1024)throw new Error("Invalid identity permission configuration.");
    const result=new Set<string>();
    for(const value of values){
      if(typeof value!=="string"||!(/^[a-f0-9]{64}$/).test(value)||result.has(value))
        throw new Error("Invalid identity permission configuration.");
      result.add(value);
    }
    return result;
  }

  forPrincipal(principal:string):string[]{
    if(typeof principal!=="string"||!(/^[a-f0-9]{64}$/).test(principal))return [];
    const permissions:string[]=[];
    if(this.#read.has(principal))permissions.push("pmcp:read");
    if(this.#write.has(principal))permissions.push("pmcp:write");
    return permissions;
  }
}
