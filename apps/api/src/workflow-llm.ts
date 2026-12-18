import { isRecord, type ComfyObjectInfo } from "@dreamora/shared";
import type { RepairRequest, WorkflowLLM } from "./workflow-repair.js";

export type WorkflowLLMConfig = { baseUrl: string; model: string; apiKey?: string; timeoutMs?: number; goal?: string };
/** OpenAI-compatible Chat Completions JSON boundary; no network calls until explicitly configured. */
export class OpenAICompatibleWorkflowLLM implements WorkflowLLM {
  constructor(private readonly config: WorkflowLLMConfig) {}
  private async complete(instruction: string, payload: unknown, signal?: AbortSignal): Promise<unknown> {
    const response = await fetch(`${this.config.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(this.config.apiKey ? { authorization: `Bearer ${this.config.apiKey}` } : {}) },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(this.config.timeoutMs ?? 30_000)]) : AbortSignal.timeout(this.config.timeoutMs ?? 30_000),
      body: JSON.stringify({ model: this.config.model, temperature: 0, response_format: { type: "json_object" }, messages: [{ role: "system", content: instruction }, { role: "user", content: JSON.stringify(payload) }] })
    });
    if (!response.ok) throw new Error(`Workflow LLM request failed with HTTP ${response.status}`);
    const body: unknown = await response.json();
    const choices = isRecord(body) && Array.isArray(body.choices) ? body.choices : [];
    const first = choices[0];
    const message = isRecord(first) ? first.message : undefined;
    const content = isRecord(message) ? message.content : undefined;
    if (typeof content !== "string") throw new Error("Workflow LLM response missing JSON message content");
    try { return JSON.parse(content); } catch { throw new Error("Workflow LLM returned invalid JSON"); }
  }
  async generate(input: { prompt: string; template: unknown; objectInfo: ComfyObjectInfo; signal?: AbortSignal }): Promise<unknown> {
    const { signal, ...payload } = input;
    return this.complete("Return only a ComfyUI API-format DAG object keyed by node IDs. Use only supplied object_info classes, input schemas, installed filename choices and compatible output slots. Preserve the requested prompt and output modality. Include a terminal save/output node. No UI graph JSON or prose.", payload, signal);
  }
  async repair(input: RepairRequest): Promise<unknown> {
    const { signal, ...payload } = input;
    return this.complete("Repair only invalid nodes/edges described by validationErrors. Return JSON {\"nodes\": {\"nodeId\": replacementNodeOrNull}}. Existing nodes outside allowedNodeIds are protected and MUST NOT change. Null deletes an invalid node. New nodes are allowed only when allowNewNodes=true. Preserve user intent and valid nodes. Use only the supplied object_info definitions. Return an empty nodes object if no permitted repair is possible.", { ...payload, goal: this.config.goal }, signal);
  }
}
export function getWorkflowLLM(goal?: string): WorkflowLLM | undefined {
  const baseUrl = process.env.WORKFLOW_LLM_BASE_URL?.trim(), model = process.env.WORKFLOW_LLM_MODEL?.trim();
  if (!baseUrl && !model) return undefined;
  if (!baseUrl || !model) throw new Error("Configure both WORKFLOW_LLM_BASE_URL and WORKFLOW_LLM_MODEL");
  return new OpenAICompatibleWorkflowLLM({ baseUrl, model, apiKey: process.env.WORKFLOW_LLM_API_KEY, goal });
}
