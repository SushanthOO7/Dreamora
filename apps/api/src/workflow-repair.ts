import { isRecord, validateComfyWorkflow, type ComfyObjectInfo, type ComfyWorkflow, type WorkflowValidationError } from "@dreamora/shared";

export type ValidationPass = { attempt: number; errors: WorkflowValidationError[] };
export type WorkflowRepairResult = {
  dag: unknown;
  initialValid: boolean;
  finalValid: boolean;
  repairAttempts: number;
  validationErrors: WorkflowValidationError[];
  validationHistory: ValidationPass[];
  repairError?: string;
};
export type RepairRequest = {
  dag: unknown;
  objectInfo: ComfyObjectInfo;
  validationErrors: WorkflowValidationError[];
  validationHistory: ValidationPass[];
  allowedNodeIds: string[];
  allowNewNodes: boolean;
  attempt: number;
  signal?: AbortSignal;
};
export interface WorkflowLLM {
  generate?(input: { prompt: string; template: unknown; objectInfo: ComfyObjectInfo; signal?: AbortSignal }): Promise<unknown>;
  /** Return {nodes: {nodeId: replacementNode | null}}; null deletes an invalid node. */
  repair(input: RepairRequest): Promise<unknown>;
}

/** Initial validation + at most three repair calls. The supplied graph is never mutated. */
export async function repairComfyWorkflow(initialDag: unknown, objectInfo: ComfyObjectInfo, llm?: WorkflowLLM, maxRetries = 3, signal?: AbortSignal): Promise<WorkflowRepairResult> {
  signal?.throwIfAborted();
  let dag = structuredClone(initialDag);
  let validation = validateComfyWorkflow(dag, objectInfo);
  const initialValid = validation.valid;
  const history: ValidationPass[] = [{ attempt: 0, errors: validation.errors }];
  let repairAttempts = 0;
  let repairError: string | undefined;
  const cap = Number.isFinite(maxRetries) ? Math.max(0, Math.min(3, Math.floor(maxRetries))) : 3;
  while (!validation.valid && llm && repairAttempts < cap) {
    signal?.throwIfAborted();
    repairAttempts++;
    const allowed = new Set(validation.errors.flatMap(e => [...(e.nodeId === null ? [] : [e.nodeId]), ...(e.cyclePath ?? [])]));
    const allowNewNodes = validation.errors.some(e => e.nodeId === null);
    let patchErrors: WorkflowValidationError[] = [];
    try {
      const patch = await llm.repair({ ...structuredClone({ dag, objectInfo, validationErrors: history[history.length - 1].errors, validationHistory: history, allowedNodeIds: [...allowed].sort(), allowNewNodes, attempt: repairAttempts }), signal });
      signal?.throwIfAborted();
      if (!isRecord(patch) || !isRecord(patch.nodes)) throw new Error("Repair must return an object with a nodes patch record.");
      for (const id of Object.keys(patch.nodes)) {
        const exists = isRecord(dag) && Object.hasOwn(dag, id);
        if (!allowed.has(id) && (exists || !allowNewNodes)) throw new Error(`Repair attempted to change protected node ${id}.`);
      }
      const candidate: Record<string, unknown> = Object.assign(Object.create(null), isRecord(dag) ? dag : {});
      for (const [id, node] of Object.entries(patch.nodes)) {
        if (node === null) delete candidate[id]; else candidate[id] = node;
      }
      dag = candidate;
      repairError = undefined;
    } catch (error) {
      repairError = error instanceof Error ? error.message : "LLM repair failed";
      patchErrors = [{ nodeId: null, field: "repair", expectedType: "scoped node patch", actualType: "invalid repair", reason: repairError }];
    }
    signal?.throwIfAborted();
    validation = validateComfyWorkflow(dag, objectInfo);
    // Patch errors are not permission to edit unrelated nodes on the next attempt.
    history.push({ attempt: repairAttempts, errors: [...validation.errors, ...patchErrors] });
  }
  if (!validation.valid && !llm) repairError = "Workflow repair LLM is not configured.";
  return { dag, initialValid, finalValid: validation.valid, repairAttempts, validationErrors: history[history.length - 1].errors, validationHistory: history, ...(repairError ? { repairError } : {}) };
}

export class WorkflowValidationFailure extends Error {
  readonly statusCode = 422;
  constructor(readonly result: WorkflowRepairResult) { super("ComfyUI workflow failed validation after bounded repair."); }
}
export function requireValidatedDag(result: WorkflowRepairResult): ComfyWorkflow {
  if (!result.finalValid) throw new WorkflowValidationFailure(result);
  return result.dag as ComfyWorkflow;
}
