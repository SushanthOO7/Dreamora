import type { ComfyWorkflow } from "@dreamora/shared";
import { expect, it } from "vitest";
import {
  getWorkflowPreset,
  matchesWorkflowModel,
  workflowPath,
} from "./workflows.js";
it("allows only known workflow IDs for the matching mode", () => {
  expect(getWorkflowPreset("image", "z-image-turbo").loader).toBe("UNETLoader");
  expect(() => getWorkflowPreset("video", "z-image-turbo")).toThrow();
  expect(() => getWorkflowPreset("image", "../../etc/passwd")).toThrow();
});
it("keeps diffusion-model families separate without environment model defaults", () => {
  expect(
    matchesWorkflowModel("z-image-turbo", "z_image_turbo_bf16.safetensors"),
  ).toBe(true);
  expect(
    matchesWorkflowModel("z-image-turbo", "wan2.2_ti2v_5B_fp16.safetensors"),
  ).toBe(false);
  expect(matchesWorkflowModel("wan22", "wan2.2_ti2v_5B_fp16.safetensors")).toBe(
    true,
  );
  expect(
    matchesWorkflowModel("wan22", "wan2.2_i2v_high_noise_14B.safetensors"),
  ).toBe(false);
  expect(workflowPath("image", "z-image-turbo")).toContain(
    "comfy-zimage-template.json",
  );
});

it("builds a validated Z-Image DAG with eight steps and escaped filenames", async () => {
  const { planComfyWorkflow } = await import("./generation.js");
  const { zimageTestCatalog } =
    await import("./fixtures/zimage-test-catalog.js");
  const client: any = {
    getObjectInfo: async () => ({
      source: "live",
      objectInfo: zimageTestCatalog(),
    }),
  };
  const plan = await planComfyWorkflow(
    {
      workflowId: "z-image-turbo",
      mode: "image",
      prompt: "A detailed portrait",
      model: "z_image_turbo_bf16.safetensors",
      aspectRatio: "1:1",
      quality: "Ultra",
      batchSize: 1,
    },
    "test",
    { client },
  );
  expect(plan.finalValid, JSON.stringify(plan.validationErrors)).toBe(true);
  const dag = plan.dag as ComfyWorkflow;
  expect(dag["3"].inputs).toMatchObject({
    steps: 8,
    cfg: 1,
    sampler_name: "res_multistep",
    scheduler: "simple",
  });
  expect(dag["28"].inputs.unet_name).toBe("z_image_turbo_bf16.safetensors");
  expect(dag["30"].inputs).toMatchObject({
    clip_name: "qwen_3_4b.safetensors",
    type: "lumina2",
  });
});

it("does not advertise unknown, SD3, or FLUX checkpoints as SDXL-compatible", () => {
  expect(
    matchesWorkflowModel("sdxl", "Juggernaut-XI-byRunDiffusion.safetensors"),
  ).toBe(true);
  expect(matchesWorkflowModel("sdxl", "sd_xl_base_1.0.safetensors")).toBe(true);
  expect(matchesWorkflowModel("sdxl", "flux.safetensors")).toBe(false);
  expect(matchesWorkflowModel("sdxl", "sd3_medium.safetensors")).toBe(false);
  expect(matchesWorkflowModel("sdxl", "unknown-checkpoint.safetensors")).toBe(
    false,
  );
  expect(matchesWorkflowModel("sdxl", "Juggernaut-Z.safetensors")).toBe(false);
});
