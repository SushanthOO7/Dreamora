# Image lifecycle implementation plan

**Goal:** Integrate the tested local Z-Image upscale workflow, reproducible settings, durable output history, reference img2img and storage controls.

**Architecture:** Extend existing Fastify/ComfyUI transport and JSON store. Copy completed outputs into managed API storage, retaining source metadata. Keep original runs when creating upscale children. Expose existing models through separate reference workflows; never claim identity conditioning.

**Tech stack:** TypeScript, Fastify, Next.js/React, existing shadcn components, ComfyUI core nodes.

**Authorization:** User requested implementation of all five previously proposed improvements, using the working Z-Image installation. Implementation choices delegated to agent.

## Constraints and review focus
- No additional large models. Upscaling requires the already installed RealESRGAN_x4plus.
- Persist the actual seed, complete prompt, resolved workflow and sampling parameters.
- No arbitrary browser-supplied file paths. References use stored asset IDs and ComfyUI upload.
- Preserve originals. Deletion removes managed copies; remove ComfyUI originals only within an explicitly configured output directory.
- Storage checks report filesystem availability, not personal quota; catch ENOSPC and EDQUOT too.
- Missing models, upstream failures, deletion and API restart must not yield false completed previews.

## Tasks
- [x] Add behavior tests for deterministic seed, reference/upscale DAGs, storage failures and durable output operations.
- [x] Implement bounded ComfyUI image upload and operation workflows.
- [x] Persist settings and completed output files; expose gallery, reuse, upscale and deletion APIs.
- [x] Add storage status/preflight and recoverable, atomic store writes.
- [x] Extend Studio with image actions, seed/reference controls, job stages and recent history.
- [x] Run unit/integration tests, typecheck/build and browser checks. Document server configuration and limitations.

## Verification and decisions
- 111 Vitest tests and 6 Node tests pass; 13 optional database tests skipped without a test database.
- 14 Playwright checks pass using installed Chromium 1255. Browser plugin unavailable. Desktop/mobile screenshots reviewed.
- Typecheck and production build pass. API rebuilt after final polling failure guard.
- Development filesystem itself reached the low-space threshold. Only regenerable project Next.js cache was removed; full suite rerun successfully afterward.
- Automatic review rejected extending existing project/reference deletion to remove generated files. Those routes remain unchanged. Explicit per-run deletion is separately confirmed in the UI.
- No live GPU execution performed; operator must test one image and one upscale after updating the GPU server.
- Final independent review found that a metadata write failure after GPU acceptance could prevent polling. Both generation and upscale now use `trackSubmittedJob`, which always starts observation and returns the job ID with a persistence warning. A live-HTTP regression test covers ENOSPC at that boundary.
