import { describe, expect, it } from "vitest";
import { buildImageOperation, normalizeSeed } from "./image-operations.js";
import { assertStorageAvailable, friendlyStorageError } from "./storage.js";

describe("image operations", () => {
  it("keeps an explicit seed and rejects unsafe seeds", () => {
    expect(normalizeSeed(425285870428653)).toBe(425285870428653);
    expect(Number.isSafeInteger(normalizeSeed())).toBe(true);
    for (const seed of [-1, 1.2, NaN, Number.MAX_SAFE_INTEGER + 1])
      expect(() => normalizeSeed(seed)).toThrow(/seed/i);
  });
  it("builds a Z-Image upscale with uploaded pixels and the tested sampling", () => {
    const dag = buildImageOperation({ kind: "upscale", model: "z_image_turbo_bf16.safetensors", image: "uploaded.png", prompt: "cream", seed: 42, denoise: 0.2 });
    expect(dag.load.inputs.image).toBe("uploaded.png");
    expect(dag.sample.inputs).toMatchObject({ seed: 42, steps: 5, cfg: 1, denoise: 0.2, sampler_name: "dpmpp_2m_sde", scheduler: "beta", latent_image: ["encode", 0] });
    expect(dag.upscaler.inputs.model_name).toBe("RealESRGAN_x4plus.safetensors");
    expect(dag.encode.inputs.pixels).toEqual(["resize", 0]);
  });
  it("uses reference pixels for SDXL img2img and rejects arbitrary strength", () => {
    const dag = buildImageOperation({ kind: "reference", family: "sdxl", model: "Juggernaut-XI.safetensors", image: "ref.png", prompt: "cake", seed: 7, denoise: 0.45, width: 896, height: 1120 });
    expect(dag.model.class_type).toBe("CheckpointLoaderSimple");
    expect(dag.encode.inputs.vae).toEqual(["model", 2]);
    expect(dag.resize.inputs).toMatchObject({ width: 896, height: 1120 });
    expect(dag.sample.inputs.latent_image).toEqual(["encode", 0]);
    expect(() => buildImageOperation({ kind: "upscale", model: "x", image: "x", prompt: "x", seed: 1, denoise: 1.1 })).toThrow(/denoise/i);
  });
});

describe("storage errors", () => {
  it("reports full disk and quota failures clearly", () => {
    for (const code of ["ENOSPC", "EDQUOT"]) {
      expect(friendlyStorageError(Object.assign(new Error("write failed"), { code }))).toMatch(/space|quota/i);
    }
  });
  it("blocks a job when its filesystem is full", async () => {
    await expect(assertStorageAvailable("/tmp", async () => ({ bavail: 0, bsize: 4096 })) ).rejects.toMatchObject({ statusCode: 507 });
    await expect(assertStorageAvailable("/tmp", async () => ({ bavail: 100000, bsize: 4096 })) ).resolves.toBeUndefined();
  });
});
