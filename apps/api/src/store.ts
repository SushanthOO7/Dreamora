import { mkdir, readFile, writeFile, rename, rm } from "node:fs/promises";
import type { GenerationRequest, ComfyOutputFile } from "./generation.js";
import type { ComfyWorkflow } from "@dreamora/shared";
import path from "node:path";
import {
  projectSummaries,
  promptPresets,
  providerConfigs,
  runSummaries
} from "@dreamora/shared";

const STORE_VERSION = 3;

export type StoredProject = {
  id: string;
  name: string;
  format: string;
  status: string;
  summary: string;
  createdAt: string;
  updatedAt: string;
};

export type StoredPrompt = {
  id: string;
  title: string;
  engine: string;
  type: string;
  summary: string;
  tags: string[];
  projectId?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type StoredRun = {
  settings?: Omit<GenerationRequest, "dag" | "references"> & { width?: number; height?: number; referenceAssetIds?: string[]; denoise?: number; sourceRunId?: string; sourceOutputIndex?: number; sampling?: Record<string, unknown> };
  workflowDag?: ComfyWorkflow;
  outputs?: Array<ComfyOutputFile & { localFilename: string; sizeBytes: number }>;
  jobId?: string;
  error?: string;
  id: string;
  title: string;
  engine: string;
  mode: "image" | "video";
  status: string;
  duration: string;
  output: string;
  tokensUsed: number;
  promptExcerpt?: string;
  aspectRatio?: string;
  quality?: "Standard" | "High" | "Ultra";
  batchSize?: number;
  backend?: "comfy" | "simulated";
  score?: number;
  scoreNotes?: string;
  projectId?: string | null;
  referenceAssetIds?: string[];
  createdAt: string;
  updatedAt: string;
};

export type StoredProvider = {
  id: string;
  name: string;
  category: string;
  status: string;
  auth: string;
  defaultModel: string;
  note: string;
  secretConfigured: boolean;
  secretHint: string | null;
  createdAt: string;
  updatedAt: string;
};

export type StoredAsset = {
  id: string;
  scope: "project" | "global";
  projectId: string | null;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  role: "primary" | "secondary";
  weight: number;
  filePath: string;
  createdAt: string;
  updatedAt: string;
};

export type StoreSchema = {
  version: number;
  projects: StoredProject[];
  prompts: StoredPrompt[];
  runs: StoredRun[];
  providers: StoredProvider[];
  assets: StoredAsset[];
};

export type AssetDeletePreview = {
  asset: StoredAsset;
  runIdsUsingAsset: string[];
};

export type ProjectCascadePreview = {
  project: StoredProject;
  assets: StoredAsset[];
  runIds: string[];
  promptIds: string[];
};

let storeCache: StoreSchema | null = null;
let writeQueue: Promise<void> = Promise.resolve();
let initPromise: Promise<void> | null = null;

function nowIso(): string {
  return new Date().toISOString();
}

function resolveDataPath(): string {
  const cwd = process.cwd();
  if (path.basename(cwd) === "api") {
    return path.join(cwd, "data", "store.json");
  }

  return path.join(cwd, "apps", "api", "data", "store.json");
}

function seedStore(): StoreSchema {
  const created = nowIso();

  return {
    version: STORE_VERSION,
    projects: projectSummaries.map((project, index) => ({
      id: `project_${index + 1}`,
      name: project.name,
      format: project.format,
      status: project.status,
      summary: project.summary,
      createdAt: created,
      updatedAt: created
    })),
    prompts: promptPresets.map((preset, index) => ({
      id: `prompt_${index + 1}`,
      title: preset.title,
      engine: preset.engine,
      type: preset.type,
      summary: preset.summary,
      tags: preset.tags,
      projectId: null,
      createdAt: created,
      updatedAt: created
    })),
    runs: runSummaries.map((run, index) => ({
      id: `run_${index + 1}`,
      title: run.title,
      engine: run.engine,
      mode: index % 2 === 0 ? "image" : "video",
      status: run.status,
      duration: run.duration,
      output: run.output,
      tokensUsed: 12000 + index * 3500,
      promptExcerpt:
        index % 2 === 0 ? "studio seed image prompt" : "studio seed video prompt",
      aspectRatio: index % 2 === 0 ? "1:1" : "16:9",
      quality: index % 2 === 0 ? "High" : "Standard",
      batchSize: index % 2 === 0 ? 2 : 1,
      backend: "simulated",
      projectId: null,
      referenceAssetIds: [],
      createdAt: new Date(
        Date.now() - (index + 1) * 24 * 60 * 60 * 1000
      ).toISOString(),
      updatedAt: created
    })),
    providers: providerConfigs.map((provider, index) => ({
      id: `provider_${index + 1}`,
      name: provider.name,
      category: provider.category,
      status: provider.status,
      auth: provider.auth,
      defaultModel: provider.defaultModel,
      note: provider.note,
      secretConfigured: provider.status === "Connected",
      secretHint: provider.status === "Connected" ? "configured" : null,
      createdAt: created,
      updatedAt: created
    })),
    assets: []
  };
}

function migrateStore(data: Record<string, unknown>): StoreSchema {
  const version = typeof data.version === "number" ? data.version : 1;
  const migrated = data as StoreSchema;

  if (version < 2) {
    migrated.version = 2;
  }

  if (typeof migrated.version !== "number") {
    migrated.version = STORE_VERSION;
  }

  if (!Array.isArray(migrated.assets)) {
    migrated.assets = [];
  }

  for (const prompt of migrated.prompts ?? []) {
    if (typeof prompt.projectId === "undefined") {
      prompt.projectId = null;
    }
  }

  for (const run of migrated.runs ?? []) {
    if (typeof run.projectId === "undefined") {
      run.projectId = null;
    }
    if (!Array.isArray(run.referenceAssetIds)) {
      run.referenceAssetIds = [];
    }
  }

  migrated.version = STORE_VERSION;
  return migrated;
}

async function writeStore(data: StoreSchema): Promise<void> {
  const dataPath = resolveDataPath();
  await mkdir(path.dirname(dataPath), { recursive: true });
  const temporary = `${dataPath}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(data, null, 2), "utf8");
    await rename(temporary, dataPath);
  } finally { await rm(temporary, { force: true }).catch(() => {}); }
}

export async function initStore(): Promise<void> {
  if (storeCache) {
    return;
  }

  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    if (storeCache) {
      return;
    }

    const dataPath = resolveDataPath();
    try {
      const raw = await readFile(dataPath, "utf8");
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      storeCache = migrateStore(parsed);

      if ((parsed.version as number) < STORE_VERSION) {
        await writeStore(storeCache);
      }
    } catch (error) {
      const isNotFound =
        error instanceof Error &&
        "code" in error &&
        (error as NodeJS.ErrnoException).code === "ENOENT";

      if (!isNotFound) {
        throw error; // Never replace an unreadable/corrupt existing library with seed data.
      }

      storeCache = seedStore();
      await writeStore(storeCache);
    }
  })();

  await initPromise;
}

async function persist(): Promise<void> {
  if (!storeCache) {
    throw new Error("Store not initialized");
  }

  writeQueue = writeQueue.catch(() => {}).then(async () => {
    await writeStore(storeCache as StoreSchema);
  });

  await writeQueue;
}

export function getStore(): StoreSchema {
  if (!storeCache) {
    throw new Error("Store not initialized");
  }

  return storeCache;
}

export async function createProject(input: {
  name: string;
  format: string;
  status: string;
  summary: string;
}): Promise<StoredProject> {
  const store = getStore();
  const record: StoredProject = {
    id: crypto.randomUUID(),
    ...input,
    createdAt: nowIso(),
    updatedAt: nowIso()
  };
  store.projects.unshift(record);
  await persist();
  return record;
}

export async function createPrompt(input: {
  title: string;
  engine: string;
  type: string;
  summary: string;
  tags: string[];
  projectId?: string | null;
}): Promise<StoredPrompt> {
  const store = getStore();
  const record: StoredPrompt = {
    id: crypto.randomUUID(),
    ...input,
    projectId: input.projectId ?? null,
    createdAt: nowIso(),
    updatedAt: nowIso()
  };
  store.prompts.unshift(record);
  await persist();
  return record;
}

export async function createRun(input: {
  settings?: StoredRun["settings"];
  title: string;
  engine: string;
  mode: "image" | "video";
  status: string;
  duration: string;
  output: string;
  tokensUsed: number;
  promptExcerpt?: string;
  aspectRatio?: string;
  quality?: "Standard" | "High" | "Ultra";
  batchSize?: number;
  backend?: "comfy" | "simulated";
  projectId?: string | null;
  referenceAssetIds?: string[];
}): Promise<StoredRun> {
  const store = getStore();
  const record: StoredRun = {
    id: crypto.randomUUID(),
    ...input,
    projectId: input.projectId ?? null,
    referenceAssetIds: input.referenceAssetIds ?? [],
    createdAt: nowIso(),
    updatedAt: nowIso()
  };
  store.runs.unshift(record);
  try { await persist(); }
  catch (error) { store.runs = store.runs.filter(run => run.id !== record.id); throw error; }
  return record;
}

export async function createProvider(input: {
  name: string;
  category: string;
  auth: string;
  defaultModel: string;
  note: string;
}): Promise<StoredProvider> {
  const store = getStore();
  const record: StoredProvider = {
    id: crypto.randomUUID(),
    ...input,
    status: "Needs key",
    secretConfigured: false,
    secretHint: null,
    createdAt: nowIso(),
    updatedAt: nowIso()
  };
  store.providers.push(record);
  await persist();
  return record;
}

export async function createAsset(input: {
  id?: string;
  scope: "project" | "global";
  projectId: string | null;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  role: "primary" | "secondary";
  weight: number;
  filePath: string;
}): Promise<StoredAsset> {
  const store = getStore();
  const { id, ...rest } = input;
  const record: StoredAsset = {
    id: id ?? crypto.randomUUID(),
    ...rest,
    createdAt: nowIso(),
    updatedAt: nowIso()
  };
  store.assets.unshift(record);
  await persist();
  return record;
}

export function listAssets(scope: "project" | "global", projectId?: string): StoredAsset[] {
  const store = getStore();
  return store.assets.filter((asset) => {
    if (asset.scope !== scope) {
      return false;
    }
    if (scope === "project") {
      return asset.projectId === (projectId ?? null);
    }
    return asset.projectId === null;
  });
}

export function getAssetById(assetId: string): StoredAsset | null {
  const store = getStore();
  return store.assets.find((asset) => asset.id === assetId) ?? null;
}

export function getAssetDeletePreview(assetId: string): AssetDeletePreview | null {
  const store = getStore();
  const asset = store.assets.find((item) => item.id === assetId);
  if (!asset) {
    return null;
  }

  const runIdsUsingAsset = store.runs
    .filter((run) => run.referenceAssetIds?.includes(assetId))
    .map((run) => run.id);

  return {
    asset,
    runIdsUsingAsset
  };
}

export async function commitAssetDelete(assetId: string): Promise<{
  assetId: string;
  deletedRunIds: string[];
}> {
  const store = getStore();
  const preview = getAssetDeletePreview(assetId);
  if (!preview) {
    throw new Error("Asset not found");
  }

  store.assets = store.assets.filter((asset) => asset.id !== assetId);
  store.runs = store.runs.filter((run) => !preview.runIdsUsingAsset.includes(run.id));
  await persist();

  return {
    assetId,
    deletedRunIds: preview.runIdsUsingAsset
  };
}

export function getProjectCascadePreview(projectId: string): ProjectCascadePreview | null {
  const store = getStore();
  const project = store.projects.find((item) => item.id === projectId);
  if (!project) {
    return null;
  }

  const assets = store.assets.filter((asset) => asset.projectId === projectId);
  const runIds = store.runs
    .filter((run) => run.projectId === projectId)
    .map((run) => run.id);
  const promptIds = store.prompts
    .filter((prompt) => prompt.projectId === projectId)
    .map((prompt) => prompt.id);

  return {
    project,
    assets,
    runIds,
    promptIds
  };
}

export async function commitProjectCascadeDelete(projectId: string): Promise<{
  projectId: string;
  deletedRunIds: string[];
  deletedPromptIds: string[];
  deletedAssetIds: string[];
}> {
  const store = getStore();
  const preview = getProjectCascadePreview(projectId);
  if (!preview) {
    throw new Error("Project not found");
  }

  store.projects = store.projects.filter((project) => project.id !== projectId);
  store.assets = store.assets.filter((asset) => asset.projectId !== projectId);
  store.runs = store.runs.filter((run) => run.projectId !== projectId);
  store.prompts = store.prompts.filter((prompt) => prompt.projectId !== projectId);

  await persist();

  return {
    projectId,
    deletedRunIds: preview.runIds,
    deletedPromptIds: preview.promptIds,
    deletedAssetIds: preview.assets.map((asset) => asset.id)
  };
}

export async function updateProviderCredentials(
  id: string,
  configured: boolean,
  secretHint?: string
): Promise<StoredProvider> {
  const store = getStore();
  const provider = store.providers.find((item) => item.id === id);

  if (!provider) {
    throw new Error("Provider not found");
  }

  provider.secretConfigured = configured;
  provider.secretHint = secretHint ?? null;
  provider.updatedAt = nowIso();
  await persist();
  return provider;
}

export async function updateRunStatus(
  id: string,
  status: string,
  duration?: string
): Promise<StoredRun> {
  const store = getStore();
  const run = store.runs.find((item) => item.id === id);

  if (!run) {
    throw new Error("Run not found");
  }

  run.status = status;
  if (duration) {
    run.duration = duration;
  }
  run.updatedAt = nowIso();
  await persist();
  return run;
}

export async function updateRunFields(
  id: string,
  fields: Partial<
    Pick<
      StoredRun,
      | "status"
      | "duration"
      | "output"
      | "tokensUsed"
      | "backend"
      | "promptExcerpt"
      | "aspectRatio"
      | "quality"
      | "batchSize"
      | "score"
      | "scoreNotes"
      | "projectId"
      | "referenceAssetIds"
      | "settings"
      | "outputs"
      | "jobId"
      | "error"
      | "workflowDag"
    >
  >
): Promise<StoredRun> {
  const store = getStore();
  const run = store.runs.find((item) => item.id === id);

  if (!run) {
    throw new Error("Run not found");
  }
  const before = structuredClone(run);

  const updatable: Array<keyof typeof fields> = [
    "status",
    "duration",
    "output",
    "backend",
    "promptExcerpt",
    "aspectRatio",
    "quality",
    "scoreNotes"
    , "jobId", "error"
  ];

  for (const key of updatable) {
    if (typeof fields[key] === "string") {
      (run as Record<string, unknown>)[key] = fields[key];
    }
  }

  if (typeof fields.tokensUsed === "number") {
    run.tokensUsed = fields.tokensUsed;
  }

  if (typeof fields.batchSize === "number") {
    run.batchSize = fields.batchSize;
  }

  if (typeof fields.score === "number") {
    run.score = Math.max(1, Math.min(5, Math.round(fields.score)));
  }

  if (Array.isArray(fields.referenceAssetIds)) {
    run.referenceAssetIds = fields.referenceAssetIds.slice(0, 5);
  }

  if (typeof fields.projectId === "string" || fields.projectId === null) {
    run.projectId = fields.projectId;
  }
  if (fields.settings) run.settings = fields.settings;
  if (fields.workflowDag) run.workflowDag = fields.workflowDag;
  if (fields.outputs) run.outputs = fields.outputs;

  run.updatedAt = nowIso();
  try { await persist(); }
  catch (error) {
    for (const key of Object.keys(run)) if (!(key in before)) delete (run as Record<string, unknown>)[key];
    Object.assign(run, before);
    throw error;
  }
  return run;
}

export async function deleteStoredRun(id: string): Promise<void> {
  const store = getStore();
  const previous = store.runs;
  store.runs = previous.filter(run => run.id !== id);
  try { await persist(); } catch (error) { store.runs = previous; throw error; }
}
