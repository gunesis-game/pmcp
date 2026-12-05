// Test-only Worker. No production entry changes or real credentials.
export default {
  async fetch(request){
    const url=new URL(request.url);
    if(url.pathname!=="/probe")return new Response("ready");
    const source=new URL(url.searchParams.get("source"));
    if(source.protocol!=="http:"||source.hostname!=="127.0.0.1")return new Response("invalid",{status:400});
    return fetch(source,{method:"POST",headers:{Authorization:"Bearer synthetic"},body:"synthetic"});
  }
};
