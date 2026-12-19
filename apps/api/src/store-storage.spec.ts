import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
vi.mock("node:fs/promises", async importActual => {
  const actual = await importActual<typeof import("node:fs/promises")>();
  return { ...actual, writeFile: vi.fn(actual.writeFile) };
});
let root = "";
afterEach(async () => { vi.restoreAllMocks(); vi.resetModules(); if (root) await rm(root, { recursive: true, force: true }); });
it("preserves the prior store and permits later writes after a full-disk failure", async () => {
  root = await mkdtemp(path.join(tmpdir(), "dreamora-store-failure-"));
  vi.spyOn(process, "cwd").mockReturnValue(root);
  const store = await import("./store.js");
  await store.initStore();
  const before = await readFile(path.join(root, "apps/api/data/store.json"), "utf8");
  const count = store.getStore().runs.length;
  vi.mocked(writeFile).mockRejectedValueOnce(Object.assign(new Error("disk full"), { code: "ENOSPC" }));
  const input = { title: "test", engine: "test", mode: "image" as const, status: "Queued", duration: "Pending", output: "Pending", tokensUsed: 0 };
  await expect(store.createRun(input)).rejects.toMatchObject({ code: "ENOSPC" });
  expect(await readFile(path.join(root, "apps/api/data/store.json"), "utf8")).toBe(before);
  expect(store.getStore().runs).toHaveLength(count);
  await expect(store.createRun(input)).resolves.toHaveProperty("id");
});
