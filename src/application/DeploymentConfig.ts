/** Read only explicit trusted deployment configuration; never log its values. */
export class DeploymentConfig {
  read(env:Readonly<Record<string,string|undefined>>){
    const required=(key:string)=>{
      const value=env[key];
      if(typeof value!=="string"||!value.trim()||value!==value.trim()||value.length>4096)throw new Error("Missing or invalid "+key+".");
      return value;
    };
    const resource=required("PMCP_RESOURCE_URL");
    const issuer=required("PMCP_OAUTH_ISSUER");
    const jwksUri=required("PMCP_OAUTH_JWKS_URL");
    const endpoint=required("PMCP_OAUTH_INTROSPECTION_URL");
    for(const value of [resource,issuer,jwksUri,endpoint]){
      const url=new URL(value);
      if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash)throw new Error("Trusted HTTPS deployment URLs required.");
    }
    const databaseUrl=required("TURSO_DATABASE_URL");
    const url=new URL(databaseUrl);
    if(!["libsql:","turso:","https:"].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw new Error("Remote Turso database URL required.");
    const origins=env.PMCP_ALLOWED_ORIGINS===undefined||env.PMCP_ALLOWED_ORIGINS===""?[]:env.PMCP_ALLOWED_ORIGINS.split(",");
    if(origins.length>32)throw new Error("Too many allowed origins.");
    const authToken=required("TURSO_AUTH_TOKEN"),readOnlyAuthToken=required("TURSO_READ_ONLY_AUTH_TOKEN");
    if(authToken===readOnlyAuthToken)throw new Error("Distinct Turso credentials required.");
    return {resource,issuer,jwksUri,origins,
      introspection:{endpoint,clientId:required("PMCP_OAUTH_INTROSPECTION_CLIENT_ID"),clientSecret:required("PMCP_OAUTH_INTROSPECTION_CLIENT_SECRET")},
      turso:{url:databaseUrl,authToken,readOnlyAuthToken}};
  }
}
