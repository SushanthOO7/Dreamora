import { McpServer } from "@modelcontextprotocol/server";
import type * as z from "zod/v4";
import { planInput,planOutput,validateInput,validateOutput,memoryInput,memoryOutput,nodesInput,nodesOutput } from "./mcp-schemas.js";
import type { DreamoraMcpServices } from "./mcp-services.js";

/** One fresh server per HTTP exchange; SDK owns protocol/lifecycle/schema validation. */
export function createDreamoraMcpServer(services:DreamoraMcpServices,timeoutMs=135_000):McpServer {
  const server=new McpServer({name:"dreamora",version:"0.2.0"},{instructions:"Plan and validate ComfyUI API workflows. Memory uses TF-IDF; mock capabilities do not imply GPU rendering. Validation errors include exact node/field/type diagnostics."});
  async function run<S extends z.ZodType>(schema:S,signal:AbortSignal,work:(signal:AbortSignal)=>Promise<unknown>){
    const controller=new AbortController();const abort=()=>controller.abort(signal.reason);signal.addEventListener("abort",abort,{once:true});if(signal.aborted)abort();
    const timer=setTimeout(()=>controller.abort(new Error(`Dreamora tool exceeded ${timeoutMs}ms. Try a smaller workflow or check the ComfyUI/LLM endpoint.`)),timeoutMs);
    let stop:()=>void=()=>{};
    try{
      const aborted=new Promise<never>((_,reject)=>{stop=()=>reject(controller.signal.reason??new Error("MCP request cancelled"));controller.signal.addEventListener("abort",stop,{once:true});if(controller.signal.aborted)stop();});
      const data=schema.parse(await Promise.race([work(controller.signal),aborted]));
      return {content:[{type:"text" as const,text:JSON.stringify(data)}],structuredContent:data as z.output<S>};
    }catch(error){return {isError:true as const,content:[{type:"text" as const,text:error instanceof Error?error.message:"Dreamora tool failed; check request arguments and runtime configuration."}]};}
    finally{clearTimeout(timer);signal.removeEventListener("abort",abort);controller.signal.removeEventListener("abort",stop);}
  }
  server.registerTool("plan_workflow",{description:"Retrieve prompt memory and plan/validate a ComfyUI DAG with at most three scoped LLM repairs. Does not submit GPU work.",inputSchema:planInput,outputSchema:planOutput,annotations:{readOnlyHint:true,openWorldHint:true}},(args,ctx)=>run(planOutput,ctx.mcpReq.signal,s=>services.planWorkflow(args,s)));
  server.registerTool("validate_workflow",{description:"Validate an API-format ComfyUI DAG against the live/mock/snapshot node catalog; return structured node, type, slot and cycle diagnostics.",inputSchema:validateInput,outputSchema:validateOutput,annotations:{readOnlyHint:true,openWorldHint:true}},async(args,ctx)=>{
    const result=await run(validateOutput,ctx.mcpReq.signal,s=>services.validateWorkflow(args.dag,s));
    return result.structuredContent && !result.structuredContent.valid ? {...result,isError:true}:result;
  });
  server.registerTool("list_available_nodes",{description:"Search ComfyUI object_info capabilities and exact required/optional input and output types. Reports catalog provenance.",inputSchema:nodesInput,outputSchema:nodesOutput,annotations:{readOnlyHint:true,openWorldHint:true}},(args,ctx)=>run(nodesOutput,ctx.mcpReq.signal,s=>services.listNodes(args,s)));
  server.registerTool("search_prompt_memory",{description:"Search validated workflows, curated templates and reference specs using persistent pgvector cosine plus full-text RRF retrieval. Reports unavailable memory explicitly.",inputSchema:memoryInput,outputSchema:memoryOutput,annotations:{readOnlyHint:true,openWorldHint:false}},(args,ctx)=>run(memoryOutput,ctx.mcpReq.signal,s=>services.searchMemory(args,s)));
  return server;
}
