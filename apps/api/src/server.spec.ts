import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
let child: ChildProcess, root: string, base: string;
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "dreamora-api-test-"));
  child = spawn(process.execPath, ["--import", pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href, path.resolve("apps/api/src/server.ts")], { cwd: root, env: { ...process.env, PORT: "0", HOST: "127.0.0.1", COMFY_ENABLED: "0", COMFYUI_MODE: "mock", WORKFLOW_LLM_BASE_URL: "", WORKFLOW_LLM_MODEL: "" }, stdio: ["ignore", "pipe", "pipe"] });
  await new Promise<void>((resolve, reject) => {
    let logs = "";
    const timer = setTimeout(() => reject(new Error(logs || "API did not start")), 10000);
    child.on("exit", code => { clearTimeout(timer); reject(Error(`API exited ${code}: ${logs}`)); });
    const consume = (chunk: Buffer) => { logs += chunk.toString(); const match = logs.match(/Server listening at (http:\/\/127\.0\.0\.1:\d+)/); if (match) { base = match[1]; clearTimeout(timer); resolve(); } };
    child.stdout!.on("data", consume); child.stderr!.on("data", consume);
  });
});
afterAll(async () => { if (child && child.exitCode === null) { child.kill(); await new Promise(r => child.once("exit", r)); } if (root) await rm(root, {recursive:true,force:true}); });
const post = async (route: string, body: unknown) => fetch(base + route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
describe("Fastify validated planning and mock execution", () => {
  it("returns an executable validated DAG plus existing recipe fields", async () => {
    const response = await post("/api/studio/plan", {prompt: "portrait of a cat",mode: "image"});
    expect(response.status).toBe(200);
    const plan = await response.json();
    expect(plan).toMatchObject({ initialValid: true, finalValid: true, repairAttempts: 0, validationErrors: [], objectInfoSource: "mock" });
    expect(plan.dag).toHaveProperty("9.class_type", "SaveImage"); expect(plan.steps.length).toBeGreaterThan(0); expect(plan.recommendedSettings).toHaveProperty("model");
  });
  it("uses the same validated planner from the MCP tool", async () => {
    const client = new Client({ name: "dreamora-route-test", version: "1.0.0" });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(base + "/api/mcp")));
      const result = await client.callTool({ name: "plan_workflow", arguments: { mode: "image", intent: "cat" } });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({ finalValid: true, repairAttempts: 0, objectInfoSource: "mock" });
    } finally { await client.close(); }
  });
  it("returns bounded structured metadata for invalid caller DAGs", async () => {
    const response = await post("/api/studio/plan", {prompt: "cat",mode: "image",dag: {"1": {class_type: "MissingClass",inputs: {}}}});
    expect(response.status).toBe(422); expect(await response.json()).toMatchObject({ finalValid: false, repairAttempts: 0, validationErrors: expect.arrayContaining([expect.objectContaining({ nodeId: "1", field: "class_type" })]) });
  });
  it("rejects malformed bodies as 400 without breaking existing clients", async () => {
    expect((await post("/api/studio/plan", {prompt: 42, mode: "image"})).status).toBe(400);
  });
  it("executes mock image and video workflows through submit/history/output", async () => {
    for (const mode of ["image", "video"]) {
      const response = await post("/api/generation/start", { mode, prompt: "cat", model: mode === "image" ? "sd_xl_base_1.0.safetensors" : "wan2.2_ti2v_5B_fp16.safetensors", quality: "Standard", aspectRatio: "16:9", batchSize: 1 });
      expect(response.status).toBe(200);
      const started = await response.json(); expect(started).toMatchObject({ finalValid: true, repairAttempts: 0, runtimeMode: "mock" });
      let status: any;
      for (let i=0;i<20;i++) { status = await (await fetch(base+`/api/generation/${started.jobId}`)).json(); if (status.status === "completed") break; await new Promise(r=>setTimeout(r,150)); }
      expect(status).toMatchObject({status:"completed",runtimeMode:"mock",finalValid:true}); expect(status.outputs.length).toBeGreaterThan(0);
      const preview = await fetch(base+status.outputs[0].url); expect(preview.status).toBe(200); expect(preview.headers.get("content-type")).toContain("image/png");
    }
  });
});
