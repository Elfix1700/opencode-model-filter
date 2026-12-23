import { Rpc } from "@opencode/plugin/rpc"

export const ModelFilter = Rpc.define({
  id: "model-filter",
  methods: {
    getSettings: {
      input: { type: "object", additionalProperties: false },
      output: {
        type: "object",
        properties: {
          hidePaidModels: { type: "boolean" },
          usageFile: { type: "string" },
          quotaExhausted: { type: "array", items: { type: "string" } },
        },
        required: ["hidePaidModels", "usageFile", "quotaExhausted"],
        additionalProperties: false,
      },
    },
    setHidePaidModels: {
      input: {
        type: "object",
        properties: { hidePaidModels: { type: "boolean" } },
        required: ["hidePaidModels"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { hidePaidModels: { type: "boolean" } },
        required: ["hidePaidModels"],
        additionalProperties: false,
      },
    },
  },
  events: {
    changed: {
      schema: {
        type: "object",
        properties: { hidePaidModels: { type: "boolean" } },
        required: ["hidePaidModels"],
        additionalProperties: false,
      },
    },
  },
})
