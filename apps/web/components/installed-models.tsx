"use client";
import { useModelCatalog } from "../lib/use-model-catalog";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Skeleton } from "./ui/skeleton";
import { RefreshCw } from "lucide-react";

export function InstalledModels() {
  const { catalog, loading, error, refresh } = useModelCatalog();
  return (
    <section
      className="min-w-0 rounded-2xl border bg-card p-5 sm:p-7"
      aria-label="Installed models"
    >
      <div className="mb-6 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-medium">Installed on your server</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Live model filenames reported by ComfyUI.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={loading}
          onClick={() => void refresh()}
        >
          <RefreshCw className={loading ? "animate-spin" : ""} />
          Refresh
        </Button>
      </div>
      {loading ? (
        <div className="flex flex-col gap-3" aria-label="Loading models">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : !catalog?.connected ? (
        <Alert>
          <AlertTitle>
            {catalog?.source === "mock"
              ? "Mock mode is active"
              : "ComfyUI is unavailable"}
          </AlertTitle>
          <AlertDescription>
            {error ||
              "Start ComfyUI and set COMFYUI_MODE=http on the API, then refresh."}
          </AlertDescription>
        </Alert>
      ) : !catalog.models.length ? (
        <Alert>
          <AlertTitle>No installed models detected</AlertTitle>
          <AlertDescription>
            Add models to ComfyUI’s model folders, restart ComfyUI, then
            refresh.
          </AlertDescription>
        </Alert>
      ) : (
        <ul className="divide-y">
          {catalog.models.map((model) => (
            <li
              key={model.id}
              className="flex min-w-0 flex-col justify-between gap-3 py-5 first:pt-0 last:pb-0 sm:flex-row sm:items-center"
            >
              <div className="min-w-0">
                <p className="break-all text-sm font-medium">
                  {model.filename}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {model.reason ??
                    `Available in ${model.workflowIds.map((id) => catalog.workflows.find((workflow) => workflow.id === id)?.label ?? id).join(", ")}`}
                </p>
              </div>
              <Badge
                variant={model.modes.length ? "secondary" : "outline"}
                className="shrink-0 self-start"
              >
                {model.modes.length
                  ? model.modes.join(" / ")
                  : "Workflow required"}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
