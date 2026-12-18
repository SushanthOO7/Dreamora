"use client";
import {
  createContext,
  createElement,
  useContext,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { getInstalledModels, type InstalledModelCatalog } from "./client-api";

function useDiscovery() {
  const [catalog, setCatalog] = useState<InstalledModelCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const requestRef = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setError("");
    try {
      const next = await getInstalledModels(controller.signal);
      if (!controller.signal.aborted) setCatalog(next);
    } catch (error) {
      if (!controller.signal.aborted) {
        setCatalog(null);
        setError(
          error instanceof Error ? error.message : "Could not discover models.",
        );
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
    return () => requestRef.current?.abort();
  }, [refresh]);
  return { catalog, loading, error, refresh };
}

const CatalogContext = createContext<ReturnType<typeof useDiscovery> | null>(
  null,
);
export function ModelCatalogProvider({ children }: { children: ReactNode }) {
  const discovery = useDiscovery();
  return createElement(CatalogContext.Provider, { value: discovery }, children);
}
export function useModelCatalog() {
  const context = useContext(CatalogContext);
  if (!context)
    throw new Error("Model discovery must be used inside the workspace.");
  return context;
}
