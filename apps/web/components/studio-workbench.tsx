"use client";

import type {
  ProjectSummary,
  PromptPreset,
  ProviderConfig,
} from "@dreamora/shared";
import { AnimatePresence, motion } from "framer-motion";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  deleteAsset,
  getGenerationStatus,
  listAssets,
  startGeneration,
  uploadAsset,
  upscaleRender,
} from "../lib/client-api";
import type { GenerationOutputRef, StudioAsset, SavedRender } from "../lib/client-api";
import { RenderLibrary } from "./render-library";

import { useModelCatalog } from "../lib/use-model-catalog";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import { Textarea } from "./ui/textarea";
import { Field, FieldGroup, FieldLabel } from "./ui/field";
import {
  Select as UISelect,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import {
  RefreshCw,
  Sparkles,
  Download,
  ImageIcon,
  LoaderCircle,
} from "lucide-react";

const imageRatios = ["1:1", "4:5", "3:4", "16:9", "9:16"];
const videoRatios = ["16:9", "9:16"];
const qualityOptions = ["Standard", "High", "Ultra"] as const;
const batchOptions = ["1", "2", "4", "8"];
const videoDurationOptions = [5, 10, 15] as const;
const videoFpsOptions = [16, 24, 30, 60] as const;
const MAX_REFERENCES = 5;
const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? "";

type PreviewState = {
  jobId: string;
  outputs: GenerationOutputRef[];
} | null;

type StudioState = {
  workflowId: string;
  mode: "image" | "video";
  ratio: string;
  quality: (typeof qualityOptions)[number];
  batch: string;
  videoDuration: (typeof videoDurationOptions)[number];
  videoFps: (typeof videoFpsOptions)[number];
  selectedModel: string;
  promptText: string;
  running: boolean;
  submitError: string;
  runtimeNotice: string;
  preview: PreviewState;
};

type StudioAction =
  | { type: "REUSE"; run: SavedRender; modelId: string }
  | { type: "SET_WORKFLOW"; workflowId: string }
  | {
      type: "SET_MODE";
      mode: "image" | "video";
      model: string;
      workflowId: string;
    }
  | { type: "SET_RATIO"; ratio: string }
  | { type: "SET_QUALITY"; quality: (typeof qualityOptions)[number] }
  | { type: "SET_BATCH"; batch: string }
  | {
      type: "SET_VIDEO_DURATION";
      duration: (typeof videoDurationOptions)[number];
    }
  | { type: "SET_VIDEO_FPS"; fps: (typeof videoFpsOptions)[number] }
  | { type: "SET_MODEL"; model: string }
  | { type: "SET_PROMPT"; text: string }
  | { type: "START_GENERATE"; notice: string }
  | { type: "GENERATION_DONE" }
  | { type: "GENERATION_ERROR"; error: string }
  | { type: "SET_NOTICE"; notice: string }
  | { type: "PREVIEW_SET"; jobId: string; outputs: GenerationOutputRef[] }
  | { type: "PREVIEW_CLEAR" };

function studioReducer(state: StudioState, action: StudioAction): StudioState {
  switch (action.type) {
    case "REUSE": {
      const settings = action.run.settings!;
      return { ...state, mode: settings.mode, workflowId: settings.workflowId ?? "sdxl", selectedModel: action.modelId, promptText: settings.prompt, ratio: settings.aspectRatio, quality: settings.quality, batch: String(settings.batchSize ?? 1), videoDuration: (settings.durationSeconds ?? 5) as StudioState["videoDuration"], videoFps: (settings.fps ?? 24) as StudioState["videoFps"], submitError: "", runtimeNotice: settings.operation === "upscale" ? "Loaded the source generation settings. Use Upscale on a saved image to repeat refinement." : "Settings restored. Verify that the saved model and workflow are still available." };
    }
    case "SET_WORKFLOW":
      return {
        ...state,
        workflowId: action.workflowId,
        selectedModel: "",
        submitError: "",
      };
    case "SET_MODE":
      return {
        ...state,
        mode: action.mode,
        workflowId: action.workflowId,
        selectedModel: action.model,
        ratio: action.mode === "image" ? "1:1" : "16:9",
        promptText:
          action.mode === "image"
            ? "Premium product scene with controlled reflections, sculpted natural light, and a restrained editorial composition."
            : "Luxury product reveal with a slow forward push, clean highlight motion, and stable premium pacing.",
      };
    case "SET_RATIO":
      return { ...state, ratio: action.ratio };
    case "SET_QUALITY":
      return { ...state, quality: action.quality };
    case "SET_BATCH":
      return { ...state, batch: action.batch };
    case "SET_VIDEO_DURATION":
      return { ...state, videoDuration: action.duration };
    case "SET_VIDEO_FPS":
      return { ...state, videoFps: action.fps };
    case "SET_MODEL":
      return { ...state, selectedModel: action.model };
    case "SET_PROMPT":
      return { ...state, promptText: action.text };
    case "START_GENERATE":
      return {
        ...state,
        running: true,
        submitError: "",
        runtimeNotice: action.notice,
        preview: null,
      };
    case "GENERATION_DONE":
      return { ...state, running: false };
    case "GENERATION_ERROR":
      return { ...state, running: false, submitError: action.error };
    case "SET_NOTICE":
      return { ...state, runtimeNotice: action.notice };
    case "PREVIEW_SET":
      return {
        ...state,
        preview: { jobId: action.jobId, outputs: action.outputs },
      };
    case "PREVIEW_CLEAR":
      return { ...state, preview: null };
    default:
      return state;
  }
}

type StudioWorkbenchProps = {
  providers: ProviderConfig[];
  promptPresets: PromptPreset[];
  projects: ProjectSummary[];
};

export function StudioWorkbench({
  promptPresets,
  projects,
}: StudioWorkbenchProps) {
  const {
    catalog,
    loading: modelsLoading,
    error: modelsError,
    refresh: refreshModels,
  } = useModelCatalog();
  const projectOptions = useMemo(
    () =>
      projects.filter(
        (project): project is ProjectSummary & { id: string } =>
          typeof project.id === "string" && project.id.trim().length > 0,
      ),
    [projects],
  );

  const [state, dispatch] = useReducer(studioReducer, {
    mode: "image",
    workflowId: "sdxl",
    ratio: "1:1",
    quality: "High",
    batch: "1",
    videoDuration: 5,
    videoFps: 24,
    selectedModel: "",
    promptText:
      "Premium product scene with controlled reflections, sculpted natural light, and a restrained editorial composition.",
    running: false,
    submitError: "",
    runtimeNotice: "",
    preview: null,
  });

  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    null,
  );
  const [assets, setAssets] = useState<StudioAsset[]>([]);
  const [selectedReferenceIds, setSelectedReferenceIds] = useState<string[]>(
    [],
  );
  const [assetError, setAssetError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [showReferences, setShowReferences] = useState(false);
  const [seed, setSeed] = useState("");
  const [referenceStrength, setReferenceStrength] = useState("0.45");
  const [libraryRevision, setLibraryRevision] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const workflows =
    catalog?.workflows?.filter((workflow) => workflow.mode === state.mode) ??
    [];
  const activeWorkflow = workflows.find(
    (workflow) => workflow.id === state.workflowId,
  );
  const requiresReference = activeWorkflow?.requiresReference ?? state.workflowId.endsWith("-reference");
  const models = useMemo(
    () =>
      catalog?.models.filter((model) =>
        activeWorkflow?.modelIds.includes(model.id),
      ) ?? [],
    [catalog, activeWorkflow],
  );
  const activeModel =
    models.find((model) => model.id === state.selectedModel) ??
    (!state.selectedModel ? models[0] : undefined);
  useEffect(() => {
    if (!state.selectedModel && activeModel)
      dispatch({ type: "SET_MODEL", model: activeModel.id });
  }, [state.selectedModel, activeModel]);
  const unavailableModels =
    catalog?.models.filter(
      (model) => !activeWorkflow?.modelIds.includes(model.id),
    ) ?? [];

  const ratios = state.mode === "image" ? imageRatios : videoRatios;
  const assetScope: "project" | "global" = selectedProjectId
    ? "project"
    : "global";
  const selectedAssets = useMemo(
    () =>
      selectedReferenceIds
        .map((id) => assets.find((asset) => asset.id === id) ?? null)
        .filter((asset): asset is StudioAsset => asset !== null),
    [assets, selectedReferenceIds],
  );
  const selectedPrimaryCount = useMemo(
    () => selectedAssets.filter((asset) => asset.role === "primary").length,
    [selectedAssets],
  );

  const refreshAssets = useCallback(
    async (scope: "project" | "global", projectId: string | null) => {
      try {
        const nextAssets = await listAssets(scope, projectId ?? undefined);
        if (!mountedRef.current) return;
        setAssets(nextAssets);
        setSelectedReferenceIds((previous) =>
          previous
            .filter((id) => nextAssets.some((asset) => asset.id === id))
            .slice(0, MAX_REFERENCES),
        );
      } catch {
        if (!mountedRef.current) return;
        setAssetError("Could not load reference library.");
      }
    },
    [],
  );

  useEffect(() => {
    void refreshAssets(assetScope, selectedProjectId);
  }, [assetScope, selectedProjectId, refreshAssets]);

  const handleProjectScopeChange = useCallback((value: string) => {
    setSelectedReferenceIds([]);
    setAssetError("");
    if (value === "__global__") {
      setSelectedProjectId(null);
      return;
    }
    setSelectedProjectId(value);
  }, []);

  async function handleUploadFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setUploading(true);
    setAssetError("");
    const formData = new FormData();
    formData.set("file", file);
    formData.set("scope", assetScope);
    const isPrimary = !assets.some((asset) => asset.role === "primary");
    formData.set("role", isPrimary ? "primary" : "secondary");
    formData.set("weight", isPrimary ? "1" : "0.5");
    if (selectedProjectId) formData.set("projectId", selectedProjectId);
    try {
      await uploadAsset(formData);
      if (!mountedRef.current) return;
      await refreshAssets(assetScope, selectedProjectId);
    } catch {
      if (!mountedRef.current) return;
      setAssetError("Could not upload reference image. Check API storage and the 10 MiB upload limit.");
    } finally {
      if (mountedRef.current) setUploading(false);
    }
  }

  async function handleRemoveAsset(assetId: string) {
    const confirmed = window.confirm("Remove this reference permanently?");
    if (!confirmed) return;
    try {
      await deleteAsset(assetId);
      if (!mountedRef.current) return;
      setAssets((prev) => prev.filter((a) => a.id !== assetId));
      setSelectedReferenceIds((prev) => prev.filter((id) => id !== assetId));
    } catch {
      if (!mountedRef.current) return;
      setAssetError("Could not delete reference image.");
    }
  }

  function handleToggleAsset(asset: StudioAsset) {
    setAssetError("");
    if (selectedReferenceIds.includes(asset.id)) {
      setSelectedReferenceIds((prev) => prev.filter((id) => id !== asset.id));
      return;
    }
    if (requiresReference) {
      setSelectedReferenceIds([asset.id]);
      return;
    }
    if (selectedReferenceIds.length >= MAX_REFERENCES) {
      setAssetError(`Max ${MAX_REFERENCES} references.`);
      return;
    }
    setSelectedReferenceIds((prev) => [...prev, asset.id]);
  }

  const handleMode = useCallback(
    (nextMode: "image" | "video") => {
      if (nextMode === state.mode) return;
      const choices =
        catalog?.workflows?.filter((workflow) => workflow.mode === nextMode) ??
        [];
      const workflow = choices.find((item) => item.available) ?? choices[0];
      dispatch({
        type: "SET_MODE",
        mode: nextMode,
        model: "",
        workflowId: workflow?.id ?? (nextMode === "image" ? "sdxl" : "wan22"),
      });
    },
    [catalog, state.mode],
  );

  function applyPreset(preset: PromptPreset) {
    if (preset.type.toLowerCase().includes("video")) handleMode("video");
    else handleMode("image");
    dispatch({ type: "SET_PROMPT", text: preset.summary });
  }

  async function pollGeneration(jobId: string, signal: AbortSignal) {
    let attempts = 0;
    const maxAttempts = 480;
    while (attempts < maxAttempts && !signal.aborted) {
      attempts += 1;
      await new Promise((resolve) => {
        window.setTimeout(resolve, 2500);
      });
      if (signal.aborted || !mountedRef.current) return;
      try {
        const status = await getGenerationStatus(jobId);
        if (signal.aborted || !mountedRef.current) return;
        if (status.status === "completed") {
          if (status.outputs && status.outputs.length > 0) {
            dispatch({ type: "PREVIEW_SET", jobId, outputs: status.savedRun?.outputs?.length ? status.savedRun.outputs : status.outputs });
          }
          dispatch({ type: "SET_NOTICE", notice: "Completed. Your output and settings are saved below." });
          setLibraryRevision(value => value + 1);
          dispatch({ type: "GENERATION_DONE" });
          return;
        }
        if (status.status === "failed") {
          setLibraryRevision(value => value + 1);
          dispatch({
            type: "GENERATION_ERROR",
            error: status.error ?? "Generation failed.",
          });
          return;
        }
        const stage = status.stage ?? "generating";
        const labels = { queued: "Queued in ComfyUI", generating: "Generating", upscaling: "Upscaling", saving: "Saving output", completed: "Completed", failed: "Failed" };
        dispatch({ type: "SET_NOTICE", notice: `${labels[stage]} · ${status.elapsedSeconds ?? Math.round(attempts * 2.5)}s elapsed${status.persistenceWarning ? ` · ${status.persistenceWarning} Your GPU job is still being tracked; do not submit it again.` : ""}` });
      } catch {
        if (!mountedRef.current) return;
        dispatch({
          type: "GENERATION_ERROR",
          error: "Could not poll generation status.",
        });
        return;
      }
    }
    if (mountedRef.current && !signal.aborted) {
      dispatch({
        type: "GENERATION_ERROR",
        error: "Generation timeout reached while polling.",
      });
    }
  }

  async function handleGenerate() {
    if (!activeModel || modelsLoading || !catalog?.connected) return;
    if (selectedReferenceIds.length > MAX_REFERENCES) {
      setAssetError(`Max ${MAX_REFERENCES} references.`);
      return;
    }
    if (selectedAssets.length !== selectedReferenceIds.length) {
      setAssetError("Some references unavailable.");
      return;
    }
    if (requiresReference && selectedAssets.length !== 1) {
      setAssetError("Select one reference image below."); setShowReferences(true); return;
    }
    if (!requiresReference && selectedAssets.length > 0) {
      setAssetError("Choose a reference-image workflow to use these images."); return;
    }
    if (!requiresReference && selectedAssets.length > 0 && selectedPrimaryCount !== 1) {
      setAssetError("Select exactly one primary reference.");
      return;
    }
    setAssetError("");
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    dispatch({ type: "START_GENERATE", notice: "" });
    try {
      if (seed.trim() && (!Number.isSafeInteger(Number(seed)) || Number(seed) < 0)) throw new Error("Seed must be a non-negative whole number, or leave it empty for a random seed.");
      const started = await startGeneration({
        workflowId: state.workflowId,
        mode: state.mode,
        prompt: state.promptText,
        model: activeModel.filename,
        aspectRatio: state.ratio,
        quality: state.quality,
        batchSize: state.mode === "image" && !requiresReference ? Number(state.batch) : 1,
        seed: seed.trim() ? Number(seed) : undefined,
        denoise: requiresReference ? Number(referenceStrength) : undefined,
        durationSeconds:
          state.mode === "video" ? state.videoDuration : undefined,
        fps: state.mode === "video" ? state.videoFps : undefined,
        projectId: selectedProjectId ?? undefined,
        referenceAssetIds: selectedReferenceIds,
      });
      if (controller.signal.aborted || !mountedRef.current) return;
      if (started.backend === "simulated") {
        const notice = started.fallbackReason
          ? `Simulated (fallback: ${started.fallbackReason})`
          : "Simulated backend";
        dispatch({ type: "SET_NOTICE", notice });
      }
      await pollGeneration(started.jobId, controller.signal);
    } catch (error) {
      if (!mountedRef.current) return;
      dispatch({
        type: "GENERATION_ERROR",
        error:
          error instanceof Error && error.message
            ? error.message
            : "Could not start generation.",
      });
      setLibraryRevision(value => value + 1);
    }
  }

  function handleReuse(run: SavedRender) {
    if (!run.settings) return;
    const model = catalog?.models.find(item => item.filename === run.settings!.model);
    dispatch({ type: "REUSE", run, modelId: model?.id ?? `missing:${run.settings.model}` });
    setSeed(String(run.settings.seed ?? ""));
    setReferenceStrength(String(run.settings.denoise ?? 0.45));
    setSelectedProjectId(run.projectId ?? null);
    setSelectedReferenceIds(run.settings.operation === "reference" ? run.settings.referenceAssetIds ?? [] : []);
    if (run.settings.operation === "reference") setShowReferences(true);
  }
  async function handleUpscale(run: SavedRender, index: number, denoise: number, prompt: string) {
    abortRef.current?.abort();
    const controller = new AbortController(); abortRef.current = controller;
    dispatch({ type: "START_GENERATE", notice: "Preparing upscale…" });
    try {
      const started = await upscaleRender(run.id, { outputIndex: index, denoise, prompt: prompt.trim() || undefined, seed: run.settings?.seed });
      if (!mountedRef.current || controller.signal.aborted) return;
      await pollGeneration(started.jobId, controller.signal);
    } catch (error) {
      if (!mountedRef.current) return;
      dispatch({ type: "GENERATION_ERROR", error: error instanceof Error ? error.message : "Could not upscale image." });
      setLibraryRevision(value => value + 1);
    }
  }

  const canGenerate =
    !state.running &&
    !modelsLoading &&
    !!catalog?.connected &&
    !!activeWorkflow?.available &&
    !!activeModel &&
    state.promptText.trim().length > 0;

  return (
    <div className="studio-workbench grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
      <PreviewPanel
        preview={state.preview}
        running={state.running}
        onClear={() => dispatch({ type: "PREVIEW_CLEAR" })}
      />
      <section
        className="studio-composer rounded-2xl border bg-card p-5 sm:p-7"
        aria-label="Generation controls"
      >
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <ToggleGroup
            type="single"
            value={state.mode}
            onValueChange={(value) => {
              if (value) handleMode(value as "image" | "video");
            }}
            variant="outline"
            disabled={state.running}
            aria-label="Generation mode"
          >
            <ToggleGroupItem value="image">Image</ToggleGroupItem>
            <ToggleGroupItem value="video">Video</ToggleGroupItem>
          </ToggleGroup>
          <div className="flex items-center gap-2">
            <Badge variant="outline">
              {modelsLoading
                ? "Checking ComfyUI"
                : catalog?.connected
                  ? "ComfyUI connected"
                  : catalog?.source === "mock"
                    ? "Mock mode"
                    : "ComfyUI unavailable"}
            </Badge>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => void refreshModels()}
              disabled={modelsLoading || state.running}
              aria-label="Refresh installed models"
            >
              <RefreshCw className={modelsLoading ? "animate-spin" : ""} />
            </Button>
          </div>
        </div>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="generation-prompt">
              Describe your image{state.mode === "video" ? " or video" : ""}
            </FieldLabel>
            <Textarea
              id="generation-prompt"
              value={state.promptText}
              onChange={(e) =>
                dispatch({ type: "SET_PROMPT", text: e.target.value })
              }
              placeholder="Describe the subject, setting, lighting, and style…"
              className="min-h-32 resize-y"
              disabled={state.running}
            />
          </Field>
          {promptPresets.length > 0 && (
            <div className="flex flex-wrap gap-2" aria-label="Prompt presets">
              {promptPresets.slice(0, 3).map((preset) => (
                <Button
                  key={preset.id ?? preset.title}
                  variant="outline"
                  size="sm"
                  disabled={state.running}
                  onClick={() => applyPreset(preset)}
                >
                  {preset.title}
                </Button>
              ))}
            </div>
          )}
          <Field>
            <Select
              label="Workflow"
              value={activeWorkflow?.id ?? ""}
              onChange={(workflowId) =>
                dispatch({ type: "SET_WORKFLOW", workflowId })
              }
              disabled={state.running || modelsLoading || !workflows.length}
              placeholder="Discovering workflows…"
              options={workflows.map((workflow) => ({
                value: workflow.id,
                label:
                  workflow.label +
                  (workflow.available ? "" : " — setup required"),
              }))}
            />
          </Field>
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <div className="min-w-0 sm:col-span-2">
              <Select
                label="Model"
                value={activeModel?.id ?? ""}
                onChange={(model) => dispatch({ type: "SET_MODEL", model })}
                disabled={state.running || modelsLoading || !models.length}
                placeholder={
                  modelsLoading
                    ? "Discovering models…"
                    : "No compatible model installed"
                }
                options={[
                  ...models.map((model) => ({
                    value: model.id,
                    label: model.filename,
                  })),
                  ...unavailableModels.map((model) => ({
                    value: model.id,
                    label: `${model.filename} — needs matching workflow`,
                    disabled: true,
                  })),
                ]}
              />
            </div>
            <Select
              label="Aspect ratio"
              value={state.ratio}
              onChange={(ratio) => dispatch({ type: "SET_RATIO", ratio })}
              options={ratios.map((value) => ({ value, label: value }))}
              disabled={state.running}
            />
            <Select
              label={
                state.workflowId.startsWith("z-image") ? "Sampling" : "Quality"
              }
              value={
                state.workflowId.startsWith("z-image") ? "turbo" : state.quality
              }
              onChange={(quality) =>
                dispatch({
                  type: "SET_QUALITY",
                  quality: quality as StudioState["quality"],
                })
              }
              options={
                state.workflowId.startsWith("z-image")
                  ? [{ value: "turbo", label: "8-step Turbo" }]
                  : qualityOptions.map((value) => ({ value, label: value }))
              }
              disabled={state.running || state.workflowId.startsWith("z-image")}
            />
            {state.mode === "image" ? (
              <Select
                label="Images"
                value={requiresReference ? "1" : state.batch}
                onChange={(batch) => dispatch({ type: "SET_BATCH", batch })}
                options={(requiresReference ? ["1"] : batchOptions).map((value) => ({
                  value,
                  label: `${value} image${value === "1" ? "" : "s"}`,
                }))}
                disabled={state.running || requiresReference}
              />
            ) : (
              <>
                <Select
                  label="Duration"
                  value={String(state.videoDuration)}
                  onChange={(value) =>
                    dispatch({
                      type: "SET_VIDEO_DURATION",
                      duration: Number(value) as StudioState["videoDuration"],
                    })
                  }
                  options={videoDurationOptions.map((value) => ({
                    value: String(value),
                    label: `${value} seconds`,
                  }))}
                  disabled={state.running}
                />
                <Select
                  label="Frame rate"
                  value={String(state.videoFps)}
                  onChange={(value) =>
                    dispatch({
                      type: "SET_VIDEO_FPS",
                      fps: Number(value) as StudioState["videoFps"],
                    })
                  }
                  options={videoFpsOptions.map((value) => ({
                    value: String(value),
                    label: `${value} fps`,
                  }))}
                  disabled={state.running}
                />
              </>
            )}
          </div>
          <Field>
            <FieldLabel htmlFor="generation-seed">Seed (optional)</FieldLabel>
            <input id="generation-seed" type="text" inputMode="numeric" value={seed} onChange={event => setSeed(event.target.value)} disabled={state.running} placeholder="Random for each generation" className="h-9 w-full rounded-md border bg-transparent px-3 text-sm" />
            <p className="text-xs text-muted-foreground">Saved with every output. Reuse it to compare settings.</p>
          </Field>
          {requiresReference && <Field>
            <FieldLabel htmlFor="reference-strength">Reference change strength: {referenceStrength}</FieldLabel>
            <input id="reference-strength" type="range" min="0.05" max="0.85" step="0.05" value={referenceStrength} onChange={event => setReferenceStrength(event.target.value)} disabled={state.running} />
            <p className="text-sm text-muted-foreground">Choose one image in References below. Lower strength preserves more of its composition; higher strength changes more. This workflow creates one image and does not guarantee exact identity or logos.</p>
          </Field>}
        </FieldGroup>
        {!modelsLoading &&
          (!catalog?.connected || !models.length || modelsError) && (
            <Alert className="mt-5">
              <AlertTitle>
                {catalog?.source === "mock"
                  ? "Real generation is switched off"
                  : !catalog?.connected
                    ? "Could not detect installed models"
                    : "No compatible model for this workflow"}
              </AlertTitle>
              <AlertDescription>
                {modelsError ||
                  (catalog?.source === "mock"
                    ? "Set COMFYUI_MODE=http on the API and restart it, then refresh models."
                    : !catalog?.connected
                      ? "Check that ComfyUI is running and COMFYUI_URL points to it, then refresh."
                      : (activeWorkflow?.reason ??
                        "Choose a workflow and install its required model files, encoders, and VAE."))}
              </AlertDescription>
            </Alert>
          )}
        {!modelsLoading &&
          state.selectedModel &&
          !activeModel &&
          models.length > 0 && (
            <Alert className="mt-4">
              <AlertTitle>Choose an available model</AlertTitle>
              <AlertDescription>
                The previously selected model is no longer available. Choose a
                model before generating.
              </AlertDescription>
            </Alert>
          )}
        {state.workflowId.startsWith("z-image") && (
          <p className="mt-4 text-sm text-muted-foreground">
            This distilled workflow uses 8 steps, CFG 1, and its own sampler
            settings.
          </p>
        )}
        {unavailableModels.length > 0 && (
          <p className="mt-4 text-sm text-muted-foreground">
            {unavailableModels.length} other installed model
            {unavailableModels.length > 1 ? "s need" : " needs"} a matching
            workflow for this mode.
          </p>
        )}
        <div className="mt-6 flex flex-col gap-4 border-t pt-5 sm:flex-row sm:items-center sm:justify-between xl:flex-col xl:items-stretch">
          <p className="min-w-0 text-sm text-muted-foreground">
            {state.running
              ? state.runtimeNotice || "Submitting to ComfyUI…"
              : "Start with one image. Refine your prompt, then explore."}
          </p>
          <Button
            onClick={handleGenerate}
            disabled={!canGenerate}
            size="lg"
            className="shrink-0"
          >
            {state.running ? (
              <LoaderCircle className="animate-spin" />
            ) : (
              <Sparkles />
            )}
            {state.running ? "Generating…" : `Generate ${state.mode}`}
          </Button>
        </div>
        {(state.submitError || (!state.running && state.runtimeNotice)) && (
          <Alert
            className="mt-4"
            variant={state.submitError ? "destructive" : "default"}
          >
            <AlertDescription>
              {state.submitError || state.runtimeNotice}
            </AlertDescription>
          </Alert>
        )}
      </section>

      {/* ─── Reference library (collapsible) ─── */}
      <div className="xl:col-span-2">
        <div className="rounded-2xl border bg-card p-5 sm:p-6">
          <button
            type="button"
            onClick={() => setShowReferences((prev) => !prev)}
            className="flex w-full items-center justify-between"
          >
            <p className="text-sm font-medium text-foreground">References</p>
            <span className="text-xs text-muted-foreground">
              {selectedReferenceIds.length}/{MAX_REFERENCES} ·{" "}
              {showReferences ? "hide" : "show"}
            </span>
          </button>

          {showReferences && (
            <div className="mt-3 space-y-3">
              <div className="flex items-center gap-2">
                {projectOptions.length > 0 && (
                  <Select
                    value={selectedProjectId ?? "__global__"}
                    onChange={handleProjectScopeChange}
                    options={[
                      { value: "__global__", label: "Global" },
                      ...projectOptions.map((p) => ({
                        value: p.id,
                        label: p.name,
                      })),
                    ]}
                  />
                )}
                <label className="ml-auto cursor-pointer rounded-full bg-[var(--primary)] px-3 py-1 text-[11px] font-medium text-white shadow-sm transition hover:opacity-90">
                  {uploading ? "..." : "Upload"}
                  <input
                    type="file"
                    accept="image/*"
                    disabled={uploading}
                    onChange={handleUploadFile}
                    className="hidden"
                  />
                </label>
              </div>

              {assets.length === 0 ? (
                <p className="py-4 text-center text-[11px] text-[var(--foreground)]/35">
                  No references yet.
                </p>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {assets.map((asset) => {
                    const selected = selectedReferenceIds.includes(asset.id);
                    return (
                      <div key={asset.id} className="group relative">
                        <button
                          type="button"
                          onClick={() => handleToggleAsset(asset)}
                          className={`block aspect-square w-full overflow-hidden rounded-[12px] border transition ${
                            selected
                              ? "border-[var(--accent-warm)] ring-2 ring-[var(--accent-warm)]/30"
                              : "border-[var(--line)] hover:border-[var(--foreground)]/20"
                          }`}
                        >
                          <img
                            src={`${API_BASE_URL}${asset.previewUrl}`}
                            alt={asset.filename}
                            className="h-full w-full object-cover"
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveAsset(asset.id)}
                          className="absolute right-1 top-1 hidden h-5 w-5 items-center justify-center rounded-full bg-black/50 text-[11px] text-white group-hover:flex"
                          title="Delete"
                        >
                          ×
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
              {assetError && (
                <p className="text-[11px] text-[var(--danger)]">{assetError}</p>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="xl:col-span-2"><RenderLibrary revision={libraryRevision} busy={state.running} onReuse={handleReuse} onUpscale={handleUpscale} onDeleted={() => dispatch({ type: "PREVIEW_CLEAR" })} onPreview={run => dispatch({ type: "PREVIEW_SET", jobId: run.id, outputs: run.outputs })} /></div>
    </div>
  );
}

/* ─── Sub-components ─────────────────────────────── */

function PreviewPanel({
  preview,
  running,
  onClear,
}: {
  preview: PreviewState;
  running: boolean;
  onClear: () => void;
}) {
  return (
    <div className="overflow-hidden rounded-2xl border bg-card p-4 sm:p-6">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-medium text-foreground">Preview</p>
        {preview && (
          <button
            onClick={onClear}
            className="text-[11px] text-[var(--foreground)]/35 transition hover:text-[var(--foreground)]/60"
          >
            clear
          </button>
        )}
      </div>

      <AnimatePresence mode="wait">
        {preview && preview.outputs.length > 0 ? (
          <motion.div
            key={preview.jobId}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
            className={`grid gap-3 ${
              preview.outputs.length > 1
                ? "grid-cols-2 md:grid-cols-3"
                : "grid-cols-1"
            }`}
          >
            {preview.outputs.map((output) => (
              <figure key={output.url} className="flex min-w-0 flex-col gap-3">
                <PreviewItem output={output} />
                <figcaption className="flex min-w-0 items-center justify-between gap-3">
                  <span className="truncate text-xs text-muted-foreground">
                    {output.filename}
                  </span>
                  <Button variant="outline" size="sm" asChild>
                    <a
                      href={`${API_BASE_URL}${output.url}`}
                      download={output.filename}
                    >
                      <Download />
                      Download
                    </a>
                  </Button>
                </figcaption>
              </figure>
            ))}
          </motion.div>
        ) : (
          <motion.div
            key="empty"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="flex w-full min-w-0 min-h-64 items-center justify-center rounded-xl bg-muted/50 sm:aspect-[16/9] xl:aspect-auto xl:min-h-[520px]"
          >
            {running ? (
              <div className="flex flex-col items-center gap-3">
                <motion.div
                  className="h-2 w-2 rounded-full bg-[var(--accent-warm)]"
                  animate={{ scale: [1, 1.6, 1], opacity: [1, 0.4, 1] }}
                  transition={{ repeat: Infinity, duration: 1.2 }}
                />
                <p className="text-sm text-muted-foreground">Generating…</p>
              </div>
            ) : (
              <p className="max-w-sm px-6 text-center text-sm leading-6 text-muted-foreground">
                Describe something worth creating. Your output will appear here.
              </p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function PreviewItem({ output }: { output: GenerationOutputRef }) {
  const src = `${API_BASE_URL}${output.url}`;
  if (output.kind === "video") {
    return (
      <video
        src={src}
        controls
        autoPlay
        loop
        playsInline
        className="w-full rounded-[20px] border border-[var(--line)] bg-black"
      />
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={output.filename}
      className="w-full rounded-[20px] border border-[var(--line)] object-contain"
    />
  );
}

function Select({
  value,
  onChange,
  options,
  title,
  label,
  disabled,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string; disabled?: boolean }>;
  title?: string;
  label?: string;
  disabled?: boolean;
  placeholder?: string;
}) {
  return (
    <Field className="min-w-0 gap-2">
      {label && <FieldLabel>{label}</FieldLabel>}
      <UISelect value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger
          className="w-full min-w-0"
          title={title}
          aria-label={label ?? title ?? "Project scope"}
        >
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent position="popper" className="max-w-[calc(100vw-2rem)]">
          <SelectGroup>
            {options.map((option) => (
              <SelectItem
                key={option.value}
                value={option.value}
                disabled={option.disabled}
              >
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </UISelect>
    </Field>
  );
}
