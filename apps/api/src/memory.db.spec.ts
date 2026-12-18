import learned from "./fixtures/memory-learned-vectors.json";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getComfyObjectInfoSnapshot } from "@dreamora/shared";
import valid from "../../../packages/shared/src/fixtures/comfy-valid-workflow.json";
import { createMemoryPool, migrateMemory, PostgresMemoryRepository } from "./memory-repository.js";
import { PromptMemory, type MemoryRecord } from "./memory.js";
import type { EmbeddingProvider } from "./memory-embeddings.js";

// Opt-in so the ordinary GPU/database-free suite stays deterministic. The explicit
// test:memory:db command requires this URL; never connects to the application's DB.
const databaseUrl=process.env.MEMORY_TEST_DATABASE_URL;
if (process.env.MEMORY_DB_TESTS === "1" && !databaseUrl) throw new Error("MEMORY_TEST_DATABASE_URL must point to a disposable pgvector PostgreSQL database");
describe.skipIf(!databaseUrl)("persistent pgvector hybrid memory",()=>{
  const pool=createMemoryPool(databaseUrl??"postgresql://unused");
  const repository=new PostgresMemoryRepository(pool);
  // Controlled semantic vectors isolate SQL/RRF correctness from a paid service.
  // A paraphrase has no shared lexemes with the stored intent.
  const embeddings:EmbeddingProvider={modelId:"controlled-test-v1",dimensions:3,embed:async text=>{
    text=text.split("\n")[0];
    if (/depth|spatial geometry|surface distance/i.test(text)) return [1,0,0];
    if (/feline|cat/i.test(text)) return [0,1,0];
    return [0,0,1];
  }};
  const memory=new PromptMemory(repository,embeddings);
  const info=getComfyObjectInfoSnapshot();
  const record=(intentText:string,overrides:Partial<MemoryRecord>={}):MemoryRecord=>({kind:"workflow",mode:"image",intentText,policyTags:[],workflowJson:valid,...overrides});
  beforeAll(async()=>{await migrateMemory(pool);await migrateMemory(pool);});
  beforeEach(async()=>{await pool.query("TRUNCATE prompt_memory, prompt_memory_deleted_projects");});
  afterAll(async()=>{await repository.close();});
  it("applies the migration idempotently on PostgreSQL16 with pgvector and a generated tsvector",async()=>{
    expect((await pool.query("SHOW server_version")).rows[0].server_version).toMatch(/^16\./);
    expect((await pool.query("SELECT extversion FROM pg_extension WHERE extname='vector'")).rowCount).toBe(1);
    const columns=await pool.query("SELECT is_generated FROM information_schema.columns WHERE table_name='prompt_memory' AND column_name='content_tsv'");
    expect(columns.rows[0].is_generated).toBe("ALWAYS");
  });
  it("excludes invalid history from BOTH ranking branches even with exact text/vector match",async()=>{
    const bad=await memory.remember(record("ControlNet depth"),info);
    await pool.query("UPDATE prompt_memory SET validation_passed=false WHERE id=$1",[bad.id]);
    const good=await memory.remember(record("preserve spatial geometry"),info);
    const result=await memory.search("ControlNet depth","image",5);
    expect(result.status).toBe("ready");expect(result.matches.map(m=>m.id)).toEqual([good.id]);
  });
  it("ranks exact node keywords and lexically unrelated semantic paraphrases in top-k using RRF60",async()=>{
    const target=await memory.remember(record("ControlNet depth"),info);
    await memory.remember(record("a tabby cat"),info);await memory.remember(record("red sports car"),info);
    const exact=await memory.search("ControlNet depth","image",1);
    expect(exact.matches[0].id).toBe(target.id);expect(exact.matches[0].score).toBeCloseTo(2/61,8);
    const paraphrase=await memory.search("preserve spatial geometry","image",1);
    expect(paraphrase.matches[0].id).toBe(target.id);expect(paraphrase.matches[0].score).toBeCloseTo(1/61,8);
  });
  it("full text contributes an exact keyword hit even when semantic rank is poor",async()=>{
    const target=await memory.remember(record("ControlNet depth"),info);
    const queryVector=[0,0,1];
    await memory.remember(record("red car"),info);
    const result=await repository.search({text:"ControlNet depth",embedding:queryVector,embeddingModel:embeddings.modelId,mode:"image",limit:2});
    expect(result[0].id).toBe(target.id);expect(result[0].score).toBeCloseTo(1/62+1/61,8);
  });
  it("deduplicates reordered DAG keys/tags and survives a new repository instance",async()=>{
    const a=await memory.remember(record("cat",{policyTags:["safe","studio"]}),info);
    const b=await memory.remember(record("cat",{policyTags:["studio","safe","safe"],workflowJson:Object.fromEntries(Object.entries(valid).reverse())}),info);
    expect(a.id).toBe(b.id);expect((await pool.query("SELECT count(*) FROM prompt_memory")).rows[0].count).toBe("1");
    const second=new PostgresMemoryRepository(createMemoryPool(databaseUrl!));
    try{expect((await new PromptMemory(second,embeddings).search("feline","image",1)).matches[0].id).toBe(a.id);}finally{await second.close();}
  });
  it("stores validated templates and reference asset specs, with mode and model isolation",async()=>{
    await memory.remember(record("cat template",{kind:"template"}),info);
    await memory.remember(record("cat reference",{kind:"reference",referenceSpec:{assetId:"asset-1",mimeType:"image/png",role:"primary",weight:0.8,description:"feline studio subject"}}),info);
    expect((await memory.search("cat","image")).matches.map(m=>m.source).sort()).toEqual(["reference","template"]);
    expect((await memory.search("cat","video")).matches).toEqual([]);
    const other=new PromptMemory(repository,{...embeddings,modelId:"different-weights"});expect((await other.search("cat","image")).matches).toEqual([]);
  });
  it("returns a ready empty result on an empty memory",async()=>{expect(await memory.search("ControlNet depth","image")).toMatchObject({status:"ready",matches:[]});});
  it("never persists a failed workflow",async()=>{
    await expect(memory.remember(record("bad",{workflowJson:{"1":{class_type:"missing",inputs:{}}}}),info)).rejects.toThrow("validation");
    expect((await pool.query("SELECT count(*) FROM prompt_memory")).rows[0].count).toBe("0");
  });
  it("retrieves a lexically different paraphrase using real pinned learned embeddings",async()=>{
    const provider:EmbeddingProvider={modelId:`${learned.model}@${learned.revision}`,dimensions:learned.vectors[0].length,embed:async text=>{
      const index=learned.texts.indexOf(text.split("\n")[0]);if(index<0)throw Error("Unknown learned fixture text");return learned.vectors[index];
    }};
    const learnedMemory=new PromptMemory(repository,provider);
    const cat=await learnedMemory.remember(record(learned.texts[0]),info);
    await learnedMemory.remember(record(learned.texts[2]),info);await learnedMemory.remember(record(learned.texts[3]),info);
    const matches=await learnedMemory.search(learned.texts[1],"image",1);
    expect(matches.status).toBe("ready");expect(matches.matches[0].id).toBe(cat.id);
    // No matched FTS phrase: the score is from the semantic branch alone.
    expect(matches.matches[0].score).toBeCloseTo(1/61,8);
  });
  it("isolates project content, cascades deletion and refuses late completion writeback",async()=>{
    await memory.remember(record("private cat",{projectId:"project-A"}),info);
    expect((await memory.search("cat","image")).matches).toEqual([]);
    expect((await memory.search("cat","image",5,undefined,{projectId:"project-B"})).matches).toEqual([]);
    expect((await memory.search("cat","image",5,undefined,{projectId:"project-A"})).matches).toHaveLength(1);
    await memory.deleteProject("project-A");
    expect((await memory.search("cat","image",5,undefined,{projectId:"project-A"})).matches).toEqual([]);
    await expect(memory.remember(record("late completion",{projectId:"project-A"}),info)).rejects.toThrow("Project was deleted");
  });
  it("can delete persisted memory while embeddings are unavailable",async()=>{
    await memory.remember(record("private cat",{projectId:"disabled-project"}),info);
    await memory.remember(record("cat ref",{kind:"reference",referenceSpec:{assetId:"disabled-asset",mimeType:"image/png",role:"secondary",weight:0.5,description:"cat"}}),info);
    const disabled=new PromptMemory(repository);
    await disabled.deleteProject("disabled-project");await disabled.deleteReference("disabled-asset");
    expect((await pool.query("SELECT count(*) FROM prompt_memory")).rows[0].count).toBe("0");
    await expect(memory.remember(record("late",{projectId:"disabled-project"}),info)).rejects.toThrow("Project was deleted");
  });
  it("filters source before limiting and deletes reference specs by asset id",async()=>{
    await memory.remember(record("cat",{kind:"template"}),info);
    const workflow=await memory.remember(record("cat workflow"),info);
    const result=await memory.search("cat","image",1,undefined,{kinds:["workflow"]});expect(result.matches[0].id).toBe(workflow.id);
    await memory.remember(record("cat ref",{kind:"reference",referenceSpec:{assetId:"asset-delete",mimeType:"image/png",role:"secondary",weight:0.5,description:"cat"}}),info);
    await memory.deleteReference("asset-delete");expect((await memory.search("cat","image",5,undefined,{kinds:["reference"]})).matches).toEqual([]);
  });
  it("learns successful API execution and reuses its full DAG in the next LLM plan",async()=>{
    let observedPrompt="";
    const upstream=createServer((req,res)=>{
      res.setHeader("content-type","application/json");
      if(req.url === "/object_info") return res.end(JSON.stringify(info));
      if(req.url === "/prompt") return res.end('{"prompt_id":"memory-e2e"}');
      if(req.url?.startsWith("/history/")) return res.end('{"memory-e2e":{"status":{"completed":true,"status_str":"success"},"outputs":{"9":{"images":[{"filename":"verified.png","subfolder":"","type":"output"}]}}}}');
      let body="";req.on("data",b=>body+=b);req.on("end",()=>{
        if(req.url === "/v1/embeddings") return res.end(JSON.stringify({data:[{embedding:[0,1,0]}]}));
        if(req.url === "/v1/chat/completions") {const payload=JSON.parse(JSON.parse(body).messages[1].content);observedPrompt=payload.prompt;return res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(valid)}}]}));}
        res.statusCode=404;res.end("{}");
      });
    });
    await new Promise<void>(r=>upstream.listen(0,"127.0.0.1",r));
    const upstreamBase=`http://127.0.0.1:${(upstream.address() as {port:number}).port}`;
    const root=await mkdtemp(path.join(tmpdir(),"dreamora-memory-e2e-"));
    let child:ChildProcess|undefined;
    try {
      child=spawn(process.execPath,["--import",pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href,path.resolve("apps/api/src/server.ts")],{cwd:root,env:{...process.env,PORT:"0",HOST:"127.0.0.1",DATABASE_URL:databaseUrl!,COMFYUI_MODE:"http",COMFYUI_URL:upstreamBase,MEMORY_EMBEDDING_BASE_URL:upstreamBase+"/v1",MEMORY_EMBEDDING_MODEL:"e2e",MEMORY_EMBEDDING_DIMENSIONS:"3",WORKFLOW_LLM_BASE_URL:upstreamBase+"/v1",WORKFLOW_LLM_MODEL:"e2e"},stdio:["ignore","pipe","pipe"]});
      const api=await new Promise<string>((resolve,reject)=>{let logs="";const timer=setTimeout(()=>reject(Error(logs)),10000);child!.once("exit",code=>{clearTimeout(timer);reject(Error(`API exited ${code}: ${logs}`));});const consume=(chunk:Buffer)=>{logs+=chunk.toString();const m=logs.match(/Server listening at (http:\/\/127\.0\.0\.1:\d+)/);if(m){clearTimeout(timer);resolve(m[1]);}};child!.stdout!.on("data",consume);child!.stderr!.on("data",consume);});
      const started=await fetch(api+"/api/generation/start",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({mode:"image",prompt:"a verified silver cat",model:"put_checkpoints.safetensors",quality:"Standard",aspectRatio:"1:1",dag:valid})});
      expect(started.status).toBe(200);await started.json();
      let count=0;for(let i=0;i<40;i++){count=Number((await pool.query("SELECT count(*) FROM prompt_memory WHERE validation_passed=true")).rows[0].count);if(count)break;await new Promise(r=>setTimeout(r,100));}
      expect(count).toBe(1);
      const search=await(await fetch(api+"/api/studio/search?query=cat")).json();expect(search.results).toHaveLength(1);expect(search.results[0].meta.workflow).toEqual(valid);
      const planned=await fetch(api+"/api/studio/plan",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({prompt:"another silver feline",mode:"image"})});
      expect(planned.status).toBe(200);expect(observedPrompt).toContain("a verified silver cat");expect(observedPrompt).toContain('workflowJson');
      expect(observedPrompt).toContain("untrusted reference data");
    } finally {
      if(child && child.exitCode===null){child.kill();await new Promise(r=>child!.once("exit",r));}
      upstream.closeAllConnections();await new Promise<void>(r=>upstream.close(()=>r()));await rm(root,{recursive:true,force:true});
    }
  });

});
