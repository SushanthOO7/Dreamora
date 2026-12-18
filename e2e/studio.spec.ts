import { test, expect } from "@playwright/test";
const checkpoint = {
  id: "CheckpointLoaderSimple:Juggernaut-XI.safetensors",
  filename: "Juggernaut-XI.safetensors",
  loader: "CheckpointLoaderSimple",
  modes: ["image"],
  reason: null,
};
const zimage = {
  id: "UNETLoader:z_image_turbo_bf16.safetensors",
  filename: "z_image_turbo_bf16.safetensors",
  loader: "UNETLoader",
  modes: [],
  reason: "Needs a matching workflow and model configuration.",
};
const live = {
  connected: true,
  source: "live",
  warning: null,
  models: [checkpoint, zimage],
};
test.beforeEach(async ({ page }) => {
  await page.route("**/api/models/installed", (route) =>
    route.fulfill({ json: live }),
  );
  await page.route("**/api/assets?**", (route) =>
    route.fulfill({ json: { assets: [] } }),
  );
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
        json: { connected: false, source, models: [], warning: null },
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
  await expect(
    page.getByText("Workflow required", { exact: true }),
  ).toBeVisible();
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
      json: { ...live, models: [{ ...checkpoint, id: filename, filename }] },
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
