// Standard synthetic MCP request defaults; callers retain control of overrides.
export function mcpHeaders(overrides={}){
  return {Host:"pmcp.example","Content-Type":"application/json",
    Accept:"application/json, text/event-stream","MCP-Protocol-Version":"2025-11-25",...overrides};
}

export function mcpRequest(resource,message,headers={}){
  return new Request(resource,{method:"POST",headers:mcpHeaders(headers),body:JSON.stringify(message)});
}
