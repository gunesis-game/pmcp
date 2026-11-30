import test from "node:test";
import assert from "node:assert/strict";
import { IdentityPermissions } from "../src/security/IdentityPermissions.ts";

const read="a".repeat(64),write="b".repeat(64),both="c".repeat(64),unknown="d".repeat(64);

test("identity permissions are independent and deny unassigned identities",()=>{
  const grants=new IdentityPermissions([read,both],[write,both]);
  assert.deepEqual(grants.forPrincipal(read),["pmcp:read"]);
  assert.deepEqual(grants.forPrincipal(write),["pmcp:write"]);
  assert.deepEqual(grants.forPrincipal(both),["pmcp:read","pmcp:write"]);
  assert.deepEqual(grants.forPrincipal(unknown),[]);
  assert.deepEqual(grants.forPrincipal(""),[]);
  assert.deepEqual(grants.forPrincipal(read.toUpperCase()),[]);
  assert.deepEqual(new IdentityPermissions([],[]).forPrincipal(read),[]);
});

test("identity grants are copied, bounded and reject ambiguous configuration",()=>{
  const entries=[read];
  const grants=new IdentityPermissions(entries,[]);
  entries[0]=write;
  assert.deepEqual(grants.forPrincipal(write),[]);
  const result=grants.forPrincipal(read);
  result.push("pmcp:write");
  assert.deepEqual(grants.forPrincipal(read),["pmcp:read"]);
  for(const invalid of [[read,read],[""],[read.toUpperCase()],[null],null,"invalid",Array(1025).fill(read)]){
    assert.throws(()=>new IdentityPermissions(invalid,[]),/Invalid identity permission configuration/);
    assert.throws(()=>new IdentityPermissions([],invalid),/Invalid identity permission configuration/);
  }
});
