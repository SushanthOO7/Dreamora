# Studio models and UI

Studio and Models use `GET /api/models/installed`, which reads live ComfyUI loader choices. The refresh control bypasses the object-info cache. Sidebar status and model controls share a single client discovery state.

- Exact installed filenames (including subfolders) are sent to generation; provider names are no longer used as the Studio model list.
- Mock and snapshot catalogs never appear as installed inventory. Mock mode intentionally disables Studio's real-generation button; backend mock endpoints remain available for tests.
- The SDXL preset enables recognized SDXL and Juggernaut XL/XI checkpoint filenames only, and requires a parameterized CheckpointLoaderSimple. Unknown checkpoints remain unverified: ComfyUI loader metadata alone cannot establish model architecture. Renamed/custom checkpoints require a supported preset integration; filename recognition is a conservative convention, not cryptographic architecture verification. Full workflow validation still runs on submission.
- Select **SDXL / Juggernaut**, **Z-Image-Turbo**, or **Wan 2.2 5B** in Studio's Workflow selector (presets are separated by image/video mode). Model choices are filtered by the workflow. Switching workflow clears the previous model selection.
- The UI submits the selected `workflowId` and exact model filename. Default-model environment entries have been removed and are no longer read. Legacy planner/MCP paths retain internal fallback filenames for compatibility, but Studio generation does not use those aliases.
- Z-Image-Turbo uses `comfy-zimage-template.json`, adapted from the official ComfyUI template: https://github.com/Comfy-Org/workflow_templates/blob/main/templates/image_z_image_turbo.json . It uses a separate UNET, lumina2 CLIP loader, AE VAE, AuraFlow shift 3, zeroed negative conditioning, 8 steps, CFG 1, res_multistep/simple sampling. This is distinct from the stock SDXL graph.
- Z-Image filenames must match the z_image_turbo family; the Wan preset supports the Wan 2.2 TI2V 5B family, not the two-expert 14B architecture. These are deliberate built-in preset boundaries, not universal file-format compatibility.
- Discovery checks required nodes, text encoder, VAE and enum settings against live metadata. Missing dependencies block the workflow with an explanation. The selected graph is still fully validated before submission.
- Install required encoders and VAEs and use a matching API-format template before enabling a new model family. Downloading weights alone does not configure a workflow.
- If a selected model disappears, Studio asks for a new selection instead of silently substituting a model.

## Server update

After pushing these changes and pulling them on the GPU server, run `npm install` from the repository root and restart Dreamora. Keep ComfyUI running with `COMFYUI_MODE=http` and the correct `COMFYUI_URL` in the API environment. Open Studio and refresh installed models. Restart ComfyUI after adding files if its inventory has not updated.

## Verification

`npm test`, `npm run typecheck`, and `npm run build` check the application. `npx playwright install chromium` followed by `npm run test:ui` runs browser coverage; the browser suite starts the web app on port 3100 and mocks the API inventory and rendering responses. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use an existing Chromium executable instead. Tests cover live names, workflow-required states, removed selections, offline/mock/empty/error states, exact generation payloads, previews and downloads, keyboard selection, long names, and mobile overflow.

Browser plugin not available in this implementation session; browser QA uses Playwright. Real GPU generation and live inventory on the remote server still require a server smoke test.

## Required Z-Image files

```
ComfyUI/models/diffusion_models/z_image_turbo_bf16.safetensors
ComfyUI/models/text_encoders/qwen_3_4b.safetensors
ComfyUI/models/vae/ae.safetensors
```

On the GPU server, remove obsolete default-model entries from the ignored `apps/api/.env` if they remain after pulling. Keep COMFYUI_MODE=http and COMFYUI_URL. Restart Dreamora after the update. Refresh models, select Z-Image-Turbo, then select the installed model. No environment changes or process restarts are needed to switch between ready presets.
