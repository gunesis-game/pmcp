import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {spawnSync} from "node:child_process";

test("live Turso commit-loss mode shares explicit mutation approval and recovery stays default",()=>{
 const workflow=readFileSync(new URL("../.github/workflows/pmcp-live-turso-acceptance.yml",import.meta.url),"utf8");
 assert.match(workflow,/options:\n\s+- recovery\n\s+- commit-loss\n\s+- network-failure\n\s+- functional\n\s+default: recovery/);
 assert.ok(workflow.includes("(inputs.mode == 'network-failure' || inputs.mode == 'commit-loss') && !inputs.approve_probe_commit"));
 assert.ok(workflow.includes("(inputs.mode == 'network-failure' || inputs.mode == 'commit-loss') && inputs.approve_probe_commit"));
 assert.ok(workflow.includes("PMCP_NETWORK_SCOPE: ${{ inputs.mode }}"));
});

test("live Turso script rejects missing or ambiguous scope before provider access",()=>{
 const script=new URL("../scripts/live-turso-network-acceptance.mjs",import.meta.url);
 const env={...process.env,TURSO_DATABASE_URL:"https://invalid.example",TURSO_AUTH_TOKEN:"synthetic",TURSO_READ_ONLY_AUTH_TOKEN:"restricted"};
 delete env.PMCP_NETWORK_SCOPE;
 delete env.PMCP_RECOVERY_PROBE_ID;
 for(const extra of [{},{PMCP_NETWORK_SCOPE:"unknown"},{PMCP_NETWORK_SCOPE:"commit-loss",PMCP_RECOVERY_PROBE_ID:"network-acceptance-f0098b0c-fc24-4d38-b562-98037955660d"}]){
  const result=spawnSync(process.execPath,[script.pathname],{env:{...env,...extra},encoding:"utf8",timeout:10000});
  assert.equal(result.status,1);
  assert.match(result.stderr,/failed at stage: configuration/);
  assert.equal(result.stdout,"");
 }
});
