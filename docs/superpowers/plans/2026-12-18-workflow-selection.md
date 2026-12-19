# Workflow selection implementation

Approved scope: select SDXL/Juggernaut or Z-Image-Turbo in Studio, filter installed models, submit selected workflow/model explicitly, and remove DEFAULT_IMAGE_MODEL / DEFAULT_VIDEO_MODEL environment entries.

- [x] Add trusted workflow registry and official-template-derived Z-Image API graph (8-step distilled sampling).
- [x] Expose workflow-specific inventory with required-node/encoder/VAE checks and generation validation.
- [x] Add Studio workflow control and propagate workflowId; preserve explicit choices and handle missing models.
- [x] Remove default model env reads and entries without exposing secrets; keep legacy planner fallback behavior internal.
- [x] Verify tests, type checking, build, and workflow switching in desktop/mobile browser QA.

Verified:104 unit/integration/Node tests,11 browser tests;13 optional DB tests skipped. Type checking and production build passed. Browser uses mocked inventory/render responses; real GPU execution remains a server smoke test. Review prompted conservative SDXL filename eligibility; unknown families stay disabled.
