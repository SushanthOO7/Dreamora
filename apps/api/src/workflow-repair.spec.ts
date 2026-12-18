import { describe, it, expect } from "vitest";
import { getComfyObjectInfoSnapshot, type ComfyWorkflow } from "@dreamora/shared";
import valid from "../../../packages/shared/src/fixtures/comfy-valid-workflow.json";
import { repairComfyWorkflow, type WorkflowLLM } from "./workflow-repair.js";
const objectInfo = getComfyObjectInfoSnapshot();
const broken = () => { const dag = structuredClone(valid) as ComfyWorkflow; dag["7"].inputs.latent_image = ["8", 0]; return dag; };
describe("bounded workflow repair", () => {
  it("does not call the LLM for a valid initial DAG", async () => {
    const result = await repairComfyWorkflow(valid, objectInfo, { repair: async () => { throw Error("must not call"); } });
    expect(result).toMatchObject({ initialValid: true, finalValid: true, repairAttempts: 0, validationErrors: [] });
  });
  it("repairs successfully on repair attempt 2 and passes the exact structured errors", async () => {
    let calls = 0;
    const llm: WorkflowLLM = { repair: async input => {
      expect(input.validationErrors).toEqual(input.validationHistory.at(-1)?.errors);
      expect(input.validationErrors).toContainEqual(expect.objectContaining({ nodeId: "7", field: "inputs.latent_image", expectedType: "LATENT", actualType: "IMAGE" }));
      return { nodes: { "7": ++calls === 2 ? valid["7"] : broken()["7"] } };
    } };
    const result = await repairComfyWorkflow(broken(), objectInfo, llm);
    expect(result).toMatchObject({ initialValid: false, finalValid: true, repairAttempts: 2, validationErrors: [] });
    expect(result.dag).toEqual(valid); expect(result.validationHistory).toHaveLength(3);
  });
  it("fails cleanly after three unsuccessful repairs without submitting", async () => {
    const result = await repairComfyWorkflow(broken(), objectInfo, { repair: async () => ({ nodes: {} }) });
    expect(result).toMatchObject({ initialValid: false, finalValid: false, repairAttempts: 3 });
    expect(result.validationHistory).toHaveLength(4); expect(result.validationErrors.length).toBeGreaterThan(0);
  });
  it("enforces the hard cap even if a caller asks for more retries", async () => {
    const result = await repairComfyWorkflow(broken(), objectInfo, { repair: async () => ({ nodes: {} }) }, 100);
    expect(result.repairAttempts).toBe(3);
  });
  it("rejects edits to unrelated valid nodes without applying any part of the patch", async () => {
    const result = await repairComfyWorkflow(broken(), objectInfo, { repair: async () => ({ nodes: { "7": valid["7"], "4": { ...valid["4"], inputs: { text: "hijacked", clip: ["3", 1] } } } }) });
    expect(result.finalValid).toBe(false); expect(result.dag).toEqual(broken());
    expect(result.validationHistory.some(p => p.errors.some(e => e.reason.includes("protected")))).toBe(true);
  });
  it("handles malformed output and LLM transport exceptions within the cap", async () => {
    let i = 0;
    const result = await repairComfyWorkflow(broken(), objectInfo, { repair: async () => { if (++i < 3) throw Error("upstream unavailable"); return "bad-json"; } });
    expect(result.finalValid).toBe(false); expect(result.repairAttempts).toBe(3); expect(result.validationErrors.length).toBeGreaterThan(0);
  });
  it("reports invalid initial DAG without pretending a missing LLM repaired it", async () => {
    const result = await repairComfyWorkflow(broken(), objectInfo);
    expect(result.finalValid).toBe(false); expect(result.repairAttempts).toBe(0); expect(result.repairError).toMatch(/not configured/i);
  });
});
