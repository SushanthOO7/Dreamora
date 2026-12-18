/** ComfyUI API prompt contracts. Metadata is supplied, never fetched, by the validator. */
export type ComfyNode = { class_type: string; inputs: Record<string, unknown>; _meta?: unknown };
export type ComfyWorkflow = Record<string, ComfyNode>;
export type ComfyInputSpec = [string | unknown[], Record<string, unknown>?];
export type ComfyNodeInfo = {
  input: { required?: Record<string, ComfyInputSpec>; optional?: Record<string, ComfyInputSpec>; hidden?: Record<string, unknown> };
  output: string[];
  output_node?: boolean;
};
export type ComfyObjectInfo = Record<string, ComfyNodeInfo>;
export type WorkflowValidationError = {
  nodeId: string | null;
  field: string;
  expectedType: string;
  actualType: string;
  reason: string;
  cyclePath?: string[];
};
export type WorkflowValidationResult = { valid: boolean; errors: WorkflowValidationError[]; topologicalOrder: string[]; cyclePath: string[] | null };
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function actualType(value: unknown): string {
  return value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
}
const own = (value: object, key: string): boolean => Object.hasOwn(value, key);
function matchesType(source: string, target: string): boolean {
  const a = source.split(",").map(t => t.trim());
  const b = target.split(",").map(t => t.trim());
  return a.includes("*") || b.includes("*") || a.some(t => b.includes(t));
}

/** Pure, deterministic, non-mutating validation, including disconnected graph components. */
export function validateComfyWorkflow(dag: unknown, objectInfo: ComfyObjectInfo): WorkflowValidationResult {
  const errors: WorkflowValidationError[] = [];
  const add = (nodeId: string | null, field: string, expectedType: string, actual: string, reason: string) => errors.push({ nodeId, field, expectedType, actualType: actual, reason });
  const result = (order: string[] = [], cyclePath: string[] | null = null): WorkflowValidationResult => ({ valid: errors.length === 0, errors, topologicalOrder: cyclePath ? [] : order, cyclePath });
  if (!isRecord(dag) || Object.keys(dag).length === 0) {
    add(null, "$", "non-empty API node record", actualType(dag), "Workflow must be a non-empty object keyed by node ID.");
    return result();
  }
  const nodes = new Map<string, ComfyNode>();
  const definitions = new Map<string, ComfyNodeInfo>();
  for (const id of Object.keys(dag).sort()) {
    const value = dag[id];
    if (!id || !isRecord(value) || typeof value.class_type !== "string" || !value.class_type.trim() || !isRecord(value.inputs)) {
      add(id, "$", "{ class_type: string, inputs: object }", actualType(value), "Invalid ComfyUI API node structure; UI graph JSON is not accepted.");
      continue;
    }
    nodes.set(id, value as ComfyNode);
    if (!own(objectInfo, value.class_type)) {
      add(id, "class_type", "known node class", value.class_type, "Node class does not exist in object_info.");
    } else {
      definitions.set(id, objectInfo[value.class_type]);
    }
  }
  // Edges point from consumer to dependency, producing a dependency-first DFS order.
  const dependencies = new Map<string, string[]>();
  const consumed = new Set<string>();
  for (const [id, node] of nodes) {
    const definition = definitions.get(id);
    const required = { ...definition?.input.required };
    const optional = { ...definition?.input.optional };
    // Dynamic combo selections may declare further inputs at the same node level.
    const expand = (spec: ComfyInputSpec, value: unknown, seen = new Set<unknown>()): void => {
      if (spec[0] !== "COMFY_DYNAMICCOMBO_V3" || !Array.isArray(spec[1]?.options) || seen.has(spec)) return;
      seen.add(spec);
      const selected = spec[1].options.find(o => isRecord(o) && o.key === value);
      if (!isRecord(selected) || !isRecord(selected.inputs)) return;
      for (const section of ["required", "optional"] as const) {
        const entries = selected.inputs[section];
        if (!isRecord(entries)) continue;
        for (const [name, nested] of Object.entries(entries)) {
          if (!Array.isArray(nested)) continue;
          (section === "required" ? required : optional)[name] = nested as ComfyInputSpec;
          expand(nested as ComfyInputSpec, node.inputs[name], seen);
        }
      }
    };
    for (const [name, spec] of Object.entries({ ...required, ...optional })) expand(spec, node.inputs[name]);
    const specs = { ...optional, ...required };
    for (const field of Object.keys(required).sort()) {
      if (!own(node.inputs, field)) add(id, `inputs.${field}`, Array.isArray(required[field][0]) ? "COMBO" : required[field][0] as string, "missing", "Required input is missing.");
    }
    const deps: string[] = [];
    for (const field of Object.keys(node.inputs).sort()) {
      const value = node.inputs[field];
      const spec = own(specs, field) ? specs[field] : undefined;
      const type = spec?.[0];
      const options = spec?.[1] ?? {};
      const expected = Array.isArray(type) ? "COMBO" : type ?? "declared input";
      if (definition && !spec) add(id, `inputs.${field}`, "declared input", actualType(value), "Input is not declared by this node class.");
      if (Array.isArray(value)) {
        if (value.length !== 2 || typeof value[0] !== "string" || !Number.isInteger(value[1]) || (value[1] as number) < 0) {
          add(id, `inputs.${field}`, expected, "array", "Links must be [sourceNodeId: string, outputSlotIndex: non-negative integer].");
          continue;
        }
        const [sourceId, slot] = value as [string, number];
        if (!nodes.has(sourceId)) {
          add(id, `inputs.${field}`, expected, "missing node", `Source node ${sourceId} does not exist or has invalid structure.`);
          continue;
        }
        deps.push(sourceId); consumed.add(sourceId);
        const source = definitions.get(sourceId);
        if (!source) continue; // Unknown classes already have their own diagnostic.
        if (slot >= source.output.length) {
          add(id, `inputs.${field}`, expected, "missing output slot", `Source node ${sourceId} has no output slot ${slot}.`);
          continue;
        }
        const sourceType = source.output[slot];
        if (spec && !matchesType(sourceType, expected)) add(id, `inputs.${field}`, expected, sourceType, `Source ${sourceId}[${slot}] has incompatible output type.`);
        continue;
      }
      if (!spec) continue;
      const choices = Array.isArray(type) ? type : options.options;
      if (Array.isArray(type) || type === "COMBO" || type === "COMFY_DYNAMICCOMBO_V3") {
        const values = Array.isArray(choices) ? choices.map(c => isRecord(c) ? c.key : c) : [];
        if (!values.some(c => c === value)) add(id, `inputs.${field}`, expected, actualType(value), `Value ${JSON.stringify(value)} is not an allowed choice: ${JSON.stringify(values)}.`);
      } else if (type === "INT" || type === "FLOAT") {
        if (typeof value !== "number" || !Number.isFinite(value) || (type === "INT" && !Number.isInteger(value))) {
          add(id, `inputs.${field}`, type, actualType(value), `Expected a finite ${type === "INT" ? "integer" : "number"}.`);
        } else if ((typeof options.min === "number" && value < options.min) || (typeof options.max === "number" && value > options.max)) {
          add(id, `inputs.${field}`, type, actualType(value), `Value ${value} is outside range [${options.min ?? "-∞"}, ${options.max ?? "∞"}].`);
        }
      } else if (type === "STRING" || type === "BOOLEAN") {
        if (typeof value !== (type === "STRING" ? "string" : "boolean")) add(id, `inputs.${field}`, type, actualType(value), "Primitive input has the wrong type.");
      } else if (type !== "*") {
        add(id, `inputs.${field}`, expected, actualType(value), "This socket requires a node link, not a literal value.");
      }
    }
    dependencies.set(id, [...new Set(deps)].sort());
  }
  let cyclePath: string[] | null = null;
  const state = new Map<string, number>(), order: string[] = [];
  // Iterative DFS avoids overflowing the JS call stack on large workflow chains.
  for (const root of nodes.keys()) {
    if (state.has(root)) continue;
    const stack = [{ id: root, next: 0 }]; state.set(root, 1);
    while (stack.length) {
      const frame = stack[stack.length - 1], deps = dependencies.get(frame.id) ?? [];
      if (frame.next === deps.length) { state.set(frame.id, 2); order.push(frame.id); stack.pop(); continue; }
      const child = deps[frame.next++];
      if (state.get(child) === 1) {
        const path = stack.slice(stack.findIndex(f => f.id === child)).map(f => f.id).concat(child);
        cyclePath ??= path;
        errors.push({ nodeId: frame.id, field: "inputs", expectedType: "acyclic graph", actualType: "cycle", reason: `Cycle detected: ${path.join(" -> ")}`, cyclePath: path });
      } else if (!state.has(child)) { state.set(child, 1); stack.push({ id: child, next: 0 }); }
    }
  }
  if (![...definitions].some(([id, def]) => def.output_node === true && !consumed.has(id))) {
    add(null, "output_node", "terminal output/save node", "missing", "Workflow must contain at least one terminal node with output_node=true.");
  }
  return result(order, cyclePath);
}
