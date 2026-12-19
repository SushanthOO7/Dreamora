import { zimageTestCatalog } from "./fixtures/zimage-test-catalog.js";
import { beforeAll, afterAll, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { getComfyObjectInfoSnapshot } from "@dreamora/shared";
import valid from "../../../packages/shared/src/fixtures/comfy-valid-workflow.json";
let child: ChildProcess, server: Server, root: string, base: string, rejectPrompt = false;
let savedId = "", savedJobId = "";
const uploadedNames: string[] = [];
async function startApi() {
  child=spawn(process.execPath,["--import",pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href,path.resolve("apps/api/src/server.ts")],{cwd:root,env:{...process.env,PORT:"0",HOST:"127.0.0.1",COMFYUI_MODE:"http",COMFYUI_URL:`http://127.0.0.1:${(server.address() as {port:number}).port}`,WORKFLOW_LLM_BASE_URL:"",WORKFLOW_LLM_MODEL:""},stdio:["ignore","pipe","pipe"]});
  await new Promise<void>((resolve,reject)=>{let logs="";const timer=setTimeout(()=>reject(Error(logs)),10000);child.once("exit",code=>{clearTimeout(timer);reject(Error(`API exited ${code}: ${logs}`));});const consume=(chunk:Buffer)=>{logs+=chunk.toString();const m=logs.match(/Server listening at (http:\/\/127\.0\.0\.1:\d+)/);if(m){base=m[1];clearTimeout(timer);resolve();}};child.stdout!.on("data",consume);child.stderr!.on("data",consume);});
}
beforeAll(async () => {
  server = createServer((req,res) => {
    if (req.url === "/object_info") {
      const info = zimageTestCatalog();
      (info.LoadImage.input.required!.image[0] as string[]).push(...uploadedNames);
      info.UpscaleModelLoader.input.required!.model_name = [["RealESRGAN_x4plus.safetensors"], {}];
      info.ImageScaleToTotalPixels = { input: { required: { image: ["IMAGE", {}], upscale_method: [["lanczos"], {}], megapixels: ["FLOAT", { min: 0.01, max: 16 }], resolution_steps: ["INT", { min: 1, max: 64 }] } }, output: ["IMAGE"] };
      info.ImageScaleBy = { input: { required: { image: ["IMAGE", {}], upscale_method: [["lanczos"], {}], scale_by: ["FLOAT", { min: 0.01, max: 8 }] } }, output: ["IMAGE"] };
      (info.CheckpointLoaderSimple.input.required!.ckpt_name[0] as string[]).push("flux/portrait.ckpt");
      return res.end(JSON.stringify(info));
    }
    if (req.url === "/upload/image") {
      const name = `uploaded-${uploadedNames.length}.png`; uploadedNames.push(name);
      req.resume(); return res.end(JSON.stringify({ name, subfolder: "", type: "input" }));
    }
    if (req.url === "/queue") return res.end('{"queue_running":[],"queue_pending":[]}');
    if (req.url === "/prompt") {
      if (rejectPrompt) {res.statusCode=400;return res.end(JSON.stringify({error:{type:"prompt_outputs_failed_validation"},node_errors:{"7":{errors:[{type:"custom_validation",message:"Remote custom validation failed"}]}}}));}
      return res.end('{"prompt_id":"http-api-test"}');
    }
    if (req.url?.startsWith("/history/")) return res.end('{"http-api-test":{"status":{"completed":true,"status_str":"success"},"outputs":{"9":{"images":[{"filename":"real-boundary.png","subfolder":"","type":"output"}]}}}}');
    res.setHeader("content-type","image/png");res.end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1sAAAAASUVORK5CYII=","base64"));
  });
  await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
  root=await mkdtemp(path.join(tmpdir(),"dreamora-http-api-"));
  await startApi();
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

it("saves complete prompts, actual seeds and durable output files", async () => {
  rejectPrompt = false;
  const prompt = "A chocolate muffin. ".repeat(40);
  const response = await fetch(base + "/api/generation/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ workflowId: "z-image-turbo", mode: "image", prompt, model: "z_image_turbo_bf16.safetensors", seed: 425285870428653, quality: "High", aspectRatio: "4:5" }) });
  expect(response.status).toBe(200);
  const started = await response.json(); savedJobId = started.jobId;
  expect(started.dag["3"].inputs.seed).toBe(425285870428653);
  let status: any;
  for (let i = 0; i < 40; i++) {
    status = await (await fetch(base + `/api/generation/${started.jobId}`)).json();
    if (status.status === "completed") break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  expect(status.status, JSON.stringify(status)).toBe("completed");
  expect(status.savedRun.settings).toMatchObject({ prompt: prompt.trim(), seed: 425285870428653, workflowId: "z-image-turbo", sampling: { steps: 8, cfg: 1 } });
  expect(status.savedRun.outputs).toHaveLength(1);
  savedId = status.runId;
  expect((await fetch(base + status.savedRun.outputs[0].url)).status).toBe(200);
  const store = JSON.parse(await readFile(path.join(root, "apps/api/data/store.json"), "utf8"));
  expect(store.runs.find((run: any) => run.id === savedId).outputs[0].sizeBytes).toBeGreaterThan(0);
});

it("upscales a saved output as a separate run with uploaded pixels", async () => {
  const caps = await (await fetch(base + "/api/image-capabilities")).json();
  expect(caps, JSON.stringify(caps)).toMatchObject({ upscaleAvailable: true });
  const response = await fetch(base + `/api/renders/${savedId}/upscale`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ outputIndex: 0, denoise: 0.2 }) });
  const started = await response.json();
  expect(response.status, JSON.stringify(started)).toBe(200);
  expect(started.runId).not.toBe(savedId);
  let status: any;
  for (let i = 0; i < 40; i++) {
    status = await (await fetch(base + `/api/generation/${started.jobId}`)).json();
    if (status.status === "completed") break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  expect(status.status, JSON.stringify(status)).toBe("completed");
  expect(status.dag.load.inputs.image).toMatch(/^uploaded-/);
  expect(status.savedRun.settings).toMatchObject({ operation: "upscale", denoise: 0.2, sourceRunId: savedId, seed: 425285870428653 });
  expect((await fetch(base + `/api/renders/${started.runId}`, { method: "DELETE" })).status).toBe(200);
  const library = await (await fetch(base + "/api/renders")).json();
  expect(library.renders.some((run: any) => run.id === savedId)).toBe(true);
});

it("uses a selected uploaded reference in the reference workflow", async () => {
  const form = new FormData();
  form.set("scope", "global"); form.set("role", "secondary");
  form.set("file", new Blob([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1sAAAAASUVORK5CYII=", "base64")], { type: "image/png" }), "reference.png");
  const asset = await (await fetch(base + "/api/assets/upload", { method: "POST", body: form })).json();
  const response = await fetch(base + "/api/generation/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ workflowId: "z-image-reference", mode: "image", prompt: "cream", model: "z_image_turbo_bf16.safetensors", seed: 42, quality: "High", aspectRatio: "4:5", referenceAssetIds: [asset.id], denoise: 0.45 }) });
  const started = await response.json();
  expect(response.status, JSON.stringify(started)).toBe(200);
  expect(started.dag.load.inputs.image).toMatch(/^uploaded-/);
  expect(started.dag.sample.inputs).toMatchObject({ seed: 42, denoise: 0.45, latent_image: ["encode", 0] });
});

it("rejects malformed seeds and unsafe upscale indexes and strength", async () => {
  for (const body of [{ seed: -1 }, { outputIndex: -1 }, { denoise: 0.9 }]) {
    const response = await fetch(base + `/api/renders/${savedId}/upscale`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect(response.status).toBe(400);
  }
});

it("keeps completed outputs readable after an API restart and deletes only the chosen run", async () => {
  child.kill(); await new Promise(resolve => child.once("exit", resolve));
  await startApi();
  const status = await (await fetch(base + `/api/generation/${savedJobId}`)).json();
  expect(status).toMatchObject({ status: "completed", savedRun: { id: savedId, settings: { seed: 425285870428653 } } });
  const outputUrl = status.savedRun.outputs[0].url;
  const image = await fetch(base + outputUrl);
  expect(image.status).toBe(200);
  expect((await image.arrayBuffer()).byteLength).toBeGreaterThan(0);
  expect((await fetch(base + `/api/renders/${savedId}`, { method: "DELETE" })).status).toBe(200);
  expect((await fetch(base + outputUrl)).status).toBe(404);
});
