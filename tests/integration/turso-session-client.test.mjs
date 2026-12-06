import assert from "node:assert/strict";
import {test} from "node:test";
import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {Session} from "@tursodatabase/serverless";
import {TursoSessionClient} from "../../src/storage/TursoSessionClient.ts";
import {TursoKnowledgeDatabase} from "../../src/storage/TursoKnowledgeDatabase.ts";

const jwt=claims=>["e30",Buffer.from(JSON.stringify(claims)).toString("base64url"),"c2ln"].join(".");
const token=(a,id="database")=>jwt({a,id});
const config={url:"https://pmcp.example",authToken:token("rw"),readOnlyAuthToken:token("ro")};

test("initial Turso endpoint is canonical HTTPS and rejects ambiguous or non-origin URLs",async()=>{
 for(const url of ["http://db.example","https://db.example/path","https://db.example/?","https://db.example/#","https://user@db.example","https://@db.example"," https://db.example","https://db.example\\evil","turso:///db.example","HTTPS://db.example","https://db.example/../"]){
  assert.throws(()=>new TursoSessionClient({...config,url}),{message:"Remote Turso HTTPS origin required."});
 }
 for(const url of ["libsql://PMCP.example/","turso://pmcp.example","https://pmcp.example:443"]){
  let observed;
  const client=new TursoSessionClient({...config,url},5000,options=>{
   observed=options.url;
   return {inTransaction:true,async sequence(){},async execute(){return {rows:[],rowsAffected:0};},async close(){}};
  });
  const tx=await client.transaction("read");
  await tx.close();
  assert.equal(observed,"https://pmcp.example");
 }
});

function fake({lose=false}={}){
 const calls=[];
 const client=new TursoSessionClient(config,5000,options=>{
  assert.equal(options.defaultQueryTimeout,5000);
  calls.push(options.authToken===config.readOnlyAuthToken?"restricted credential":"write credential");
  let active=false;
  return {
   get inTransaction(){return active;},
   async sequence(sql){calls.push(sql);if(sql.startsWith("BEGIN"))active=true;else if(sql==="COMMIT"||sql==="ROLLBACK")active=false;},
   async execute(sql,args){calls.push([sql,args]);if(lose&&sql==="SELECT 1")active=false;return {rows:sql==="PRAGMA foreign_keys"?[{foreign_keys:1}]:[],rowsAffected:0};},
   async close(){calls.push("close");}
  };
 });
 return {calls,database:new TursoKnowledgeDatabase(client)};
}

test("native session adapter binds parameters and verifies read-only enforcement",async()=>{
 const {calls,database}=fake();
 await database.transaction(tx=>tx.query("SELECT ?",["value"]),undefined,"read");
 assert.deepEqual(calls,["restricted credential","BEGIN",["SELECT ?",["value"]],"COMMIT","close"]);
});

test("native session refuses invalid restricted credentials and retires on lost transaction",async()=>{
 for(const readOnlyAuthToken of [undefined,token("rw"),token("ro","other"),"invalid"]){
  assert.throws(()=>new TursoSessionClient({...config,readOnlyAuthToken}),/credential|configuration/i);
 }
 // Group credentials (#24): both must name the same group; scopes never mix.
 const group=(a,gid="group")=>jwt({a,gid});
 assert.doesNotThrow(()=>new TursoSessionClient({...config,authToken:group("rw"),readOnlyAuthToken:group("ro")}));
 for(const [authToken,readOnlyAuthToken] of [[group("rw"),group("ro","other")],[group("rw","database"),token("ro")],[token("rw"),group("ro","database")],[jwt({a:"rw"}),jwt({a:"ro"})],[jwt({a:"rw",id:"x",gid:"x"}),jwt({a:"ro",id:"x",gid:"x"})],[group("ro"),group("rw")]]){
  assert.throws(()=>new TursoSessionClient({...config,authToken,readOnlyAuthToken}),/credential/i);
 }
 const lost=fake({lose:true});
 await assert.rejects(lost.database.transaction(tx=>tx.query("SELECT 1")),/unavailable/);
 assert.ok(!lost.calls.includes("COMMIT"));
 await assert.rejects(lost.database.transaction(async()=>true),/unavailable/);
});

test("stalled SDK cleanup retires database adapter without changing a confirmed commit",async()=>{
 let opened=0,commits=0,release;
 const blocked=new Promise(resolve=>{release=resolve;});
 const client=new TursoSessionClient(config,20,()=>{
  opened++;
  let active=false;
  return {
   get inTransaction(){return active;},
   async sequence(sql){if(sql.startsWith("BEGIN"))active=true;if(sql==="COMMIT"){commits++;active=false;}},
   async execute(){return {rows:[{foreign_keys:1}],rowsAffected:0};},
   async close(){await blocked;throw new Error("late private cleanup error");}
  };
 });
 const database=new TursoKnowledgeDatabase(client);
 try{
  assert.equal(await database.transaction(async()=>42),42);
  assert.equal(commits,1);
  await assert.rejects(database.transaction(async()=>true),/unavailable/);
  assert.equal(opened,1);
 }finally{release();}
});

test("failed acquisition with stalled cleanup cannot admit another remote transaction",async()=>{
 let opened=0,release;
 const blocked=new Promise(resolve=>{release=resolve;});
 const client=new TursoSessionClient(config,20,()=>{
  opened++;
  return {inTransaction:false,async sequence(){throw new Error("private acquisition error");},async execute(){throw new Error("unexpected");},async close(){await blocked;}};
 });
 const database=new TursoKnowledgeDatabase(client);
 try{
  await assert.rejects(database.transaction(async()=>true),/unavailable/);
  await assert.rejects(database.transaction(async()=>true),/unavailable/);
  assert.equal(opened,1);
 }finally{release();}
});

test("native session routes write credential only to write transactions with foreign keys",async()=>{
 const {calls,database}=fake();
 await database.transaction(tx=>tx.execute("INSERT INTO data VALUES (?)",["value"]));
 assert.deepEqual(calls,["write credential","PRAGMA foreign_keys=ON","BEGIN IMMEDIATE",["PRAGMA foreign_keys",[]],["INSERT INTO data VALUES (?)",["value"]],"COMMIT","close"]);
});


test("official SDK bounds acquisition against a stalled HTTP endpoint and retires adapter",{timeout:5000},async()=>{
  let requests=0;
  const server=createServer((_request,_response)=>{requests++;});
  await new Promise((resolve,reject)=>{
    server.once("error",reject);
    server.listen(0,"127.0.0.1",resolve);
  });
  try{
    const client=new TursoSessionClient(config,250,options=>new Session({...options,url:`http://127.0.0.1:${server.address().port}`}));
    const database=new TursoKnowledgeDatabase(client);
    await assert.rejects(database.transaction(async()=>assert.fail("unexpected work"),undefined,"read"),{message:"Database transaction unavailable."});
    assert.equal(requests,1);
    await assert.rejects(database.transaction(async()=>assert.fail("unexpected work"),undefined,"read"),{message:"Database transaction unavailable."});
    assert.equal(requests,1);
  }finally{
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
});


test("official SDK loses transaction on stalled query and prevents commit or reuse",{timeout:5000},async()=>{
  const calls=[];
  const server=createServer(async(request,response)=>{
    let body="";
    for await(const chunk of request)body+=chunk;
    const payload=JSON.parse(body);
    if(request.url.endsWith("/cursor")){
      calls.push("query");
      return;
    }
    const sql=payload.requests.find(item=>item.type==="sequence")?.sql;
    calls.push(sql??"unexpected");
    if(sql!=="BEGIN"){response.writeHead(500).end();return;}
    response.writeHead(200,{"Content-Type":"application/json"});
    response.end(JSON.stringify({baton:"test-baton",base_url:null,results:[
      {type:"ok",response:{type:"sequence"}},
      {type:"ok",response:{type:"get_autocommit",is_autocommit:false}}
    ]}));
  });
  await new Promise((resolve,reject)=>{
    server.once("error",reject);
    server.listen(0,"127.0.0.1",resolve);
  });
  try{
    const client=new TursoSessionClient(config,250,options=>new Session({...options,url:`http://127.0.0.1:${server.address().port}`}));
    const database=new TursoKnowledgeDatabase(client);
    let entered=false;
    await assert.rejects(database.transaction(async tx=>{
      entered=true;
      await tx.query("SELECT 1");
    },undefined,"read"),{message:"Database transaction unavailable."});
    assert.equal(entered,true);
    assert.deepEqual(calls,["BEGIN","query"]);
    await assert.rejects(database.transaction(async()=>assert.fail("unexpected work"),undefined,"read"),{message:"Database transaction unavailable."});
    assert.deepEqual(calls,["BEGIN","query"]);
  }finally{
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
});


test("official SDK retires write adapter when commit or rollback acknowledgement is lost",{timeout:5000},async()=>{
  for(const terminal of ["COMMIT","ROLLBACK"]){
    const calls=[];
    const server=createServer(async(request,response)=>{
      let body="";
      for await(const chunk of request)body+=chunk;
      const payload=JSON.parse(body);
      if(request.url.endsWith("/cursor")){
        const sql=payload.batch.steps[0].stmt.sql;
        calls.push(sql);
        if(sql!=="PRAGMA foreign_keys"&&sql!=="INSERT INTO data VALUES (1)"){response.writeHead(500).end();return;}
        response.writeHead(200,{"Content-Type":"application/x-ndjson"});
        const entries=[{baton:"test-baton",base_url:null},
          {type:"step_begin",step:0,cols:sql==="PRAGMA foreign_keys"?[{name:"foreign_keys",decltype:"INTEGER"}]:[]},
          ...(sql==="PRAGMA foreign_keys"?[{type:"row",row:[{type:"integer",value:"1"}]}]:[]),
          {type:"step_end",affected_row_count:sql==="PRAGMA foreign_keys"?0:1,last_insert_rowid:null}];
        response.end(entries.map(entry=>JSON.stringify(entry)).join("\n")+"\n");
        return;
      }
      const sql=payload.requests.find(item=>item.type==="sequence")?.sql;
      calls.push(sql??"unexpected");
      if(sql===terminal)return;
      if(sql!=="PRAGMA foreign_keys=ON"&&sql!=="BEGIN IMMEDIATE"){response.writeHead(500).end();return;}
      response.writeHead(200,{"Content-Type":"application/json"});
      response.end(JSON.stringify({baton:"test-baton",base_url:null,results:[
        {type:"ok",response:{type:"sequence"}},
        {type:"ok",response:{type:"get_autocommit",is_autocommit:sql!=="BEGIN IMMEDIATE"}}
      ]}));
    });
    await new Promise((resolve,reject)=>{
      server.once("error",reject);
      server.listen(0,"127.0.0.1",resolve);
    });
    try{
      const client=new TursoSessionClient(config,250,options=>new Session({...options,url:`http://127.0.0.1:${server.address().port}`}));
      const database=new TursoKnowledgeDatabase(client);
      let wrote=false;
      await assert.rejects(database.transaction(async tx=>{
        assert.equal(await tx.execute("INSERT INTO data VALUES (1)"),1);
        wrote=true;
        if(terminal==="ROLLBACK")throw new Error("private test failure");
      }),terminal==="COMMIT"?{code:"UNAVAILABLE",message:"UNAVAILABLE: Database publication outcome uncertain; verify current knowledge before retrying."}:{message:"Database transaction unavailable."});
      assert.equal(wrote,true);
      const expected=["PRAGMA foreign_keys=ON","BEGIN IMMEDIATE","PRAGMA foreign_keys","INSERT INTO data VALUES (1)",terminal];
      assert.deepEqual(calls,expected);
      await assert.rejects(database.transaction(async()=>assert.fail("unexpected work")),{message:"Database transaction unavailable."});
      assert.deepEqual(calls,expected);
    }finally{
      server.closeAllConnections();
      await new Promise(resolve=>server.close(resolve));
    }
  }
});


test("official SDK stalled close preserves confirmed commit and retires adapter",{timeout:5000},async()=>{
  const calls=[];
  let closed=false;
  const server=createServer(async(request,response)=>{
    let body="";
    for await(const chunk of request)body+=chunk;
    const payload=JSON.parse(body);
    if(payload.requests.some(item=>item.type==="close")){
      calls.push("close");
      response.once("close",()=>{closed=true;});
      return;
    }
    const sql=payload.requests.find(item=>item.type==="sequence")?.sql;
    calls.push(sql??"unexpected");
    if(sql!=="BEGIN"&&sql!=="COMMIT"){response.writeHead(500).end();return;}
    response.writeHead(200,{"Content-Type":"application/json"});
    response.end(JSON.stringify({baton:"test-baton",base_url:null,results:[
      {type:"ok",response:{type:"sequence"}},
      {type:"ok",response:{type:"get_autocommit",is_autocommit:sql==="COMMIT"}}
    ]}));
  });
  await new Promise((resolve,reject)=>{
    server.once("error",reject);
    server.listen(0,"127.0.0.1",resolve);
  });
  try{
    const client=new TursoSessionClient(config,250,options=>new Session({...options,url:`http://127.0.0.1:${server.address().port}`}));
    const database=new TursoKnowledgeDatabase(client);
    assert.equal(await database.transaction(async()=>42,undefined,"read"),42);
    assert.deepEqual(calls,["BEGIN","COMMIT","close"]);
    assert.equal(closed,false);
    await assert.rejects(database.transaction(async()=>assert.fail("unexpected work"),undefined,"read"),{message:"Database transaction unavailable."});
    assert.deepEqual(calls,["BEGIN","COMMIT","close"]);
  }finally{
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
});


test("unsettled native SDK close keeps child process alive after adapter work settles",{timeout:10000},async()=>{
  const calls=[];
  const server=createServer(async(request,response)=>{
    let body="";
    for await(const chunk of request)body+=chunk;
    const payload=JSON.parse(body);
    if(payload.requests.some(item=>item.type==="close")){calls.push("close");return;}
    const sql=payload.requests.find(item=>item.type==="sequence")?.sql;
    calls.push(sql??"unexpected");
    if(sql!=="BEGIN"&&sql!=="COMMIT"){response.writeHead(500).end();return;}
    response.writeHead(200,{"Content-Type":"application/json"});
    response.end(JSON.stringify({baton:"test-baton",base_url:null,results:[
      {type:"ok",response:{type:"sequence"}},
      {type:"ok",response:{type:"get_autocommit",is_autocommit:sql==="COMMIT"}}
    ]}));
  });
  await new Promise((resolve,reject)=>{
    server.once("error",reject);
    server.listen(0,"127.0.0.1",resolve);
  });
  let child,exited;
  try{
    const source=`
      import {Session} from "@tursodatabase/serverless";
      import {TursoSessionClient} from ${JSON.stringify(new URL("../../src/storage/TursoSessionClient.ts",import.meta.url).href)};
      import {TursoKnowledgeDatabase} from ${JSON.stringify(new URL("../../src/storage/TursoKnowledgeDatabase.ts",import.meta.url).href)};
      const client=new TursoSessionClient(${JSON.stringify(config)},250,options=>new Session({...options,url:${JSON.stringify("http://127.0.0.1:"+server.address().port)}}));
      const database=new TursoKnowledgeDatabase(client);
      const result=await database.transaction(async()=>42,undefined,"read");
      process.stdout.write("settled:"+result+"\\n");
    `;
    child=spawn(process.execPath,["--input-type=module","--eval",source],{
      cwd:new URL("../../",import.meta.url),stdio:["ignore","pipe","pipe"]
    });
    exited=once(child,"close");
    let output="",errors="",timer;
    child.stderr.on("data",chunk=>{errors+=chunk;});
    try{
      await Promise.race([
        new Promise(resolve=>child.stdout.on("data",chunk=>{output+=chunk;if(output.includes("settled:42"))resolve();})),
        exited.then(()=>{throw new Error("Child exited before settlement: "+errors);}),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error("Child did not settle: "+errors)),5000);})
      ]);
    }finally{clearTimeout(timer);}
    assert.deepEqual(calls,["BEGIN","COMMIT","close"]);
    const result=await Promise.race([exited.then(()=>"exited"),new Promise(resolve=>setTimeout(()=>resolve("alive"),500))]);
    assert.equal(result,"alive");
  }finally{
    if(child&&child.exitCode===null&&child.signalCode===null)child.kill("SIGKILL");
    await exited?.catch(()=>{});
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
});
