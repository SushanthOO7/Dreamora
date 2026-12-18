# Persistent workflow memory

Use a dedicated PostgreSQL/pgvector repository alongside the existing JSON UI store. Store validated workflow, template, and reference-spec records with model-scoped embeddings, generated full-text content, and content-hash deduplication. Retrieve independently ranked cosine and full-text candidates, fusing ranks with k=60. Never retrieve validation failures.

Inject embeddings/repository for deterministic tests. Production uses an explicitly configured OpenAI-compatible embeddings endpoint, with no fabricated vectors or lexical fallback. Surface unavailable memory as empty, degraded results so planning remains usable. Feed retrieved DAGs/specs as untrusted reference context to all planning entry points. Learn only from successful real Comfy completions; expose an explicitly validated ingestion boundary for curated templates and reference specs.

Verify migrations twice on an isolated pgvector:pg16 container, database ranking/filtering/deduplication/restart tests, endpoint boundary tests, planner/writeback tests, then all tests/typecheck/build. Document configuration, migration commands, ingestion, and operational limits.
