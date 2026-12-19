import { test, expect } from "@playwright/test";
const checkpoint = {
  id: "CheckpointLoaderSimple:Juggernaut-XI.safetensors",
  filename: "Juggernaut-XI.safetensors",
  loader: "CheckpointLoaderSimple",
  modes: ["image"],
  reason: null,
  workflowIds: ["sdxl"],
};
const zimage = {
  id: "UNETLoader:z_image_turbo_bf16.safetensors",
  filename: "z_image_turbo_bf16.safetensors",
  loader: "UNETLoader",
  modes: ["image"],
  workflowIds: ["z-image-turbo"],
  reason: null,
};
const live = {
  connected: true,
  source: "live",
  warning: null,
  models: [checkpoint, zimage],
  workflows: [
    {
      id: "sdxl",
      label: "SDXL / Juggernaut",
      mode: "image",
      available: true,
      reason: null,
      modelIds: [checkpoint.id],
    },
    {
      id: "z-image-turbo",
      label: "Z-Image-Turbo",
      mode: "image",
      available: true,
      reason: null,
      modelIds: [zimage.id],
    },
  ],
};
test.beforeEach(async ({ page }) => {
  await page.route("**/api/renders", route => route.fulfill({ json: { renders: [] } }));
  await page.route("**/api/storage", route => route.fulfill({ json: { locations: [{ label: "Application storage", totalBytes: 100 * 1024 ** 3, availableBytes: 20 * 1024 ** 3, lowSpace: false, error: null }], note: "Filesystem space does not include personal quotas.", deletesComfyOriginals: false } }));
  await page.route("**/api/image-capabilities", route => route.fulfill({ json: { upscaleAvailable: true, reason: null } }));
  await page.route("**/api/models/installed", (route) =>
    route.fulfill({ json: live }),
  );
  await page.route("**/api/assets?**", (route) =>
    route.fulfill({ json: { assets: [] } }),
  );
});

const saved = {
  id: "saved-muffin", title: "Muffin", status: "Completed", createdAt: "2026-12-19T00:00:00Z", projectId: null, error: null,
  settings: { mode: "image", workflowId: "z-image-turbo", model: zimage.filename, prompt: "A chocolate muffin with cream", seed: 425285870428653, aspectRatio: "4:5", quality: "High", batchSize: 1, operation: "generate", referenceAssetIds: [] },
  outputs: [{ kind: "image", filename: "muffin.png", url: "/muffin-preview.svg", sizeBytes: 1000 }],
};
test("restores saved generation settings and starts an upscale from the source", async ({ page }) => {
  await page.route("**/api/renders", route => route.fulfill({ json: { renders: [saved] } }));
  await page.route("**/muffin-preview.svg", route => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><rect width="400" height="500" fill="#76503a"/></svg>' }));
  await page.route("**/api/renders/saved-muffin/upscale", async route => {
    expect(route.request().postDataJSON()).toMatchObject({ outputIndex: 0, denoise: 0.2, seed: saved.settings.seed });
    await route.fulfill({ json: { jobId: "upscale-job", runId: "upscale-run", status: "running", backend: "comfy" } });
  });
  await page.route("**/api/generation/upscale-job", route => route.fulfill({ json: { status: "completed", outputs: saved.outputs, savedRun: { ...saved, id: "upscale-run" } } }));
  await page.goto("/studio");
  await page.getByRole("button", { name: "Reuse settings", exact: true }).click();
  await expect(page.getByLabel("Seed (optional)")).toHaveValue(String(saved.settings.seed));
  await expect(page.getByLabel("Describe your image", { exact: true })).toHaveValue(saved.settings.prompt);
  await expect(page.getByRole("combobox", { name: "Workflow", exact: true })).toContainText("Z-Image-Turbo");
  await page.getByRole("button", { name: "Upscale", exact: true }).click();
  await expect(page.getByText("Completed. Your output and settings are saved below.")).toBeVisible();
});

test("explains missing upscale dependencies and confirms output deletion", async ({ page }) => {
  await page.route("**/api/renders", route => route.fulfill({ json: { renders: [saved] } }));
  await page.route("**/api/image-capabilities", route => route.fulfill({ json: { upscaleAvailable: false, reason: "Missing model_name: RealESRGAN_x4plus.safetensors. Install it and refresh models." } }));
  await page.route("**/api/renders/saved-muffin", route => route.fulfill({ json: { deleted: true } }));
  await page.goto("/studio");
  await expect(page.getByRole("button", { name: "Upscale", exact: true })).toBeDisabled();
  await expect(page.getByText(/Upscale setup: Missing model_name/)).toBeVisible();
  page.once("dialog", async dialog => { expect(dialog.message()).toContain("ComfyUI originals remain"); await dialog.accept(); });
  const deleted = page.waitForRequest(request => request.method() === "DELETE");
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  expect((await deleted).url()).toContain("/api/renders/saved-muffin");
});

test("reference workflow submits one selected image and its change strength", async ({ page }) => {
  const referenceWorkflow = { id: "z-image-reference", label: "Z-Image-Turbo · reference image", mode: "image", available: true, reason: null, modelIds: [zimage.id], requiresReference: true };
  await page.route("**/api/models/installed", route => route.fulfill({ json: { ...live, workflows: [...live.workflows, referenceWorkflow] } }));
  await page.route("**/api/assets?**", route => route.fulfill({ json: { assets: [{ id: "reference-1", filename: "reference.png", role: "secondary", previewUrl: "/reference.png" }] } }));
  await page.route("**/api/generation/start", async route => {
    expect(route.request().postDataJSON()).toMatchObject({ workflowId: "z-image-reference", referenceAssetIds: ["reference-1"], denoise: 0.45, batchSize: 1 });
    await route.fulfill({ status: 507, json: { error: "Storage is full. Free space and retry." } });
  });
  await page.goto("/studio");
  await page.getByRole("combobox", { name: "Workflow", exact: true }).click();
  await page.getByRole("option", { name: "Z-Image-Turbo · reference image", exact: true }).click();
  await expect(page.getByLabel("Reference change strength: 0.45")).toBeVisible();
  await page.getByRole("button", { name: /References/ }).click();
  await page.getByRole("button").filter({ has: page.getByAltText("reference.png") }).click();
  await page.getByRole("button", { name: "Generate image", exact: true }).click();
  await expect(page.getByText(/Storage is full. Free space and retry/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Generate image", exact: true })).toBeEnabled();
});
test("uses detected names, disables unsupported models, and previews completed output", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/generation/start", async (route) => {
    expect(route.request().postDataJSON().model).toBe(checkpoint.filename);
    await route.fulfill({
      json: {
        jobId: "test-job",
        backend: "comfy",
        runId: "test-run",
        status: "running",
      },
    });
  });
  await page.route("**/api/generation/test-job", (route) =>
    route.fulfill({
      json: {
        status: "completed",
        outputs: [
          { kind: "image", filename: "test.png", url: "/test-output.svg" },
        ],
      },
    }),
  );
  await page.route("**/test-output.svg", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#bd9675"/></svg>',
    }),
  );
  await page.goto("/studio");
  await expect(
    page.getByRole("combobox", { name: "Model", exact: true }),
  ).toContainText(checkpoint.filename);
  await page.getByRole("combobox", { name: "Model", exact: true }).click();
  await expect(page.getByRole("option", { name: /z_image/ })).toHaveAttribute(
    "data-disabled",
    "",
  );
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: "Generate image", exact: true })
    .click();
  await expect(page.getByRole("img", { name: "test.png" })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Download", exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
test("removed selected model requires a new selection after refresh", async ({
  page,
}) => {
  await page.goto("/studio");
  await expect(
    page.getByRole("combobox", { name: "Model", exact: true }),
  ).toContainText(checkpoint.filename);
  await page.unroute("**/api/models/installed");
  await page.route("**/api/models/installed", (route) =>
    route.fulfill({
      json: {
        ...live,
        models: [{ ...checkpoint, id: "new", filename: "another.safetensors" }],
        workflows: [{ ...live.workflows[0], modelIds: ["new"] }],
      },
    }),
  );
  await page.getByRole("button", { name: "Refresh installed models" }).click();
  await expect(
    page.getByText("Choose an available model", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Generate image", exact: true }),
  ).toBeDisabled();
});
test("mobile layout has no horizontal overflow and labels remain usable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/studio");
  await expect(
    page.getByRole("combobox", { name: "Model", exact: true }),
  ).toContainText(checkpoint.filename);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "/tmp/dreamora-studio-mobile.png",
    fullPage: true,
  });
});
test("offline and mock states do not enable generation", async ({ page }) => {
  for (const source of ["snapshot", "mock"]) {
    await page.unroute("**/api/models/installed");
    await page.route("**/api/models/installed", (route) =>
      route.fulfill({
        json: {
          connected: false,
          source,
          models: [],
          workflows: live.workflows.map((workflow) => ({
            ...workflow,
            available: false,
            modelIds: [],
          })),
          warning: null,
        },
      }),
    );
    await page.goto("/studio");
    await expect(
      page.getByRole("button", { name: "Generate image", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByText(
        source === "mock"
          ? "Real generation is switched off"
          : "Could not detect installed models",
        { exact: true },
      ),
    ).toBeVisible();
  }
});
test("models page lists live models and their workflow requirements", async ({
  page,
}) => {
  await page.goto("/models");
  await expect(
    page.getByText(checkpoint.filename, { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(zimage.filename, { exact: true })).toBeVisible();
});
test("desktop layout", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto("/studio");
  await expect(
    page.getByRole("combobox", { name: "Model", exact: true }),
  ).toContainText(checkpoint.filename);
  await page.screenshot({
    path: "/tmp/dreamora-studio-desktop.png",
    fullPage: true,
  });
});
test("long model filenames stay within the mobile viewport and can be selected with keyboard", async ({
  page,
}) => {
  const filename = `portraits/${"detailed-".repeat(15)}model.safetensors`;
  await page.unroute("**/api/models/installed");
  await page.route("**/api/models/installed", (route) =>
    route.fulfill({
      json: {
        ...live,
        models: [{ ...checkpoint, id: filename, filename }],
        workflows: [{ ...live.workflows[0], modelIds: [filename] }],
      },
    }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/studio");
  const select = page.getByRole("combobox", { name: "Model", exact: true });
  await expect(select).toContainText(filename);
  await select.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("option", { name: filename, exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.keyboard.press("Escape");
});
test("empty inventory explains how to recover", async ({ page }) => {
  await page.unroute("**/api/models/installed");
  await page.route("**/api/models/installed", (route) =>
    route.fulfill({ json: { ...live, models: [] } }),
  );
  await page.goto("/studio");
  await expect(
    page.getByText("No compatible model for this workflow", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Generate image", exact: true }),
  ).toBeDisabled();
});
test("API failure clears inventory and offers refresh", async ({ page }) => {
  await page.unroute("**/api/models/installed");
  await page.route("**/api/models/installed", (route) =>
    route.fulfill({ status: 503, json: { error: "Unavailable" } }),
  );
  await page.goto("/studio");
  await expect(
    page.getByText(/Could not discover models \(503\)/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Generate image", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Refresh installed models" }),
  ).toBeEnabled();
});

test("switches workflow, filters models, and submits Z-Image explicitly", async ({
  page,
}) => {
  await page.route("**/api/generation/start", async (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      workflowId: "z-image-turbo",
      model: zimage.filename,
    });
    await route.fulfill({ json: { jobId: "z-job", backend: "comfy" } });
  });
  await page.route("**/api/generation/z-job", (route) =>
    route.fulfill({ json: { status: "completed", outputs: [] } }),
  );
  await page.goto("/studio");
  await expect(
    page.getByRole("combobox", { name: "Model", exact: true }),
  ).toContainText(checkpoint.filename);
  await page.getByRole("combobox", { name: "Workflow", exact: true }).click();
  await page
    .getByRole("option", { name: "Z-Image-Turbo", exact: true })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Model", exact: true }),
  ).toContainText(zimage.filename);
  await expect(
    page.getByRole("combobox", { name: "Sampling", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("combobox", { name: "Sampling", exact: true }),
  ).toContainText("8-step Turbo");
  await page
    .getByRole("button", { name: "Generate image", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Generate image", exact: true }),
  ).toBeEnabled();
  await page.getByRole("combobox", { name: "Workflow", exact: true }).click();
  await page
    .getByRole("option", { name: "SDXL / Juggernaut", exact: true })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Model", exact: true }),
  ).toContainText(checkpoint.filename);
});
test("a workflow missing its encoder explains setup and prevents rendering", async ({
  page,
}) => {
  await page.unroute("**/api/models/installed");
  await page.route("**/api/models/installed", (route) =>
    route.fulfill({
      json: {
        ...live,
        workflows: [
          live.workflows[0],
          {
            ...live.workflows[1],
            available: false,
            modelIds: [],
            reason: "Missing or unsupported clip_name: qwen_3_4b.safetensors.",
          },
        ],
      },
    }),
  );
  await page.goto("/studio");
  await page.getByRole("combobox", { name: "Workflow", exact: true }).click();
  await page.getByRole("option", { name: /Z-Image-Turbo/ }).click();
  await expect(
    page.getByText("Missing or unsupported clip_name: qwen_3_4b.safetensors.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Generate image", exact: true }),
  ).toBeDisabled();
});
