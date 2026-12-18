import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool, type PoolClient } from "pg";
import type { MemoryRecord, MemoryMatch, MemoryScope } from "./memory.js";
export interface MemoryRepository {
  put(record: MemoryRecord & { embedding: number[]; embeddingModel: string; contentHash: string; searchText: string }): Promise<string>;
  search(query: { text: string; embedding: number[]; embeddingModel: string; mode: "image" | "video"; limit: number; scope?: MemoryScope }): Promise<MemoryMatch[]>;
  deleteProject(projectId: string): Promise<void>;
  deleteReference(assetId: string): Promise<void>;
  close(): Promise<void>;
}
export async function migrateMemory(pool: Pool): Promise<void> {
  const sql = await readFile(new URL("../migrations/001_prompt_memory.sql", import.meta.url), "utf8");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(184263, 1)");
    await client.query(sql);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}
export function createMemoryPool(connectionString: string): Pool {
  return new Pool({ connectionString, max: 4, connectionTimeoutMillis: 2000, idleTimeoutMillis: 10000, statement_timeout: 5000, query_timeout: 6000, application_name: "dreamora-memory" });
}
export class PostgresMemoryRepository implements MemoryRepository {
  constructor(readonly pool: Pool) {
    pool.on("error", () => { console.warn("[memory] idle PostgreSQL connection failed"); });
  }
  async put(record: Parameters<MemoryRepository["put"]>[0]): Promise<string> {
    return this.withProjectLock(record.projectId??null,async client=>{
    if (record.projectId && (await client.query("SELECT 1 FROM prompt_memory_deleted_projects WHERE project_id=$1",[record.projectId])).rowCount) throw new Error("Project was deleted; memory writeback refused");
    const result = await client.query<{ id: string }>(`
      INSERT INTO prompt_memory (id,kind,mode,intent_text,policy_tags,workflow_json,reference_spec,embedding,embedding_model,embedding_dimensions,content_hash,search_text,validation_passed,project_id,source_run_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8::vector,$9,$10,$11,$12,true,$13,$14)
      ON CONFLICT (content_hash,embedding_model,embedding_dimensions) DO UPDATE SET
        validation_passed=true, workflow_json=EXCLUDED.workflow_json, reference_spec=EXCLUDED.reference_spec,
        embedding=EXCLUDED.embedding, search_text=EXCLUDED.search_text
      RETURNING id`, [randomUUID(),record.kind,record.mode,record.intentText,record.policyTags,JSON.stringify(record.workflowJson),record.referenceSpec ? JSON.stringify(record.referenceSpec) : null,JSON.stringify(record.embedding),record.embeddingModel,record.embedding.length,record.contentHash,record.searchText,record.projectId??null,record.sourceRunId??null]);
    return result.rows[0].id;
    });
  }
  async search(query: Parameters<MemoryRepository["search"]>[0]): Promise<MemoryMatch[]> {
    const result = await this.pool.query(`
      WITH eligible AS MATERIALIZED (
        SELECT * FROM prompt_memory WHERE validation_passed = true AND embedding_model=$3 AND embedding_dimensions=$4 AND mode=$5 AND project_id IS NOT DISTINCT FROM $8::text AND ($9::text[] IS NULL OR kind=ANY($9))
      ), semantic AS (
        SELECT id, row_number() OVER (ORDER BY embedding <=> $1::vector, id) AS rank
        FROM eligible ORDER BY embedding <=> $1::vector, id LIMIT $6
      ), lexical AS (
        SELECT id, row_number() OVER (ORDER BY ts_rank_cd(content_tsv,websearch_to_tsquery('english',$2)) DESC,id) AS rank
        FROM prompt_memory WHERE validation_passed=true AND embedding_model=$3 AND embedding_dimensions=$4 AND mode=$5 AND project_id IS NOT DISTINCT FROM $8::text AND ($9::text[] IS NULL OR kind=ANY($9)) AND content_tsv @@ websearch_to_tsquery('english',$2)
        ORDER BY ts_rank_cd(content_tsv,websearch_to_tsquery('english',$2)) DESC,id LIMIT $6
      ), fused AS (
        SELECT COALESCE(s.id,l.id) id, COALESCE(1.0/(60+s.rank),0)+COALESCE(1.0/(60+l.rank),0) AS score
        FROM semantic s FULL OUTER JOIN lexical l ON s.id=l.id
      )
      SELECT e.id,e.kind AS source,e.intent_text AS title,e.intent_text AS text,e.workflow_json AS "workflowJson",e.reference_spec AS "referenceSpec",e.policy_tags AS "policyTags",f.score::float8
      FROM fused f JOIN eligible e ON e.id=f.id ORDER BY f.score DESC,e.id LIMIT $7`,
      [JSON.stringify(query.embedding),query.text,query.embeddingModel,query.embedding.length,query.mode,Math.max(50,query.limit*10),query.limit,query.scope?.projectId??null,query.scope?.kinds??null]);
    return result.rows as MemoryMatch[];
  }
  private async withProjectLock<T>(projectId: string|null, action: (client: PoolClient)=>Promise<T>): Promise<T> {
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      if(projectId) await client.query("SELECT pg_advisory_xact_lock(hashtextextended('dreamora-memory-project:' || $1,0))",[projectId]);
      const result=await action(client);await client.query("COMMIT");return result;
    } catch(error) {await client.query("ROLLBACK");throw error;}
    finally {client.release();}
  }
  async deleteProject(projectId: string): Promise<void> {
    await this.withProjectLock(projectId,async client=>{
      await client.query("INSERT INTO prompt_memory_deleted_projects(project_id) VALUES($1) ON CONFLICT DO NOTHING",[projectId]);
      await client.query("DELETE FROM prompt_memory WHERE project_id=$1",[projectId]);
    });
  }
  async deleteReference(assetId: string): Promise<void> { await this.pool.query("DELETE FROM prompt_memory WHERE reference_spec->>'assetId'=$1",[assetId]); }
  async close(): Promise<void> { await this.pool.end(); }
}
