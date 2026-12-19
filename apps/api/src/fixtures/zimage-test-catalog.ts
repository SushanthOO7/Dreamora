/** Test-only metadata extensions for the core nodes in ComfyUI's official
 * Z-Image-Turbo template. Never used as runtime installed-model inventory. */
import { getComfyObjectInfoSnapshot } from "@dreamora/shared";
export function zimageTestCatalog() {
  const info = getComfyObjectInfoSnapshot();
  (info.CheckpointLoaderSimple.input.required!.ckpt_name[0] as string[]).push(
    "Juggernaut-XI.safetensors",
  );
  info.ConditioningZeroOut = {
    input: { required: { conditioning: ["CONDITIONING", {}] } },
    output: ["CONDITIONING"],
  };
  info.ModelSamplingAuraFlow = {
    input: {
      required: {
        model: ["MODEL", {}],
        shift: ["FLOAT", { default: 3, min: 0, max: 100 }],
      },
    },
    output: ["MODEL"],
  };
  for (const [node, field, filename] of [
    ["UNETLoader", "unet_name", "z_image_turbo_bf16.safetensors"],
    ["CLIPLoader", "clip_name", "qwen_3_4b.safetensors"],
    ["VAELoader", "vae_name", "ae.safetensors"],
  ]) {
    (info[node].input.required![field][0] as string[]).push(filename);
  }
  return info;
}
