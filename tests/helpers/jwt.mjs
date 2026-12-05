import {generateKeyPair,exportJWK,SignJWT} from "jose";

// Fresh signing material for each synthetic scenario. Preserve explicit JWK
// metadata and let callers supply all claims and protected headers.
export async function signingFixture(alg,kid,use){
  const {privateKey,publicKey}=await generateKeyPair(alg);
  const jwk={...await exportJWK(publicKey),kid,alg,...(use===undefined?{}:{use})};
  return {privateKey,publicKey,jwk};
}

export function signJwt(claims,header,key){
  return new SignJWT(claims).setProtectedHeader(header).sign(key);
}
