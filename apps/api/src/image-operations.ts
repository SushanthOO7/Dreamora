import type { ComfyWorkflow } from "@dreamora/shared";

export function normalizeSeed(seed?: number): number {
  if (seed === undefined) return Math.floor(Math.random() * 2_147_483_647) + 1;
  if (!Number.isSafeInteger(seed) || seed < 0) throw Object.assign(new Error("seed must be a non-negative safe integer."), { statusCode: 400 });
  return seed;
}
export type ImageOperation = {
  kind: "upscale" | "reference";
  family?: "sdxl" | "z-image-turbo";
  model: string;
  image: string;
  prompt: string;
  seed: number;
  denoise: number;
  width?: number;
  height?: number;
  steps?: number;
};
/** Core-node img2img, not identity conditioning. The upload name is server supplied. */
export function buildImageOperation(input: ImageOperation): ComfyWorkflow {
  normalizeSeed(input.seed);
  if (!Number.isFinite(input.denoise) || input.denoise < 0.05 || input.denoise > 0.85) throw new Error("denoise must be between 0.05 and 0.85.");
  const sdxl = input.family === "sdxl";
  const upscale = input.kind === "upscale";
  const model: [string, number] = sdxl ? ["model", 0] : ["sampling", 0];
  const clip: [string, number] = sdxl ? ["model", 1] : ["clip", 0];
  const vae: [string, number] = sdxl ? ["model", 2] : ["vae", 0];
  const dag: ComfyWorkflow = {
    load: { class_type: "LoadImage", inputs: { image: input.image } },
    model: { class_type: sdxl ? "CheckpointLoaderSimple" : "UNETLoader", inputs: sdxl ? { ckpt_name: input.model } : { unet_name: input.model, weight_dtype: "default" } },
    positive: { class_type: "CLIPTextEncode", inputs: { text: input.prompt, clip } },
    negative: { class_type: "CLIPTextEncode", inputs: { text: "", clip } },
    resize: { class_type: "ImageScale", inputs: { image: ["load", 0], upscale_method: "lanczos", width: input.width ?? 1024, height: input.height ?? 1024, crop: "disabled" } },
    encode: { class_type: "VAEEncode", inputs: { pixels: ["resize", 0], vae } },
    sample: { class_type: "KSampler", inputs: { model, positive: ["positive", 0], negative: ["negative", 0], latent_image: ["encode", 0], seed: input.seed, steps: sdxl ? input.steps ?? 30 : upscale ? 5 : 8, cfg: sdxl ? 6 : 1, sampler_name: sdxl ? "euler" : upscale ? "dpmpp_2m_sde" : "res_multistep", scheduler: sdxl ? "normal" : upscale ? "beta" : "simple", denoise: input.denoise } },
    decode: { class_type: "VAEDecode", inputs: { samples: ["sample", 0], vae } },
    save: { class_type: "SaveImage", inputs: { images: ["decode", 0], filename_prefix: `dreamora_${input.kind}_${crypto.randomUUID()}` } },
  };
  if (!sdxl) {
    dag.clip = { class_type: "CLIPLoader", inputs: { clip_name: "qwen_3_4b.safetensors", type: "lumina2", device: "default" } };
    dag.vae = { class_type: "VAELoader", inputs: { vae_name: "ae.safetensors" } };
    dag.sampling = { class_type: "ModelSamplingAuraFlow", inputs: { model: ["model", 0], shift: 3 } };
  }
  if (upscale) {
    dag.initial = { class_type: "ImageScaleToTotalPixels", inputs: { image: ["load", 0], upscale_method: "lanczos", megapixels: 1, resolution_steps: 1 } };
    dag.upscaler = { class_type: "UpscaleModelLoader", inputs: { model_name: "RealESRGAN_x4plus.safetensors" } };
    dag.enlarge = { class_type: "ImageUpscaleWithModel", inputs: { image: ["initial", 0], upscale_model: ["upscaler", 0] } };
    dag.resize = { class_type: "ImageScaleBy", inputs: { image: ["enlarge", 0], upscale_method: "lanczos", scale_by: 0.5 } };
  }
  return dag;
}
