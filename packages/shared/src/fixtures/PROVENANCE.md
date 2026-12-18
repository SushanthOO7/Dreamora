# ComfyUI object_info snapshot

Source: [4a87c68cbf5a7d84299ac363f838f73f982de66d](https://raw.githubusercontent.com/Comfy-Org/ComfyUI_frontend/4a87c68cbf5a7d84299ac363f838f73f982de66d/scripts/registry-census/object_info.shape.json) in the official ComfyUI frontend repository.
Retrieved 2026-11-23. Full upstream projection SHA256: `300541ac7adbe662374a07b11445693ee29b1b2274a4b1729862e9ad188cd8fe`.

This fixture selects 29 unmodified definitions from the upstream real `/object_info` dump projection. Only node selection and JSON whitespace differ. The upstream projection removes prose/presentation fields, retaining input schemas, input order, output types and output_node flags. Model filename enums reflect that snapshot's installed inventory, not every possible local install. Live metadata always takes priority in HTTP mode; offline validation must not be presented as proof of installed models.

Upstream provenance: https://github.com/Comfy-Org/ComfyUI_frontend/blob/4a87c68cbf5a7d84299ac363f838f73f982de66d/scripts/registry-census/object_info.pin.json
Upstream projection tooling: https://github.com/Comfy-Org/ComfyUI_frontend/blob/4a87c68cbf5a7d84299ac363f838f73f982de66d/scripts/registry-census/project_object_info.py

Refresh by downloading the pinned shape JSON and selecting these same keys, without changing their definitions. Update source commit and SHA256 here. To capture a local server instead: `curl --fail http://127.0.0.1:8188/object_info > object-info.json`; local model choices will differ.
