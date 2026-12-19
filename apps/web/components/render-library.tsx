"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, RefreshCw, Trash2, WandSparkles } from "lucide-react";
import { deleteRender, getImageCapabilities, getSavedRenders, getStorageStatus, type SavedRender, type StorageStatus } from "../lib/client-api";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import { Alert, AlertDescription } from "./ui/alert";
import { Field, FieldLabel } from "./ui/field";
import { Textarea } from "./ui/textarea";

const API = process.env.NEXT_PUBLIC_API_URL ?? "";
const gib = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GiB`;

export function RenderLibrary({ revision, busy, onReuse, onPreview, onUpscale, onDeleted }: {
  revision: number; busy: boolean;
  onReuse: (run: SavedRender) => void;
  onPreview: (run: SavedRender) => void;
  onUpscale: (run: SavedRender, index: number, denoise: number, prompt: string) => Promise<void>;
  onDeleted: () => void;
}) {
  const [renders, setRenders] = useState<SavedRender[]>([]);
  const [storage, setStorage] = useState<StorageStatus | null>(null);
  const [capability, setCapability] = useState<{ upscaleAvailable: boolean; reason: string | null } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [denoise, setDenoise] = useState("0.20");
  const [refinePrompt, setRefinePrompt] = useState("");
  const [notice, setNotice] = useState("");
  const refresh = useCallback(async () => {
    setLoading(true);
    const results = await Promise.allSettled([getSavedRenders(), getStorageStatus(), getImageCapabilities()]);
    if (results[0].status === "fulfilled") { setRenders(results[0].value.renders); setError(""); }
    else setError("Could not load saved images. Check the API and refresh.");
    if (results[1].status === "fulfilled") setStorage(results[1].value);
    if (results[2].status === "fulfilled") setCapability(results[2].value);
    else setCapability({ upscaleAvailable: false, reason: "Could not check upscale requirements. Refresh to retry." });
    setLoading(false);
  }, []);
  useEffect(() => { void refresh(); }, [refresh, revision]);
  async function remove(run: SavedRender) {
    if (!window.confirm(storage?.deletesComfyOriginals ? "Delete this run and its output files from Dreamora and the configured ComfyUI output folder?" : "Delete this run and its Dreamora copies? ComfyUI originals remain on the server.")) return;
    setDeleting(run.id); setError("");
    try { await deleteRender(run.id); onDeleted(); await refresh(); }
    catch (error) { setError(error instanceof Error ? error.message : "Could not delete output."); }
    finally { setDeleting(null); }
  }
  return <section className="flex min-w-0 flex-col gap-5 rounded-2xl border bg-card p-5 sm:p-6" aria-label="Saved generations">
    <div className="flex items-center justify-between gap-3">
      <div><h2 className="text-lg font-semibold">Saved generations</h2><p className="text-sm text-muted-foreground">Keep originals, reuse settings, and enhance selected images.</p></div>
      <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={loading} aria-label="Refresh saved generations"><RefreshCw />Refresh</Button>
    </div>
    {storage && <div className="flex flex-col gap-2 text-sm text-muted-foreground">
      {storage.locations.map(location => <p key={location.label}>{location.label}: {location.availableBytes === null ? location.error : `${gib(location.availableBytes)} available of ${gib(location.totalBytes ?? 0)}`}{location.lowSpace && <Badge variant="destructive" className="ml-2">Low space</Badge>}</p>)}
      <p>{storage.note}</p>
      {!storage.deletesComfyOriginals && <p>Deletion removes Dreamora copies. ComfyUI originals remain until removed on the server.</p>}
    </div>}
    <details className="rounded-xl border p-4">
      <summary className="cursor-pointer text-sm font-medium">Upscale settings</summary>
      <div className="mt-4 flex flex-col gap-4">
        <Field><FieldLabel htmlFor="upscale-denoise">Refine strength: {denoise}</FieldLabel><input id="upscale-denoise" type="range" min="0.05" max="0.35" step="0.05" value={denoise} onChange={e => setDenoise(e.target.value)} disabled={busy} /></Field>
        <Field><FieldLabel htmlFor="refine-prompt">Refine prompt (optional)</FieldLabel><Textarea id="refine-prompt" value={refinePrompt} onChange={e => setRefinePrompt(e.target.value)} disabled={busy} placeholder="Leave empty to use the original prompt. Describe existing details to preserve." /></Field>
        <p className="text-sm text-muted-foreground">Starts at 0.20 to preserve the image. Higher strength can change details. Upscaling uses Z-Image and RealESRGAN, keeps the source aspect ratio, and saves a separate result.</p>
      </div>
    </details>
    {capability?.reason && <p className="text-sm text-muted-foreground">Upscale setup: {capability.reason}</p>}
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
    {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
    {loading && !renders.length ? <p role="status" className="text-sm text-muted-foreground">Loading saved generations…</p> : !renders.length ? <p className="text-sm text-muted-foreground">Your next generation will be saved here with its settings.</p> : <div className="grid min-w-0 gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {renders.map(run => <article key={run.id} className="flex min-w-0 flex-col gap-3 rounded-xl border p-3">
        <div className="flex items-center justify-between gap-2"><Badge variant="outline">{run.backend === "simulated" ? "Mock preview" : run.settings?.operation === "upscale" ? "Upscale" : run.settings?.operation === "reference" ? "Reference" : "Generation"}</Badge><span className="text-xs text-muted-foreground">{run.status}</span></div>
        {run.outputs.map((output, index) => <div key={output.url} className="flex flex-col gap-2">
          {output.kind === "image" ? <button type="button" onClick={() => onPreview(run)} aria-label={`Preview ${output.filename}`}><img src={`${API}${output.url}`} alt={output.filename} loading="lazy" className="aspect-[4/3] w-full rounded-lg bg-muted object-contain" /></button> : <video controls preload="metadata" src={`${API}${output.url}`} className="aspect-video w-full rounded-lg bg-muted" />}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" asChild><a href={`${API}${output.url}`} download={output.filename}><Download />Download</a></Button>
            {output.kind === "image" && <Button size="sm" variant="outline" disabled={busy || deleting !== null || !capability?.upscaleAvailable || run.status !== "Completed"} onClick={() => void onUpscale(run, index, Number(denoise), refinePrompt)}><WandSparkles />Upscale</Button>}
          </div>
        </div>)}
        <p className="truncate text-sm" title={run.settings?.model}>{run.settings?.model}</p>
        {run.error && <p className="text-sm text-destructive">{run.error}</p>}
        <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Generation settings</summary><pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(run.settings, null, 2)}</pre></details>
        <div className="mt-auto flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={busy || !run.settings} onClick={() => {
            if (run.settings?.operation === "upscale") {
              setDenoise(String(run.settings.denoise ?? 0.2)); setRefinePrompt(run.settings.prompt);
              setNotice("Upscale settings restored. Open Upscale settings to review, then apply them with Upscale on a saved image.");
            } else onReuse(run);
          }}>{run.settings?.operation === "upscale" ? "Reuse upscale settings" : "Reuse settings"}</Button>
          <Button variant="ghost" size="sm" disabled={busy || deleting !== null || !["Completed", "Failed", "Interrupted"].includes(run.status)} onClick={() => void remove(run)}><Trash2 />{deleting === run.id ? "Deleting…" : "Delete"}</Button>
        </div>
      </article>)}
    </div>}
  </section>;
}
