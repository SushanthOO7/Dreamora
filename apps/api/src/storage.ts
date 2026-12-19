import { mkdir, statfs } from "node:fs/promises";
import path from "node:path";

export function dataRoot(): string {
  return path.basename(process.cwd()) === "api" ? path.resolve("data") : path.resolve("apps/api/data");
}
export function friendlyStorageError(error: unknown): string {
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === "ENOSPC" || code === "EDQUOT") return "Storage is full or your disk quota has been reached. Delete unwanted outputs or ask your server administrator for more space, then retry.";
  return error instanceof Error ? error.message : String(error);
}
export async function assertStorageAvailable(
  directory: string,
  inspect: (directory: string) => Promise<{ bavail: number; bsize: number }> = statfs,
): Promise<void> {
  const stat = await inspect(directory);
  if (stat.bavail * stat.bsize < 128 * 1024 * 1024)
    throw Object.assign(new Error("Less than 128 MiB of storage is available. Free space before generating."), { statusCode: 507 });
}
export async function checkGenerationStorage(): Promise<void> {
  await mkdir(dataRoot(), { recursive: true });
  await assertStorageAvailable(dataRoot());
  if (process.env.COMFY_OUTPUT_DIR) await assertStorageAvailable(process.env.COMFY_OUTPUT_DIR);
}
export async function storageStatus() {
  const roots = [{ label: "Application storage", directory: dataRoot() }];
  if (process.env.COMFY_OUTPUT_DIR) roots.push({ label: "ComfyUI outputs", directory: path.resolve(process.env.COMFY_OUTPUT_DIR) });
  return {
    locations: await Promise.all(roots.map(async root => {
      try {
        const stat = await statfs(root.directory);
        return { label: root.label, totalBytes: stat.blocks * stat.bsize, availableBytes: stat.bavail * stat.bsize, lowSpace: stat.bavail * stat.bsize < 1024 ** 3, error: null };
      } catch (error) { return { label: root.label, totalBytes: null, availableBytes: null, lowSpace: false, error: friendlyStorageError(error) }; }
    })),
    note: "Filesystem availability does not include personal quotas. Deleting outputs does not remove model weights.",
    deletesComfyOriginals: Boolean(process.env.COMFY_OUTPUT_DIR),
  };
}
