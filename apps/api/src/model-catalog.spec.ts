import { expect, it } from "vitest";
import { buildModelCatalog, readConfiguredWorkflows } from "./model-catalog.js";
import { zimageTestCatalog } from "./fixtures/zimage-test-catalog.js";
it("discovers workflow-specific models without environment defaults", async () => {
  const result = buildModelCatalog(
    { source: "live", objectInfo: zimageTestCatalog() },
    await readConfiguredWorkflows(),
  );
  expect(result.workflows.find((w) => w.id === "z-image-turbo")).toMatchObject({
    available: true,
  });
  expect(
    result.models.find((m) => m.filename === "z_image_turbo_bf16.safetensors")
      ?.workflowIds,
  ).toEqual(["z-image-turbo", "z-image-reference"]);
  expect(result.workflows.find(w => w.id === "z-image-reference")).toMatchObject({ available: true, requiresReference: true });
  expect(
    result.models.find((m) => m.filename === "Juggernaut-XI.safetensors")
      ?.workflowIds,
  ).toContain("sdxl");
});
it.each(["snapshot", "mock"] as const)(
  "never advertises %s fixtures as installed",
  async (source) => {
    const result = buildModelCatalog(
      { source, objectInfo: zimageTestCatalog() },
      await readConfiguredWorkflows(),
    );
    expect(result.models).toEqual([]);
    expect(result.workflows.every((w) => !w.available)).toBe(true);
  },
);
it("identifies a missing encoder and prevents selection", async () => {
  const objectInfo = zimageTestCatalog();
  objectInfo.CLIPLoader.input.required!.clip_name[0] = [];
  const result = buildModelCatalog(
    { source: "live", objectInfo },
    await readConfiguredWorkflows(),
  );
  expect(result.workflows.find((w) => w.id === "z-image-turbo")).toMatchObject({
    available: false,
    reason: expect.stringContaining("qwen_3_4b"),
  });
  expect(
    result.models.find((m) => m.filename === "z_image_turbo_bf16.safetensors")
      ?.workflowIds,
  ).toEqual([]);
});
it("rejects missing templates", () => {
  expect(
    buildModelCatalog(
      { source: "live", objectInfo: zimageTestCatalog() },
      {},
    ).workflows.every((w) => !w.available),
  ).toBe(true);
});
