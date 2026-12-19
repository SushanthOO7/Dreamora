import { afterEach, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { getComfyObjectInfoSnapshot } from "@dreamora/shared";
import valid from "../../../packages/shared/src/fixtures/comfy-valid-workflow.json";
import { createComfyOrSimulatedJob, getGenerationJob, startComfyPolling, trackSubmittedJob } from "./generation.js";
let server: Server | undefined;
afterEach(async () => { vi.unstubAllEnvs(); vi.restoreAllMocks(); if (server) { server.closeAllConnections(); await new Promise<void>(r => server!.close(() => r())); server=undefined; } });
async function start(history: unknown) {
  server=createServer((req,res)=>{res.setHeader("content-type","application/json"); if(req.url==="/object_info") return res.end(JSON.stringify(getComfyObjectInfoSnapshot())); if(req.url==="/prompt") return res.end('{"prompt_id":"runtime"}'); res.end(JSON.stringify(history));});
  await new Promise<void>(r=>server!.listen(0,"127.0.0.1",r));
  vi.stubEnv("COMFYUI_MODE","http"); vi.stubEnv("COMFYUI_URL",`http://127.0.0.1:${(server.address() as {port:number}).port}`); vi.stubEnv("WORKFLOW_LLM_BASE_URL","");vi.stubEnv("WORKFLOW_LLM_MODEL","");
  return createComfyOrSimulatedJob("runtime-test",{mode:"image",prompt:"cat",model:"put_checkpoints.safetensors",aspectRatio:"1:1",quality:"Standard",dag:valid});
}
it("fails successful-looking Comfy histories that contain no artifacts",async()=>{
  const job=await start({runtime:{status:{completed:true,status_str:"success"},outputs:{}}});
  const reason=await new Promise<string>((resolve,reject)=>startComfyPolling(job,async()=>reject(Error("must not complete with zero artifacts")),async reason=>{resolve(reason);}));
  expect(reason).toMatch(/without output artifacts/); expect(getGenerationJob(job.id)?.status).toBe("failed");
});
it("fails execution_error histories instead of treating outputs as success",async()=>{
  const job=await start({runtime:{status:{completed:false,status_str:"error",messages:[["execution_error",{exception_message:"CUDA allocation failed"}]]},outputs:{}}});
  const reason=await new Promise<string>((resolve,reject)=>startComfyPolling(job,async()=>reject(Error("must not complete an execution error")),async reason=>{resolve(reason);}));
  expect(reason).toBe("CUDA allocation failed");expect(getGenerationJob(job.id)?.status).toBe("failed");
});
it("bounds total runtime instead of leaving queued jobs running forever",async()=>{
  const job=await start({});
  vi.spyOn(Date,"now").mockReturnValue(Date.now()+16*60_000);
  const reason=await new Promise<string>((resolve,reject)=>startComfyPolling(job,async()=>reject(Error("must time out")),async reason=>{resolve(reason);}));
  expect(reason).toMatch(/runtime limit/);expect(getGenerationJob(job.id)?.status).toBe("failed");
});
it("keeps a failed job readable when disk-full also prevents failure writeback", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const job = await start({ runtime: { status: { status_str: "error", messages: [["execution_error", { exception_message: "No space left on device" }]] }, outputs: {} } });
  await new Promise<void>(resolve => startComfyPolling(job, async () => {}, async () => {
    resolve(); throw Object.assign(new Error("metadata disk full"), { code: "ENOSPC" });
  }));
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(getGenerationJob(job.id)).toMatchObject({ status: "failed", stage: "failed" });
  expect(warn).toHaveBeenCalled();
});
it("continues observing an accepted GPU job when submission metadata cannot be saved", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const job = await start({ runtime: { status: { status_str: "success" }, outputs: { "9": { images: [{ filename: "render.png", subfolder: "", type: "output" }] } } } });
  let completed!: () => void;
  const observed = new Promise<void>(resolve => { completed = resolve; });
  const warning = await trackSubmittedJob(job, async () => { throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); }, async () => { completed(); }, async reason => { throw new Error(reason); });
  expect(warning).toMatch(/Storage is full/);
  await observed;
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(getGenerationJob(job.id)?.status).toBe("completed");
});
