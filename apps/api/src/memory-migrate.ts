import "./env.js";
import { createMemoryPool, migrateMemory } from "./memory-repository.js";
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
const pool=createMemoryPool(process.env.DATABASE_URL);
try { await migrateMemory(pool); console.log("Prompt memory migrations applied"); }
finally { await pool.end(); }
