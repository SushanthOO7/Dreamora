import path from "node:path";
import { fileURLToPath } from "node:url";
export const workflowPresets = [
  {
    id: "sdxl",
    label: "SDXL / Juggernaut",
    mode: "image",
    loader: "CheckpointLoaderSimple",
    field: "ckpt_name",
    file: "comfy-template.json",
  },
  {
    id: "z-image-turbo",
    label: "Z-Image-Turbo",
    mode: "image",
    loader: "UNETLoader",
    field: "unet_name",
    file: "comfy-zimage-template.json",
  },
  {
    id: "sdxl-reference",
    label: "SDXL / Juggernaut · reference image",
    mode: "image",
    loader: "CheckpointLoaderSimple",
    field: "ckpt_name",
    file: "comfy-sdxl-reference.json",
  },
  {
    id: "z-image-reference",
    label: "Z-Image-Turbo · reference image",
    mode: "image",
    loader: "UNETLoader",
    field: "unet_name",
    file: "comfy-zimage-reference.json",
  },
  {
    id: "wan22",
    label: "Wan 2.2 5B",
    mode: "video",
    loader: "UNETLoader",
    field: "unet_name",
    file: "comfy-video-template.json",
  },
] as const;
export function getWorkflowPreset(
  mode: "image" | "video",
  workflowId?: string,
) {
  const id = workflowId ?? (mode === "image" ? "sdxl" : "wan22");
  const preset = workflowPresets.find((p) => p.id === id);
  if (!preset || preset.mode !== mode)
    throw new Error(
      "Unknown workflow or workflow does not support the selected mode.",
    );
  return preset;
}
export function workflowPath(
  mode: "image" | "video",
  workflowId?: string,
): string {
  const preset = getWorkflowPreset(mode, workflowId);
  const configured =
    preset.id.endsWith("-reference") ? undefined : preset.id === "z-image-turbo"
      ? process.env.COMFY_ZIMAGE_WORKFLOW_PATH
      : mode === "image"
        ? (process.env.COMFY_IMAGE_WORKFLOW_PATH ??
          process.env.COMFY_WORKFLOW_PATH)
        : (process.env.COMFY_VIDEO_WORKFLOW_PATH ??
          process.env.COMFY_WORKFLOW_PATH);
  if (!configured?.trim())
    return fileURLToPath(
      new URL(`../workflows/${preset.file}`, import.meta.url),
    );
  if (path.isAbsolute(configured)) return configured;
  return path.basename(process.cwd()) === "api"
    ? path.join(process.cwd(), configured)
    : path.join(process.cwd(), "apps", "api", configured);
}
export function matchesWorkflowModel(id: string, filename: string): boolean {
  if (id === "z-image-turbo" || id === "z-image-reference")
    return /(?:^|[/\\])z[_-]image[_-]turbo.*\.safetensors$/i.test(filename);
  if (id === "wan22")
    return /(?:^|[/\\])wan2[._-]2[_-]ti2v[_-]5b.*\.safetensors$/i.test(
      filename,
    );
  // CheckpointLoaderSimple also lists SD3/FLUX and other architectures. Without
  // trusted header metadata, only enable recognized SDXL/Juggernaut filenames.
  const basename = filename.split(/[\\/]/).pop() ?? filename;
  return /^(?:sd[_-]?xl(?:[_ .-]|$)|juggernaut[_ -]?(?:xl|xi|x)(?:[_ .-]|$|by))/i.test(
    basename,
  );
}
