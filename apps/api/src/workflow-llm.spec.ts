import { afterEach, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { OpenAICompatibleWorkflowLLM, getWorkflowLLM } from "./workflow-llm.js";
import { getComfyObjectInfoSnapshot } from "@dreamora/shared";
let server: Server | undefined;
afterEach(async () => { vi.unstubAllEnvs(); if (server) { server.closeAllConnections(); await new Promise<void>(r => server!.close(() => r())); server = undefined; } });
it("sends exact structured errors and node repair boundaries to the configured LLM", async () => {
  let sent: any;
  server = createServer((req, res) => { expect(req.headers.authorization).toBe("Bearer test-key"); let raw = ""; req.on("data", b => raw += b); req.on("end", () => { sent = JSON.parse(raw); res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ choices: [{ message: { content: '{"nodes":{"7":{"class_type":"KSampler","inputs":{}}}}' } }] })); }); });
  await new Promise<void>(r => server!.listen(0, "127.0.0.1", r));
  const llm = new OpenAICompatibleWorkflowLLM({ baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, model: "local-model", apiKey: "test-key" });
  const errors = [{ nodeId: "7", field: "inputs.latent_image", expectedType: "LATENT", actualType: "IMAGE", reason: "type mismatch" }];
  const result = await llm.repair({ dag: {}, objectInfo: getComfyObjectInfoSnapshot(), validationErrors: errors, validationHistory: [{ attempt: 0, errors }], allowedNodeIds: ["7"], allowNewNodes: false, attempt: 1 });
  expect(result).toHaveProperty("nodes.7.class_type", "KSampler");
  expect(JSON.parse(sent.messages[1].content)).toMatchObject({ validationErrors: errors, allowedNodeIds: ["7"], allowNewNodes: false });
  expect(sent.model).toBe("local-model");
});
it("does not invent an LLM when configuration is absent and rejects half configuration", () => {
  vi.stubEnv("WORKFLOW_LLM_BASE_URL", ""); vi.stubEnv("WORKFLOW_LLM_MODEL", ""); expect(getWorkflowLLM()).toBeUndefined();
  vi.stubEnv("WORKFLOW_LLM_MODEL", "configured-model"); expect(() => getWorkflowLLM()).toThrow(/BASE_URL/);
});
