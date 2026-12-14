// Schemas for the read-only actions used by the page and the agent network.
import { AD_DATA, PLACEMENT_IDS, COPY_PROPERTIES, preflightInputSchema, preflightDefinition } from "./preflight-action.mjs";

export { AD_DATA, PLACEMENT_IDS, COPY_PROPERTIES, preflightInputSchema, preflightDefinition };

export function bilingualInputSchema() {
  return {
    type: "object",
    additionalProperties: false,
    required: ["placementId"],
    properties: {
      placementId: {
        type: "string",
        enum: PLACEMENT_IDS,
        description: "Placement id from ad-specs.json so its character limits apply.",
      },
      language: {
        type: "string",
        enum: ["auto", "en", "ar"],
        description: "Copy language. Defaults to auto (detects Arabic).",
      },
      ...COPY_PROPERTIES,
    },
  };
}

export function fixWriterInputSchema() {
  return {
    type: "object",
    additionalProperties: false,
    required: ["placementId"],
    properties: {
      placementId: {
        type: "string",
        enum: PLACEMENT_IDS,
        description: "Placement id whose limits and safe zone shape the rewrite suggestions.",
      },
      language: {
        type: "string",
        enum: ["auto", "en", "ar"],
        description: "Copy language. Defaults to auto (detects Arabic).",
      },
      ...COPY_PROPERTIES,
    },
  };
}


export function safeZoneInputSchema() {
  return {
    type: "object",
    additionalProperties: false,
    required: ["placementId", "width", "height"],
    properties: {
      placementId: {
        type: "string",
        enum: PLACEMENT_IDS,
        description: "Placement id from ad-specs.json whose safe zone applies.",
      },
      width: {
        type: "integer",
        minimum: 1,
        maximum: 30000,
        description: "Creative width in pixels.",
      },
      height: {
        type: "integer",
        minimum: 1,
        maximum: 30000,
        description: "Creative height in pixels.",
      },
      language: {
        type: "string",
        enum: ["auto", "en", "ar"],
        description: "Copy language for RTL overlay layout. Defaults to auto.",
      },
      ...COPY_PROPERTIES,
    },
  };
}

export function emptyInputSchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: {},
  };
}
