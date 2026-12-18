import { describe, it, expect } from "vitest";
import snapshot from "./fixtures/comfy-object-info.json";
import { validateComfyWorkflow, type ComfyWorkflow, type ComfyObjectInfo } from "./comfy-workflow.js";

const catalog = snapshot as unknown as ComfyObjectInfo;
function graph(): ComfyWorkflow {
  return {
    checkpoint: { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "put_checkpoints.safetensors" } },
    positive: { class_type: "CLIPTextEncode", inputs: { text: "cat", clip: ["checkpoint", 1] } },
    latent: { class_type: "EmptyLatentImage", inputs: { width: 1024, height: 1024, batch_size: 1 } },
    sample: { class_type: "KSampler", inputs: { model: ["checkpoint", 0], seed: 1, steps: 20, cfg: 7, sampler_name: "euler", scheduler: "normal", positive: ["positive", 0], negative: ["positive", 0], latent_image: ["latent", 0], denoise: 1 } },
    decode: { class_type: "VAEDecode", inputs: { samples: ["sample", 0], vae: ["checkpoint", 2] } },
    save: { class_type: "SaveImage", inputs: { images: ["decode", 0], filename_prefix: "audit" } }
  };
}
describe("validateComfyWorkflow", () => {
  it("accepts a real checkpoint graph without mutating inputs and orders dependencies", () => {
    const dag = graph(), before = structuredClone(dag);
    const result = validateComfyWorkflow(dag, catalog);
    expect(result.valid).toBe(true); expect(result.errors).toEqual([]);
    expect(result.topologicalOrder.indexOf("sample")).toBeGreaterThan(result.topologicalOrder.indexOf("latent"));
    expect(dag).toEqual(before);
  });
  it.each([null, [], {}, { nodes: [], links: [] }, { bad: { class_type: "SaveImage", inputs: [] } }, { bad: { inputs: {} } }].map(dag => ({ dag })))("rejects malformed API structure %#", ({ dag }) => {
    expect(validateComfyWorkflow(dag, catalog).valid).toBe(false);
  });
  it("rejects unknown node classes with structured diagnostics", () => {
    const dag = graph(); dag.latent.class_type = "MadeUp";
    expect(validateComfyWorkflow(dag, catalog).errors).toContainEqual(expect.objectContaining({ nodeId: "latent", field: "class_type", expectedType: "known node class", actualType: "MadeUp", reason: expect.any(String) }));
  });
  it.each([["steps", undefined], ["steps", 0], ["steps", 1.5], ["cfg", Infinity], ["denoise", 1.1], ["sampler_name", "invented"], ["seed", "1"]])("checks required primitive input %s=%s", (field, value) => {
    const dag = graph(); if (value === undefined) delete dag.sample.inputs[field as string]; else dag.sample.inputs[field as string] = value;
    expect(validateComfyWorkflow(dag, catalog).errors.some(e => e.nodeId === "sample" && e.field === `inputs.${field}`)).toBe(true);
  });
  it.each([["decode", 0], ["missing", 0], ["latent", 999], ["latent", -1], ["latent", 0.5], ["latent", "0"], ["latent"], { node: "latent" }].map(link => ({ link })))("rejects invalid LATENT link %#", ({ link }) => {
    const dag = graph(); dag.sample.inputs.latent_image = link;
    expect(validateComfyWorkflow(dag, catalog).errors.some(e => e.nodeId === "sample" && e.field === "inputs.latent_image")).toBe(true);
  });
  it("reports IMAGE into LATENT exactly", () => {
    const dag = graph(); dag.sample.inputs.latent_image = ["decode", 0];
    expect(validateComfyWorkflow(dag, catalog).errors).toContainEqual(expect.objectContaining({ nodeId: "sample", field: "inputs.latent_image", expectedType: "LATENT", actualType: "IMAGE" }));
  });
  it("returns an exact closed cycle path even in a disconnected component", () => {
    const dag = graph(); dag.a = { class_type: "VAEDecode", inputs: { samples: ["b", 0], vae: ["checkpoint", 2] } }; dag.b = { class_type: "VAEEncode", inputs: { pixels: ["a", 0], vae: ["checkpoint", 2] } };
    const result = validateComfyWorkflow(dag, catalog);
    expect(result.valid).toBe(false); expect(result.cyclePath).toEqual(["a", "b", "a"]);
  });
  it("detects self cycles", () => { const dag = graph(); dag.sample.inputs.latent_image = ["sample", 0]; expect(validateComfyWorkflow(dag, catalog).cyclePath).toEqual(["sample", "sample"]); });
  it("requires a terminal output node", () => { const dag = graph(); delete dag.save; expect(validateComfyWorkflow(dag, catalog).errors.some(e => e.field === "output_node")).toBe(true); });
  it("checks optional values and rejects undeclared inputs", () => { const dag = graph(); dag.latent.inputs.nonsense = true; expect(validateComfyWorkflow(dag, catalog).valid).toBe(false); });
  it("handles primitive links, BOOLEAN, and COMBO v2", () => {
    const info: ComfyObjectInfo = { Source: { input: {}, output: ["INT"] }, Sink: { input: { required: { n: ["INT", { min: 1, max: 8 }], enabled: ["BOOLEAN"], choice: ["COMBO", { options: ["yes", "no"] }] } }, output: [], output_node: true } };
    expect(validateComfyWorkflow({ s: { class_type: "Source", inputs: {} }, o: { class_type: "Sink", inputs: { n: ["s", 0], enabled: false, choice: "yes" } } }, info).valid).toBe(true);
    expect(validateComfyWorkflow({ o: { class_type: "Sink", inputs: { n: 3, enabled: "false", choice: "maybe" } } }, info).errors).toHaveLength(2);
  });
  it("validates Flux/dual-CLIP/LoRA/VAE and upscale node families against the real snapshot", () => {
    const dag = graph();
    dag.unet = { class_type: "UNETLoader", inputs: { unet_name: "put_diffusion_models.safetensors", weight_dtype: "default" } };
    dag.dual = { class_type: "DualCLIPLoader", inputs: { clip_name1: "put_text_encoders.safetensors", clip_name2: "put_text_encoders.safetensors", type: "flux" } };
    dag.lora = { class_type: "LoraLoader", inputs: { model: ["unet", 0], clip: ["dual", 0], lora_name: "put_loras.safetensors", strength_model: 1, strength_clip: 1 } };
    dag.positive.inputs.clip = ["lora", 1]; dag.sample.inputs.model = ["lora", 0];
    dag.guidance = { class_type: "FluxGuidance", inputs: { conditioning: ["positive", 0], guidance: 3.5 } };
    dag.sample.inputs.positive = ["guidance", 0];
    dag.vae = { class_type: "VAELoader", inputs: { vae_name: "put_vae.safetensors" } }; dag.decode.inputs.vae = ["vae", 0];
    dag.upmodel = { class_type: "UpscaleModelLoader", inputs: { model_name: "put_upscale_models.safetensors" } };
    dag.upscale = { class_type: "ImageUpscaleWithModel", inputs: { upscale_model: ["upmodel", 0], image: ["decode", 0] } }; dag.save.inputs.images = ["upscale", 0];
    expect(validateComfyWorkflow(dag, catalog).errors).toEqual([]);
  });
  it("validates SDXL text and ControlNet types, including optional VAE", () => {
    const dag = graph();
    dag.positive = {class_type:"CLIPTextEncodeSDXL",inputs:{clip:["checkpoint",1],width:1024,height:1024,crop_w:0,crop_h:0,target_width:1024,target_height:1024,text_g:"cat",text_l:"cat"}};
    dag.control = {class_type:"ControlNetLoader",inputs:{control_net_name:"put_controlnet.safetensors"}};
    // A separate latent decode supplies the reference image without depending on the sampler.
    dag.reference = {class_type:"VAEDecode",inputs:{samples:["latent",0],vae:["checkpoint",2]}};
    dag.apply = {class_type:"ControlNetApplyAdvanced",inputs:{positive:["positive",0],negative:["positive",0],control_net:["control",0],image:["reference",0],strength:1,start_percent:0,end_percent:1,vae:["checkpoint",2]}};
    dag.sample.inputs.positive = ["apply",0]; dag.sample.inputs.negative = ["apply",1];
    expect(validateComfyWorkflow(dag, catalog).valid).toBe(true);
    dag.apply.inputs.vae = ["checkpoint",1];
    expect(validateComfyWorkflow(dag, catalog).errors).toContainEqual(expect.objectContaining({nodeId:"apply",field:"inputs.vae",expectedType:"VAE",actualType:"CLIP"}));
  });
  it("treats prototype names as ordinary IDs and rejects inherited node definitions", () => {
    const dag = JSON.parse('{"__proto__":{"class_type":"toString","inputs":{}}}');
    expect(validateComfyWorkflow(dag, catalog).valid).toBe(false);
  });
});
export { graph, catalog };
