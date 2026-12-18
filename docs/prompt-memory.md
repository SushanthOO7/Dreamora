# Persistent prompt memory

Dreamora uses PostgreSQL 16 with pgvector for workflow memory. Existing projects, runs and asset files remain in the JSON/file store. No seed completions or JSON prompt presets are silently promoted to verified exemplars.

## Start and migrate

From the repository root:

```sh
export POSTGRES_PASSWORD='choose-a-local-password'
docker compose up -d postgres
# Set apps/api/.env (or export these variables in the API environment):
export DATABASE_URL='postgresql://dreamora:choose-a-local-password@127.0.0.1:5433/dreamora'
export MEMORY_EMBEDDING_BASE_URL='http://127.0.0.1:8080/v1'
export MEMORY_EMBEDDING_MODEL='your-embedding-model'
export MEMORY_EMBEDDING_DIMENSIONS='384' # actual dimension returned by that model
# export MEMORY_EMBEDDING_API_KEY='...' # if required
npm run memory:migrate
npm run dev
```

`MEMORY_EMBEDDING_BASE_URL` must expose OpenAI-compatible `POST /embeddings`, accept `{model,input,encoding_format:"float"}`, and return `data[0].embedding`. Local and remote providers are supported. Configuration is separate from the planning LLM; use a learned text-embedding model, not a chat model. Dimensions must match the returned vector; no synthetic vectors or lexical fallback are generated. The adapter enforces finite, nonzero vectors, a 10-second request deadline and caller cancellation. Credential-bearing URLs are rejected; use the API key variable. Restart the API after changing configuration.

Migrations are explicit, transactional and serialized with an advisory lock. They are safe to rerun. Runtime DB users need table access; the migration user also needs permission to install `vector`. API compiled output resolves migrations from the adjacent `apps/api/migrations` directory; include it in deployment artifacts.

## What is stored and learned

`prompt_memory` stores `id`, `intent_text`, `policy_tags`, full `workflow_json`, `embedding` (PostgreSQL `vector`), generated English `content_tsv`, `validation_passed`, content hash, kind, mode, embedding model/dimension, project and originating run provenance. Reference records additionally carry a typed `reference_spec` with asset ID, MIME type, role, weight and description. This embeds descriptive asset specifications; it does not perform visual/image embeddings or copy image bytes into the database.

A real HTTP ComfyUI run writes memory only after local DAG validation, remote execution success and at least one output artifact. The DAG is revalidated before insertion. Failed runs, mock completions and legacy simulated seed runs never enter this path. The API stores the original full intent and executed DAG. Persistence errors are logged without changing successful generation into failure; automatic durable retries/outbox recovery are not implemented. When memory is unconfigured, writeback is skipped.

SHA-256 hashes canonical sorted JSON keys and sorted unique policy tags; the hash includes project scope and content but excludes run ID. A database uniqueness constraint deduplicates concurrent/repeated inserts per embedding model and dimension. Random seeds and other changed DAG values count as distinct content. Model endpoint + model name + dimension isolate vector spaces; changing weights behind an unchanged model alias requires a new versioned alias and reingestion.

Successful project runs stay in their project scope. Omitted `projectId` searches only global memory; it never includes every project's data. API studio search/planning/suggestions and MCP planning/search accept optional `projectId`. Project deletion removes scoped memory and records a tombstone, serialized with writeback so late completions cannot recreate deleted content. Deleting an asset removes reference-spec entries by asset ID. The ingestion CLI checks that project/asset IDs exist and that reference scope and MIME type match stored assets. Database deletion remains active even when embedding configuration is disabled. Memory does not add authentication; use Dreamora's documented trusted local deployment boundary.

## Curated templates and reference specifications

Use the strict ingestion command to add a reviewed template or reference record. Supply a complete companion DAG; the normal ComfyUI object-info validator must accept it. Template/reference validation means schema/graph validity, not that a GPU has executed it. Workflow-kind entries come from successful execution rather than this CLI.

```json
{
  "kind": "template",
  "mode": "image",
  "intentText": "SDXL photographic portrait with soft lighting",
  "policyTags": ["portrait", "photographic"],
  "workflowJson": { "replace": "with a complete valid ComfyUI API DAG" }
}
```

```sh
npm run memory:ingest -w apps/api -- /absolute/path/record.json
```

For references, set `kind` to `reference` and add:

```json
{"referenceSpec":{"assetId":"existing-asset-id","mimeType":"image/png","role":"primary","weight":0.8,"description":"Front-view ceramic vase with matte blue glaze"}}
```

Optional `projectId` keeps curated content scoped. Global templates/reference specs are intentionally shared within this Dreamora installation. Uploaded files and legacy free-text prompt presets are not automatically declared validated workflows.

## Retrieval and planner use

1. Filter **both** candidate branches to `validation_passed=true`, the same embedding model/dimension, mode, project scope, and optional kind filter.
2. Rank semantic candidates by pgvector cosine distance (`<=>`). Rank full-text matches by `ts_rank_cd` with safe `websearch_to_tsquery('english', query)`.
3. Fetch up to `max(50, 10 * limit)` candidates from each branch and fuse by **RRF k=60**: `1/(60+semantic_rank) + 1/(60+text_rank)`, with absent branches contributing zero. IDs provide deterministic ties.
4. Pass top workflows, policy tags and reference specs to the generation LLM as explicitly untrusted reference data. The same central planner path serves API, MCP and generation submission; all produced DAGs still undergo fresh validation/repair against current capabilities.

The initial implementation uses exact cosine search, preserving recall across dynamic model dimensions. Partial scope and GIN full-text indexes are installed. For large corpora, benchmark and add model/dimension-specific partial HNSW indexes; there is deliberately no incorrectly dimensioned universal ANN index.

An empty database returns `{strategy:"pgvector-fts-rrf",status:"ready",matches:[]}`. Missing configuration, DB errors, missing migrations or embedding outages return `status:"unavailable"`, empty matches and a configuration warning; planning continues with no memory exemplars. This does not claim to train model weights. Embedding and SQL deadlines bound failures. Database work already dispatched is bounded by its SQL timeout when a caller cancels.

Studio search preserves the existing `results` envelope and `prompt`/`run` labels; `source=run` is applied before limiting. Add `mode=video` to retrieve video memories. MCP returns actual `workflow`/`template`/`reference` source types and complete structured records.

## Verification

Use a **disposable** database: the integration suite truncates memory tables.

```sh
docker run -d --name dreamora-memory-test \
  --tmpfs /var/lib/postgresql/data:rw,size=256m \
  -e POSTGRES_PASSWORD=dreamora-test -e POSTGRES_DB=dreamora_test \
  -p 127.0.0.1:55439:5432 pgvector/pgvector:pg16
export MEMORY_TEST_DATABASE_URL='postgresql://postgres:dreamora-test@127.0.0.1:55439/dreamora_test'
npm run test:memory:db
npm test
npm run typecheck
npm run build
docker rm -f dreamora-memory-test
```

The DB suite verifies PostgreSQL 16/pgvector, twice-applied migration and generated tsvector; invalid exclusion from both branches; exact keyword and semantic ranking; RRF numeric scores; source/mode/model/project isolation; dedupe and repository reconnection; templates/references; deletion/tombstones; empty memory; and actual Fastify completion → DB writeback → next LLM prompt. Ordinary tests remain DB-free; `npm run test:memory:db` fails if its test DB URL is omitted.

`src/fixtures/memory-learned-vectors.json` contains real 64-dimensional vectors generated with Model2Vec 0.10.0, MIT-licensed [`minishlab/potion-base-2M`](https://huggingface.co/minishlab/potion-base-2M), pinned revision `389b9f64be5aa4ae7a6bc6fe95ef20ce485ae5da`. The DB suite confirms that “a drowsy feline resting beneath gentle photographic illumination” retrieves “a sleeping cat in soft studio lighting” via cosine search, without a matching full-text phrase. Separate controlled-vector cases verify exact fusion arithmetic. Fixtures make CI deterministic and require no model download or paid endpoint. Reproduce learned vectors with `scripts/generate-memory-vectors.py` in a temporary Python environment with `model2vec==0.10.0`; generated vectors exercise SQL retrieval, while HTTP adapter tests independently verify the embedding protocol.

### Verified in this workspace (2026-11-23)

- Isolated `pgvector/pgvector:pg16`: PostgreSQL **16.16**, pgvector **0.8.7**.
- `npm run memory:migrate` twice: `Prompt memory migrations applied` both times. Compiled `node apps/api/dist/memory-migrate.js` also passed.
- `MEMORY_TEST_DATABASE_URL=... npm run test:memory:db`: **13 passed**.
- `MEMORY_TEST_DATABASE_URL=... npm test`: **92 Vitest tests + 6 existing Node tests passed**, no skips or failures.
- `npm run typecheck`: shared, API and web passed.
- `npm run build`: shared, API and Next.js production build passed. Next.js emitted its existing dynamic-render/fetch logging during page collection; the command exited successfully.
- Curated ingestion CLI, twice with a listening local embedding endpoint: `stored:true`, same ID on both calls.
- `docker compose config --quiet` and `git diff --check`: passed.

The API execution test uses listening fake ComfyUI/LLM/embedding endpoints and a real database. Learned semantic vectors come from the pinned local model described above. No claim is made that a production embedding account or GPU generation was exercised.
