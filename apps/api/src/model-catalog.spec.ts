import { expect, it } from "vitest";
import { buildModelCatalog } from "./model-catalog.js";
const catalog: any = {
  objectInfo: {
    CheckpointLoaderSimple: {
      input: {
        required: {
          ckpt_name: [["juggernaut.safetensors", "other.safetensors"]],
        },
      },
      output: [],
    },
    UNETLoader: {
      input: {
        required: { unet_name: [["z_image.safetensors", "wan.safetensors"]] },
      },
      output: [],
    },
  },
  source: "live",
};
const image = {
  "1": {
    class_type: "CheckpointLoaderSimple",
    inputs: { ckpt_name: "__MODEL__" },
  },
};
const video = {
  "1": { class_type: "UNETLoader", inputs: { unet_name: "__MODEL__" } },
};
it("returns exact live filenames and distinguishes configured workflow compatibility", () => {
  const result = buildModelCatalog(
    catalog,
    { image, video },
    { image: "juggernaut.safetensors", video: "wan.safetensors" },
  );
  expect(
    result.models.find((m) => m.filename === "juggernaut.safetensors")?.modes,
  ).toContain("image");
  expect(
    result.models.find((m) => m.filename === "wan.safetensors")?.modes,
  ).toContain("video");
  expect(
    result.models.find((m) => m.filename === "z_image.safetensors")?.modes,
  ).toEqual([]);
});
it.each(["snapshot", "mock"] as const)(
  "never advertises %s fixtures as installed",
  (source) => {
    expect(
      buildModelCatalog({ ...catalog, source }, { image, video }, {}).models,
    ).toEqual([]);
  },
);
it("does not enable models when workflow metadata is unavailable", () => {
  expect(
    buildModelCatalog(catalog, {}, {}).models.every(
      (m) => m.modes.length === 0,
    ),
  ).toBe(true);
});
