import { isRecord, type ComfyWorkflow } from "@dreamora/shared";
import type { ObjectInfoCatalog } from "./comfy-client.js";
import { readFile } from "node:fs/promises";
import { resolveWorkflowPath } from "./generation.js";

export type InstalledModel = {
  id: string;
  filename: string;
  loader: string;
  modes: Array<"image" | "video">;
  reason: string | null;
};
export type ModelCatalog = {
  source: ObjectInfoCatalog["source"];
  connected: boolean;
  warning: string | null;
  models: InstalledModel[];
};
const loaders = [
  { node: "CheckpointLoaderSimple", field: "ckpt_name" },
  { node: "UNETLoader", field: "unet_name" },
  { node: "DiffusionModelLoader", field: "unet_name" },
];
export function buildModelCatalog(
  catalog: ObjectInfoCatalog,
  workflows: Partial<Record<"image" | "video", ComfyWorkflow>>,
  defaults: Partial<Record<"image" | "video", string>>,
): ModelCatalog {
  const result: ModelCatalog = {
    source: catalog.source,
    connected: catalog.source === "live",
    warning: catalog.warning ?? null,
    models: [],
  };
  if (catalog.source !== "live") return result;
  for (const loader of loaders) {
    const spec =
      catalog.objectInfo[loader.node]?.input.required?.[loader.field];
    const choices = Array.isArray(spec?.[0]) ? spec[0] : [];
    for (const filename of choices) {
      if (typeof filename !== "string" || !filename.trim()) continue;
      const modes = (["image", "video"] as const).filter((mode) => {
        const workflow = workflows[mode];
        if (!workflow) return false;
        const matching = Object.values(workflow).find(
          (n) =>
            n.class_type === loader.node &&
            n.inputs[loader.field] === "__MODEL__",
        );
        // Separate diffusion weights require family-specific encoders/VAEs. Only the
        // explicitly configured diffusion model is eligible; discovery is not proof of compatibility.
        return (
          Boolean(matching) &&
          (loader.node === "CheckpointLoaderSimple" ||
            defaults[mode] === filename)
        );
      });
      result.models.push({
        id: `${loader.node}:${filename}`,
        filename,
        loader: loader.node,
        modes: [...modes],
        reason: modes.length
          ? null
          : "Needs a matching workflow and model configuration.",
      });
    }
  }
  result.models.sort((a, b) => a.filename.localeCompare(b.filename));
  return result;
}
export async function readConfiguredWorkflows(): Promise<
  Partial<Record<"image" | "video", ComfyWorkflow>>
> {
  const entries = await Promise.all(
    (["image", "video"] as const).map(async (mode) => {
      try {
        const raw = await readFile(resolveWorkflowPath(mode)!, "utf8");
        const workflow = JSON.parse(
          raw.replace(
            /(:\s*)(__[A-Z0-9_]+__)(?=\s*[,}])/g,
            (_match, prefix) => `${prefix}1`,
          ),
        );
        if (
          !isRecord(workflow) ||
          !Object.values(workflow).every(
            (node) =>
              isRecord(node) &&
              typeof node.class_type === "string" &&
              isRecord(node.inputs),
          )
        )
          return [mode, undefined] as const;
        return [mode, workflow as ComfyWorkflow] as const;
      } catch {
        return [mode, undefined] as const;
      }
    }),
  );
  return Object.fromEntries(entries.filter(([, value]) => value));
}
