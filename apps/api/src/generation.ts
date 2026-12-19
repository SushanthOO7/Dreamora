import { workflowPath, getWorkflowPreset } from "./workflows.js";
import { getPromptMemory, memoryContext, type PromptMemoryService, type MemoryResult } from "./memory.js";
import type { ComfyWorkflow } from "@dreamora/shared";
import { getComfyUIClient, ComfyUIHttpError, type ComfyUIClient, type ObjectInfoCatalog } from "./comfy-client.js";
import { repairComfyWorkflow, requireValidatedDag, type WorkflowRepairResult, type WorkflowLLM } from "./workflow-repair.js";
import { getWorkflowLLM } from "./workflow-llm.js";
import { readFile } from "node:fs/promises";
import { normalizeSeed } from "./image-operations.js";
import { friendlyStorageError } from "./storage.js";

export type GenerationRequest = {
  seed?: number;
  operation?: "generate" | "reference" | "upscale";
  workflowId?: string;
  projectId?: string | null;
  mode: "image" | "video";
  prompt: string;
  model: string;
  aspectRatio: string;
  quality: "Standard" | "High" | "Ultra";
  batchSize?: number;
  /** Video-only. Target clip length in seconds. Clamped to [MIN_VIDEO_DURATION, MAX_VIDEO_DURATION]. */
  durationSeconds?: number;
  /** Video-only. Playback frame rate. Clamped to [MIN_VIDEO_FPS, MAX_VIDEO_FPS]. */
  fps?: number;
  dag?: unknown;
  references?: Array<{
    id: string;
    path: string;
    weight: number;
    role: "primary" | "secondary";
  }>;
};

// Video generation limits. `length` in Wan22ImageToVideoLatent must be (4k + 1).
export const MIN_VIDEO_DURATION = 1;
export const MAX_VIDEO_DURATION = 15;
export const DEFAULT_VIDEO_DURATION = 5;
export const MIN_VIDEO_FPS = 16;
export const MAX_VIDEO_FPS = 60;
export const DEFAULT_VIDEO_FPS = 24;

/**
 * Compute the Wan 2.2 latent frame count for a given duration and fps.
 * Wan22ImageToVideoLatent requires length == 4k + 1. We round to the nearest
 * valid value so `length / fps` stays close to the requested duration.
 */
export function computeWanVideoLength(durationSeconds: number, fps: number): number {
  const target = Math.max(1, Math.round(durationSeconds * fps));
  const k = Math.max(1, Math.round((target - 1) / 4));
  return k * 4 + 1;
}

function clampVideoDuration(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_VIDEO_DURATION;
  }
  return Math.min(MAX_VIDEO_DURATION, Math.max(MIN_VIDEO_DURATION, value));
}

function clampVideoFps(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_VIDEO_FPS;
  }
  return Math.min(MAX_VIDEO_FPS, Math.max(MIN_VIDEO_FPS, Math.round(value)));
}

export type GenerationBackend = "comfy" | "simulated";
export type GenerationStatus = "queued" | "running" | "completed" | "failed";

/** One output artifact (image or video) returned by ComfyUI history. */
export type ComfyOutputFile = {
  /** Whether this came from the `images` or `gifs`/video array in history. */
  kind: "image" | "video";
  /** Comfy filename (leaf only). */
  filename: string;
  /** Comfy subfolder; may be empty string. */
  subfolder: string;
  /** Comfy type; typically "output". */
  type: string;
};

export type ValidatedWorkflowPlan = WorkflowRepairResult & {
  objectInfoSource: ObjectInfoCatalog["source"];
  catalogWarning?: string;
  planningSource: "provided" | "template" | "llm";
  memory: MemoryResult;
};
export type GenerationJob = Partial<ValidatedWorkflowPlan> & {
  persistenceWarning?: string;
  runtimeMode?: "http" | "mock";
  stage?: "queued" | "generating" | "upscaling" | "saving" | "completed" | "failed";
  operation?: "generate" | "reference" | "upscale";
  id: string;
  runId: string;
  backend: GenerationBackend;
  status: GenerationStatus;
  mode: "image" | "video";
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
  error?: string;
  promptId?: string;
  outputSummary?: string;
  workflowPath?: string;
  outputs?: ComfyOutputFile[];
};

type ComfyHistoryResult = {
  status: "running" | "completed" | "failed";
  outputCount?: number;
  outputs?: ComfyOutputFile[];
  error?: string;
};

const jobs = new Map<string, GenerationJob>();
const pollers = new Map<string, NodeJS.Timeout>();
const MAX_JOB_CACHE = 500;

const workflowCache = new Map<string, { content: string; loadedAt: number }>();
const WORKFLOW_CACHE_TTL = 60_000;

function randomSeed(): number {
  return Math.floor(Math.random() * 2_147_483_647) + 1;
}

export function ratioToResolution(ratio: string, mode: "image" | "video"): { width: number; height: number } {
  const presetsImage: Record<string, { width: number; height: number }> = {
    "1:1": { width: 1024, height: 1024 },
    "4:5": { width: 896, height: 1120 },
    "3:4": { width: 864, height: 1152 },
    "16:9": { width: 1280, height: 720 },
    "9:16": { width: 720, height: 1280 }
  };

  const presetsVideo: Record<string, { width: number; height: number }> = {
    "16:9": { width: 1280, height: 720 },
    "9:16": { width: 720, height: 1280 }
  };

  const table = mode === "image" ? presetsImage : presetsVideo;
  return table[ratio] ?? (mode === "image" ? presetsImage["1:1"] : presetsVideo["16:9"]);
}

function qualityToSteps(quality: "Standard" | "High" | "Ultra"): number {
  if (quality === "Ultra") {
    return 42;
  }
  if (quality === "High") {
    return 30;
  }
  return 20;
}

export function resolveWorkflowPath(mode: "image" | "video", workflowId?: string): string {
  return workflowPath(mode, workflowId);
}

async function loadWorkflow(filePath: string): Promise<string> {
  const cached = workflowCache.get(filePath);
  if (cached && Date.now() - cached.loadedAt < WORKFLOW_CACHE_TTL) {
    return cached.content;
  }

  const content = await readFile(filePath, "utf8");
  workflowCache.set(filePath, { content, loadedAt: Date.now() });
  return content;
}

function escapeJsonString(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t");
}

function compact(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function truncate(text: string, limit: number): string {
  if (text.length <= limit) {
    return text;
  }
  return `${text.slice(0, limit)}...`;
}

type ParsedComfyError = {
  error?: {
    type?: string;
    message?: string;
    details?: string;
  };
  node_errors?: Record<
    string,
    {
      errors?: Array<{
        type?: string;
        message?: string;
        details?: string;
      }>;
    }
  >;
};

export function formatComfySubmitFailure(status: number, bodyText: string): string {
  const body = compact(bodyText);
  const fallback = `Comfy submit failed with ${status}: ${truncate(body, 500)}`;

  let parsed: ParsedComfyError;
  try {
    parsed = JSON.parse(bodyText) as ParsedComfyError;
  } catch {
    return fallback;
  }

  const parts: string[] = [`Comfy submit failed with ${status}`];
  const type = compact(parsed.error?.type ?? "");
  const message = compact(parsed.error?.message ?? "");
  const details = compact(parsed.error?.details ?? "");

  const summary = [type, message].filter(Boolean).join(": ");
  if (summary) {
    parts.push(summary);
  }
  if (details) {
    parts.push(details);
  }

  const nodeErrors = parsed.node_errors ?? {};
  const nodeSummaries: string[] = [];
  const detailTexts: string[] = [];
  for (const [nodeId, nodeInfo] of Object.entries(nodeErrors)) {
    const errors = Array.isArray(nodeInfo?.errors) ? nodeInfo.errors : [];
    for (const entry of errors.slice(0, 2)) {
      const entryMessage = compact(entry.message ?? entry.type ?? "validation error");
      const entryDetails = compact(entry.details ?? "");
      if (entryDetails) {
        detailTexts.push(entryDetails.toLowerCase());
      }
      nodeSummaries.push(
        entryDetails
          ? `node ${nodeId}: ${entryMessage} (${entryDetails})`
          : `node ${nodeId}: ${entryMessage}`
      );
      if (nodeSummaries.length >= 3) {
        break;
      }
    }
    if (nodeSummaries.length >= 3) {
      break;
    }
  }

  if (nodeSummaries.length > 0) {
    parts.push(`Node errors: ${nodeSummaries.join("; ")}`);
  }

  const detailsBlob = detailTexts.join(" || ");
  const hints: string[] = [];
  if (detailsBlob.includes("unet_name") && detailsBlob.includes("not in []")) {
    hints.push(
      "UNET list is empty. Add a video model file to ComfyUI/models/diffusion_models and restart ComfyUI."
    );
  }
  if (detailsBlob.includes("clip_name") && detailsBlob.includes("not in []")) {
    hints.push(
      "Text encoder list is empty. Add the encoder file to ComfyUI/models/text_encoders and restart ComfyUI."
    );
  }
  if (detailsBlob.includes("vae_name") && detailsBlob.includes("not in []")) {
    hints.push(
      "VAE list is empty. Add a VAE to ComfyUI/models/vae or set COMFY_VIDEO_VAE_NAME to an available option."
    );
  }
  if (detailsBlob.includes("unet_name") && detailsBlob.includes("sd_xl_base_1.0.safetensors")) {
    hints.push(
      "Selected model looks like an image checkpoint; in video mode choose a video UNET such as wan2.2_ti2v_5B_fp16.safetensors."
    );
  }
  if (hints.length > 0) {
    parts.push(`Hints: ${hints.join(" ")}`);
  }

  return truncate(parts.join(". "), 900);
}

function orderedReferences(
  references: GenerationRequest["references"]
): Array<{ path: string; weight: number }> {
  const list = Array.isArray(references) ? references : [];
  const primary = list
    .filter((item) => item.role === "primary")
    .slice(0, 1)
    .map((item) => ({
      path: item.path,
      weight: Math.max(0, Math.min(1, item.weight))
    }));
  const secondary = list
    .filter((item) => item.role !== "primary")
    .slice(0, 4)
    .map((item) => ({
      path: item.path,
      weight: Math.max(0, Math.min(1, item.weight))
    }));

  return [...primary, ...secondary].slice(0, 5);
}

function applyWorkflowTokens(
  workflowText: string,
  request: GenerationRequest,
  runId: string
): string {
  const { width, height } = ratioToResolution(request.aspectRatio, request.mode);
  const steps = getWorkflowPreset(request.mode, request.workflowId).id === "z-image-turbo" ? 8 : qualityToSteps(request.quality);
  const batch = request.mode === "image" ? request.batchSize ?? 1 : 1;
  const seed = normalizeSeed(request.seed);
  const videoFps = clampVideoFps(request.fps);
  const videoDuration = clampVideoDuration(request.durationSeconds);
  const videoLength = computeWanVideoLength(videoDuration, videoFps);
  const safePrompt = escapeJsonString(request.prompt);
  const videoClipName = escapeJsonString(
    (process.env.COMFY_VIDEO_CLIP_NAME ?? "umt5_xxl_fp8_e4m3fn_scaled.safetensors").trim() ||
      "umt5_xxl_fp8_e4m3fn_scaled.safetensors"
  );
  const videoVaeName = escapeJsonString(
    (process.env.COMFY_VIDEO_VAE_NAME ?? "pixel_space").trim() || "pixel_space"
  );
  const refs = orderedReferences(request.references);

  if (refs.length > 0) {
    const hasRefPathToken = workflowText.includes("__REF1_PATH__");
    const hasRefWeightToken = workflowText.includes("__REF1_WEIGHT__");
    if (!hasRefPathToken || !hasRefWeightToken) {
      throw new Error(
        "Workflow missing reference image tokens (__REF1_PATH__ / __REF1_WEIGHT__)."
      );
    }
  }

  const refPaths = new Array<string>(5).fill("");
  const refWeights = new Array<string>(5).fill("0");
  for (let index = 0; index < refs.length; index += 1) {
    refPaths[index] = escapeJsonString(refs[index].path);
    refWeights[index] = String(refs[index].weight);
  }

  let updated = workflowText
    .replaceAll("\"__WIDTH__\"", String(width))
    .replaceAll("\"__HEIGHT__\"", String(height))
    .replaceAll("\"__STEPS__\"", String(steps))
    .replaceAll("\"__BATCH__\"", String(batch))
    .replaceAll("\"__SEED__\"", String(seed))
    .replaceAll("\"__LENGTH__\"", String(videoLength))
    .replaceAll("\"__FPS__\"", String(videoFps))
    .replaceAll("__PROMPT__", () => safePrompt)
    .replaceAll("__MODEL__", () => escapeJsonString(request.model))
    .replaceAll("__WIDTH__", String(width))
    .replaceAll("__HEIGHT__", String(height))
    .replaceAll("__STEPS__", String(steps))
    .replaceAll("__BATCH__", String(batch))
    .replaceAll("__SEED__", String(seed))
    .replaceAll("__LENGTH__", String(videoLength))
    .replaceAll("__FPS__", String(videoFps))
    .replaceAll("__VIDEO_CLIP_NAME__", videoClipName)
    .replaceAll("__VIDEO_VAE_NAME__", videoVaeName)
    .replaceAll("__RUN_ID__", runId);

  for (let index = 0; index < 5; index += 1) {
    const i = index + 1;
    updated = updated
      .replaceAll(`"__REF${i}_PATH__"`, `"${refPaths[index]}"`)
      .replaceAll(`"__REF${i}_WEIGHT__"`, refWeights[index])
      .replaceAll(`__REF${i}_PATH__`, refPaths[index])
      .replaceAll(`__REF${i}_WEIGHT__`, refWeights[index]);
  }

  updated = updated.replaceAll("\"__REF_COUNT__\"", String(refs.length));
  updated = updated.replaceAll("__REF_COUNT__", String(refs.length));
  return updated;
}

/** Build a DAG and validate/repair it before either returning or submitting it. */
export async function planComfyWorkflow(
  request: GenerationRequest,
  runId = "plan",
  dependencies: { client?: ComfyUIClient; llm?: WorkflowLLM; signal?: AbortSignal; memory?: PromptMemoryService } = {}
): Promise<ValidatedWorkflowPlan> {
  dependencies.signal?.throwIfAborted();
  const client = dependencies.client ?? getComfyUIClient();
  const workflowPath = resolveWorkflowPath(request.mode, request.workflowId)!;
  const provided = Object.hasOwn(request, "dag");
  let draft: unknown;
  if (provided) {
    draft = request.dag;
  } else {
    const raw = await loadWorkflow(workflowPath);
    try { draft = JSON.parse(applyWorkflowTokens(raw, request, runId)); }
    catch (error) { throw new Error(`Workflow JSON parse failed after token substitution: ${error instanceof Error ? error.message : String(error)}`); }
  }
  const catalog = await client.getObjectInfo(dependencies.signal);
  const memory = await (dependencies.memory ?? getPromptMemory()).search(request.prompt,request.mode,5,dependencies.signal,{projectId:request.projectId});
  const llm = dependencies.llm ?? getWorkflowLLM(request.prompt);
  let planningSource: ValidatedWorkflowPlan["planningSource"] = provided ? "provided" : "template";
  let planningError: string | undefined;
  if (!provided && !request.workflowId && llm?.generate) {
    planningSource = "llm";
    try { draft = await llm.generate({ prompt: request.prompt + memoryContext(memory), template: draft, objectInfo: catalog.objectInfo, signal: dependencies.signal }); }
    catch (error) { draft = null; planningError = error instanceof Error ? error.message : "Initial planning failed"; }
  }
  const result = await repairComfyWorkflow(draft, catalog.objectInfo, llm, 3, dependencies.signal);
  return { ...result, memory, objectInfoSource: catalog.source, ...(catalog.warning ? { catalogWarning: catalog.warning } : {}), planningSource, ...(planningError && !result.finalValid ? { repairError: planningError + (result.repairError ? `; ${result.repairError}` : "") } : {}) };
}

export class ComfySubmissionFailure extends Error {
  readonly statusCode: number;
  readonly comfyStatus?: number;
  readonly nodeErrors?: unknown;
  constructor(readonly result: ValidatedWorkflowPlan, cause: unknown) {
    super(cause instanceof Error ? cause.message : "ComfyUI submission failed", { cause });
    this.statusCode = cause instanceof ComfyUIHttpError && cause.status < 500 ? 422 : 502;
    if (cause instanceof ComfyUIHttpError) { this.comfyStatus = cause.status; this.nodeErrors = cause.nodeErrors; }
  }
}

async function submitToComfy(request: GenerationRequest, runId: string): Promise<{ promptId: string; workflowPath: string; plan: ValidatedWorkflowPlan; runtimeMode: "http" | "mock" }> {
  const client = getComfyUIClient();
  const plan = await planComfyWorkflow(request, runId, { client });
  const dag: ComfyWorkflow = requireValidatedDag(plan);
  let promptId: string;
  try { promptId = await client.submitWorkflow(dag); }
  catch (error) { throw new ComfySubmissionFailure(plan, error); }
  return { promptId, workflowPath: resolveWorkflowPath(request.mode, request.workflowId)!, plan, runtimeMode: client.mode };
}

async function fetchComfyHistory(promptId: string): Promise<ComfyHistoryResult> {
  const payload = await getComfyUIClient().getHistory(promptId);
  const run = payload[promptId];
  if (!run) {
    // Prompt is still queued or executing — Comfy only writes to /history once
    // the prompt has finished (success or failure).
    return { status: "running" };
  }

  // Completion detection must be tolerant across ComfyUI versions:
  //   - some set `status.completed === true`
  //   - some set `status.status_str === "success"` or top-level `status_str`
  //   - some only emit an `execution_success` entry inside `status.messages`
  //   - the mere presence of the entry in /history already implies execution
  //     finished (ComfyUI does not move prompts to /history until they're done).
  const status = typeof run.status === "object" ? run.status : undefined;
  const messages: unknown[] = Array.isArray(status?.messages)
    ? status.messages
    : [];
  const hasSuccessMessage = messages.some(
    (entry) => Array.isArray(entry) && entry[0] === "execution_success"
  );
  const hasErrorMessage = messages.some(
    (entry) =>
      Array.isArray(entry) &&
      (entry[0] === "execution_error" || entry[0] === "execution_interrupted")
  );

  const statusStr: string | undefined =
    typeof run.status === "string"
      ? run.status
      : run.status?.status_str ?? run.status_str;

  const failed =
    statusStr === "error" ||
    statusStr === "interrupted" ||
    hasErrorMessage;

  if (failed) {
    // Try to pull a useful error message out of the messages blob.
    let errorMessage = "Comfy run failed";
    for (const entry of messages) {
      if (
        Array.isArray(entry) &&
        (entry[0] === "execution_error" || entry[0] === "execution_interrupted")
      ) {
        const detail = entry[1] as Record<string, unknown> | undefined;
        const candidate =
          (detail?.exception_message as string | undefined) ??
          (detail?.exception_type as string | undefined) ??
          (detail?.node_type as string | undefined);
        if (candidate) {
          errorMessage = String(candidate);
          break;
        }
      }
    }
    return { status: "failed", error: errorMessage };
  }

  const nodeOutputs = run.outputs ? Object.values(run.outputs) : [];

  // If there are no outputs and no explicit success signal, the entry might
  // still be mid-flight on some ComfyUI builds — keep polling.
  if (
    nodeOutputs.length === 0 &&
    !hasSuccessMessage &&
    status?.completed !== true &&
    statusStr !== "success"
  ) {
    return { status: "running" };
  }
  const collectedFiles: ComfyOutputFile[] = [];

  const collect = (arr: unknown, kind: ComfyOutputFile["kind"]): void => {
    if (!Array.isArray(arr)) return;
    for (const entry of arr) {
      const item = entry as Record<string, unknown>;
      const filename = typeof item.filename === "string" ? item.filename : null;
      if (!filename) continue;
      collectedFiles.push({
        kind,
        filename,
        subfolder: typeof item.subfolder === "string" ? item.subfolder : "",
        type: typeof item.type === "string" ? item.type : "output"
      });
    }
  };

  for (const output of nodeOutputs) {
    const out = output as Record<string, unknown>;
    // Image nodes (SaveImage) produce `images`; video nodes (SaveVideo, VHS_VideoCombine) produce
    // `videos` or `gifs`/`files` depending on Comfy version — cover all three.
    collect(out.images, "image");
    collect(out.videos, "video");
    collect(out.gifs, "video");
    collect(out.files, "video");
  }

  return {
    status: "completed",
    outputCount: collectedFiles.length,
    outputs: collectedFiles
  };
}

function clearJobPoller(jobId: string): void {
  const timer = pollers.get(jobId);
  if (timer) {
    clearInterval(timer);
    pollers.delete(jobId);
  }
}

export function getGenerationJob(jobId: string): GenerationJob | null {
  return jobs.get(jobId) ?? null;
}
export function forgetGenerationJob(jobId: string): void {
  clearJobPoller(jobId);
  jobs.delete(jobId);
}

function pruneJobs(): void {
  if (jobs.size <= MAX_JOB_CACHE) {
    return;
  }

  const ordered = [...jobs.values()].sort((a, b) => b.createdAt - a.createdAt);
  const keepIds = new Set(ordered.slice(0, MAX_JOB_CACHE).map((item) => item.id));

  for (const jobId of jobs.keys()) {
    if (!keepIds.has(jobId)) {
      clearJobPoller(jobId);
      jobs.delete(jobId);
    }
  }
}

export function formatDuration(startMs: number, endMs: number): string {
  const totalSeconds = Math.round((endMs - startMs) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

export async function createComfyOrSimulatedJob(runId: string, request: GenerationRequest): Promise<GenerationJob> {
  let submission: Awaited<ReturnType<typeof submitToComfy>>;
  try { submission = await submitToComfy(request, runId); }
  catch (error) {
    // Never turn failed validation or failed HTTP submission into simulated success.
    // Preserve the old video error context while retaining structured errors.
    if (request.mode === "video" && error instanceof Error && !('result' in error)) {
      error.message = `Video generation requires successful Comfy submission: ${error.message}`;
    }
    throw error;
  }
  const job: GenerationJob = {
    ...submission.plan,
    id: crypto.randomUUID(), runId,
    backend: submission.runtimeMode === "mock" ? "simulated" : "comfy",
    runtimeMode: submission.runtimeMode,
    operation: request.operation ?? "generate", stage: "queued",
    status: "running", mode: request.mode, createdAt: Date.now(), startedAt: Date.now(),
    promptId: submission.promptId, workflowPath: submission.workflowPath
  };
  jobs.set(job.id, job); pruneJobs(); return job;
}

const POLL_INITIAL_MS = 2000;
const POLL_MAX_MS = 10_000;
const POLL_BACKOFF = 1.5;

export async function trackSubmittedJob(
  job: GenerationJob,
  persistSubmission: () => Promise<void>,
  onCompleted: (outputCount: number, duration: string) => Promise<void>,
  onFailed: (reason: string, duration: string) => Promise<void>,
): Promise<string | undefined> {
  try { await persistSubmission(); }
  catch (error) {
    job.persistenceWarning = friendlyStorageError(error);
    console.warn(`[generation] Job ${job.id} accepted but metadata save failed: ${job.persistenceWarning}`);
  } finally {
    // Once the GPU accepted a job it must remain observed, even if local
    // metadata storage has filled up. Never invite a duplicate submission.
    startComfyPolling(job, onCompleted, onFailed);
  }
  return job.persistenceWarning;
}

export function startComfyPolling(
  job: GenerationJob,
  onCompleted: (outputCount: number, durationStr: string) => Promise<void>,
  onFailed: (reason: string, durationStr: string) => Promise<void>
): void {
  if (!job.promptId || (job.backend !== "comfy" && job.runtimeMode !== "mock")) {
    return;
  }

  clearJobPoller(job.id);
  const startTime = job.startedAt ?? Date.now();
  let currentInterval = POLL_INITIAL_MS;
  let polling = false;
  const reportFailure = async (reason: string, duration: string) => {
    try { await onFailed(reason, duration); }
    catch (error) {
      // The in-memory failure remains pollable even when full storage prevents
      // writing its persistent record. Never reject the timer callback.
      console.warn(`[generation] Could not persist failure for ${job.id}: ${friendlyStorageError(error)}`);
    }
  };

  const poll = async () => {
    if (polling) {
      return;
    }
    polling = true;

    const current = jobs.get(job.id);
    if (!current || current.status === "completed" || current.status === "failed") {
      clearJobPoller(job.id);
      polling = false;
      return;
    }

    try {
      if (Date.now() - startTime > 15 * 60_000) throw new Error("ComfyUI job exceeded the 15 minute runtime limit");
      const result = await fetchComfyHistory(job.promptId!);
      if (result.status === "running") {
        try {
          const queue = await getComfyUIClient().getQueue?.();
          current.stage = queue?.pending.includes(job.promptId!) ? "queued" : current.operation === "upscale" ? "upscaling" : "generating";
        } catch { /* History remains authoritative if queue inspection is unavailable. */ }
        polling = false;
        // Increase interval with backoff
        currentInterval = Math.min(currentInterval * POLL_BACKOFF, POLL_MAX_MS);
        clearJobPoller(job.id);
        const timer = setTimeout(poll, currentInterval);
        pollers.set(job.id, timer);
        return;
      }

      const endTime = Date.now();
      const duration = formatDuration(startTime, endTime);

      if (result.status === "failed") {
        const failed: GenerationJob = {
          ...current,
          status: "failed",
          stage: "failed",
          completedAt: endTime,
          error: result.error ?? "Generation failed"
        };
        jobs.set(job.id, failed);
        clearJobPoller(job.id);
        polling = false;
        await reportFailure(failed.error ?? "Generation failed", duration);
        return;
      }

      if (!result.outputCount) throw new Error("ComfyUI completed without output artifacts");

      const done: GenerationJob = {
        ...current,
        status: "running",
        stage: "saving",
        completedAt: endTime,
        outputSummary: `${result.outputCount ?? 0} artifact(s)`,
        outputs: result.outputs ?? []
      };
      jobs.set(job.id, done);
      clearJobPoller(job.id);
      polling = false;
      // Stdout log so the operator can verify completion + output capture from
      // the API logs without enabling extra debugging.
      // eslint-disable-next-line no-console
      console.log(
        `[generation] job=${job.id} completed in ${duration} with ${
          result.outputCount ?? 0
        } output(s)`
      );
      await onCompleted(result.outputCount ?? 0, duration);
      jobs.set(job.id, { ...done, status: "completed", stage: "completed" });
    } catch (error) {
      const endTime = Date.now();
      const duration = formatDuration(startTime, endTime);
      const errorMsg = friendlyStorageError(error);
      const failed: GenerationJob = {
        ...current,
        status: "failed",
        stage: "failed",
        completedAt: endTime,
        error: errorMsg
      };
      jobs.set(job.id, failed);
      clearJobPoller(job.id);
      polling = false;
      await reportFailure(errorMsg, duration);
    }
  };

  const timer = setTimeout(poll, currentInterval);
  pollers.set(job.id, timer);
}
