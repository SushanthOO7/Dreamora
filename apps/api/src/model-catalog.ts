import { isRecord, type ComfyWorkflow } from "@dreamora/shared";
import type { ObjectInfoCatalog } from "./comfy-client.js";
import { readFile } from "node:fs/promises";
import {
  workflowPresets,
  workflowPath,
  matchesWorkflowModel,
} from "./workflows.js";
export type InstalledModel = {
  id: string;
  filename: string;
  loader: string;
  modes: Array<"image" | "video">;
  workflowIds: string[];
  reason: string | null;
};
export type WorkflowChoice = {
  requiresReference?: boolean;
  id: string;
  label: string;
  mode: "image" | "video";
  available: boolean;
  reason: string | null;
  modelIds: string[];
};
export type ModelCatalog = {
  source: ObjectInfoCatalog["source"];
  connected: boolean;
  warning: string | null;
  models: InstalledModel[];
  workflows: WorkflowChoice[];
};
export type ConfiguredWorkflows = Partial<Record<string, ComfyWorkflow>>;
function problemForWorkflow(
  workflow: ComfyWorkflow | undefined,
  catalog: ObjectInfoCatalog,
): string | null {
  if (!workflow) return "Workflow template is missing or invalid.";
  if (catalog.source !== "live")
    return "Connect to a live ComfyUI server to use this workflow.";
  for (const node of Object.values(workflow)) {
    const info = catalog.objectInfo[node.class_type];
    if (!info) return `Update ComfyUI: missing node ${node.class_type}.`;
    for (const [field, value] of Object.entries(node.inputs)) {
      if (typeof value !== "string" || value.startsWith("__")) continue;
      const spec = info.input.required?.[field] ?? info.input.optional?.[field];
      if (Array.isArray(spec?.[0]) && !spec[0].includes(value))
        return `Missing or unsupported ${field}: ${value}. Install the required file or update ComfyUI.`;
    }
  }
  return null;
}
export function buildModelCatalog(
  catalog: ObjectInfoCatalog,
  templates: ConfiguredWorkflows,
): ModelCatalog {
  const models: InstalledModel[] = [];
  if (catalog.source === "live") {
    for (const [loader, field] of [
      ["CheckpointLoaderSimple", "ckpt_name"],
      ["UNETLoader", "unet_name"],
      ["DiffusionModelLoader", "unet_name"],
    ]) {
      const spec = catalog.objectInfo[loader]?.input.required?.[field];
      for (const filename of Array.isArray(spec?.[0]) ? spec[0] : []) {
        if (typeof filename === "string" && filename.trim())
          models.push({
            id: `${loader}:${filename}`,
            filename,
            loader,
            modes: [],
            workflowIds: [],
            reason: null,
          });
      }
    }
  }
  const workflows = workflowPresets.map((preset) => {
    const template = templates[preset.id];
    let reason = problemForWorkflow(template, catalog);
    const parameterized =
      template &&
      Object.values(template).some(
        (node) =>
          node.class_type === preset.loader &&
          node.inputs[preset.field] === "__MODEL__",
      );
    if (!reason && !parameterized)
      reason = "Workflow must expose its model loader using __MODEL__.";
    const candidates = models.filter(
      (model) =>
        model.loader === preset.loader &&
        matchesWorkflowModel(preset.id, model.filename),
    );
    if (!reason && !candidates.length)
      reason =
        "No matching model installed. Add model files to ComfyUI and refresh.";
    if (!reason)
      for (const model of candidates) {
        model.workflowIds.push(preset.id);
        if (!model.modes.includes(preset.mode)) model.modes.push(preset.mode);
      }
    return {
      requiresReference: preset.id.endsWith("-reference"),
      id: preset.id,
      label: preset.label,
      mode: preset.mode,
      available: !reason,
      reason,
      modelIds: reason ? [] : candidates.map((model) => model.id),
    };
  });
  for (const model of models)
    model.reason = model.workflowIds.length
      ? null
      : "Needs an available matching workflow. Check the required encoder, VAE, and ComfyUI nodes.";
  models.sort((a, b) => a.filename.localeCompare(b.filename));
  return {
    source: catalog.source,
    connected: catalog.source === "live",
    warning: catalog.warning ?? null,
    models,
    workflows,
  };
}
export async function readConfiguredWorkflows(): Promise<ConfiguredWorkflows> {
  const entries = await Promise.all(
    workflowPresets.map(async (preset) => {
      try {
        const raw = await readFile(
          workflowPath(preset.mode, preset.id),
          "utf8",
        );
        const parsed = JSON.parse(
          raw
            .replaceAll(
              "__VIDEO_CLIP_NAME__",
              process.env.COMFY_VIDEO_CLIP_NAME?.trim() ||
                "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
            )
            .replaceAll(
              "__VIDEO_VAE_NAME__",
              process.env.COMFY_VIDEO_VAE_NAME?.trim() || "pixel_space",
            )
            .replace(
              /(:\s*)(__[A-Z0-9_]+__)(?=\s*[,}])/g,
              (_match, prefix) => `${prefix}1`,
            ),
        );
        if (
          !isRecord(parsed) ||
          !Object.values(parsed).every(
            (node) =>
              isRecord(node) &&
              typeof node.class_type === "string" &&
              isRecord(node.inputs),
          )
        )
          return [preset.id, undefined] as const;
        return [preset.id, parsed as ComfyWorkflow] as const;
      } catch {
        return [preset.id, undefined] as const;
      }
    }),
  );
  return Object.fromEntries(entries.filter(([, value]) => value));
}
