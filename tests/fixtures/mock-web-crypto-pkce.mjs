// Test-only browser-native PKCE primitives. No Node imports or network.
export async function s256(verifier,cryptoApi=globalThis.crypto){
 const bytes=new Uint8Array(await cryptoApi.subtle.digest("SHA-256",new TextEncoder().encode(verifier)));
 return btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
}
export async function preparePkce(cryptoApi=globalThis.crypto){
 const randomHex=()=>Array.from(cryptoApi.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join("");
 for(let i=0;i<32;i++){
  const verifier=randomHex(),challenge=await s256(verifier,cryptoApi);
  if(/^[A-Za-z0-9]/.test(challenge))return {verifier,challenge,state:randomHex()};
 }
 throw Error("synthetic-pkce-exhausted");
}
