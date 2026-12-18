# Dreamora repository audit

Audit date: 2026-11-23 (America/Phoenix). Commit: `88678733aa54845d98243cd2525c62bf6f3ebed6`.

## Conclusion and grading

Dreamora is a bootable Next.js/Fastify prototype with JSON persistence, lexical retrieval, a heuristic recipe planner, and a real HTTP submission/polling path for user-supplied ComfyUI templates. It does **not** implement the claimed LLM-to-DAG planning, local semantic DAG validation, LLM repair loop, official-SDK MCP server, or embedding-backed persistent vector RAG. Simulation can mark jobs successful without creating any artifact. Passing compilation and the six narrow tests do not establish real image/video generation.

Grades: **Working** = implemented and verified within stated scope; **Partial** = substantive implementation with material gaps; **Stubbed** = a placeholder or materially different implementation stands in for the claim; **Missing** = no implementation found. Grades apply to the complete claim; working subcomponents are identified below.

| # | Claim | Grade | Evidence and verdict |
|---|---|---|---|
| 1 | Natural language → ComfyUI API DAG and policy-based planning | **Stubbed** | `apps/api/src/planner.ts:7-30,88-111,164-332` returns descriptive steps from keywords/history, not node classes/inputs/links. Execution independently substitutes tokens in disk templates (`apps/api/src/generation.ts:306-426`). Policies only recommend retries (`apps/api/src/server.ts:1362-1381`). |
| 2 | DAG schema validation | **Missing** | Runtime only calls `JSON.parse` before POST `/prompt` (`apps/api/src/generation.ts:395-418`). No `/object_info` fetch, class/input validation, link-slot type validation, or cycle detection exists. The shape checker at `apps/api/src/workflow.test.ts:15-41` is test-local and checks only numeric IDs, class strings, and input objects. |
| 3 | Structured-error LLM self-correction with capped retries and pass-1/repaired metrics | **Missing** | `apps/api/src/generation.ts:202-281` flattens Comfy errors into a truncated message. Submission failure throws or simulates (`:635-657`). No LLM invocation, repair prompt, repair attempt record, or outcome metric exists. Retry recommendations/counters are separate from repair (`apps/api/src/policy.ts:163-180`; `apps/api/src/scoring.ts:142-199`). |
| 4 | Custom MCP server using official TypeScript SDK, valid transport/schemas, real execution | **Partial** | Handwritten JSON-RPC over a Fastify POST (`apps/api/src/mcp.ts:205-343`; `apps/api/src/server.ts:1540-1623`). Tool definitions and real handler execution exist, including generation via `app.inject` (`server.ts:1573-1583`). SDK and SDK transport absent (`apps/api/package.json:12-21`); protocol lifecycle and result shapes are incomplete. |
| 5 | Vector RAG prompt memory and reference assets | **Partial** | Real TF-IDF/cosine matching in volatile Maps (`apps/api/src/semantic.ts:21,79-173,208-214`), backed by persisted source records, not learned embeddings or a persistent vector index. Disk assets exist (`apps/api/src/assets.ts:38-69`; `store.ts:382-416`), but Studio primary-role flow and bundled reference execution are broken. |
| 6 | End-to-end execution, errors, tests, local bootability | **Partial** | Real `/prompt`, `/history`, and `/view` integration exists (`generation.ts:380-550`; `server.ts:1456-1523`). Dependency-installed typecheck/build and six direct tests pass; `npm test` fails because no script exists. Local HTTP boot is checked below. No live ComfyUI/GPU success or browser interaction suite was verified. |

## Scope and method

Inspected all tracked application/configuration files: root workspace scripts and lockfile, Next.js routes/components/styles/client and server API helpers, Fastify endpoints, store/assets/env modules, planner, both policy implementations, retrieval, MCP adapter, workflow templates, shared TS/JS constants, fixture data, and existing tests. There are no repository `AGENTS.md` files, Dockerfiles, Compose files, CI workflows, architecture documents, or implementation-status documents in the tracked tree. Absence claims are based on `git ls-files` and repository-wide searches, not inferred from README alone.

Original `git status --short` was clean. No application files were edited. Initial checks ran in the checkout, which has no installed dependencies. To avoid build-generated changes to tracked files (especially `apps/web/tsconfig.tsbuildinfo`), dependency installation, builds, tests, boot probes, fixture mutations, and diagnostic scripts ran in `/tmp/dreamora-audit`, populated with `git archive HEAD`. `npm ci --ignore-scripts --no-audit --no-fund` installed 139 locked packages. Node `v24.20.0`, npm `11.19.0`; these differ from the documented Node 20/22 and npm 10 prerequisites (`README.md:185-189`). No claim is made about those other Node versions.

The execution sandbox failed before launching commands (`bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted`); commands used the approved execution fallback. This was an environment issue, not an application failure. No external protocol documentation, dependency vulnerability scan, GPU/model installation, or real provider service was used. Runtime diagnostics below are temporary audit probes, not new committed tests.

## Detailed findings

### 1. Planner and policies do not produce executable plans

- **Recipe, not DAG.** `GenerationPlan` contains `steps`, settings, and reasoning; `PlanStep` has prose actions/engine names, no dependencies or node links (`apps/api/src/planner.ts:7-30`). Substring keyword detection drives the plan (`:52-111`). The assistant endpoint merely concatenates goal and constraints (`apps/api/src/server.ts:1101-1140`). There is no LLM client, credentials, request, structured generation, or model response parser.
- **Advertised steps never execute.** Face restoration, typography, SeedVR2, TeaCache, RIFE, and automatic scoring appear as recipe entries (`planner.ts:201-303`). The executor loads one image/video JSON template and replaces tokens (`generation.ts:133-161,306-426`); generation never consumes a plan ID or traverses these steps (`server.ts:1212-1330`). The video template has a latent node but no generated keyframe input (`apps/api/workflows/comfy-video-template.json:117-132`). No corresponding finishing nodes exist in either template.
- **FLUX UI actually defaults to SDXL.** Friendly FLUX names normalize to `DEFAULT_IMAGE_MODEL` or `sd_xl_base_1.0.safetensors` (`server.ts:121-138`), and the shipped image graph uses `CheckpointLoaderSimple` (`apps/api/workflows/comfy-template.json:1-7`), not a FLUX GGUF loader. Compare FLUX/GGUF/TeaCache/RIFE claims in `packages/shared/src/index.ts:101-173,200-213`. Selecting a displayed model does not verify it exists in ComfyUI.
- **Policies are advisory and split.** Completion/failure callbacks append “policy recommends retry” to output text, without submitting another generation (`server.ts:1362-1405`). The configurable policies live in `scoring.ts:32-70,116-130`; generation status instead calls hardcoded `evaluateRegenerationPolicy` (`server.ts:945-978`; `policy.ts:86-199`). Editing `/api/policies` does not change that evaluator.
- **Retry accounting is misleading.** `scoring.ts:188` consumes a retry when a decision is evaluated, even though no retry runs. The other evaluator guesses attempts from equal 280-character prompt excerpts or title prefixes across stored runs (`server.ts:957-977`), without project or parent-attempt identity. Score/policy/counter Maps reset on restart (`scoring.ts:30,70,142`), so limits are not durable. Planner reasoning claims style tuning (`planner.ts:348-349`), but detected style does not select executor parameters.

### 2. No local DAG validator

| Required check | Implemented? | Exact evidence |
|---|---|---|
| JSON syntax after token substitution | Yes | `apps/api/src/generation.ts:397-404` |
| API-format node-object shape | Only in a test helper | `apps/api/src/workflow.test.ts:15-41`; never imported by runtime |
| Node class exists in `/object_info` | No | Only Comfy fetches are `/prompt` and `/history` (`generation.ts:406,434`) and `/view` (`server.ts:1487`) |
| Required/optional inputs, values, scalar types, enums | No | Parsed `unknown` is directly serialized as `prompt` (`generation.ts:397-414`) |
| Link shape `[nodeId, slot]`, target existence, slot bounds | No | Same unchecked submission path |
| Source output type matches destination input type | No | No node metadata/type model exists in that path |
| Cycles / topological feasibility | No | No graph traversal occurs before submission |
| Structured validation errors | Remote errors only, flattened | `generation.ts:184-281,416-418` |

A diagnostic supplied an unknown class, self-cycle, missing KSampler inputs, nonexistent source node, and invalid output slots. With fetch explicitly mocked to return a prompt ID, the graph reached `/prompt` and became `running`. No `/object_info` request occurred. This proves absence of local protection; it does not imply real ComfyUI would accept the graph. Even UI graph JSON, empty objects, and arbitrary syntactically valid values lack a runtime shape gate. Both `.json` templates intentionally contain unquoted numeric tokens and require substitution before JSON parsing; raw-template parsing is not a valid validation procedure.

### 3. No LLM repair loop or repair evaluation

`formatComfySubmitFailure` extracts at most three node summaries and truncates output to 900 characters (`apps/api/src/generation.ts:229-281`). These strings become thrown errors or simulation fallback reasons (`:635-657`); they are never fed back to an LLM. No cap on LLM repair attempts exists because no repair attempt executes. Policy attempt thresholds (`policy.ts:163-180`) cap recommendations, not repairs. `StoredRun` (`store.ts:34-54`) and `GenerationJob` (`generation.ts:71-85`) have no validation-pass, repair-attempt, original/repaired DAG, structured error history, or pass-1/repaired result fields. Reports track approximate runs/tokens (`server.ts:718-784`), not repair success rates. Manual score entry is not automatic visual evaluation (`server.ts:1144-1188`).

### 4. MCP is a custom RPC adapter with real handlers, not the claimed SDK server

- No `@modelcontextprotocol/sdk` dependency/import exists (`apps/api/package.json:12-21`; `apps/api/src/mcp.ts:1-3`). Only a POST endpoint is registered (`server.ts:1540-1623`); no stdio or SDK Streamable HTTP transport is wired.
- Handshake hardcodes `2025-03-26`, ignores requested protocol negotiation, and advertises `capabilities.tools: true` instead of a tools capability object (`mcp.ts:220-231`). `notifications/initialized` falls through as an unsupported method and receives an error response (`:240-241`), including an `id: null` for a notification. No initialized lifecycle handling or `ping` branch exists.
- `tools/list` supplies meaningful JSON schemas (`mcp.ts:93-165`), but these are not used for runtime schema validation. Invalid/missing mode silently becomes image (`:194-195`); quality silently defaults to High (`:272-274`), and excessive references are sliced (`:289-295`). A real endpoint probe accepted `mode: "INVALID"` with HTTP 200.
- `tools/call` returns raw application objects (`mcp.ts:252-265,297-332`) rather than MCP tool result `content` blocks/structured result envelopes. Tool failures become JSON-RPC internal errors (`:336-340`). JSON-RPC version can be omitted (`:211`), IDs are only statically typed, and malformed JSON is handled by Fastify's generic error handler (`server.ts:70-74`), not a JSON-RPC parse error envelope.
- **Real execution credit:** memory and plan handlers run actual application functions, and generation internally invokes the real Fastify generation endpoint (`server.ts:1543-1607`). This is more than an all-mock tool list, but cannot substantiate official SDK or conformant client interoperability. No MCP client/transport integration tests exist.

### 5. Prompt memory is lexical; reference integration is incomplete

- **No embedding/vector database.** TF-IDF term/bigram weights and cosine similarity are real computations, not constant mock scores (`apps/api/src/semantic.ts:32-76,102-173`). They are sparse lexical vectors, not learned semantic embeddings. Documents, vectors, and IDF live in Maps and a singleton (`:79-89,208-214`). There is no persistent vector search collection, embedding service, image embedding, asset caption extraction, or LLM retrieval-augmented response. README itself accurately calls this TF-IDF (`README.md:111`); the stronger Vector RAG claim is unsupported.
- **Source persistence works at prototype scope.** Prompts/runs/assets are serialized to JSON (`store.ts:221-280`). The index is cleared and rebuilt from prompts and completed runs for searches/suggestions (`server.ts:787-835,1042-1059`). It does not index assets. There is no project filter in that document-building path; semantic matches are not mode-filtered, although `topRuns` is (`server.ts:835,839,900-907`). Recommendations are historical weighted frequencies, not query-conditioned optimization (`:854-928`). Simulated/seed completed runs participate (`:808-825`; `store.ts:147-168`).
- **Primary reference dead end.** Studio always uploads `role=secondary`, `weight=0.5` (`apps/web/components/studio-workbench.tsx:225-236`), exposes selection/delete but no promote-to-primary or weight editor (`:506-537`), then forbids generating with references unless exactly one is primary (`:320-322`). Backend independently enforces this (`server.ts:1021-1025`). API-created primary assets are possible, but the normal Studio flow cannot create one; there is no asset PATCH endpoint.
- **Bundled templates reject references.** Executor requires `__REF1_PATH__` and `__REF1_WEIGHT__` whenever references exist (`generation.ts:328-335`). Neither bundled workflow contains either token (`apps/api/workflows/comfy-template.json:1-86`; `comfy-video-template.json:1-161`). No ComfyUI image upload/LoadImage mapping exists: even a custom reference template receives the API server's absolute asset path (`server.ts:1033-1037`), requiring custom nodes/shared-path compatibility rather than Comfy's normal input-upload integration.
- **Scope/limit differences.** A selected project requires every reference to be project-local (`server.ts:1005-1018`), so claimed “global fallback” does not permit using global assets inside a selected project. HTTP input truncates IDs before the greater-than-five rejection can fire (`:1233-1238` versus `:988-989`); MCP also truncates. Unselect only changes local selection (`studio-workbench.tsx:263-267`), whereas README describes strict unselect/delete permanent removal (`README.md:81`).
- **Uploads trust the declared MIME.** `assets.ts:4-21,24-35` validates only a MIME string and accepts the client's extension; `server.ts:576-585` stores bytes without image decoding/signature verification. A 100KB file made entirely of `x` bytes with `image/png` was accepted with 201. The same probe confirmed that this file-first multipart request works; no multipart deadlock is asserted.

### 6. Execution, persistence, UI, and operational gaps

**Execution that exists:** disk-template substitution, real Comfy HTTP submit, node error messages, history polling with backoff, extraction of images/videos/gifs/files, streaming output proxy with Range forwarding, and Studio preview rendering (`generation.ts:306-550,661-759`; `server.ts:1456-1523`; `studio-workbench.tsx:287-352,574-640`). These were inspected; real ComfyUI/model compatibility and GPU success remain unverified.

Material defects:

1. **Simulation is success without generation.** Disabled Comfy returns simulated jobs for both modes (`generation.ts:606-621`); image submission failures generally fall back to simulation (`:635-657`). A timer sets completed after 3/5.5 seconds without files (`:761-790`). The API records a positive image/clip output description anyway (`server.ts:1385-1398`). Video throws on submission failure only when Comfy is enabled (`generation.ts:637-639`), so the existing no-fallback video test misses disabled-Comfy video simulation. The runtime probe completed a video with `outputs: []` and policy `accept_result`/“healthy-run.” `policy.ts:42-56,139-145` looks for a digit in a summary rather than verifying artifacts, so a text-only simulation slips through.
2. **Zero-output runs look successful.** Actual Comfy history can complete with zero collected files (`generation.ts:507-550`), while persisted summaries force `Math.max(1, outputCount)` (`server.ts:1351-1359`). The policy can recommend a retry, but no retry executes.
3. **Jobs/artifacts do not survive restart.** Jobs/pollers/outputs are memory-only (`generation.ts:71-99`). `StoredRun` has no job ID/prompt ID/output file manifest/full original prompt/seed/fps/duration (`store.ts:34-54`); only 280 prompt characters are saved (`server.ts:1310`). Restarts lose output URLs and active tracking; startup only initializes the store and listens (`:1652-1654`). More than 500 jobs prunes by creation time, including active jobs and their pollers (`generation.ts:565-578`). No durable queue, recovery, cancellation, concurrency bound, or idempotency key exists. Runs page displays output text, not replayable artifacts (`apps/web/app/runs/page.tsx:13-20`).
4. **No request/job deadline.** Comfy fetches have no abort timeout (`generation.ts:406-414,432-448`; `server.ts:1487`); history network/non-2xx/parse failures become “running” indefinitely. Backoff is capped but total job duration is not (`generation.ts:692-701`). Studio stops after about ten minutes plus request time (`studio-workbench.tsx:287-315`), without cancelling backend work; a single polling failure ends frontend tracking. Persist callback errors can also convert an already completed job into failed (`generation.ts:739-753`); simulated async callbacks have no surrounding catch (`:773-789`).
5. **JSON persistence risks data loss.** Direct overwrite has no atomic rename/fsync or cross-process lock (`store.ts:221-224`); any parse/read error reseeds and overwrites existing data (`:241-264`), not just ENOENT. Migration mostly casts data and fills asset/project fields without validating required collections (`:186-218`). A failed write poisons the promise chain for subsequent writes (`:276-280`); mutations occur in memory before persistence. File deletion happens before metadata commit, cannot roll back partial project deletion, and refuses to clean up metadata if a file is already missing (`server.ts:272-297,692-711`). Asset deletion removes all runs referencing it, including other-project runs through global references (`store.ts:431-453`), without cancelling active jobs or clearing scores. These failure modes are source findings, not destructive fault-injection results.
6. **Provider configuration does not connect providers.** UI toggles a boolean and hint (`stage3-actions.tsx:299-315`); store keeps only those fields (`store.ts:511-527`). There is no actual secret input/vault/provider adapter. All execution routes through Comfy/simulation (`server.ts:1320-1330`). “Encrypted server environment” in `apps/web/app/providers/page.tsx:73-77` is unsupported. Optional/disconnected model choices are inferred from strings, not provider discovery (`apps/web/lib/client-api.ts:426-459`). No third-party fallback is implemented.
7. **API validation is TypeScript-only in many places.** Fastify route generics are not JSON schemas. `cleanText` blindly calls `.trim()` (`server.ts:106-107`); posting numeric `prompt:42` to `/api/studio/plan` returned HTTP 500 and that implementation error. Missing/null request bodies and wrong field types can similarly bypass intended 400 checks. Batch input is coerced without finite-number validation (`:1240-1241`); unknown ratios silently default (`generation.ts:105-120`). Model strings are inserted without JSON string escaping (`:354`) and token replacement is order-dependent (`:345-376`). API leaks raw internal messages (`server.ts:70-74`).
8. **False status and hidden failures.** Sidebar always says “System online / Local ComfyUI connected” (`apps/web/components/workspace-shell.tsx:94-104`). `/health` only says `ok`, and `/api/runtime` reports environment values rather than probing ComfyUI (`server.ts:198-213`). Server-rendered fetch helpers fall back to seeded entities/metrics on API errors (`apps/web/lib/api.ts:44-104`), without a page-level demo/offline flag. Fake ID-less fallback projects/providers can appear like real records.
9. **Reporting includes fabricated values.** API counts all runs including failed/running/simulated as images/videos, counts runs rather than batch artifacts, uses all-time weekday buckets and adds a baseline 20 even on empty days (`server.ts:718-755`). Token usage is a fixed estimate (`:1308-1309`), not inference metering. UI hardcodes `+63%` and `776` outputs (`apps/web/components/reports-content.tsx:286-297`); displayed period chips do not filter anything (`:78-90`). Refresh/Add report buttons have no handlers (`apps/web/app/reports/page.tsx:13-20`).
10. **Create forms can falsely report failure after a successful save.** Project/prompt/provider forms access React `event.currentTarget` after `await` (`apps/web/components/stage3-actions.tsx:60-67,192-199,256-263`); event currentTarget is no longer retained for that asynchronous callback. The resulting reset error is caught as a create failure and skips refresh. This is a static lifecycle finding; browser interaction was not exercised.
11. **Feature UI is incomplete.** Settings is static text with hardcoded profile values and no save endpoint (`apps/web/app/settings/page.tsx:1-60`). Models is static recommendations (`apps/web/app/models/page.tsx:1-47`). Workspace navigation only exposes Studio and Reports (`workspace-shell.tsx:9-29`), leaving other implemented routes undiscoverable there. Provider header buttons and filter labels are decorative (`providers/page.tsx:15-29`). The current Studio imports/calls generation and assets only, not planner/suggestions/scoring (`studio-workbench.tsx:10-18,319-352`), contrary to README's Analyze Prompt/Apply Best Settings/plan panel claims (`README.md:107,112`). Contracts for those features remain duplicated in `apps/web/lib/client-api.ts:262-418`, rather than shared backend contracts.
12. **Hardening remains planned.** No auth/authorization isolates mutations, assets, output downloads, or MCP tools; API defaults to `0.0.0.0` and reflective CORS (`server.ts:60-62,1649-1650`). No quota/rate limiting or job admission control. README explicitly defers auth/vault/workers/observability/multi-user support (`README.md:23-25`); this is an acknowledged limitation, not an undisclosed implementation claim. Treat it as a local trusted-user prototype, not an authenticated deployment.

## Workspace, build, tests, and documentation

- **Working workspace topology:** `package.json:5-13` includes `apps/*` and `packages/*`, builds shared before API/web, and starts all three watchers after a shared build. Shared export points at generated `dist` (`packages/shared/package.json:6-17`); compiled API uses ESM `.js` imports. Production API successfully started from emitted files during the smoke probe. API build includes the test file because `apps/api/tsconfig.json:8-10` includes all source TS.
- **Test command missing:** root/API/web/shared package manifests contain no `test` script. One test file has six tests, covering video template shape/tokens, missing-video-template rejection, and two error formatter cases (`apps/api/src/workflow.test.ts:43-163`). No planner/policy/retrieval/store/assets/API/MCP/browser tests, no real Comfy execution test, no image-template validation test, no graph-semantic or repair-evaluation tests. Test paths assume repository-root CWD (`workflow.test.ts:44,63,69`), so a naive workspace test script would resolve the wrong path. Direct source and compiled Node runs both passed 6/6.
- **Lint is not configured for unattended checks:** `apps/web/package.json:9` runs `next lint`; no ESLint config/dependency is checked in. Installed Next 15.5.14 prompts for configuration and exits 1. Build's “Linting and checking validity of types” line is not proof of a configured lint gate.
- **Clean dependency-installed build/typecheck passed.** Build logs contain “Dynamic server usage” messages caught/logged by `apps/web/lib/api.ts:31-45` while Next marks no-store pages dynamic; these did not fail the build. Google fonts are build-time external dependencies (`apps/web/app/layout.tsx:2-15`); offline reproducibility was not verified.
- **No Docker/CI/deployment package:** no Dockerfile, Compose, workflow, process-manager config, root production `start`, health orchestration, or container test exists. Individual API/web start scripts do exist (`apps/api/package.json:9`; `apps/web/package.json:8`), consistent with manual process-manager deployment instructions (`README.md:272-286`). Docker support is **Missing**, not “broken Dockerfiles.”
- **Docs reference absent files:** `README.md:27,38-40,312-313` links to nonexistent `docs/architecture.md` and `docs/implementation-status.md`; stage completion at `README.md:13-21` overstates current integrated behavior. There is no environment schema validation (`apps/api/src/env.ts:36-55`), `.env` loader stops at first file (`:17-21`), and `.env.example:1` defaults to simulation. Server-side fetch defaults directly to `127.0.0.1:8787` (`apps/web/lib/api.ts:23`), while browser proxy uses `API_PROXY_TARGET` (`apps/web/next.config.ts:5-11`); changing the documented proxy alone does not change SSR fetch destination. Next build-time rewrites/public variables also require deployment-time care.
- **Repository hygiene:** tracked `packages/shared/src/index.js` duplicates only part of TS exports, but is not the package entry point (`packages/shared/package.json:6-12`; `tsconfig.base.json:15`); tracked `apps/web/tsconfig.tsbuildinfo` is generated state. JSON fixture data is committed and used as the initial live store (`apps/api/data/store.json:1-40`; `store.ts:241-245`), and fresh stores seed simulated history (`store.ts:122-178`); no clean/demo-mode separation exists.

## Actual command output

Commands below ran on the audit date. Initial checkout commands failed for missing dependencies; all subsequent verification used the unchanged commit in `/tmp/dreamora-audit`. Exit codes were captured separately. Output excerpts retain substantive results; npm log-file notices and build chunk details are not evidence of application correctness.

### Original checkout, before dependency installation

```text
$ node --version
v24.20.0
$ npm --version
11.19.0
$ npm run typecheck
> dreamora@0.1.0 typecheck
> npm run build -w packages/shared && npm run typecheck -w apps/api && npm run typecheck -w apps/web
> @dreamora/shared@0.1.0 build
> tsc -p tsconfig.json
sh: 1: tsc: not found
npm error Lifecycle script `build` failed with error:
npm error code 127
[exit 127]

$ npm test
npm error Missing script: "test"
[exit 1]

$ npm run build
> dreamora@0.1.0 build
> npm run build -w packages/shared && npm run build -w apps/api && npm run build -w apps/web
> @dreamora/shared@0.1.0 build
> tsc -p tsconfig.json
sh: 1: tsc: not found
npm error Lifecycle script `build` failed with error:
npm error code 127
[exit 127]
```

### Isolated copy with locked dependencies

```text
$ npm ci --prefix /tmp/dreamora-audit --ignore-scripts --no-audit --no-fund
added 139 packages in 10s
[exit 0]
```

### Typecheck

```text
$ npm run typecheck

> dreamora@0.1.0 typecheck
> npm run build -w packages/shared && npm run typecheck -w apps/api && npm run typecheck -w apps/web


> @dreamora/shared@0.1.0 build
> tsc -p tsconfig.json


> @dreamora/api@0.1.0 typecheck
> tsc --noEmit


> @dreamora/web@0.1.0 typecheck
> tsc --noEmit


[exit 0]
```

### Root tests

```text
$ npm test
npm error Missing script: "test"
npm error
npm error To see a list of scripts, run:
npm error   npm run
npm error A complete log of this run can be found in: /home/sushanth/.npm/_logs/2026-11-23T17_33_32_369Z-debug-0.log

[exit 1]
```

### Existing source tests

```text
$ node --import tsx --test apps/api/src/workflow.test.ts
✔ video workflow is Comfy API prompt JSON (7.568864ms)
✔ video workflow keeps VAE configurable via token (3.641352ms)
✔ video workflow keeps text encoder configurable via token (1.269146ms)
✔ video generation does not silently fallback when Comfy submission fails (2.007031ms)
✔ comfy validation error formatting surfaces node-level details (0.661475ms)
✔ comfy validation formatting adds setup hints when node options are empty (0.307382ms)
ℹ tests 6
ℹ suites 0
ℹ pass 6
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 317.625934

[exit 0]
```

### Production build

```text
$ npm run build

> dreamora@0.1.0 build
> npm run build -w packages/shared && npm run build -w apps/api && npm run build -w apps/web


> @dreamora/shared@0.1.0 build
> tsc -p tsconfig.json


> @dreamora/api@0.1.0 build
> tsc -p tsconfig.json


> @dreamora/web@0.1.0 build
> next build

   ▲ Next.js 15.5.14

   Creating an optimized production build ...
 ✓ Compiled successfully in 8.9s
   Linting and checking validity of types ...
   Collecting page data ...
   Generating static pages (0/12) ...
[dreamora] fetch /api/projects failed: Dynamic server usage: Route /projects couldn't be rendered statically because it used revalidate: 0 fetch http://127.0.0.1:8787/api/projects /projects. See more info here: https://nextjs.org/docs/messages/dynamic-server-error
[dreamora] fetch /api/providers failed: Dynamic server usage: Route /providers couldn't be rendered statically because it used revalidate: 0 fetch http://127.0.0.1:8787/api/providers /providers. See more info here: https://nextjs.org/docs/messages/dynamic-server-error
[dreamora] fetch /api/reporting/usage failed: Dynamic server usage: Route /reports couldn't be rendered statically because it used revalidate: 0 fetch http://127.0.0.1:8787/api/reporting/usage /reports. See more info here: https://nextjs.org/docs/messages/dynamic-server-error
   Generating static pages (3/12) 
   Generating static pages (6/12) 
   Generating static pages (9/12) 
 ✓ Generating static pages (12/12)
[dreamora] fetch /api/runs failed: Dynamic server usage: Route /runs couldn't be rendered statically because it used revalidate: 0 fetch http://127.0.0.1:8787/api/runs /runs. See more info here: https://nextjs.org/docs/messages/dynamic-server-error
[dreamora] fetch /api/prompts failed: Dynamic server usage: Route /prompts couldn't be rendered statically because it used revalidate: 0 fetch http://127.0.0.1:8787/api/prompts /prompts. See more info here: https://nextjs.org/docs/messages/dynamic-server-error
[dreamora] fetch /api/providers failed: Dynamic server usage: Route /studio couldn't be rendered statically because it used revalidate: 0 fetch http://127.0.0.1:8787/api/providers /studio. See more info here: https://nextjs.org/docs/messages/dynamic-server-error
[dreamora] fetch /api/prompts failed: Dynamic server usage: Route /studio couldn't be rendered statically because it used no-store fetch http://127.0.0.1:8787/api/prompts /studio. See more info here: https://nextjs.org/docs/messages/dynamic-server-error
[dreamora] fetch /api/projects failed: Dynamic server usage: Route /studio couldn't be rendered statically because it used no-store fetch http://127.0.0.1:8787/api/projects /studio. See more info here: https://nextjs.org/docs/messages/dynamic-server-error
   Finalizing page optimization ...
   Collecting build traces ...

Route (app)                                 Size  First Load JS
┌ ○ /                                    3.99 kB         149 kB
├ ○ /_not-found                            987 B         103 kB
├ ○ /models                              1.85 kB         147 kB
├ ƒ /projects                              172 B         150 kB
├ ƒ /prompts                               172 B         150 kB
├ ƒ /providers                             172 B         150 kB
├ ƒ /reports                              3.5 kB         148 kB
├ ƒ /runs                                1.85 kB         147 kB
├ ○ /settings                            1.85 kB         147 kB
└ ƒ /studio                              6.28 kB         154 kB
+ First Load JS shared by all             102 kB
  ├ chunks/18-90b700ea37b686a2.js          46 kB
  ├ chunks/87c73c54-24122e7b92478d00.js  54.2 kB
  └ other shared chunks (total)          1.92 kB


○  (Static)   prerendered as static content
ƒ  (Dynamic)  server-rendered on demand


[exit 0]
```

### Lint and compiled tests

```text
$ npm run lint
> dreamora@0.1.0 lint
> npm run lint -w apps/web
> @dreamora/web@0.1.0 lint
> next lint
`next lint` is deprecated and will be removed in Next.js 16.
? How would you like to configure ESLint?
  Strict (recommended)
  Base
  Cancel
npm error Lifecycle script `lint` failed with error:
npm error code 1
[exit 1; no configuration was selected or written]

$ node --test apps/api/dist/workflow.test.js
✔ video workflow is Comfy API prompt JSON (11.992321ms)
✔ video workflow keeps VAE configurable via token (1.675012ms)
✔ video workflow keeps text encoder configurable via token (3.626014ms)
✔ video generation does not silently fallback when Comfy submission fails (5.266978ms)
✔ comfy validation error formatting surfaces node-level details (0.685177ms)
✔ comfy validation formatting adds setup hints when node options are empty (0.292664ms)
ℹ tests 6
ℹ suites 0
ℹ pass 6
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 108.128961
[exit 0]
```

### Local boot and HTTP smoke checks

In the temporary copy, a Python harness started `npm run dev` with `HOST=127.0.0.1`, default ports, and no `.env`. It requested the proxy/runtime endpoint and every application route, then stopped only its process group. This verifies HTTP serving, not hydration, visual correctness, or browser event behavior.

```text
$ npm run dev
> npm run build -w packages/shared && concurrently "npm run dev -w packages/shared" "npm run dev -w apps/api" "npm run dev -w apps/web"
[HTTP probe output]
dev /api/runtime 200 {"comfyEnabled":false,"comfyUrl":null,"comfyImageWorkflowPath":null,"comfyVideoWorkflowPath":null}
dev /studio 200
dev /reports 200
dev /settings 200
dev /projects 200
dev /prompts 200
dev /providers 200
dev /runs 200
dev /models 200
dev / 200
[Stopped deliberately with SIGTERM after checks; not a dev-server failure.]
```

A separate harness started the production API as `PORT=18787 HOST=127.0.0.1 COMFY_ENABLED=0 node apps/api/dist/server.js` in the temporary repository. Actual response output (irrelevant UUIDs omitted):

```text
GET /health
200 {"ok":true}

POST /api/studio/plan {"prompt":42,"mode":"image"}
500 {"error":"(value ?? \"\").trim is not a function"}

POST /api/mcp {"jsonrpc":"2.0","id":1,"method":"initialize"}
200 {"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-03-26","serverInfo":{"name":"dreamora-orchestrator","version":"0.1.0-stage6"},"capabilities":{"tools":true}}}

POST /api/mcp {"jsonrpc":"2.0","method":"notifications/initialized"}
404 {"jsonrpc":"2.0","id":null,"error":{"code":-32601,"message":"Unsupported method: notifications/initialized"}}

POST /api/mcp {"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"dreamora.search_memory","arguments":{"mode":"INVALID","query":""}}}
200

POST /api/generation/start {"mode":"video","prompt":"audit smoke","model":"wan","aspectRatio":"16:9","quality":"Standard"}
200 {"status":"queued","backend":"simulated","fallbackReason":null,"workflowPath":null,...}
GET /api/generation/<returned jobId> [after 6 seconds]
200 {"status":"completed","backend":"simulated","error":null,"outputSummary":"simulated video clip","workflowPath":null,"outputs":[],"policy":{"policyVersion":"stage6-v1","shouldRegenerate":false,"severity":"low","reasons":[{"id":"healthy-run","severity":"low","message":"Run passed policy checks."}],"suggestedAdjustments":{},"nextAction":"accept_result"},...}

POST /api/assets/upload [multipart: file first, filename audit.png, MIME image/png, 100000 x bytes; scope global]
201 {"scope":"global","projectId":null,"filename":"audit.png","mimeType":"image/png","sizeBytes":100000,"role":"secondary","weight":0.5,...}
```

The upload was intentionally invalid image data. No image decoder, real Comfy service, or provider was contacted. Fixture changes and uploaded bytes stayed under the temporary copy; the original JSON store was untouched.

### Local validator bypass diagnostic

After building, a temporary Node script imported `createComfyOrSimulatedJob` from `apps/api/dist/generation.js`, set `COMFY_ENABLED=1` and `COMFY_IMAGE_WORKFLOW_PATH=/tmp/dreamora-invalid-workflow.json`, wrote the graph below to that temporary path, and replaced `globalThis.fetch` with a recorder returning HTTP 200 `{"prompt_id":"audit-mock"}`. It invoked the helper with image mode, prompt/model `test`, ratio `1:1`, quality `Standard`.

Actual recorded request/result:

```json
{
  "probe": "invalid graph submission with fake Comfy response",
  "status": "running",
  "requests": [
    {
      "url": "http://127.0.0.1:8188/prompt",
      "body": {
        "prompt": {
          "1": {"class_type":"NotARealNode","inputs":{"self":["1",999]}},
          "2": {"class_type":"KSampler","inputs":{"model":["404",-1]}}
        }
      }
    }
  ]
}
```

Only the fetch response was mocked for this diagnostic. The absence of local validation is demonstrated; real remote acceptance is explicitly untested.

## Prioritized defect list

Priority is relative to fulfilling the six architecture claims. “P0” here means broken/fake or a claim-blocking omission, not necessarily an active production incident. Each item points to the concrete evidence above and to its implementation location.

### P0 — broken/fake

1. **Implement executable natural-language DAG planning or correct the claim.** Current planner produces keyword recipes that executor ignores; FLUX display names default to SDXL. `apps/api/src/planner.ts:7-30,164-332`; `apps/api/src/server.ts:121-138,1320-1330`.
2. **Add a real local Comfy schema/graph validator.** Unknown classes, required inputs, link existence/slot/type checks, API-format shape, and cycles all lack runtime enforcement. `apps/api/src/generation.ts:395-414`; bypass diagnostic above.
3. **Implement the missing structured-error LLM repair loop and measurable outcomes.** Preserve errors, cap actual repair attempts, and record pass-1 versus repaired success. Current code only formats errors and recommends retries. `apps/api/src/generation.ts:202-281,635-657`; `apps/api/src/server.ts:1362-1381`.
4. **Stop treating simulation/zero artifacts as real success.** Disabled-Comfy video bypasses fail-fast; failed images can become successful simulations; policy accepts empty simulated outputs, and persisted output counts are forced positive. `apps/api/src/generation.ts:620-621,635-657,761-790`; `apps/api/src/server.ts:1351-1359,1385-1398`; `apps/api/src/policy.ts:139-145`.
5. **Repair reference generation from the UI through the executor.** UI cannot create a primary asset; bundled graphs cannot consume references; no Comfy input-upload mapping exists. `apps/web/components/studio-workbench.tsx:231-235,320-322,506-537`; `apps/api/src/generation.ts:328-335`; both bundled templates.
6. **Replace/complete the RPC adapter for the MCP claim.** Official SDK/transport absent; initialized notification, tool result envelopes, capability shape, and schema enforcement are incomplete. Preserve the real execution handlers. `apps/api/package.json:12-21`; `apps/api/src/mcp.ts:220-241,252-332`; `apps/api/src/server.ts:1573-1583`.
7. **Implement embedding-backed persistent memory or label the feature TF-IDF retrieval.** Current matching is real lexical search, but no learned embeddings, persistent vector index, asset retrieval, or LLM RAG exists. `apps/api/src/semantic.ts:79-173,208-214`; `apps/api/src/server.ts:787-825`.
8. **Remove unsupported live capability/status/secret claims.** Provider boolean toggles are not credentials/adapters; sidebar connection status and report totals are hardcoded. `apps/web/components/stage3-actions.tsx:299-315`; `apps/web/app/providers/page.tsx:73-77`; `apps/web/components/workspace-shell.tsx:94-104`; `apps/web/components/reports-content.tsx:286-297`.

### P1 — fragile/untested

1. **Wire a repeatable root test command, unattended lint configuration, and CI.** Six direct tests pass, but `npm test` is missing and lint prompts/fails. Add meaningful coverage for graph semantics, repair limits, API/MCP lifecycle, references, real/simulated output differences, persistence failure/recovery, and browser create/generate flows. `package.json:9-13`; `apps/web/package.json:9`; `apps/api/src/workflow.test.ts:43-163`.
2. **Persist/recover jobs and output manifests; bound job lifetime/concurrency.** Restart loses tracking/artifacts, old active jobs can be evicted, and Comfy outages poll forever. `apps/api/src/generation.ts:94-99,432-448,565-578,692-701`; `apps/api/src/store.ts:34-54`.
3. **Make storage and cascades resilient.** Atomic writes, corruption preservation, schema validation, retryable write queue, and consistent file/metadata operations are absent. `apps/api/src/store.ts:186-280`; `apps/api/src/server.ts:272-297,692-711`.
4. **Unify policy configuration with real retry execution and durable counters/scores.** Evaluating advice consumes retry budget; configured policies do not govern the generation evaluator; GET score loses persisted scores after restart. `apps/api/src/scoring.ts:30,70,142-199`; `apps/api/src/server.ts:945-978,1164-1188,1362-1405`.
5. **Add runtime request schemas and artifact checks.** Wrong field types cause 500, refs truncate silently, image bytes are not validated, and model/template substitution is fragile. `apps/api/src/server.ts:106-107,576-585,1233-1249`; `apps/api/src/generation.ts:345-376`.
6. **Fix asynchronous form lifecycle and Studio monitoring.** Capture the form before await; retain/recover job identity, handle transient polling failures, and reconcile client timeout with backend cancellation. `apps/web/components/stage3-actions.tsx:60-67,192-199,256-263`; `apps/web/components/studio-workbench.tsx:287-315`.
7. **Expose truthful offline/configuration/reporting behavior.** Separate demo fallbacks and seed runs, meter actual artifacts, use real date windows, probe health, and align SSR/proxy configuration. `apps/web/lib/api.ts:23-104`; `apps/api/src/server.ts:198-213,718-755`; `apps/api/src/store.ts:147-178`.
8. **Finish retrieval scope and context use.** Apply project/mode filters, avoid rebuilding the whole corpus on each query, exclude fake runs from learning, and connect retrieval/planning to generation. `apps/api/src/server.ts:787-835,839,900-928`; `apps/web/components/studio-workbench.tsx:10-18,319-352`.
9. **Gate exposure with the documented hardening work.** Authentication, access control, quotas, and restricted network defaults remain absent; local trusted use is the current supported security boundary. `apps/api/src/server.ts:60-62,1649-1650`; `README.md:23-25`.
10. **Verify real Comfy image/video generation and deployment reproducibility.** Validate installed node/model inventories, reference path handling, output media playback, documented Node versions, and offline font/build behavior. Existing checks establish compilation and HTTP boot only. `apps/api/workflows/comfy-template.json:1-86`; `apps/api/workflows/comfy-video-template.json:1-161`; `apps/web/app/layout.tsx:2-15`.

### P2 — polish

1. Restore/replace absent architecture/status docs and reconcile stage-complete claims with this audit. `README.md:13-27,38-40,312-313`.
2. Restore navigation to existing routes, implement or remove inert report/provider controls, and distinguish settings text from editable settings. `apps/web/components/workspace-shell.tsx:9-29`; `apps/web/app/reports/page.tsx:13-20`; `apps/web/app/providers/page.tsx:15-29`; `apps/web/app/settings/page.tsx:1-60`.
3. Share API contracts rather than duplicate them; remove stale generated JS/build metadata from source control when appropriate. `apps/web/lib/client-api.ts:262-418`; `apps/api/src/planner.ts:7-30`; `packages/shared/src/index.js`; `apps/web/tsconfig.tsbuildinfo`.
4. Document a production start/health/process-manager workflow or supply Docker/Compose and CI assets if those deployment methods are intended. Current support is manual host deployment, with separate workspace start scripts. `package.json:9-13`; `apps/api/package.json:9`; `apps/web/package.json:8`; `README.md:272-286`.
5. Improve small-screen/accessibility behavior of fixed provider grids and hover-only reference delete controls; verify in a browser before claiming UI quality. `apps/web/app/providers/page.tsx:33-44`; `apps/web/components/studio-workbench.tsx:526-531`.
