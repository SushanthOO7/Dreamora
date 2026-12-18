CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE IF NOT EXISTS prompt_memory (
  id uuid PRIMARY KEY,
  source_run_id text,
  kind text NOT NULL CHECK (kind IN ('workflow','template','reference')),
  mode text NOT NULL CHECK (mode IN ('image','video')),
  project_id text,
  intent_text text NOT NULL CHECK (length(trim(intent_text)) > 0),
  policy_tags text[] NOT NULL DEFAULT '{}',
  workflow_json jsonb NOT NULL,
  reference_spec jsonb,
  embedding vector NOT NULL,
  embedding_model text NOT NULL,
  embedding_dimensions integer NOT NULL CHECK (embedding_dimensions > 0),
  content_hash text NOT NULL,
  search_text text NOT NULL,
  content_tsv tsvector GENERATED ALWAYS AS (to_tsvector('english'::regconfig, search_text)) STORED,
  validation_passed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (vector_dims(embedding) = embedding_dimensions),
  CHECK (vector_norm(embedding) > 0),
  CHECK (jsonb_typeof(workflow_json) = 'object'),
  CHECK (kind <> 'reference' OR jsonb_typeof(reference_spec) = 'object'),
  UNIQUE (content_hash, embedding_model, embedding_dimensions)
);
CREATE INDEX IF NOT EXISTS prompt_memory_scope_idx ON prompt_memory (embedding_model, embedding_dimensions, mode) WHERE validation_passed = true;
CREATE INDEX IF NOT EXISTS prompt_memory_fts_idx ON prompt_memory USING gin (content_tsv) WHERE validation_passed = true;
-- Exact cosine search deliberately supports multiple model dimensions without an
-- unsafe cross-model ANN index. Add model-specific partial HNSW indexes at scale.

CREATE INDEX IF NOT EXISTS prompt_memory_project_idx ON prompt_memory(project_id);

-- Prevent an in-flight completion from recreating memory after project deletion.
CREATE TABLE IF NOT EXISTS prompt_memory_deleted_projects (
  project_id text PRIMARY KEY,
  deleted_at timestamptz NOT NULL DEFAULT now()
);
