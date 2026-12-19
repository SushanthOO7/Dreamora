import { zimageTestCatalog } from "./fixtures/zimage-test-catalog.js";
import { beforeAll, afterAll, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { getComfyObjectInfoSnapshot } from "@dreamora/shared";
import valid from "../../../packages/shared/src/fixtures/comfy-valid-workflow.json";
let child: ChildProcess, server: Server, root: string, base: string, rejectPrompt = false;
beforeAll(async () => {
  server = createServer((req,res) => {
    if (req.url === "/object_info") {
      const info = zimageTestCatalog();
      (info.CheckpointLoaderSimple.input.required!.ckpt_name[0] as string[]).push("flux/portrait.ckpt");
      return res.end(JSON.stringify(info));
    }
    if (req.url === "/prompt") {
      if (rejectPrompt) {res.statusCode=400;return res.end(JSON.stringify({error:{type:"prompt_outputs_failed_validation"},node_errors:{"7":{errors:[{type:"custom_validation",message:"Remote custom validation failed"}]}}}));}
      return res.end('{"prompt_id":"http-api-test"}');
    }
    if (req.url?.startsWith("/history/")) return res.end('{"http-api-test":{"status":{"completed":true,"status_str":"success"},"outputs":{"9":{"images":[{"filename":"real-boundary.png","subfolder":"","type":"output"}]}}}}');
    res.setHeader("content-type","image/png");res.end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1sAAAAASUVORK5CYII=","base64"));
  });
  await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
  root=await mkdtemp(path.join(tmpdir(),"dreamora-http-api-"));
  child=spawn(process.execPath,["--import",pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href,path.resolve("apps/api/src/server.ts")],{cwd:root,env:{...process.env,PORT:"0",HOST:"127.0.0.1",COMFYUI_MODE:"http",COMFYUI_URL:`http://127.0.0.1:${(server.address() as {port:number}).port}`,WORKFLOW_LLM_BASE_URL:"",WORKFLOW_LLM_MODEL:""},stdio:["ignore","pipe","pipe"]});
  await new Promise<void>((resolve,reject)=>{let logs="";const timer=setTimeout(()=>reject(Error(logs)),10000);child.once("exit",code=>{clearTimeout(timer);reject(Error(`API exited ${code}: ${logs}`));});const consume=(chunk:Buffer)=>{logs+=chunk.toString();const m=logs.match(/Server listening at (http:\/\/127\.0\.0\.1:\d+)/);if(m){base=m[1];clearTimeout(timer);resolve();}};child.stdout!.on("data",consume);child.stderr!.on("data",consume);});
});
afterAll(async()=>{if(child && child.exitCode===null){child.kill();await new Promise(r=>child.once("exit",r));}if(server){server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}if(root)await rm(root,{recursive:true,force:true});});
const start=()=>fetch(base+"/api/generation/start",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({mode:"image",prompt:"cat",model:"put_checkpoints.safetensors",quality:"Standard",aspectRatio:"1:1",dag:valid})});
it("executes a validated DAG through live metadata, HTTP prompt/history and media proxy",async()=>{
  const response=await start();expect(response.status).toBe(200);const job=await response.json();expect(job).toMatchObject({finalValid:true,objectInfoSource:"live",runtimeMode:"http",backend:"comfy"});
  let status:any;for(let i=0;i<20;i++){status=await(await fetch(base+`/api/generation/${job.jobId}`)).json();if(status.status==="completed")break;await new Promise(r=>setTimeout(r,150));}
  expect(status.status).toBe("completed");expect(status.outputs).toHaveLength(1);const image=await fetch(base+status.outputs[0].url);expect(image.headers.get("content-type")).toContain("image/png");expect((await image.arrayBuffer()).byteLength).toBeGreaterThan(0);
});
it("returns local repair metadata and structured remote node errors on rejected submission",async()=>{
  rejectPrompt=true;
  const response=await start();expect(response.status).toBe(422);expect(await response.json()).toMatchObject({finalValid:true,initialValid:true,repairAttempts:0,comfyStatus:400,nodeErrors:{"7":{errors:[{type:"custom_validation",message:"Remote custom validation failed"}]}}});
});

it("discovers installed checkpoints from live metadata without friendly-name substitution",async()=>{
 const response=await fetch(base+"/api/models/installed");
 expect(response.status).toBe(200);
 const catalog=await response.json();
 expect(catalog).toMatchObject({source:"live",connected:true});
 expect(catalog.models).toEqual(expect.arrayContaining([expect.objectContaining({filename:"Juggernaut-XI.safetensors",modes:expect.arrayContaining(["image"])})]));
});

it("preserves discovered checkpoint subpaths with legacy alias words",async()=>{
 rejectPrompt=false;
 const response=await fetch(base+"/api/generation/start",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({mode:"image",prompt:"portrait",model:"flux/portrait.ckpt",quality:"Standard",aspectRatio:"1:1"})});
 expect(response.status).toBe(200);
});

it("executes the explicitly selected Z-Image workflow with preset sampling",async()=>{
 rejectPrompt=false;
 const response=await fetch(base+"/api/generation/start",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({workflowId:"z-image-turbo",mode:"image",prompt:"a realistic portrait",model:"z_image_turbo_bf16.safetensors",quality:"Ultra",aspectRatio:"1:1"})});
 const result=await response.json();
 expect(response.status,JSON.stringify(result)).toBe(200);
 expect(result.dag["3"].inputs).toMatchObject({steps:8,cfg:1});
 expect(result.dag["28"].inputs.unet_name).toBe("z_image_turbo_bf16.safetensors");
 expect(result.workflowPath).toContain("comfy-zimage-template.json");
});
it("rejects a mismatched or unknown workflow before submission",async()=>{
 for(const workflowId of ["../../file", "wan22", "sdxl"]) {
  const response=await fetch(base+"/api/generation/start",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({workflowId,mode:"image",prompt:"portrait",model:"z_image_turbo_bf16.safetensors",quality:"High",aspectRatio:"1:1"})});
  expect(response.status).toBe(400);
 }
});
