"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Route } from "next";
import {
  Aperture,
  Images,
  FolderOpen,
  LayoutGrid,
  BookOpen,
  History,
  ChartNoAxesColumn,
  Settings2,
  Plug,
} from "lucide-react";
import {
  ModelCatalogProvider,
  useModelCatalog,
} from "../lib/use-model-catalog";
import { cn } from "../lib/utils";

const navigation = [
  { href: "/studio", label: "Studio", icon: Images },
  { href: "/models", label: "Models", icon: LayoutGrid },
  { href: "/projects", label: "Projects", icon: FolderOpen },
  { href: "/prompts", label: "Prompts", icon: BookOpen },
  { href: "/runs", label: "Run history", icon: History },
  { href: "/reports", label: "Reports", icon: ChartNoAxesColumn },
  { href: "/providers", label: "Providers", icon: Plug },
  { href: "/settings", label: "Settings", icon: Settings2 },
] as const;

type WorkspaceShellProps = {
  title: string;
  description: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
};
export function WorkspaceShell(props: WorkspaceShellProps) {
  return (
    <ModelCatalogProvider>
      <WorkspaceContent {...props} />
    </ModelCatalogProvider>
  );
}
function WorkspaceContent({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const { catalog, loading } = useModelCatalog();
  return (
    <main className="workspace min-h-screen bg-background">
      <div className="mx-auto flex max-w-[1600px] flex-col lg:min-h-screen lg:flex-row">
        <aside className="flex shrink-0 flex-col gap-6 border-b px-5 py-5 lg:sticky lg:top-0 lg:h-screen lg:w-56 lg:border-r lg:border-b-0 lg:px-5 lg:py-8">
          <Link
            href="/"
            className="flex items-center gap-3 px-2"
            aria-label="Dreamora home"
          >
            <Aperture className="size-7" />
            <span className="text-lg font-semibold tracking-tight">
              Dreamora
              <span className="mt-0.5 block text-xs font-normal tracking-normal text-muted-foreground">
                Your creative workspace
              </span>
            </span>
          </Link>
          <nav
            aria-label="Workspace"
            className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0"
          >
            {navigation.map((item) => (
              <Link
                key={item.href}
                href={item.href as Route}
                aria-current={pathname === item.href ? "page" : undefined}
                className={cn(
                  "flex shrink-0 items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  pathname === item.href
                    ? "bg-primary font-medium text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <item.icon className="size-4" />
                {item.label}
              </Link>
            ))}
          </nav>
          <div
            className="mt-auto hidden border-t px-2 pt-5 lg:block"
            aria-live="polite"
          >
            <div className="flex items-center gap-2 text-sm">
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  catalog?.connected ? "bg-emerald-700" : "bg-muted-foreground",
                )}
              />
              {loading
                ? "Checking runtime…"
                : catalog?.connected
                  ? "ComfyUI connected"
                  : catalog?.source === "mock"
                    ? "Mock mode"
                    : "ComfyUI unavailable"}
            </div>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              {catalog?.connected
                ? "Models detected from your server"
                : "Check your runtime in Studio"}
            </p>
          </div>
        </aside>
        <div className="min-w-0 flex-1 px-4 py-6 sm:px-8 lg:px-10 lg:py-9 xl:px-12">
          <header className="mx-auto mb-8 flex max-w-6xl flex-col justify-between gap-4 sm:flex-row sm:items-start">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                {title}
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
                {description}
              </p>
            </div>
            {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
          </header>
          <div className="mx-auto min-w-0 max-w-6xl">{children}</div>
        </div>
      </div>
    </main>
  );
}
