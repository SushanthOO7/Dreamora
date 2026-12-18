import "./env.js";
import { readFile } from "node:fs/promises";
import * as z from "zod/v4";
import { getComfyUIClient } from "./comfy-client.js";
import { initStore, getStore } from "./store.js";
import { getPromptMemory } from "./memory.js";
const input=z.strictObject({projectId:z.string().trim().min(1).max(200).optional(),kind:z.enum(["template","reference"]),mode:z.enum(["image","video"]),intentText:z.string().trim().min(1).max(16000),policyTags:z.array(z.string().trim().min(1).max(200)).max(100),workflowJson:z.json(),referenceSpec:z.strictObject({assetId:z.string().min(1),mimeType:z.string().min(1),role:z.enum(["primary","secondary"]),weight:z.number().min(0).max(1),description:z.string().trim().min(1).max(8000)}).optional()});
const file=process.argv[2];
if (!file) throw new Error("Usage: npm run memory:ingest -w apps/api -- record.json (curated template or reference; workflow records require successful execution)");
try {
  const record=input.parse(JSON.parse(await readFile(file,"utf8")));
  if(record.projectId || record.kind === "reference") {
    await initStore();
    if(record.projectId && !getStore().projects.some(p=>p.id===record.projectId)) throw new Error("Unknown projectId");
    if(record.kind === "reference") {
      const asset=getStore().assets.find(a=>a.id===record.referenceSpec?.assetId);
      if(!asset || (asset.projectId??null)!==(record.projectId??null) || asset.mimeType!==record.referenceSpec?.mimeType) throw new Error("Reference must identify an existing asset with matching project scope and MIME type");
    }
  }
  const catalog=await getComfyUIClient().getObjectInfo();
  const result=await getPromptMemory().remember(record,catalog.objectInfo);
  if (!result.stored) throw new Error(result.reason);
  console.log(JSON.stringify(result));
} finally { await getPromptMemory().close(); }
