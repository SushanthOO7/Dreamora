# Image generation and refinement

The Studio uses installed ComfyUI models. No FLUX downloads are required for these features.

## Server setup

Run ComfyUI and the API on the GPU server. Set `COMFYUI_MODE=http` and `COMFYUI_URL=http://127.0.0.1:8188` in `apps/api/.env`, then restart the application with `npm run dev` from the project root. Forward port 3000 for Dreamora.

Upscale requires these files in the corresponding ComfyUI model directories:

| Directory | File |
|---|---|
| diffusion_models | z_image_turbo_bf16.safetensors |
| text_encoders | qwen_3_4b.safetensors |
| vae | ae.safetensors |
| upscale_models | RealESRGAN_x4plus.safetensors |

Model/node availability is checked against live ComfyUI metadata. Missing dependencies disable the Upscale action and show the reason. If files were added, restart ComfyUI and refresh Saved generations.

## Generate, save and reuse

Generate normally. Leave Seed empty for a random seed or enter a non-negative safe integer. Completed outputs are streamed into `apps/api/data/renders`; complete prompts, actual seeds, workflow IDs, sampling settings and validated DAGs are persisted in `apps/api/data/store.json`. PNG dimensions are read from the saved output. Save files and metadata together when backing up or moving the installation. Keep these directories out of Git.

Saved generations provides Preview, Download, Reuse settings and Delete. Reuse restores the saved model and workflow without silently substituting an unavailable model. Deterministic settings help comparisons but do not guarantee bit-identical results across different hardware/software versions. Existing historical jobs created before this feature do not gain missing outputs/settings retroactively.

## Upscale

Click Upscale on a saved image. The default refinement strength is 0.20. Optional refinement text should describe existing image details; an empty refinement prompt uses the original prompt. The source seed is reused. A separate child run preserves the original.

The workflow uploads the source to ComfyUI, scales it to about one megapixel, applies RealESRGAN 4x, reduces the result by half and performs a five-step Z-Image refinement at CFG 1 with dpmpp_2m_sde/beta. Output dimensions follow the source aspect ratio, rather than a fixed 2048 square. Strength is limited to 0.05–0.35. Image input/output size is limited to 64 MiB. Use Reuse upscale settings to restore the refinement controls, then apply them to the desired saved image.

## Reference images

Select `Z-Image-Turbo · reference image` or `SDXL / Juggernaut · reference image` in Workflow. Open References, upload an image (10 MiB maximum), and select it. Choose a prompt, target aspect ratio and reference change strength. These workflows accept one reference and produce one output at a time.

The API uploads the selected asset's pixels to ComfyUI and VAE-encodes them as the sampling input. Lower strength preserves more composition; higher strength changes more. This is image-to-image generation, not IP-Adapter, ControlNet, identity locking or exact logo/product replication. The selected target aspect ratio can stretch a differently shaped input. Z-Image uses its eight-step preset; SDXL uses the selected quality step count.

## Progress, restart and failures

Studio shows queued, generating/upscaling, saving, completed and failed stages without invented percentages. Queue inspection is best effort; ComfyUI history remains authoritative. Jobs have a 15-minute execution limit. An API restart retains completed outputs and marks unfinished runs Interrupted, since it cannot safely assume the GPU stopped. Check ComfyUI history before retrying an interrupted job.

Mock outputs are labelled and never presented as real GPU generation. Optional database memory failures do not invalidate a successfully saved image.

## Storage and explicit output deletion

Storage status reports filesystem availability, not personal quotas, and warns below 1 GiB. Generation is blocked below 128 MiB on checked filesystems. ENOSPC and EDQUOT errors explain that space/quota must be recovered. Store writes use temporary files and atomic replacement; an unreadable existing store is not silently replaced by demo data.

By default, Delete on a saved generation removes its application copies and run record; ComfyUI originals remain. To also remove that selected run's original outputs when the API can access the same filesystem, configure:

```dotenv
COMFY_OUTPUT_DIR=/home/svasud25/ComfyUI/output
```

Restart the API. The confirmation explicitly includes ComfyUI originals, and deletion is confined to the configured directory with realpath checks. Shared original files referenced by another saved run are retained. This never deletes model weights. Files under ComfyUI's input directory created for processing remain under ComfyUI's management.

Project/reference deletion retains its pre-existing behavior; this change does not automatically clean up associated generated files. Use explicit Saved generations deletion before removing a project/reference if you want to reclaim those output files.

The API also saves copies when ComfyUI runs elsewhere. Its storage indicator cannot measure a remote ComfyUI filesystem unless that path is mounted locally and configured correctly. No live A100 execution is available in the development test environment; run one generation and one upscale on the GPU server after deployment.
