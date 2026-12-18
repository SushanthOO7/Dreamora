# Studio UI and live model discovery

## Intent
Make Dreamora's generation workspace readable and minimal, replace provider-derived model labels with live ComfyUI discovery, and use shadcn/ui for consistent accessible controls.

## Approach
Refine the existing Next.js/Fastify application and preserve its warm neutral palette. Use shadcn/ui source components rather than introducing a second UI framework. A standalone redesign would add migration work without improving generation; retaining provider-derived labels would preserve the central bug.

## Layout
Desktop: a restrained navigation rail, compact page heading with real runtime status, large preview, and a clearly grouped prompt/settings area. Use consistent spacing, quieter borders, fewer nested panels, and readable labels. On mobile, stack preview and controls without horizontal overflow. Use shadcn Button, Select, Textarea, Label, Badge, and appropriate loading/error components. Retain references, presets, and existing generation behavior.

## Model discovery
Add an API endpoint that reads loader choices from live ComfyUI object_info. Return installed checkpoint and diffusion model filenames, loader type, runtime/source, and availability. Never present snapshot or mock fixtures as installed models. Provide refresh, loading, empty, offline, and mock states. Revalidate selected models after refresh. Show actual filenames, including the active selection, rather than FLUX/Wan aliases. Replace the unconditional connected indicator with observed state.

## Compatibility
Model detection is distinct from workflow support. A detected Z-Image model cannot execute through the SDXL checkpoint template. Distinguish discovered models from models usable with the configured image/video workflow. Disable unsupported choices with a clear explanation; do not infer full compatibility solely from a filename. Match the workflow loader and discovered choices, and retain server-side validation. Do not silently substitute another model.

## Verification
Regression tests for discovery, unreachable ComfyUI, mock/snapshot source handling, compatible selection and changed/removed selections. Preserve existing generation tests. Run type checking, full tests, build, and rendered desktop/mobile interaction checks.

## Scope
Shared workspace shell and Studio controls; API/client contracts for discovery. Existing pages inherit shell spacing improvements. New model-family workflows, model downloads, and changing generation quality are separate from discovery and UI work.
