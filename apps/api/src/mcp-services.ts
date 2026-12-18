import { validateComfyWorkflow, type ComfyWorkflow } from "@dreamora/shared";
import { getComfyUIClient, type ComfyUIClient } from "./comfy-client.js";
import { getStore, type StoredPrompt, type StoredRun } from "./store.js";
import { getPromptMemory, type PromptMemoryService } from "./memory.js";
import { createValidatedPlan } from "./planner.js";
import type { WorkflowLLM } from "./workflow-repair.js";
import { memoryOutput, type MemoryInput, type MemoryOutput, type PlanInput } from "./mcp-schemas.js";

type MemoryStore={prompts:Array<Pick<StoredPrompt,"id"|"title"|"summary"|"tags"|"type"|"engine">>;runs:StoredRun[]};
export function createDreamoraMcpServices(options:{client?:ComfyUIClient;llm?:WorkflowLLM;readStore?:()=>MemoryStore;memory?:PromptMemoryService}={}) {
  const client=options.client??getComfyUIClient();
  const readStore=options.readStore??getStore;
  const memoryService=options.memory??getPromptMemory();
  const searchMemory=async(input:MemoryInput,signal?:AbortSignal):Promise<MemoryOutput>=>memoryOutput.parse(await memoryService.search(input.query,input.mode,input.limit,signal,{projectId:input.projectId}));
  return {
    searchMemory,
    async planWorkflow(input:PlanInput,signal?:AbortSignal){
      const prompt=[input.intent,input.style?`Style: ${input.style}`:"",...input.policyConstraints.map(c=>`Policy constraint: ${c}`)].filter(Boolean).join("\n");
      const imageModel=process.env.DEFAULT_IMAGE_MODEL??"sd_xl_base_1.0.safetensors",videoModel=process.env.DEFAULT_VIDEO_MODEL??"wan2.2_ti2v_5B_fp16.safetensors";
      const history=readStore().runs.filter(r=>r.status==="Completed"&&r.backend==="comfy");
      const result=await createValidatedPlan(prompt,input.mode,history,{imageModel,videoModel},{client,projectId:input.projectId,memory:memoryService,llm:options.llm,signal,resolveModel:(model,mode)=>/flux|wan/i.test(model)?(mode==="image"?imageModel:videoModel):model});
      if(!result.finalValid){const error=new Error(`Planning failed after ${result.repairAttempts} repairs. Correct the reported nodes or configure WORKFLOW_LLM_BASE_URL and WORKFLOW_LLM_MODEL. ${JSON.stringify(result.validationErrors)}`);throw error;}
      return {dag:result.dag as ComfyWorkflow,initialValid:result.initialValid,finalValid:true as const,repairAttempts:result.repairAttempts,validationErrors:result.validationErrors,validationHistory:result.validationHistory,objectInfoSource:result.objectInfoSource,planningSource:result.planningSource,...(result.catalogWarning?{catalogWarning:result.catalogWarning}:{}),memory:result.memory};
    },
    async validateWorkflow(dag:unknown,signal?:AbortSignal){const info=await client.getObjectInfo(signal);signal?.throwIfAborted();return {...validateComfyWorkflow(dag,info.objectInfo),objectInfoSource:info.source,...(info.warning?{catalogWarning:info.warning}:{})};},
    async listNodes(input:{query:string;limit:number},signal?:AbortSignal){const info=await client.getObjectInfo(signal);signal?.throwIfAborted();const names=Object.keys(info.objectInfo).filter(n=>n.toLowerCase().includes(input.query.toLowerCase())).sort();return {objectInfoSource:info.source,...(info.warning?{catalogWarning:info.warning}:{}),total:names.length,nodes:names.slice(0,input.limit).map(classType=>{const d=info.objectInfo[classType];return {classType,requiredInputs:d.input.required??{},optionalInputs:d.input.optional??{},outputs:d.output,outputNode:d.output_node===true};})};}
  };
}
export type DreamoraMcpServices=ReturnType<typeof createDreamoraMcpServices>;
