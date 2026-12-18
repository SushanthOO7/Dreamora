# Studio discovery implementation plan

Approved design: ../specs/2026-12-18-studio-model-discovery-design.md

- [x] Add tested catalog extraction and workflow-loader compatibility in apps/api/src/model-catalog.ts; register GET /api/models/installed; expose only live installed filenames.
- [x] Initialize shadcn/ui in apps/web, add accessible primitives, and introduce a client discovery hook with loading/error/refresh and stale-selection handling.
- [x] Refine workspace shell and Studio, replace provider-derived selections, show real runtime status and unsupported-model reasons, preserve generation and references.
- [x] Run unit/integration tests, type checking and production build; inspect desktop and mobile with Playwright and document operational limitations.

Implementation notes: shared discovery context keeps status and selectors synchronized; standard checkpoint/diffusion loaders are supported, and diffusion-model eligibility is deliberately conservative. No new model-family generation workflow was added. Browser QA uses existing Chromium because the local disk could not accommodate a fresh download.
