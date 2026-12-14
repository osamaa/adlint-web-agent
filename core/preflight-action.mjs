// Shared preflight action definition and data pack imports.
// Used by the page's site-actions.js, the bridge action, and tests.
import specs from "../data/ad-specs.json" with { type: "json" };
import policySnapshot from "../data/policy-snapshot.json" with { type: "json" };
import { runPreflight } from "./adlint-core.mjs";

export const AD_DATA = { specs, policySnapshot };
export const PLACEMENT_IDS = specs.placements.map((p) => p.id);

export const COPY_PROPERTIES = {
  headline: { type: "string", maxLength: 4000, description: "Overlay headline or ad headline copy to check. Optional; empty means none." },
  primary: { type: "string", maxLength: 4000, description: "Primary text or caption copy to check. Optional." },
  description: { type: "string", maxLength: 4000, description: "Description or secondary copy to check. Optional." },
  cta: { type: "string", maxLength: 200, description: "Call-to-action label rendered as an overlay button. Optional." },
};

export const PREFLIGHT_DESCRIPTION = "Run AdLint's deterministic read-only creative preflight for one placement and one creative. Checks aspect ratio, resolution, file format, file size, duration, character limits, safe-zone fit and an overlay text coverage estimate, plus bilingual EN/AR direction and punctuation findings and deterministic Fix Writer suggestions. Returns pass/warn/fail checks with official-vs-editorial provenance and source URLs from the shipped ad-specs snapshot. Never uploads, publishes, edits files, stores data or calls an LLM. Call it before any simulated publish or when a visitor asks whether a creative fits a placement.";

export function preflightInputSchema() {
  return {
    type: "object",
    additionalProperties: false,
    required: ["placementId", "mediaType", "width", "height", "sizeBytes"],
    properties: {
      placementId: {
        type: "string",
        enum: PLACEMENT_IDS,
        description: "Placement id from the shipped ad-specs.json snapshot.",
      },
      mediaType: {
        type: "string",
        enum: ["image", "video"],
        description: "Kind of creative media: image or video frame.",
      },
      width: {
        type: "integer",
        minimum: 1,
        maximum: 30000,
        description: "Creative width in pixels from the actual file or video frame.",
      },
      height: {
        type: "integer",
        minimum: 1,
        maximum: 30000,
        description: "Creative height in pixels from the actual file or video frame.",
      },
      sizeBytes: {
        type: "integer",
        minimum: 0,
        maximum: 4000000000,
        description: "Actual file size in bytes.",
      },
      fileType: {
        type: "string",
        minLength: 1,
        maxLength: 16,
        description: "File extension or format, such as png, jpg, mp4, mov or gif. Optional; omit only if unknown.",
      },
      durationSeconds: {
        type: "number",
        minimum: 0,
        maximum: 86400,
        description: "Video or animated GIF duration in seconds. Optional; needed for duration rules.",
      },
      language: {
        type: "string",
        enum: ["auto", "en", "ar"],
        description: "Copy language: auto detects Arabic, or set en/ar explicitly. Defaults to auto.",
      },
      ...COPY_PROPERTIES,
    },
  };
}

export function preflightDefinition({ availability = "local-only", callerOrigins = [] } = {}) {
  const definition = {
    name: "adlint_preflight",
    description: PREFLIGHT_DESCRIPTION,
    effect: "read",
    inputSchema: preflightInputSchema(),
    execute: (args) => runPreflight(args, AD_DATA),
  };
  if (availability !== "local-only") {
    definition.availability = availability;
    definition.callerOrigins = callerOrigins;
  }
  return definition;
}
