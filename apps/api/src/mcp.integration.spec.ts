import { beforeAll, afterAll, expect, it } from "vitest";
import Fastify from "fastify";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createServer, type Server } from "node:http";
import { getComfyObjectInfoSnapshot } from "@dreamora/shared";
import valid from "../../../packages/shared/src/fixtures/comfy-valid-workflow.json";
import { registerMcpRoutes } from "./mcp-http.js";
import { createDreamoraMcpServices } from "./mcp-services.js";
import { MockComfyUIClient } from "./comfy-client.js";
import { OpenAICompatibleWorkflowLLM } from "./workflow-llm.js";
const app = Fastify(); const clients: Client[] = [];
let base: string, llmServer: Server;
let observedPlanningPrompt="";
const token="test-local-token";
beforeAll(async()=>{
  llmServer=createServer((req,res)=>{let body="";req.on("data",b=>body+=b);req.on("end",()=>{
    const payload=JSON.parse(JSON.parse(body).messages[1].content);
    if(payload.template) observedPlanningPrompt=payload.prompt;
    const response=payload.template ? (()=>{const dag=structuredClone(payload.template);dag["7"].inputs.latent_image=["8",0];return dag;})() : {nodes:{"7":{...valid["7"],inputs:{...valid["7"].inputs}}}};
    res.setHeader("content-type","application/json");res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(response)}}]}));
  });});
  await new Promise<void>(r=>llmServer.listen(0,"127.0.0.1",r));
  const services=createDreamoraMcpServices({client:new MockComfyUIClient(),llm:new OpenAICompatibleWorkflowLLM({baseUrl:`http://127.0.0.1:${(llmServer.address() as {port:number}).port}`,model:"local-test"}),memory:{search:async()=>({strategy:"pgvector-fts-rrf",status:"ready",matches:[{id:"p1",source:"workflow",title:"Silver cat",text:"studio lighting",score:1/61,workflowJson:valid,referenceSpec:null,policyTags:["cat"]}]})},readStore:()=>({prompts:[],runs:[]})});
  await registerMcpRoutes(app,services,{bearerToken:token,toolTimeoutMs:2000});
  base=await app.listen({port:0,host:"127.0.0.1"});
});
afterAll(async()=>{await Promise.all(clients.map(c=>c.close()));await app.close();if(llmServer){llmServer.closeAllConnections();await new Promise<void>(r=>llmServer.close(()=>r()));}});
async function connect(modern=false){const client=new Client({name:"dreamora-integration",version:"1.0.0"},modern?{versionNegotiation:{mode:"auto"}}:{});clients.push(client);await client.connect(new StreamableHTTPClientTransport(new URL(base+"/api/mcp"),{requestInit:{headers:{Authorization:`Bearer ${token}`}}}));return client;}
it("discovers purposeful tools with strict input/output schemas through an official MCP client",async()=>{
  const client=await connect();const {tools}=await client.listTools();expect(tools.map(t=>t.name)).toEqual(expect.arrayContaining(["plan_workflow","validate_workflow","list_available_nodes","search_prompt_memory"]));
  for(const tool of tools){expect(tool.inputSchema.additionalProperties).toBe(false);expect(tool.outputSchema).toBeDefined();}
});
it("returns structured diagnostics for valid and invalid DAGs",async()=>{
  const client=await connect();const ok=await client.callTool({name:"validate_workflow",arguments:{dag:valid}});expect(ok.isError).not.toBe(true);expect(ok.structuredContent).toMatchObject({valid:true,errors:[],objectInfoSource:"mock"});
  const dag=structuredClone(valid);dag["7"].inputs.latent_image=["8",0];const bad=await client.callTool({name:"validate_workflow",arguments:{dag}});expect(bad.structuredContent).toMatchObject({valid:false,errors:expect.arrayContaining([expect.objectContaining({nodeId:"7",expectedType:"LATENT",actualType:"IMAGE"})])});
});
it("retrieves real memory and runs mocked LLM planning, validation and scoped repair",async()=>{
  const client=await connect();const result=await client.callTool({name:"plan_workflow",arguments:{intent:"silver cat",mode:"image",style:"studio",policyConstraints:["one subject"]}});
  expect(result.isError).not.toBe(true);expect(result.structuredContent).toMatchObject({initialValid:false,finalValid:true,repairAttempts:1,validationErrors:[],memory:{strategy:"pgvector-fts-rrf",matches:expect.arrayContaining([expect.objectContaining({id:"p1"})])}});
  expect(observedPlanningPrompt).toContain("studio lighting");
  expect(observedPlanningPrompt).toContain("class_type");
});
it("supports the modern SDK protocol and isolates concurrent clients",async()=>{
  const [a,b]=await Promise.all([connect(true),connect(true)]);const results=await Promise.all([a.callTool({name:"search_prompt_memory",arguments:{query:"cat",mode:"image"}}),b.callTool({name:"list_available_nodes",arguments:{query:"KSampler",limit:1}})]);
  expect(results[0].structuredContent).toHaveProperty("matches");expect(results[1].structuredContent).toHaveProperty("nodes");expect(a.getDiscoverResult()).toBeDefined();
});
it("rejects unknown input fields and invalid mode instead of coercing them",async()=>{
  const client=await connect();const result=await client.callTool({name:"plan_workflow",arguments:{intent:"cat",mode:"INVALID",extra:"ignored?"}});expect(result.isError).toBe(true);
});
it("enforces bearer, origin, host, JSON content type and body limits",async()=>{
  const url=base+"/api/mcp";const headers={Authorization:`Bearer ${token}`,"content-type":"application/json",accept:"application/json, text/event-stream"};const body=JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"});
  expect((await fetch(url,{method:"POST",headers:{"content-type":"application/json"},body})).status).toBe(401);
  expect((await fetch(url,{method:"POST",headers:{...headers,origin:"https://evil.example"},body})).status).toBe(403);
  expect((await app.inject({method:"POST",url:"/api/mcp",headers:{...headers,host:"evil.example"},payload:body})).statusCode).toBe(403);
  expect((await fetch(url,{method:"POST",headers:{...headers,"content-type":"text/plain"},body})).status).toBe(415);
  expect((await fetch(url,{method:"POST",headers,body:JSON.stringify({padding:"x".repeat(1024*1024)})})).status).toBe(413);
});
it("returns actionable tool errors and cancels the LLM when the deadline expires",async()=>{
  let cancelled=false;
  const slow=Fastify();const services=createDreamoraMcpServices({client:new MockComfyUIClient(),readStore:()=>({prompts:[],runs:[]}),llm:{generate:async({signal})=>new Promise((_resolve,reject)=>{signal!.addEventListener("abort",()=>{cancelled=true;reject(signal!.reason);},{once:true});}),repair:async()=>{throw Error("must not repair a cancelled request");}}});
  await registerMcpRoutes(slow,services,{toolTimeoutMs:30});const url=await slow.listen({port:0,host:"127.0.0.1"});const client=new Client({name:"deadline-test",version:"1.0.0"});
  try{await client.connect(new StreamableHTTPClientTransport(new URL(url+"/api/mcp")));const result=await client.callTool({name:"plan_workflow",arguments:{intent:"cat",mode:"image"}});expect(result.isError).toBe(true);expect(JSON.stringify(result.content)).toContain("exceeded");expect(cancelled).toBe(true);}finally{await client.close();await slow.close();}
});
it("rejects unknown fields even when all required values are valid",async()=>{
  const client=await connect();const result=await client.callTool({name:"search_prompt_memory",arguments:{query:"cat",mode:"image",extra:"not allowed"}});expect(result.isError).toBe(true);
});
it("propagates an official modern client's cancellation to in-flight LLM work",async()=>{
  let started!:()=>void,cancelled!:()=>void;
  const entered=new Promise<void>(r=>started=r),stopped=new Promise<void>(r=>cancelled=r);
  const slow=Fastify();const services=createDreamoraMcpServices({client:new MockComfyUIClient(),readStore:()=>({prompts:[],runs:[]}),llm:{generate:async({signal})=>new Promise((_resolve,reject)=>{started();signal!.addEventListener("abort",()=>{cancelled();reject(signal!.reason);},{once:true});}),repair:async()=>{throw Error("cancelled requests must not repair");}}});
  await registerMcpRoutes(slow,services,{toolTimeoutMs:5000});const url=await slow.listen({port:0,host:"127.0.0.1"});const client=new Client({name:"cancel-test",version:"1.0.0"},{versionNegotiation:{mode:"auto"}});const abort=new AbortController();
  try{
    await client.connect(new StreamableHTTPClientTransport(new URL(url+"/api/mcp")));
    const request=client.callTool({name:"plan_workflow",arguments:{intent:"cat",mode:"image"}},{signal:abort.signal});
    const rejected=expect(request).rejects.toThrow();await entered;abort.abort(new Error("user cancelled"));await rejected;
    await Promise.race([stopped,new Promise<never>((_,reject)=>setTimeout(()=>reject(Error("LLM was not cancelled")),1000))]);
  }finally{await client.close();await slow.close();}
});
