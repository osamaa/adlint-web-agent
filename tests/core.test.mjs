import assert from "node:assert/strict";
import test from "node:test";
import specs from "../data/ad-specs.json" with { type: "json" };
import policySnapshot from "../data/policy-snapshot.json" with { type: "json" };
import samples from "../data/samples.json" with { type: "json" };
import {
  runPreflight,
  evaluateBilingual,
  evaluateCoverage,
  layoutOverlay,
  normalizeInput,
  unionArea,
  validatePolicyFlags,
  buildPolicyPrompt,
  parseModelJson,
  formatResultJson,
  formatResultMarkdown,
  escapeMarkdownText,
  markdownLink,
  trimToLimit,
  countChars,
  safeZoneRect,
} from "../core/adlint-core.mjs";

const DATA = { specs, policySnapshot };

function baseInput(overrides = {}) {
  return {
    placementId: "meta_ig_stories_9x16",
    mediaType: "image",
    width: 1440,
    height: 2560,
    sizeBytes: 500000,
    fileType: "png",
    language: "en",
    headline: "Desert Dew Serum",
    primary: "A light daily serum for thirsty skin. Made for warm city mornings. Shop the 30 ml bottle.",
    description: "A daily hydrating serum with aloe and glycerin.",
    cta: "Shop now",
    ...overrides,
  };
}

function check(result, id) {
  return result.checks.find((c) => c.id === id);
}

test("(a) placement ids cover 9:16, 1:1, 4:5, 16:9 and 300x250", () => {
  const ratios = new Set(specs.placements.map((p) => p.ratio));
  assert.ok(ratios.has("9:16"));
  assert.ok(ratios.has("1:1"));
  assert.ok(ratios.has("4:5"));
  assert.ok(ratios.has("16:9"));
  assert.ok(specs.placements.some((p) => p.exactDimensions?.width === 300 && p.exactDimensions?.height === 250));
});

test("(a) aspect ratio pass and fail with official tolerance", () => {
  const pass = runPreflight(baseInput(), DATA);
  assert.equal(check(pass, "ratio").status, "pass");
  assert.equal(pass.overall, "pass");
  const wrong = runPreflight(baseInput({ width: 1920, height: 1080 }), DATA);
  assert.equal(check(wrong, "ratio").status, "fail");
  assert.equal(wrong.overall, "fail");
  const square = runPreflight(baseInput({
    placementId: "google_demandgen_1x1",
    width: 1200,
    height: 1200,
    fileType: "jpg",
    primary: "Short description",
    headline: "Short headline",
  }), DATA);
  assert.equal(check(square, "ratio").status, "pass");
});

test("(a) resolution official minimum fail, recommended warn and pass", () => {
  const belowMin = runPreflight(baseInput({ width: 400, height: 711, sizeBytes: 100000 }), DATA);
  assert.equal(check(belowMin, "resolution").status, "fail");
  const belowRec = runPreflight(baseInput({ width: 1080, height: 1920, sizeBytes: 100000 }), DATA);
  assert.equal(check(belowRec, "resolution").status, "warn");
  const recommended = runPreflight(baseInput(), DATA);
  assert.equal(check(recommended, "resolution").status, "pass");
});

test("(a) 300x250 requires exact dimensions and 150 KB max", () => {
  const ok = runPreflight(baseInput({
    placementId: "google_display_300x250",
    width: 300,
    height: 250,
    sizeBytes: 100000,
    fileType: "png",
    headline: "Short",
    primary: "Short copy",
    description: "",
  }), DATA);
  assert.equal(check(ok, "resolution").status, "pass");
  assert.equal(check(ok, "resolution").expected, "exact 300 × 250 px required");
  assert.equal(check(ok, "file_size").status, "pass");
  const wrongDims = runPreflight(baseInput({
    placementId: "google_display_300x250",
    width: 600,
    height: 500,
    sizeBytes: 100000,
    fileType: "png",
    headline: "Short",
    primary: "Short copy",
    description: "",
  }), DATA);
  assert.equal(check(wrongDims, "ratio").status, "pass");
  assert.equal(check(wrongDims, "resolution").status, "fail");
  assert.equal(check(wrongDims, "resolution").expected, "exact 300 × 250 px required");
  assert.match(check(wrongDims, "resolution").message, /requires an exact 300 × 250/);
  const exactFix = wrongDims.fixes.find((f) => f.id === "fix_resolution");
  assert.ok(exactFix);
  assert.equal(exactFix.title, "Export exactly 300 × 250 px");
  assert.match(exactFix.text, /Reframe\/crop to 300:250 first, then export at exactly 300 × 250 px/);
  assert.ok(!/Use a larger source image/i.test(exactFix.title));
  assert.ok(!/recommended/i.test(exactFix.text));
  const tooBig = runPreflight(baseInput({
    placementId: "google_display_300x250",
    width: 300,
    height: 250,
    sizeBytes: 150 * 1024 + 1,
    fileType: "png",
    headline: "Short",
    primary: "Short copy",
    description: "",
  }), DATA);
  assert.equal(check(tooBig, "file_size").status, "fail");
});

test("(a) file size pass, editorial 80% warning, fail over limit", () => {
  const pass = runPreflight(baseInput({ sizeBytes: 5 * 1048576 }), DATA);
  assert.equal(check(pass, "file_size").status, "pass");
  const warn = runPreflight(baseInput({ sizeBytes: 25 * 1048576 }), DATA);
  assert.equal(check(warn, "file_size").status, "warn");
  assert.equal(check(warn, "file_size").provenance, "editorial");
  const fail = runPreflight(baseInput({ sizeBytes: 31 * 1048576 }), DATA);
  assert.equal(check(fail, "file_size").status, "fail");
  assert.equal(check(fail, "file_size").provenance, "official");
});

test("(a) file format and media type constraints", () => {
  const webp = runPreflight(baseInput({ fileType: "webp" }), DATA);
  assert.equal(check(webp, "file_type").status, "fail");
  const unknown = runPreflight(baseInput({ fileType: "" }), DATA);
  assert.equal(check(unknown, "file_type").status, "warn");
  const videoOnImagePlacement = runPreflight(baseInput({
    placementId: "google_demandgen_1x1",
    mediaType: "video",
    width: 1200,
    height: 1200,
    fileType: "mp4",
  }), DATA);
  assert.equal(check(videoOnImagePlacement, "media_type").status, "fail");
});

test("(a) video duration rules for 16:9 Demand Gen and Meta Stories", () => {
  const baseVideo = {
    placementId: "google_demandgen_16x9",
    mediaType: "video",
    width: 1920,
    height: 1080,
    sizeBytes: 10 * 1048576,
    fileType: "mp4",
    headline: "Short",
    primary: "Short description",
    description: "",
  };
  assert.equal(check(runPreflight({ ...baseVideo, durationSeconds: 3 }, DATA), "duration").status, "fail");
  assert.equal(check(runPreflight({ ...baseVideo, durationSeconds: 8 }, DATA), "duration").status, "warn");
  assert.equal(check(runPreflight({ ...baseVideo, durationSeconds: 30 }, DATA), "duration").status, "pass");
  assert.equal(check(runPreflight({ ...baseVideo, durationSeconds: 120 }, DATA), "duration").status, "warn");
  const noDuration = runPreflight({ ...baseVideo }, DATA);
  assert.equal(check(noDuration, "duration").status, "warn");
  const metaVideo = runPreflight(baseInput({ mediaType: "video", fileType: "mp4", durationSeconds: 5, sizeBytes: 1000000 }), DATA);
  assert.equal(check(metaVideo, "duration").status, "pass");
  const metaTooLong = runPreflight(baseInput({ mediaType: "video", fileType: "mp4", durationSeconds: 3601, sizeBytes: 1000000 }), DATA);
  assert.equal(check(metaTooLong, "duration").status, "fail");
});

test("(a) Meta recommendations warn while Google hard maximums fail; editorial and Arabic guides warn", () => {
  const metaOver = runPreflight(baseInput({ primary: "a".repeat(126) }), DATA);
  assert.equal(check(metaOver, "copy_primary").status, "warn");
  assert.equal(check(metaOver, "copy_primary").provenance, "official");
  assert.match(check(metaOver, "copy_primary").message, /official recommendation of 125/);
  assert.match(check(metaOver, "copy_primary").message, /not a hard limit/);
  assert.equal(metaOver.overall, "warn");
  const near = runPreflight(baseInput({ primary: "a".repeat(114) }), DATA);
  assert.equal(check(near, "copy_primary").status, "warn");
  assert.match(check(near, "copy_primary").message, /editorial headroom/);
  const editorialHeadline = runPreflight(baseInput({ headline: "a".repeat(41) }), DATA);
  assert.equal(check(editorialHeadline, "copy_headline").status, "warn");
  assert.equal(check(editorialHeadline, "copy_headline").provenance, "editorial");
  const arabicLong = runPreflight(baseInput({
    language: "ar",
    primary: "مرحبا ".repeat(18).trim(),
    headline: "عنوان قصير",
    description: "وصف قصير",
    cta: "تسوقي",
  }), DATA);
  assert.equal(check(arabicLong, "copy_primary").status, "warn");
  assert.match(check(arabicLong, "copy_primary").message, /Arabic readability guide/);
});

test("(a) Meta Facebook Feed text recommendations warn, not fail", () => {
  const result = runPreflight(baseInput({
    placementId: "meta_fb_feed_4x5",
    width: 1440,
    height: 1800,
    headline: "x".repeat(28),
    primary: "A concise primary text for the feed placement.",
  }), DATA);
  assert.equal(check(result, "copy_headline").status, "warn");
  assert.equal(check(result, "copy_headline").provenance, "official");
  assert.match(check(result, "copy_headline").message, /recommendation/);
  assert.equal(result.overall, "warn");
});

test("(a) Google Demand Gen hard maximums fail as snapshotted requirements", () => {
  const result = runPreflight(baseInput({
    placementId: "google_demandgen_1x1",
    width: 1200,
    height: 1200,
    sizeBytes: 500000,
    fileType: "png",
    headline: "x".repeat(41),
    primary: "A concise description for the square placement.",
    description: "y".repeat(91),
  }), DATA);
  assert.equal(check(result, "copy_headline").status, "fail");
  assert.equal(check(result, "copy_headline").provenance, "official");
  assert.match(check(result, "copy_headline").message, /official maximum of 40/);
  assert.equal(check(result, "copy_description").status, "fail");
  assert.equal(result.overall, "fail");
});

test("(samples) long-caption sample shows a recommendation warning, not a hard fail", () => {
  const sample = samples.samples.find((s) => s.id === "nabta-story-en-long");
  assert.ok(sample);
  assert.ok(sample.primary.length > 125);
  const result = runPreflight({
    placementId: sample.placementId,
    mediaType: sample.mediaType,
    width: sample.width,
    height: sample.height,
    sizeBytes: sample.bytes,
    fileType: sample.fileType,
    language: sample.language,
    headline: sample.headline,
    primary: sample.primary,
    description: sample.description,
    cta: sample.cta,
  }, DATA);
  assert.equal(result.overall, "warn");
  assert.equal(check(result, "copy_primary").status, "warn");
  assert.match(check(result, "copy_primary").message, /official recommendation/);
});

test("(b) union area and coverage estimate are deterministic", () => {
  assert.equal(unionArea([{ x: 0, y: 0, width: 20, height: 10 }]), 200);
  assert.equal(unionArea([
    { x: 0, y: 0, width: 20, height: 10 },
    { x: 10, y: 0, width: 20, height: 10 },
  ]), 300);
  const evaluate = (boxes) => evaluateCoverage({
    width: 100,
    height: 100,
    boxes,
    safeZonePx: { x: 10, y: 10, width: 80, height: 80 },
    thresholds: specs.editorial_thresholds,
  });
  assert.equal(evaluate([{ x: 20, y: 20, width: 20, height: 10 }]).coveragePct, 2);
  assert.equal(evaluate([{ x: 20, y: 20, width: 50, height: 50 }]).coverageStatus, "warn");
  assert.equal(evaluate([{ x: 10, y: 10, width: 70, height: 70 }]).coverageStatus, "fail");
  assert.equal(evaluate([{ x: 21, y: 21, width: 19, height: 9 }]).coverageStatus, "pass");
});

test("(b) safe-zone outside fraction warns and fails, clipping fails", () => {
  const thresholds = specs.editorial_thresholds;
  const outside = evaluateCoverage({
    width: 100,
    height: 100,
    boxes: [{ x: 0, y: 10, width: 20, height: 20 }],
    safeZonePx: { x: 10, y: 10, width: 80, height: 80 },
    thresholds,
  });
  assert.equal(outside.outsideFraction, 0.5);
  assert.equal(outside.safeZoneStatus, "fail");
  const slight = evaluateCoverage({
    width: 100,
    height: 100,
    boxes: [{ x: 8, y: 20, width: 20, height: 20 }],
    safeZonePx: { x: 10, y: 10, width: 80, height: 80 },
    thresholds,
  });
  assert.equal(slight.safeZoneStatus, "warn");
  const clipped = evaluateCoverage({
    width: 100,
    height: 100,
    boxes: [{ x: -5, y: 20, width: 20, height: 20 }],
    safeZonePx: { x: 10, y: 10, width: 80, height: 80 },
    thresholds,
  });
  assert.equal(clipped.clipped, true);
  assert.equal(clipped.safeZoneStatus, "fail");
});

test("(b) overlay layout respects RTL and keeps sample builds inside safe zone", () => {
  for (const sample of samples.samples) {
    const input = {
      placementId: sample.placementId,
      mediaType: sample.mediaType,
      width: sample.width,
      height: sample.height,
      sizeBytes: sample.bytes,
      fileType: sample.fileType,
      language: sample.language,
      headline: sample.headline,
      primary: sample.primary,
      description: sample.description,
      cta: sample.cta,
    };
    const result = runPreflight(input, DATA);
    assert.equal(check(result, "safe_zone").status, "pass", `${sample.id} should fit the safe zone`);
    assert.ok(result.coverage.coveragePct > 0 && result.coverage.coveragePct < 20, `${sample.id} coverage ${result.coverage.coveragePct}`);
    assert.equal(result.coverage.heuristic, true);
    assert.match(result.coverage.method, /not OCR|not detected/i);
  }
  const placement = specs.placements.find((p) => p.id === "meta_ig_stories_9x16");
  const overlay = layoutOverlay({
    width: 1440,
    height: 2560,
    safeZone: placement.safeZone,
    copy: { headline: "سيروم قطرات الندى", cta: "اكتشفي المزيد" },
    language: "ar",
  });
  assert.equal(overlay.direction, "rtl");
  assert.ok(overlay.boxes.every((b) => b.align === "right"));
  const safe = safeZoneRect(placement.safeZone, 1440, 2560);
  for (const box of overlay.boxes) {
    assert.ok(box.x >= safe.x - 0.01);
    assert.ok(box.x + box.width <= safe.x + safe.width + 0.01);
  }
});

test("(b) layout overflow grows coverage and fails safe zone for very long copy", () => {
  const result = runPreflight(baseInput({
    placementId: "google_display_300x250",
    width: 300,
    height: 250,
    sizeBytes: 100000,
    fileType: "png",
    headline: "A very long banner headline that will wrap across many lines and overflow the tiny safe zone ".repeat(14),
    primary: "short",
    description: "",
    cta: "Shop now and save today",
  }), DATA);
  assert.equal(check(result, "safe_zone").status, "fail");
  assert.ok(result.coverage.coveragePct > 20);
});

test("(d) bilingual reviewer catches mixed script, ASCII punctuation and repeated marks", () => {
  const ar = runPreflight(baseInput({
    language: "ar",
    headline: "سيروم Desert Dew للبشرة",
    primary: "هل جربتِ Serum الجديد?",
    description: "تركيبة خفيفة!!",
    cta: "اكتشفي",
  }), DATA);
  assert.equal(ar.bilingual.direction, "rtl");
  const ids = ar.bilingual.findings.map((f) => f.id);
  assert.ok(ids.includes("mixed_script"));
  assert.ok(ids.includes("arabic_ascii_punctuation"));
  assert.ok(ids.includes("repeated_punctuation"));
  const clean = evaluateBilingual(normalizeInput(baseInput(), specs), specs);
  assert.equal(clean.findings.filter((f) => f.status !== "pass").length, 0);
  assert.equal(clean.direction, "ltr");
  // Bidi isolates suppress the mixed-script warning.
  const isolated = runPreflight(baseInput({
    language: "ar",
    headline: "\u2066Desert Dew\u2069 سيروم للبشرة",
    primary: "تركيبة خفيفة للبشرة الجافة.",
    description: "",
  }), DATA);
  assert.ok(!isolated.bilingual.findings.some((f) => f.id === "mixed_script"));
});

test("(d) Arabic punctuation fix and deterministic trims", () => {
  assert.equal(countChars("سيروم"), 5);
  assert.equal(trimToLimit("alpha beta gamma delta", 15), "alpha beta");
  assert.ok(trimToLimit("مرحبا بكم في متجرنا", 12).length <= 12);
  const ar = runPreflight(baseInput({
    language: "ar",
    headline: "عنوان",
    primary: "مرحبا بكم",
    description: "هل جربتِ Desert Dew Serum?",
    cta: "تسوقي",
  }), DATA);
  const punctFix = ar.fixes.find((f) => f.id === "arabic_punctuation_description");
  assert.ok(punctFix);
  assert.match(punctFix.apply.value, /؟/);
  const isolateFix = ar.fixes.find((f) => f.id === "isolate_latin_description");
  assert.ok(isolateFix);
  assert.match(isolateFix.apply.value, /\u2066Desert Dew Serum\u2069/);
});

test("(e) Fix Writer suggests a shorter rewrite for an over-limit field", () => {
  const long = "This headline is deliberately far too long for a short feed placement and keeps going";
  const result = runPreflight(baseInput({
    placementId: "meta_fb_feed_4x5",
    width: 1440,
    height: 1800,
    headline: long,
    primary: "A concise primary line.",
  }), DATA);
  assert.equal(check(result, "copy_headline").status, "warn");
  assert.match(check(result, "copy_headline").message, /official recommendation/);
  const fix = result.fixes.find((f) => f.id === "shorten_headline");
  assert.ok(fix, "expected shorten_headline fix");
  assert.equal(fix.apply.field, "headline");
  assert.ok(countChars(fix.apply.value) <= 27);
  assert.ok(long.startsWith(fix.apply.value.split(" ")[0]));
});

test("(c) policy grounding accepts verified snapshot URLs and rejects ungrounded or unknown links", () => {
  const rule = policySnapshot.rules.find((r) => r.id === "g_misrep_unreliable_claims");
  const source = policySnapshot.sources.find((s) => s.id === rule.source_id);
  const good = validatePolicyFlags({
    flags: [{
      rule_id: rule.id,
      policy_id: source.id,
      source_url: source.url,
      risk: "high",
      claim: "100% miracle cure",
      reason: "Absolute health claim matches the unreliable claims review prompt.",
      suggested_edit: "Use a supportable product description.",
    }],
  }, policySnapshot);
  assert.equal(good.flags.length, 1);
  assert.equal(good.rejected.length, 0);
  assert.equal(good.flags[0].source_url, source.url);
  assert.equal(good.flags[0].source_verified, true);
  const bad = validatePolicyFlags({
    flags: [
      { rule_id: rule.id, policy_id: source.id, source_url: "https://not-the-snapshot.example/policy", claim: "x", reason: "y" },
      { rule_id: "invented_rule", policy_id: "invented_source", source_url: source.url, claim: "x", reason: "y" },
      { rule_id: rule.id, policy_id: source.id, source_url: source.url, claim: "", reason: "y" },
    ],
  }, policySnapshot);
  assert.equal(bad.flags.length, 0);
  assert.equal(bad.rejected.length, 3);
  assert.ok(bad.rejected.some((r) => r.reason === "ungrounded_source_url"));
  assert.ok(bad.rejected.some((r) => r.reason === "unknown_policy_rule"));
  assert.ok(bad.rejected.some((r) => r.reason === "missing_claim_or_reason"));
  const tampered = JSON.parse(JSON.stringify(policySnapshot));
  tampered.sources.find((s) => s.id === source.id).verified = false;
  const rejectedUnverified = validatePolicyFlags({
    flags: [{ rule_id: rule.id, policy_id: source.id, source_url: source.url, claim: "x", reason: "y" }],
  }, tampered);
  assert.equal(rejectedUnverified.flags.length, 0);
  assert.equal(rejectedUnverified.rejected[0].reason, "unverified_source");
});

test("(c) released policy snapshot is dated and every rule points to a verified public HTTP(S) source", () => {
  assert.match(policySnapshot.snapshot_date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(policySnapshot.disclaimer.includes("not legal advice"));
  for (const source of policySnapshot.sources) {
    assert.equal(source.verified, true);
    assert.equal(source.http_status, 200);
    assert.match(source.url, /^https?:\/\//);
    assert.match(source.retrieved_at, /^\d{4}-\d{2}-\d{2}$/);
  }
  for (const rule of policySnapshot.rules) {
    assert.ok(policySnapshot.sources.some((s) => s.id === rule.source_id), `${rule.id} source`);
    assert.ok(policySnapshot.sources.find((s) => s.id === rule.source_id).topics.length >= 0);
  }
});

test("(c) optional LLM prompt and JSON parser are deterministic and grounded", () => {
  const prompt = buildPolicyPrompt(policySnapshot, {
    placementId: "meta_ig_stories_9x16",
    placementLabel: "Instagram Stories — 9:16",
    language: "en",
    headline: "100% miracle cure",
    primary: "Guaranteed results",
    description: "",
    cta: "Buy",
  });
  assert.match(prompt.system, /not legal advice/i);
  assert.match(prompt.system, /Never invent a URL/);
  for (const source of policySnapshot.sources) {
    assert.ok(prompt.system.includes(source.url), `prompt should include ${source.url}`);
  }
  const parsed = parseModelJson("```json\n{\"flags\":[]}\n```");
  assert.deepEqual(parsed, { flags: [] });
  assert.throws(() => parseModelJson("not json"));
});

test("exports are valid Markdown/JSON, carry provenance/disclaimers, and deterministic results repeat exactly", () => {
  const result = runPreflight(baseInput(), DATA);
  const again = runPreflight(baseInput(), DATA);
  assert.deepEqual(result, again);
  const json = JSON.parse(formatResultJson(result));
  assert.equal(json.tool, "adlint_preflight");
  assert.equal(json.optional_llm_policy_review, null);
  assert.ok(json.meta.disclaimer);
  assert.ok(json.sources.length > 0);
  const md = formatResultMarkdown(result);
  assert.match(md, /AdLint preflight/);
  assert.match(md, /Official|official/);
  assert.match(md, /not an approval prediction|not legal advice/i);
  assert.ok(!md.includes("sk-"));
});

test("(b) image text-like estimate is unknown without browser pixels and distinct from overlay coverage", () => {
  const base = baseInput({ headline: "", cta: "", primary: "no overlay copy" });
  const unknown = runPreflight(base, DATA);
  assert.equal(check(unknown, "image_text_like").status, "unknown");
  assert.equal(unknown.imageTextLike.analysed, false);
  assert.equal(unknown.imageTextLike.estimatePct, null);
  assert.match(check(unknown, "image_text_like").message, /Not analysed here/);
  assert.equal(unknown.overall, "pass", "unknown should not fail or warn the overall result");
  assert.equal(unknown.scorecard.unknown, 1);
  const blank = runPreflight(base, DATA, { imageTextAnalysis: { analysed: true, estimatePct: 0, stats: { flaggedBlocks: 0 } } });
  assert.equal(check(blank, "image_text_like").status, "pass");
  assert.equal(blank.imageTextLike.analysed, true);
  const texty = runPreflight(base, DATA, { imageTextAnalysis: { analysed: true, estimatePct: 39.36, stats: { flaggedBlocks: 403 } } });
  assert.equal(check(texty, "image_text_like").status, "warn");
  assert.equal(texty.coverage.coveragePct, 0, "overlay coverage stays distinct and 0");
  assert.equal(check(texty, "text_coverage").status, "pass");
  assert.match(check(texty, "image_text_like").message, /not OCR/);
  assert.equal(texty.imageTextLike.note.includes("Distinct from overlay"), true);
});

test("specialist core checks return scoped deterministic subset results", async () => {
  const { runSpecCheck, runSafeZoneCheck } = await import("../core/adlint-core.mjs");
  const spec = runSpecCheck(baseInput(), DATA);
  assert.equal(spec.tool, "adlint_spec_check");
  assert.ok(spec.checks.every((c) => c.category === "placement" || c.category === "copy"));
  assert.equal(spec.checks.some((c) => c.id === "safe_zone" || c.id === "image_text_like"), false);
  const safe = runSafeZoneCheck({
    placementId: "meta_ig_stories_9x16",
    width: 1440,
    height: 2560,
    language: "en",
    headline: "Desert Dew Serum",
    cta: "Shop now",
  }, DATA);
  assert.equal(safe.tool, "adlint_safe_zone_check");
  assert.ok(safe.checks.every((c) => ["safe_zone", "text_coverage", "image_text_like"].includes(c.id)));
  assert.equal(safe.imageTextLike.analysed, false);
  assert.equal(safe.checks.find((c) => c.id === "image_text_like").status, "unknown");
});

test("multi-placement JSON and Markdown exports include every selected placement", () => {
  const pass = runPreflight(baseInput(), DATA);
  const fail = runPreflight(baseInput({
    placementId: "google_display_300x250",
    width: 1440,
    height: 2560,
    sizeBytes: 1072051,
    fileType: "png",
    headline: "Desert Dew Serum",
    primary: "A light daily serum for thirsty skin.",
    description: "",
    cta: "Shop now",
  }), DATA);
  assert.equal(pass.overall, "pass");
  assert.equal(fail.overall, "fail");
  const options = { placements: [pass, fail], activePlacementId: "meta_ig_stories_9x16" };
  const json = JSON.parse(formatResultJson(pass, null, options));
  assert.equal(json.multi_placement.selected_count, 2);
  assert.deepEqual(json.multi_placement.placements.map((p) => p.input.placementId), ["meta_ig_stories_9x16", "google_display_300x250"]);
  assert.equal(json.multi_placement.placements[1].overall, "fail");
  const md = formatResultMarkdown(pass, null, options);
  assert.ok(md.includes("## Selected placements (same creative & copy)"));
  assert.ok(md.includes("**Active placement status (Instagram Stories — 9:16):** PASS"));
  assert.ok(!md.includes("**Overall deterministic status:**"));
  assert.ok(md.includes("Instagram Stories — 9:16 (active)"));
  assert.ok(md.includes("Google Display — 300×250"));
  assert.ok(md.includes("## Per-placement results"));
  assert.ok(md.includes("Google Display — 300×250"));
  const sourcesSection = md.split("## Sources")[1] || "";
  const sourceLines = sourcesSection.split("\n").filter((line) => line.startsWith("- ["));
  assert.ok(sourceLines.some((line) => line.includes("Instagram Stories") || line.includes("Meta")), "Meta/Instagram source should be in union");
  assert.ok(sourceLines.some((line) => line.includes("Google Ads Help") || line.includes("Uploaded display")), "Google source should be in union");
  assert.equal(new Set(sourceLines).size, sourceLines.length, "Sources should be deduplicated");
});

test("Markdown escaping neutralizes injected links, images, HTML, newlines and pipes while keeping trusted citations", () => {
  const malicious = "\n# INJECTED HEADING\n[click](https://evil.example/x) ![img](https://evil.example/i.png) <script>alert(1)</script> | pipe";
  const result = runPreflight(baseInput({
    headline: malicious,
    primary: malicious,
    description: "line one\n- injected list\n<iframe src=x></iframe>",
    cta: "https://evil.example/auto",
  }), DATA);
  const policy = validatePolicyFlags({
    flags: [{
      rule_id: "g_health_unapproved_treatments",
      policy_id: "google_healthcare_medicines",
      source_url: "https://support.google.com/adspolicy/answer/176031?hl=en",
      risk: "high",
      claim: "claim [link](https://evil.example) <b>bold</b>\n## heading",
      reason: "reason ![img](https://evil.example/x.png) https://evil.example/bare\nnewline",
      suggested_edit: "<script>bad</script> [x](https://evil.example)",
    }, {
      rule_id: "g_misrep_unreliable_claims",
      policy_id: "google_misrepresentation",
      source_url: "https://support.google.com/adspolicy/answer/6020955?hl=en",
      risk: "medium",
      claim: "second claim",
      reason: "second reason",
      suggested_edit: "second edit",
    }],
  }, policySnapshot);
  const md = formatResultMarkdown(result, policy, { placements: [result] });
  assert.ok(!md.includes("<script>"));
  assert.ok(!md.includes("<iframe"));
  assert.ok(!md.includes("[click](https://evil.example"));
  assert.ok(!md.includes("![img]"));
  assert.ok(!md.includes("](https://evil.example"));
  assert.ok(!md.includes("\n# INJECTED HEADING"));
  assert.ok(!md.includes("\n## heading"));
  assert.ok(!md.includes("\n- injected list"));
  assert.ok(!/https?:\/\/evil\.example/i.test(md.replace(/\\/g, "")) || !md.includes("](https://evil.example"));
  // Trusted snapshot citations stay intact and clickable.
  assert.ok(md.includes("[Healthcare and medicines - Advertising Policies Help](https://support.google.com/adspolicy/answer/176031?hl=en)"));
  assert.ok(md.includes("[Misrepresentation - Advertising Policies Help](https://support.google.com/adspolicy/answer/6020955?hl=en)"));
  // Markdown table pipes and raw links are escaped; trusted snapshot links still work.
  assert.ok(escapeMarkdownText("a | b").includes("\\|"));
  assert.equal(markdownLink("safe title", "https://support.google.com/adspolicy/answer/176031?hl=en"), "[safe title](https://support.google.com/adspolicy/answer/176031?hl=en)");
  assert.equal(markdownLink("bad", "javascript:alert(1)"), "bad");
});

