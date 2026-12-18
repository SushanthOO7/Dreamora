# Studio models and UI

Studio and Models use `GET /api/models/installed`, which reads live ComfyUI loader choices. The refresh control bypasses the object-info cache. Sidebar status and model controls share a single client discovery state.

- Exact installed filenames (including subfolders) are sent to generation; provider names are no longer used as the Studio model list.
- Mock and snapshot catalogs never appear as installed inventory. Mock mode intentionally disables Studio's real-generation button; backend mock endpoints remain available for tests.
- Checkpoints are eligible when the configured template parameterizes the corresponding checkpoint loader with `__MODEL__`. This is loader compatibility, not a guarantee that every checkpoint family suits that template. Existing workflow validation still runs on submission.
- Separate diffusion models are selectable only when the template parameterizes their loader and the filename matches `DEFAULT_IMAGE_MODEL` or `DEFAULT_VIDEO_MODEL` for that mode. A Z-Image file found through UNETLoader is therefore visible but cannot run through the stock SDXL workflow.
- Install required encoders and VAEs and use a matching API-format template before enabling a new model family. Downloading weights alone does not configure a workflow.
- If a selected model disappears, Studio asks for a new selection instead of silently substituting a model.

## Server update

After pushing these changes and pulling them on the GPU server, run `npm install` from the repository root and restart Dreamora. Keep ComfyUI running with `COMFYUI_MODE=http` and the correct `COMFYUI_URL` in the API environment. Open Studio and refresh installed models. Restart ComfyUI after adding files if its inventory has not updated.

## Verification

`npm test`, `npm run typecheck`, and `npm run build` check the application. `npx playwright install chromium` followed by `npm run test:ui` runs browser coverage; the browser suite starts the web app on port 3100 and mocks the API inventory and rendering responses. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use an existing Chromium executable instead. Tests cover live names, workflow-required states, removed selections, offline/mock/empty/error states, exact generation payloads, previews and downloads, keyboard selection, long names, and mobile overflow.

Browser plugin not available in this implementation session; browser QA uses Playwright. Real GPU generation and live inventory on the remote server still require a server smoke test.
