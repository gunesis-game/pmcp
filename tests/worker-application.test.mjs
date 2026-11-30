import assert from "node:assert/strict";
import {test} from "node:test";
import {WorkerApplication} from "../src/application/WorkerApplication.ts";

test("portable Worker composition requires explicit free-tier verification and configuration",async()=>{
  await assert.rejects(WorkerApplication.create({}),/Free-tier verification required/);
  await assert.rejects(WorkerApplication.create({PMCP_FREE_TIER_VERIFIED:"true"}),/Missing or invalid PMCP_RESOURCE_URL/);
});

test("portable Worker composition refuses cancelled startup before provider access",async()=>{
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(WorkerApplication.create({},controller.signal),{name:"AbortError"});
});
