import { createWriteStream, createReadStream } from "node:fs";
import { mkdir, open, readFile, realpath, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { FastifyInstance } from "fastify";
import type { ComfyWorkflow } from "@dreamora/shared";
import { getComfyUIClient } from "./comfy-client.js";
import { createComfyOrSimulatedJob, forgetGenerationJob, getGenerationJob, trackSubmittedJob, type GenerationJob } from "./generation.js";
import { buildImageOperation, normalizeSeed } from "./image-operations.js";
import { createRun, deleteStoredRun, getStore, updateRunFields, type StoredRun } from "./store.js";
import { checkGenerationStorage, dataRoot, friendlyStorageError, storageStatus } from "./storage.js";

const MAX_IMAGE_BYTES = 64 * 1024 * 1024;
const outputRoot = () => path.join(dataRoot(), "renders");
function localPath(filename: string): string {
  if (path.basename(filename) !== filename) throw new Error("Invalid managed output filename");
  return path.join(outputRoot(), filename);
}
export function publicRender(run: StoredRun) {
  return { id: run.id, title: run.title, status: run.status, backend: run.backend, createdAt: run.createdAt, projectId: run.projectId, settings: run.settings ?? null, error: run.error ?? null,
    outputs: (run.outputs ?? []).map((file, index) => ({ kind: file.kind, filename: file.filename, sizeBytes: file.sizeBytes, url: `/api/renders/${run.id}/outputs/${index}` })) };
}
/** Complete only after all files and metadata are durable. Failed copies are removed. */
export async function archiveJobOutputs(jobId: string): Promise<void> {
  const job = getGenerationJob(jobId);
  if (!job) throw new Error("Job disappeared before saving outputs");
  await mkdir(outputRoot(), { recursive: true });
  const outputs: NonNullable<StoredRun["outputs"]> = [];
  const created: string[] = [];
  try {
    for (const [index, file] of (job.outputs ?? []).entries()) {
      const response = await getComfyUIClient().getOutput(file);
      if (!response.ok || !response.body) throw new Error(`Cannot save ComfyUI output (${response.status})`);
      const ext = path.extname(file.filename).replace(/[^.a-zA-Z0-9]/g, "").slice(0, 10) || (file.kind === "image" ? ".png" : ".mp4");
      const localFilename = `${job.runId}-${index}${ext}`;
      const destination = localPath(localFilename);
      created.push(destination);
      let sizeBytes = 0;
      const limit = file.kind === "image" ? MAX_IMAGE_BYTES : 1024 ** 3;
      const bound = new Transform({ transform(chunk, _encoding, callback) {
        sizeBytes += chunk.length;
        callback(sizeBytes > limit ? new Error("Output is too large to save in the library") : null, chunk);
      } });
      await pipeline(Readable.fromWeb(response.body as never), bound, createWriteStream(destination, { flags: "wx" }), { signal: AbortSignal.timeout(120000) });
      outputs.push({ ...file, localFilename, sizeBytes });
    }
    let dimensions: { width: number; height: number } | undefined;
    const first = outputs[0];
    if (first?.kind === "image" && first.localFilename.endsWith(".png")) {
      const handle = await open(localPath(first.localFilename), "r");
      try {
        const header = Buffer.alloc(24); const { bytesRead } = await handle.read(header, 0, 24, 0);
        if (bytesRead === 24 && header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
          dimensions = { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
        }
      } finally { await handle.close(); }
    }
    const run = getStore().runs.find(item => item.id === job.runId);
    await updateRunFields(job.runId, { outputs, ...(run?.settings && dimensions ? { settings: { ...run.settings, ...dimensions } } : {}) });
  } catch (error) {
    await Promise.all(created.map(file => rm(file, { force: true }).catch(() => {})));
    throw error;
  }
}
function savedSampling(job: GenerationJob): Record<string, unknown> {
  const inputs = Object.values(job.dag ?? {}).find(node => node.class_type === "KSampler")?.inputs ?? {};
  return Object.fromEntries(Object.entries(inputs).filter(([key]) => ["seed", "steps", "cfg", "sampler_name", "scheduler", "denoise"].includes(key)));
}
export async function saveJobSettings(runId: string, job: GenerationJob): Promise<void> {
  const run = getStore().runs.find(item => item.id === runId);
  if (run?.settings) {
    const sampling = savedSampling(job);
    await updateRunFields(runId, { jobId: job.id, workflowDag: job.finalValid ? job.dag as ComfyWorkflow : undefined, settings: { ...run.settings, ...(typeof sampling.seed === "number" ? { seed: sampling.seed } : {}), sampling } });
  }
}

export async function imageCapabilities() {
  const catalog = await getComfyUIClient().getObjectInfo();
  const unets = catalog.objectInfo.UNETLoader?.input.required?.unet_name?.[0];
  const model = Array.isArray(unets) ? unets.find(item => typeof item === "string" && /(?:^|[/\\])z[_-]image[_-]turbo.*\.safetensors$/i.test(item)) : undefined;
  const dag = buildImageOperation({ kind: "upscale", model: typeof model === "string" ? model : "__MODEL__", image: "__IMAGE__", prompt: "", seed: 1, denoise: 0.2 });
  let reason: string | null = catalog.source === "live" ? null : "Connect to live ComfyUI to upscale images.";
  if (!reason && !model) reason = "Install the Z-Image-Turbo diffusion model to upscale.";
  for (const node of Object.values(dag)) {
    if (reason) break;
    const info = catalog.objectInfo[node.class_type];
    if (!info) { reason = `Update ComfyUI: missing ${node.class_type}.`; break; }
    for (const [key, value] of Object.entries(node.inputs)) {
      const spec = info.input.required?.[key] ?? info.input.optional?.[key];
      if (typeof value === "string" && !value.startsWith("__") && Array.isArray(spec?.[0]) && !spec[0].includes(value)) reason = `Missing ${key}: ${value}. Install it and refresh models.`;
    }
  }
  return { upscaleAvailable: !reason, reason, model: typeof model === "string" ? model : null };
}
/** Source deletion is optional and confined to an operator-configured directory. */
async function deleteComfyOriginal(file: NonNullable<StoredRun["outputs"]>[number]) {
  if (!process.env.COMFY_OUTPUT_DIR || file.type !== "output") return;
  const root = await realpath(process.env.COMFY_OUTPUT_DIR);
  const candidate = path.resolve(root, file.subfolder, file.filename);
  if (!candidate.startsWith(root + path.sep)) throw new Error("Output path escapes configured ComfyUI directory");
  let actual: string;
  try { actual = await realpath(candidate); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
  if (!actual.startsWith(root + path.sep)) throw new Error("Output symlink escapes configured ComfyUI directory");
  await rm(actual, { force: true });
}

export function registerRenderRoutes(app: FastifyInstance) {
  app.get("/api/storage", storageStatus);
  app.get("/api/image-capabilities", imageCapabilities);
  app.get("/api/renders", async () => ({ renders: getStore().runs.filter(run => run.settings).map(publicRender) }));
  app.get<{ Params: { id: string; index: string } }>("/api/renders/:id/outputs/:index", async (request, reply) => {
    const run = getStore().runs.find(item => item.id === request.params.id);
    const index = Number(request.params.index);
    const file = Number.isSafeInteger(index) && index >= 0 ? run?.outputs?.[index] : undefined;
    if (!file) return reply.code(404).send({ error: "Saved output not found" });
    try { await stat(localPath(file.localFilename)); } catch { return reply.code(404).send({ error: "Saved output file is missing" }); }
    const ext = path.extname(file.localFilename).toLowerCase();
    const mime: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".mp4": "video/mp4", ".webm": "video/webm" };
    reply.type(mime[ext] ?? "application/octet-stream");
    reply.header("content-disposition", `inline; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
    return reply.send(createReadStream(localPath(file.localFilename)));
  });
  app.delete<{ Params: { id: string } }>("/api/renders/:id", async (request, reply) => {
    const run = getStore().runs.find(item => item.id === request.params.id);
    if (!run) return reply.code(404).send({ error: "Run not found" });
    if (!["Completed", "Failed", "Interrupted"].includes(run.status)) return reply.code(409).send({ error: "Wait until the run finishes before deleting it." });
    if (getStore().runs.some(item => item.settings?.sourceRunId === run.id && !["Completed", "Failed", "Interrupted"].includes(item.status))) return reply.code(409).send({ error: "An upscale is still using this image." });
    for (const file of run.outputs ?? []) {
      const shared = getStore().runs.some(other => other.id !== run.id && other.outputs?.some(output => output.filename === file.filename && output.subfolder === file.subfolder && output.type === file.type));
      if (!shared) await deleteComfyOriginal(file);
      await rm(localPath(file.localFilename), { force: true });
    }
    await deleteStoredRun(run.id);
    if (run.jobId) forgetGenerationJob(run.jobId);
    return { deleted: true, sourceDeleted: Boolean(process.env.COMFY_OUTPUT_DIR) };
  });
  app.post<{ Params: { id: string }; Body: { outputIndex?: number; prompt?: string; seed?: number; denoise?: number } }>("/api/renders/:id/upscale", async (request, reply) => {
    const source = getStore().runs.find(item => item.id === request.params.id);
    const body = request.body ?? {};
    const index = body.outputIndex ?? 0;
    const file = Number.isSafeInteger(index) && index >= 0 ? source?.outputs?.[index] : undefined;
    if (!source?.settings || source.status !== "Completed" || file?.kind !== "image") return reply.code(400).send({ error: "Choose a completed saved image to upscale." });
    if (body.prompt !== undefined && (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 20000)) return reply.code(400).send({ error: "Refine prompt must contain 1–20000 characters." });
    const seed = normalizeSeed(body.seed ?? source.settings.seed);
    const denoise = body.denoise ?? 0.2;
    if (typeof denoise !== "number" || !Number.isFinite(denoise) || denoise < 0.05 || denoise > 0.35) return reply.code(400).send({ error: "Upscale denoise must be between 0.05 and 0.35." });
    const capability = await imageCapabilities();
    if (!capability.upscaleAvailable) return reply.code(400).send({ error: capability.reason });
    await checkGenerationStorage();
    const client = getComfyUIClient();
    if (!client.uploadImage) throw new Error("ComfyUI image upload is unavailable");
    const bytes = await readFile(localPath(file.localFilename));
    if (bytes.length > MAX_IMAGE_BYTES) return reply.code(413).send({ error: "Image exceeds the 64 MiB upscale limit." });
    const image = await client.uploadImage(bytes, `${crypto.randomUUID()}${path.extname(file.filename)}`);
    await client.getObjectInfo(undefined, true);
    const prompt = body.prompt?.trim() || source.settings.prompt;
    const settings: NonNullable<StoredRun["settings"]> = { ...source.settings, workflowId: "z-image-turbo", operation: "upscale", mode: "image", model: capability.model!, prompt, seed, denoise, batchSize: 1, sourceRunId: source.id, sourceOutputIndex: index, referenceAssetIds: [] };
    const dag = buildImageOperation({ kind: "upscale", model: settings.model, image, prompt, seed, denoise });
    const run = await createRun({ title: `Upscale · ${source.title}`, engine: settings.model, mode: "image", status: "Queued", duration: "Pending", output: "1 upscaled image", tokensUsed: 0, settings, projectId: source.projectId });
    try {
      const job = await createComfyOrSimulatedJob(run.id, { ...settings, dag });
      await trackSubmittedJob(job, async () => {
        await saveJobSettings(run.id, job);
        await updateRunFields(run.id, { status: "Running", backend: job.backend });
      }, async (_count, duration) => {
        await archiveJobOutputs(job.id);
        await updateRunFields(run.id, { status: "Completed", duration, output: "1 upscaled image" });
      }, async (reason, duration) => { await updateRunFields(run.id, { status: "Failed", duration, error: reason, output: reason }); });
      return { jobId: job.id, runId: run.id, status: job.status, backend: job.backend, fallbackReason: null, workflowPath: job.workflowPath, persistenceWarning: job.persistenceWarning };
    } catch (error) {
      await updateRunFields(run.id, { status: "Failed", error: friendlyStorageError(error) });
      throw error;
    }
  });
}
