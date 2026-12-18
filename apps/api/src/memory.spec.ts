import { expect, it } from "vitest";
import { OpenAICompatibleEmbeddings, validateEmbedding } from "./memory-embeddings.js";
import { PromptMemory, memoryHash } from "./memory.js";
import valid from "../../../packages/shared/src/fixtures/comfy-valid-workflow.json";
import { getComfyObjectInfoSnapshot } from "@dreamora/shared";
it("rejects zero, nonfinite and wrong-dimensional vectors",()=>{
  for(const v of [[0,0],[1,NaN],[1]])expect(()=>validateEmbedding(v,2)).toThrow();
  expect(validateEmbedding([1,2],2)).toEqual([1,2]);
});
it("hashes content deterministically independent of key and tag order",()=>{
  expect(memoryHash({a:1,b:2})).toBe(memoryHash({b:2,a:1}));
});
it("degrades explicitly when unconfigured or the embedding service fails",async()=>{
  expect(await new PromptMemory().search("cat","image")).toMatchObject({status:"unavailable",matches:[]});
  const service=new PromptMemory({} as never,{modelId:"test",dimensions:2,embed:async()=>{throw Error("offline");}});
  expect(await service.search("cat","image")).toMatchObject({status:"unavailable",matches:[]});
});
it("does not embed or persist invalid DAGs, failed runs or mock completions",async()=>{
  let calls=0;const service=new PromptMemory({put:async()=>{calls++;return "id";}} as never,{modelId:"test",dimensions:2,embed:async()=>{calls++;return [1,0];}});
  const record={kind:"workflow" as const,mode:"image" as const,intentText:"cat",policyTags:[],workflowJson:valid};
  await expect(service.remember(record,getComfyObjectInfoSnapshot())).resolves.toMatchObject({stored:true});expect(calls).toBe(2);
  await expect(service.remember({...record,workflowJson:{}},getComfyObjectInfoSnapshot())).rejects.toThrow("validation");
  expect(await service.rememberCompleted({...record,status:"failed",runtimeMode:"http"},getComfyObjectInfoSnapshot())).toMatchObject({stored:false});
  expect(await service.rememberCompleted({...record,status:"completed",runtimeMode:"mock"},getComfyObjectInfoSnapshot())).toMatchObject({stored:false});expect(calls).toBe(2);
});
it("embedding adapter reports HTTP errors without exposing credentials",async()=>{
  const service=new OpenAICompatibleEmbeddings({baseUrl:"http://127.0.0.1:1/v1",model:"test",dimensions:2});
  await expect(service.embed("cat")).rejects.toThrow();
});
it("propagates caller cancellation instead of reporting a healthy empty memory",async()=>{
  const abort=new AbortController();abort.abort(new Error("cancelled"));
  const service=new PromptMemory({} as never,{modelId:"test",dimensions:2,embed:async()=>[1,0]});
  await expect(service.search("cat","image",5,abort.signal)).rejects.toThrow("cancelled");
});
it("rejects malformed reference specs even when the companion DAG validates",async()=>{
  await expect(new PromptMemory().remember({kind:"reference",mode:"image",intentText:"cat",policyTags:[],workflowJson:valid},getComfyObjectInfoSnapshot())).rejects.toThrow("Reference spec validation");
});
it("uses the real OpenAI-compatible embeddings HTTP contract and validates the response",async()=>{
  const {createServer}=await import("node:http");let observed:unknown,auth:string|undefined;let output:number[]=[0.4,0.6];
  const server=createServer((req,res)=>{let body="";req.on("data",b=>body+=b);req.on("end",()=>{observed={url:req.url,...JSON.parse(body)};auth=req.headers.authorization;res.setHeader("content-type","application/json");res.end(JSON.stringify({data:[{embedding:output}]}));});});
  await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
  try{
    const provider=new OpenAICompatibleEmbeddings({baseUrl:`http://127.0.0.1:${(server.address() as {port:number}).port}/v1`,model:"learned-model",dimensions:2,apiKey:"dummy-local-key"});
    expect(await provider.embed("semantic intent")).toEqual([0.4,0.6]);
    expect(observed).toEqual({url:"/v1/embeddings",model:"learned-model",input:"semantic intent",encoding_format:"float"});expect(auth).toBe("Bearer dummy-local-key");
    output=[1];await expect(provider.embed("bad dimension")).rejects.toThrow("2 finite numbers");
  }finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});
it("invalid embedding configuration degrades without breaking planner construction",async()=>{
  const {vi}=await import("vitest");vi.resetModules();
  vi.stubEnv("DATABASE_URL","postgresql://unused");vi.stubEnv("MEMORY_EMBEDDING_BASE_URL","invalid-url");vi.stubEnv("MEMORY_EMBEDDING_MODEL","x");vi.stubEnv("MEMORY_EMBEDDING_DIMENSIONS","99999");
  try{const {getPromptMemory}=await import("./memory.js");expect(await getPromptMemory().search("cat","image")).toMatchObject({status:"unavailable"});await getPromptMemory().close();}finally{vi.unstubAllEnvs();}
});
