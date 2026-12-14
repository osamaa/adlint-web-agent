// Read-only site actions for the AdLint Web Agent page.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// All five actions are effect "read" and only call the pure deterministic core or read
// the page's current draft state. Nothing here uploads, publishes, stores or uses a key.
import { App, specs, policySnapshot } from "./js/app.js";
import {
  normalizeInput,
  runPreflight,
  runSpecCheck,
  runSafeZoneCheck,
  evaluateBilingual,
  getPlacement,
} from "./core/adlint-core.mjs";
import {
  preflightDefinition,
  preflightInputSchema,
  bilingualInputSchema,
  fixWriterInputSchema,
  safeZoneInputSchema,
  emptyInputSchema,
} from "./core/action-schemas.mjs";

/**
 * Registers AdLint's read-only operations with the browser runtime.
 */
class SiteActions {
  static registerActions(actions) {
    actions.register(preflightDefinition());
    actions.register(SiteActions.readDraftAction());
    actions.register(SiteActions.bilingualReviewAction());
    actions.register(SiteActions.policySnapshotAction());
    actions.register(SiteActions.fixWriterAction());
    actions.register(SiteActions.specCheckAction());
    actions.register(SiteActions.safeZoneCheckAction());
  }

  static readDraftAction() {
    return {
      name: "adlint_read_draft",
      description: "Read the current AdLint preflight desk draft: selected placement, media metadata, copy fields, language, the latest deterministic preflight result, and a catalog of placements with their snapshotted dimensions, file limits, text limits and safe zones. Changes nothing. Call it when the visitor refers to 'this creative' or 'my draft', or asks what a placement requires. It cannot read uploaded file bytes or call an LLM.",
      effect: "read",
      inputSchema: emptyInputSchema(),
      execute: SiteActions.readDraft,
    };
  }

  static readDraft() {
    return {
      tool: "adlint_read_draft",
      state: App.page.getState(),
      placements: App.page.placementCatalog(),
      data_pack: {
        specs_snapshot_date: specs.snapshot_date,
        policy_snapshot_date: policySnapshot.snapshot_date,
        specs_schema_version: specs.schema_version,
        policy_schema_version: policySnapshot.schema_version,
      },
      disclaimer: specs.disclaimer,
    };
  }

  static bilingualReviewAction() {
    return {
      name: "adlint_bilingual_review",
      description: "Run the deterministic bilingual English/Arabic reviewer on copy for one placement. Checks official character limits where snapshotted, editorial Arabic readability length, text direction (RTL/LTR), mixed Arabic/Latin script without bidi isolation, ASCII punctuation in Arabic, mixed digit styles and repeated punctuation. Read-only; returns pass/warn/fail findings with provenance. Editorial findings are not platform rules or legal advice.",
      effect: "read",
      inputSchema: bilingualInputSchema(),
      execute: SiteActions.bilingualReview,
    };
  }

  static bilingualReview(args) {
    const normalized = normalizeInput({
      placementId: args.placementId,
      language: args.language || "auto",
      headline: args.headline || "",
      primary: args.primary || "",
      description: args.description || "",
      cta: args.cta || "",
      mediaType: "image",
      width: 1,
      height: 1,
      sizeBytes: 0,
    }, specs);
    if (!normalized.placement) {
      return { tool: "adlint_bilingual_review", ok: false, reason: "Unknown placement id." };
    }
    const bilingual = evaluateBilingual(normalized, specs);
    return {
      tool: "adlint_bilingual_review",
      ok: true,
      placementId: normalized.placementId,
      placementLabel: normalized.placement.label,
      language: bilingual.language,
      direction: bilingual.direction,
      fields: bilingual.fields,
      findings: bilingual.findings,
      summary: bilingual.summary,
      note: bilingual.note,
    };
  }

  static policySnapshotAction() {
    return {
      name: "adlint_policy_snapshot",
      description: "Read the dated, shipped policy snapshot: verified public policy source URLs, retrieval dates and rule summaries for advertising claims and copy risk review. Read-only. Use only these exact URLs and rule_ids when discussing policy risk; never invent or alter a URL. Output is informational, not legal advice and not a compliance or approval assurance.",
      effect: "read",
      inputSchema: emptyInputSchema(),
      execute: SiteActions.policySnapshotRead,
    };
  }

  static policySnapshotRead() {
    return {
      tool: "adlint_policy_snapshot",
      ...policySnapshot,
    };
  }

  static fixWriterAction() {
    return {
      name: "adlint_fix_writer",
      description: "Run the deterministic Fix Writer for a placement and copy. Returns concrete suggested rewrites and layout fixes for character limits, Arabic length and punctuation, mixed-direction text, safe-zone fit and overlay text coverage. Read-only; returns suggestions only and never edits files or publishes. For media resolution, format or file-size checks, call website_adlint_preflight instead.",
      effect: "read",
      inputSchema: fixWriterInputSchema(),
      execute: SiteActions.fixWriter,
    };
  }

  static fixWriter(args) {
    const placement = getPlacement(specs, args.placementId);
    if (!placement) {
      return { tool: "adlint_fix_writer", ok: false, reason: "Unknown placement id." };
    }
    const mediaType = placement.mediaTypes[0];
    const fileType = placement.fileTypesByMedia[mediaType][0];
    const rec = placement.dimensions.recommended;
    const durationRule = placement.durationByMedia?.video;
    const durationSeconds = mediaType === "video"
      ? (durationRule?.recommendedMinSeconds ?? durationRule?.minSeconds ?? null)
      : null;
    const result = runPreflight({
      placementId: placement.id,
      mediaType,
      width: rec.width,
      height: rec.height,
      sizeBytes: 1,
      fileType,
      durationSeconds,
      language: args.language || "auto",
      headline: args.headline || "",
      primary: args.primary || "",
      description: args.description || "",
      cta: args.cta || "",
    }, { specs, policySnapshot });
    return {
      tool: "adlint_fix_writer",
      ok: true,
      placementId: placement.id,
      placementLabel: placement.label,
      overall: result.overall,
      fixes: result.fixes,
      coverage: result.coverage,
      bilingual: result.bilingual,
      meta: result.meta,
      sources: result.sources,
      note: "Suggestions are deterministic editorial/platform-limit rewrites; they are not legal advice and do not assure approval.",
    };
  }

  static specCheckAction() {
    return {
      name: "adlint_spec_check",
      description: "Run deterministic placement-spec checks only for one placement: media type, aspect ratio, resolution, file format, file size, duration and copy character limits (official requirements, official recommendations and editorial guides labelled separately). Read-only; does not inspect media bytes, call an LLM or publish. Over-limit official recommendations warn, not fail; snapshotted requirements fail.",
      effect: "read",
      inputSchema: preflightInputSchema(),
      execute: SiteActions.specCheck,
    };
  }

  static specCheck(args) {
    return runSpecCheck(args, { specs, policySnapshot });
  }

  static safeZoneCheckAction() {
    return {
      name: "adlint_safe_zone_check",
      description: "Run deterministic safe-zone and overlay layout checks only for one placement: overlay copy boxes vs the placement safe zone, overlay-copy bounding-box coverage heuristic and a rough image text-like region estimate that is unknown/not analysed when no browser pixels are available. Read-only; no media bytes are sent to the bridge or actions; not OCR. Not an approval or rejection assurance.",
      effect: "read",
      inputSchema: safeZoneInputSchema(),
      execute: SiteActions.safeZoneCheck,
    };
  }

  static safeZoneCheck(args) {
    return runSafeZoneCheck(args, { specs, policySnapshot });
  }
}

export const registerActions = SiteActions.registerActions;
