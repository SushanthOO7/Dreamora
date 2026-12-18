import snapshot from "./fixtures/comfy-object-info.json" with { type: "json" };
import type { ComfyObjectInfo } from "./comfy-workflow.js";
/** Returns a fresh copy: callers must never mutate the checked-in reference catalog. */
export function getComfyObjectInfoSnapshot(): ComfyObjectInfo { return structuredClone(snapshot) as unknown as ComfyObjectInfo; }
