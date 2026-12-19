import { getComfyObjectInfoSnapshot, isRecord, validateComfyWorkflow, type ComfyObjectInfo, type ComfyWorkflow, type WorkflowValidationError } from "@dreamora/shared";

export type ObjectInfoCatalog = { objectInfo: ComfyObjectInfo; source: "live" | "snapshot" | "mock"; warning?: string };
export type ComfyFile = { filename: string; subfolder: string; type: string };
export type ComfyHistoryEntry = { status?: { completed?: boolean; status_str?: string; messages?: unknown[] } | string; status_str?: string; outputs?: Record<string, unknown>; mock?: boolean };
export interface ComfyUIClient {
  readonly mode: "http" | "mock";
  getObjectInfo(signal?: AbortSignal, refresh?: boolean): Promise<ObjectInfoCatalog>;
  submitWorkflow(dag: ComfyWorkflow): Promise<string>;
  getHistory(promptId: string): Promise<Record<string, ComfyHistoryEntry>>;
  getOutput(file: ComfyFile, range?: string): Promise<Response>;
  uploadImage?(content: Uint8Array, filename: string): Promise<string>;
  getQueue?(): Promise<{ running: string[]; pending: string[] }>;
}
export class ComfyUIValidationError extends Error {
  constructor(readonly validationErrors: WorkflowValidationError[]) { super("ComfyUI workflow validation failed."); }
}
export class ComfyUIHttpError extends Error {
  readonly nodeErrors: unknown;
  constructor(readonly status: number, readonly body: unknown) {
    super(`ComfyUI request failed with ${status}: ${JSON.stringify(body)}`);
    this.nodeErrors = isRecord(body) ? body.node_errors : undefined;
  }
}
function assertWorkflow(dag: ComfyWorkflow, info: ComfyObjectInfo): void {
  const result = validateComfyWorkflow(dag, info);
  if (!result.valid) throw new ComfyUIValidationError(result.errors);
}
function isObjectInfo(value: unknown): value is ComfyObjectInfo {
  return isRecord(value) && Object.keys(value).length > 0 && Object.values(value).every(node => {
    if (!isRecord(node) || !isRecord(node.input) || !Array.isArray(node.output) || !node.output.every(t => typeof t === "string")) return false;
    const input = node.input;
    return ["required", "optional"].every(section => {
      const inputs = input[section];
      return inputs === undefined || (isRecord(inputs) && Object.values(inputs).every(spec => Array.isArray(spec) && (typeof spec[0] === "string" || Array.isArray(spec[0])) && (spec[1] === undefined || isRecord(spec[1]))));
    });
  });
}
export class HttpComfyUIClient implements ComfyUIClient {
  readonly mode = "http" as const;
  private catalog?: { value: ObjectInfoCatalog; expiresAt: number };
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  constructor(baseUrl = "http://127.0.0.1:8188", options: { timeoutMs?: number } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }
  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    const response = await fetch(`${this.baseUrl}${path}`, { ...init, signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs) });
    if (!response.ok) {
      const raw = await response.text(); let body: unknown = raw;
      try { body = JSON.parse(raw); } catch { /* Preserve non-JSON upstream failures. */ }
      throw new ComfyUIHttpError(response.status, body);
    }
    return response;
  }
  async getObjectInfo(signal?: AbortSignal, refresh = false): Promise<ObjectInfoCatalog> {
    signal?.throwIfAborted();
    if (!refresh && this.catalog && this.catalog.expiresAt > Date.now()) return structuredClone(this.catalog.value);
    let value: ObjectInfoCatalog;
    try {
      const payload: unknown = await (await this.request("/object_info", { signal })).json();
      if (!isObjectInfo(payload)) throw new Error("Malformed /object_info catalog");
      value = { objectInfo: payload, source: "live" };
    } catch (error) {
      signal?.throwIfAborted();
      value = { objectInfo: getComfyObjectInfoSnapshot(), source: "snapshot", warning: `Live object_info unavailable; snapshot cannot verify installed models: ${error instanceof Error ? error.message : "request failed"}` };
    }
    // Retry a failed discovery sooner; never merge fixture classes into a live catalog.
    this.catalog = { value, expiresAt: Date.now() + (value.source === "live" ? 30_000 : 1000) };
    return structuredClone(value);
  }
  async submitWorkflow(dag: ComfyWorkflow): Promise<string> {
    assertWorkflow(dag, (await this.getObjectInfo()).objectInfo);
    const payload: unknown = await (await this.request("/prompt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: dag }) })).json();
    if (!isRecord(payload) || typeof payload.prompt_id !== "string" || !payload.prompt_id) throw new Error("ComfyUI response missing prompt_id");
    // Some servers return node_errors even with an otherwise successful status.
    if (isRecord(payload.node_errors) && Object.keys(payload.node_errors).length) throw new ComfyUIHttpError(400, payload);
    return payload.prompt_id;
  }
  async getHistory(promptId: string): Promise<Record<string, ComfyHistoryEntry>> {
    const payload: unknown = await (await this.request(`/history/${encodeURIComponent(promptId)}`)).json();
    if (!isRecord(payload) || !Object.values(payload).every(isRecord)) throw new Error("Malformed ComfyUI history response");
    return payload as Record<string, ComfyHistoryEntry>;
  }
  async uploadImage(content: Uint8Array, filename: string): Promise<string> {
    const form = new FormData();
    form.set("image", new Blob([new Uint8Array(content)], { type: "image/png" }), filename);
    form.set("type", "input");
    form.set("overwrite", "false");
    const payload = await (await this.request("/upload/image", { method: "POST", body: form })).json();
    if (!isRecord(payload) || typeof payload.name !== "string" || !payload.name || payload.name.includes("..")) throw new Error("ComfyUI upload response is invalid.");
    const subfolder = typeof payload.subfolder === "string" ? payload.subfolder : "";
    if (subfolder.includes("..") || subfolder.startsWith("/")) throw new Error("ComfyUI upload folder is invalid.");
    return subfolder ? `${subfolder}/${payload.name}` : payload.name;
  }
  async getQueue(): Promise<{ running: string[]; pending: string[] }> {
    const payload = await (await this.request("/queue")).json();
    const ids = (entries: unknown) => Array.isArray(entries) ? entries.filter(Array.isArray).map(entry => entry[1]).filter((id): id is string => typeof id === "string") : [];
    return { running: ids(payload.queue_running), pending: ids(payload.queue_pending) };
  }
  async getOutput(file: ComfyFile, range?: string): Promise<Response> {
    const params = new URLSearchParams(file);
    // Preserve 404/416 for the proxy and bound only time-to-headers. The JSON
    // request deadline must not truncate large/slow video response bodies.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await fetch(`${this.baseUrl}/view?${params}`, { headers: range ? { range } : {}, signal: controller.signal });
    } finally { clearTimeout(timer); }
  }
}

/** Explicit test/development backend: validates real schemas, but never claims GPU rendering. */
export class MockComfyUIClient implements ComfyUIClient {
  readonly mode = "mock" as const;
  private readonly history = new Map<string, ComfyHistoryEntry>();
  private sequence = 0;
  async getObjectInfo(signal?: AbortSignal, refresh = false): Promise<ObjectInfoCatalog> {
    const objectInfo = getComfyObjectInfoSnapshot();
    // Mock inventory only; checked-in upstream definitions are never edited.
    const inventory: Array<[string, string, string[]]> = [
      ["CheckpointLoaderSimple", "ckpt_name", ["sd_xl_base_1.0.safetensors"]],
      ["UNETLoader", "unet_name", ["wan2.2_ti2v_5B_fp16.safetensors"]],
      ["CLIPLoader", "clip_name", [process.env.COMFY_VIDEO_CLIP_NAME ?? "umt5_xxl_fp8_e4m3fn_scaled.safetensors"]]
    ];
    for (const [node, field, models] of inventory) {
      const spec = objectInfo[node].input.required![field];
      if (Array.isArray(spec[0])) spec[0].push(...models);
    }
    return { objectInfo, source: "mock", warning: "Mock execution returns a placeholder preview, not a GPU-generated image or video." };
  }
  async submitWorkflow(dag: ComfyWorkflow): Promise<string> {
    assertWorkflow(dag, (await this.getObjectInfo()).objectInfo);
    const id = `mock-${++this.sequence}`;
    const terminal = Object.keys(dag).find(key => ["SaveImage", "SaveVideo", "PreviewImage"].includes(dag[key].class_type)) ?? "mock-output";
    this.history.set(id, { mock: true, status: { completed: true, status_str: "success", messages: [["execution_success", { prompt_id: id }]] }, outputs: { [terminal]: { images: [{ filename: "dreamora-mock.png", subfolder: "", type: "output" }] } } });
    if (this.history.size > 500) this.history.delete(this.history.keys().next().value!);
    return id;
  }
  async getHistory(promptId: string): Promise<Record<string, ComfyHistoryEntry>> {
    const entry = this.history.get(promptId);
    return entry ? { [promptId]: structuredClone(entry) } : {};
  }
  async getOutput(file: ComfyFile): Promise<Response> {
    if (file.filename !== "dreamora-mock.png") return new Response("Mock output not found", { status: 404 });
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1sAAAAASUVORK5CYII=", "base64");
    return new Response(png, { headers: { "content-type": "image/png", "x-dreamora-mock": "true" } });
  }
}
let configured: { key: string; client: ComfyUIClient } | undefined;
export function getComfyUIClient(): ComfyUIClient {
  const mode = process.env.COMFYUI_MODE ?? (process.env.COMFY_ENABLED === "1" ? "http" : "mock");
  if (mode !== "http" && mode !== "mock") throw new Error("COMFYUI_MODE must be http or mock");
  const url = process.env.COMFYUI_URL ?? "http://127.0.0.1:8188", key = `${mode}:${url}`;
  if (configured?.key !== key) configured = { key, client: mode === "mock" ? new MockComfyUIClient() : new HttpComfyUIClient(url) };
  return configured!.client;
}
