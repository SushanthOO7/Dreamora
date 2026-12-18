import { afterEach, describe, expect, it } from "vitest";
import { createServer, type Server, type RequestListener } from "node:http";
import { getComfyObjectInfoSnapshot, type ComfyObjectInfo } from "@dreamora/shared";
import valid from "../../../packages/shared/src/fixtures/comfy-valid-workflow.json";
import { HttpComfyUIClient, MockComfyUIClient } from "./comfy-client.js";
const servers: Server[] = [];
afterEach(async () => { for (const server of servers.splice(0)) { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); } });
async function serve(handler: RequestListener) {
  const server = createServer(handler); servers.push(server);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as {port: number}).port}`;
}
describe("ComfyUI runtime clients", () => {
  it("uses live object_info and submits validated DAGs to the real HTTP boundary", async () => {
    const catalog = getComfyObjectInfoSnapshot(); let submitted: unknown;
    const url = await serve((req, res) => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/object_info") return res.end(JSON.stringify(catalog));
      if (req.url === "/prompt") { let body = ""; req.on("data", b => body += b); req.on("end", () => { submitted = JSON.parse(body); res.end('{"prompt_id":"remote-1"}'); }); return; }
      res.end('{"remote-1":{"status":{"completed":true,"status_str":"success"},"outputs":{"9":{"images":[{"filename":"result.png","subfolder":"","type":"output"}]}}}}');
    });
    const client = new HttpComfyUIClient(url);
    expect((await client.getObjectInfo()).source).toBe("live");
    expect(await client.submitWorkflow(valid)).toBe("remote-1"); expect(submitted).toEqual({ prompt: valid });
    expect((await client.getHistory("remote-1"))["remote-1"]).toHaveProperty("outputs");
  });
  it("falls back to an identified snapshot on unavailable metadata but fails submission", async () => {
    const client = new HttpComfyUIClient("http://127.0.0.1:1", { timeoutMs: 50 });
    const info = await client.getObjectInfo(); expect(info.source).toBe("snapshot"); expect(info.warning).toBeTruthy();
    await expect(client.submitWorkflow(valid)).rejects.toThrow();
  });
  it("rejects invalid links before POST /prompt", async () => {
    let posts = 0;
    const url = await serve((req, res) => { if (req.method === "POST") posts++; res.end(JSON.stringify(getComfyObjectInfoSnapshot())); });
    const dag = structuredClone(valid); dag["7"].inputs.latent_image = ["8", 0];
    await expect(new HttpComfyUIClient(url).submitWorkflow(dag)).rejects.toMatchObject({ validationErrors: expect.arrayContaining([expect.objectContaining({ expectedType: "LATENT", actualType: "IMAGE" })]) });
    expect(posts).toBe(0);
  });
  it("preserves structured remote validation errors and never turns a 400 into success", async () => {
    const url = await serve((req, res) => { if (req.url === "/object_info") return res.end(JSON.stringify(getComfyObjectInfoSnapshot())); res.statusCode = 400; res.end('{"error":{"type":"prompt_outputs_failed_validation"},"node_errors":{"7":{"errors":[{"type":"bad_value","message":"bad steps"}]}}}'); });
    await expect(new HttpComfyUIClient(url).submitWorkflow(valid)).rejects.toMatchObject({ status: 400, nodeErrors: { "7": { errors: [expect.objectContaining({ message: "bad steps" })] } } });
  });
  it("bounds HTTP requests and rejects malformed history/submit payloads", async () => {
    const url = await serve((req, res) => { if (req.url === "/object_info") return res.end(JSON.stringify(getComfyObjectInfoSnapshot())); if (req.url?.startsWith('/history')) return; res.end('{}'); });
    const client = new HttpComfyUIClient(url, { timeoutMs: 50 });
    await expect(client.submitWorkflow(valid)).rejects.toThrow(/prompt_id/);
    await expect(client.getHistory("stuck")).rejects.toThrow();
  });
  it("preserves upstream output 404/416 responses for the API proxy", async () => {
    const url = await serve((_req, res) => {res.statusCode=416;res.end("range invalid");});
    const output = await new HttpComfyUIClient(url).getOutput({filename:"video.mp4",subfolder:"",type:"output"}, "bytes=999-");
    expect(output.status).toBe(416);expect(await output.text()).toBe("range invalid");
  });
  it("bounds media connection setup without aborting a slow response body", async () => {
    const url = await serve((_req,res) => {res.writeHead(200,{"content-type":"video/mp4"});res.flushHeaders();setTimeout(()=>res.end("slow-video-body"),100);});
    const output = await new HttpComfyUIClient(url,{timeoutMs:30}).getOutput({filename:"video.mp4",subfolder:"",type:"output"});
    expect(await output.text()).toBe("slow-video-body");
  });
  it("mock validates, submits, completes, and serves an explicit GPU-free preview", async () => {
    const client = new MockComfyUIClient();
    expect((await client.getObjectInfo()).source).toBe("mock");
    const id = await client.submitWorkflow(valid); const history = await client.getHistory(id);
    expect(history[id]).toMatchObject({ status: { completed: true, status_str: "success" }, mock: true });
    const output = await client.getOutput({ filename: "dreamora-mock.png", subfolder: "", type: "output" });
    expect(output.headers.get("content-type")).toBe("image/png"); expect((await output.arrayBuffer()).byteLength).toBeGreaterThan(0);
    expect(await client.getHistory("unknown")).toEqual({});
    await expect(client.submitWorkflow({bad: {class_type: "MadeUp", inputs: {}}})).rejects.toThrow(/validation/i);
  });
});
