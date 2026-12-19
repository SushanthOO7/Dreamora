import * as React from "react";
import { beforeEach, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({ effects: [] as Array<() => void | (() => void)>, state: null as any, tasks: [] as Promise<unknown>[], refresh: vi.fn(), stateIndex: 0, showReferences: false }));
vi.mock("react", async importOriginal => {
  const actual = await importOriginal<typeof React>();
  return { ...actual,
    useMemo: (fn: () => unknown) => fn(),
    useCallback: (fn: unknown) => fn,
    useRef: (value: unknown) => ({ current: value }),
    useEffect: (fn: () => void | (() => void)) => { harness.effects.push(fn); },
    useState: (value: unknown) => [harness.stateIndex++ === 5 && harness.showReferences ? true : value, vi.fn()],
    useReducer: (reducer: any, initial: any) => {
      harness.state = initial;
      return [initial, (action: any) => { harness.state = reducer(harness.state, action); }];
    },
    useTransition: () => [false, (fn: () => Promise<unknown>) => { harness.tasks.push(fn()); }]
  };
});
vi.mock("../apps/web/lib/use-model-catalog", () => ({ useModelCatalog: () => ({catalog:{connected:true,source:"live",workflows:[{id:"sdxl",label:"SDXL / Juggernaut",mode:"image",available:true,modelIds:["local"]},{id:"wan22",label:"Wan 2.2 5B",mode:"video",available:true,modelIds:["video"]}],models:[{id:"local",filename:"local.safetensors",modes:["image"]},{id:"video",filename:"video.safetensors",modes:["video"]}]},loading:false,error:"",refresh:vi.fn()}) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: harness.refresh }) }));
vi.mock("framer-motion", () => ({ motion: new Proxy({}, { get: () => "div" }), AnimatePresence: "div" }));
vi.mock("../apps/web/lib/client-api", () => ({
  deriveModelsFromProviders: () => ({ imageModels: ["local"], videoModels: ["video"] }),
  startGeneration: vi.fn(async () => ({ jobId: "job", backend: "comfy" })),
  getGenerationStatus: vi.fn(async () => ({ status: "completed", outputs: [{ url: "/image.png", kind: "image", filename: "image.png" }] })),
  listAssets: vi.fn(async () => []), deleteAsset: vi.fn(), uploadAsset: vi.fn(),
  createProject: vi.fn(async () => ({})), createPrompt: vi.fn(async () => ({})), createProvider: vi.fn(async () => ({})),
  deleteProject: vi.fn(), updateProviderCredentials: vi.fn()
}));
import { uploadAsset } from "../apps/web/lib/client-api";
import { StudioWorkbench } from "../apps/web/components/studio-workbench";
import { CreateProjectForm, CreatePromptForm, ProviderActions } from "../apps/web/components/stage3-actions";

function find(node: any, predicate: (node: any) => boolean): any {
  if (!node || typeof node !== "object") return;
  if (predicate(node)) return node;
  for (const child of React.Children.toArray(node.props?.children)) {
    const result = find(child, predicate);
    if (result) return result;
  }
}
beforeEach(() => {
  vi.clearAllMocks(); harness.effects = []; harness.tasks = []; harness.stateIndex = 0; harness.showReferences = false;
  vi.stubGlobal("React", React);
});
it("polls and completes after Strict Mode effect cleanup and setup", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", { setTimeout });
  try {
    const tree = StudioWorkbench({ providers: [], projects: [], promptPresets: [] });
    const cleanup = harness.effects[0]();
    if (typeof cleanup === "function") cleanup();
    harness.effects[0]();
    const button = find(tree, n => n.props.onClick?.name === "handleGenerate");
    const task = button.props.onClick();
    await vi.advanceTimersByTimeAsync(2500);
    await task;
    expect(harness.state.running).toBe(false);
    expect(harness.state.preview?.jobId).toBe("job");
  } finally { vi.useRealTimers(); vi.unstubAllGlobals(); }
});
it("preserves the selected prompt preset text", () => {
  const preset = { id: "preset", title: "My preset", summary: "A specific scene", type: "Still image", engine: "local", tags: [] };
  const tree = StudioWorkbench({ providers: [], projects: [], promptPresets: [preset] });
  find(tree, n => n.props.children === preset.title).props.onClick();
  expect(harness.state.promptText).toBe(preset.summary);
});
for (const [name, component] of [["project", CreateProjectForm], ["prompt", CreatePromptForm], ["provider", () => ProviderActions({ providers: [] })]] as const) {
  it(`resets the ${name} form after the submit event has expired`, async () => {
    const form = { reset: vi.fn() };
    vi.stubGlobal("FormData", class { get() { return "test"; } });
    try {
      const tree = component();
      const event = { preventDefault: vi.fn(), currentTarget: form as any };
      find(tree, n => n.type === "form").props.onSubmit(event);
      event.currentTarget = null;
      await Promise.all(harness.tasks);
      expect(form.reset).toHaveBeenCalledOnce();
      expect(harness.refresh).toHaveBeenCalledOnce();
    } finally { vi.unstubAllGlobals(); }
  });
}

it("uploads the first reference as primary so it can be selected for generation", async () => {
  harness.showReferences = true;
  const tree = StudioWorkbench({ providers: [], projects: [], promptPresets: [] });
  const input = find(tree, n => n.type === "input" && n.props.type === "file");
  await input.props.onChange({ target: { files: [new Blob(["image"], { type: "image/png" })], value: "file.png" } });
  const body = vi.mocked(uploadAsset).mock.calls[0][0];
  expect(body.get("role")).toBe("primary");
  expect(body.get("weight")).toBe("1");
});
