import { afterEach, expect, it, vi } from "vitest";
import valid from "../../../packages/shared/src/fixtures/comfy-valid-workflow.json";
import { planComfyWorkflow, createComfyOrSimulatedJob } from "./generation.js";
import { MockComfyUIClient } from "./comfy-client.js";
import type { ComfyWorkflow } from "@dreamora/shared";
afterEach(() => vi.unstubAllEnvs());
it("validates LLM-generated DAGs and exposes two-repair outcomes from the planning boundary", async () => {
  const bad = structuredClone(valid) as ComfyWorkflow; bad["7"].inputs.latent_image = ["8", 0];
  let attempt = 0;
  const result = await planComfyWorkflow({ mode: "image", prompt: "cat", model: "sd_xl_base_1.0.safetensors", aspectRatio: "1:1", quality: "Standard" }, "plan", { client: new MockComfyUIClient(), llm: { generate: async () => bad, repair: async () => ({ nodes: { "7": ++attempt === 2 ? valid["7"] : bad["7"] } }) } });
  expect(result).toMatchObject({ planningSource: "llm", initialValid: false, finalValid: true, repairAttempts: 2, objectInfoSource: "mock" });
  expect(result.dag).toEqual(valid);
});
it("refuses invalid provided graphs rather than falling back to a mock completed job", async () => {
  vi.stubEnv("COMFYUI_MODE", "mock"); vi.stubEnv("WORKFLOW_LLM_BASE_URL", ""); vi.stubEnv("WORKFLOW_LLM_MODEL", "");
  await expect(createComfyOrSimulatedJob("invalid", {mode:"image",prompt:"cat",model:"sd_xl_base_1.0.safetensors",aspectRatio:"1:1",quality:"Standard",dag:{"x":{class_type:"DoesNotExist",inputs:{}}}})).rejects.toMatchObject({ statusCode: 422, result: { finalValid: false } });
});
