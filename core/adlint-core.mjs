// Pure deterministic AdLint preflight core.
// No DOM, no network, no timers, no randomness and no key access. The page, the
// site-actions module, the bridge action and the Node tests all call these functions.

export const COPY_FIELDS = ["headline", "primary", "description", "cta"];
export const FIELD_LABELS = {
  headline: "Headline",
  primary: "Primary text",
  description: "Description",
  cta: "Call to action",
};

const BIDI_MARKS = /[\u2066-\u2069\u200E\u200F]/;
const BIDI_ISOLATE_OPEN = "\u2066";
const BIDI_ISOLATE_CLOSE = "\u2069";
const LATIN_RUN = /[A-Za-z][A-Za-z0-9'&-]*(?:[ \t]+[A-Za-z][A-Za-z0-9'&-]*)*/g;

export function countChars(value) {
  return Array.from(String(value ?? "")).length;
}

export function isArabicText(value) {
  const text = String(value ?? "");
  const arabic = (text.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  return arabic > 0 && arabic >= latin * 0.25;
}

export function detectLanguage(value, explicit = "auto") {
  if (explicit === "ar" || explicit === "en") return explicit;
  return isArabicText(value) ? "ar" : "en";
}

export function sha256Like(value) {
  // Small deterministic FNV-1a hash for stable ids inside pure output (not security).
  let hash = 0x811c9dc5;
  for (const ch of String(value ?? "")) {
    hash ^= ch.codePointAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function getPlacement(specs, placementId) {
  return (specs?.placements || []).find((p) => p.id === placementId) || null;
}

export function normalizeCopy(input) {
  const copy = input?.copy && typeof input.copy === "object" ? input.copy : {};
  const out = {};
  for (const field of COPY_FIELDS) {
    out[field] = String(input?.[field] ?? copy[field] ?? "").trim();
  }
  return out;
}

export function normalizeInput(input, specs) {
  const placementId = String(input?.placementId || "");
  const placement = getPlacement(specs, placementId);
  const mediaType = input?.mediaType === "video" ? "video" : "image";
  const width = Number(input?.width);
  const height = Number(input?.height);
  const sizeBytes = Number(input?.sizeBytes);
  const fileType = String(input?.fileType || "").trim().toLowerCase().replace(/^\./, "");
  const durationRaw = input?.durationSeconds;
  const durationSeconds = durationRaw === undefined || durationRaw === null || durationRaw === ""
    ? null
    : Number(durationRaw);
  const copy = normalizeCopy(input);
  const combined = [copy.headline, copy.primary, copy.description, copy.cta].filter(Boolean).join("\n");
  const language = detectLanguage(combined, String(input?.language || "auto"));
  return {
    placementId,
    placement,
    mediaType,
    width: Number.isFinite(width) ? width : 0,
    height: Number.isFinite(height) ? height : 0,
    sizeBytes: Number.isFinite(sizeBytes) ? sizeBytes : 0,
    fileType,
    durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : null,
    language,
    copy,
  };
}

export function sourceUrlsFor(specs, sourceIds) {
  const list = Array.isArray(sourceIds) ? sourceIds : sourceIds ? [sourceIds] : [];
  const byId = new Map((specs?.sources || []).map((s) => [s.id, s]));
  return [...new Set(list)].map((id) => byId.get(id)).filter(Boolean).map((s) => ({
    id: s.id,
    publisher: s.publisher,
    title: s.title,
    url: s.url,
    retrieved_at: s.retrieved_at,
  }));
}

export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n)) return "—";
  if (n >= 1048576) return `${(n / 1048576).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

function ceilInt(n) {
  return Math.ceil(n - 1e-9);
}

function makeCheck({ id, category, label, status, message, observed, expected, provenance, source_ids = [], details = null }) {
  return {
    id,
    category,
    label,
    status,
    message,
    observed: observed ?? null,
    expected: expected ?? null,
    provenance,
    source_ids,
    ...(details ? { details } : {}),
  };
}

/**
 * Deterministic text width estimate used when no canvas measure callback exists
 * (for example in the site action or Node tests). Browser layout can pass a
 * canvas measureText callback to the same core layout function.
 */
export function estimateMeasure(text, fontSize, language = "en") {
  const samples = {
    space: 0.32,
    arabic: 0.56,
    digit: 0.56,
    latin: 0.56,
    punctuation: 0.34,
  };
  let units = 0;
  for (const ch of Array.from(String(text ?? ""))) {
    if (/\s/.test(ch)) units += samples.space;
    else if (/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(ch)) units += samples.arabic;
    else if (/[0-9]/.test(ch)) units += samples.digit;
    else if (/[A-Z]/.test(ch)) units += 0.62;
    else if (/[.,!?؟،؛:;'"()\-—|/]/.test(ch)) units += samples.punctuation;
    else units += samples.latin;
  }
  return units * fontSize;
}

export function safeZoneRect(safeZone, width, height) {
  const left = Number(safeZone?.left ?? 0);
  const right = Number(safeZone?.right ?? 0);
  const top = Number(safeZone?.top ?? 0);
  const bottom = Number(safeZone?.bottom ?? 0);
  return {
    x: left * width,
    y: top * height,
    width: Math.max(0, (1 - left - right) * width),
    height: Math.max(0, (1 - top - bottom) * height),
  };
}

export function wrapText(text, maxWidth, measure) {
  const source = String(text ?? "").trim();
  if (!source) return [];
  const paragraphs = source.split(/\n+/);
  const lines = [];
  for (const paragraph of paragraphs) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (measure(candidate) <= maxWidth || !current) {
        if (!current && measure(candidate) > maxWidth) {
          // Break a long single token by code point so it does not vanish.
          let piece = "";
          for (const ch of Array.from(word)) {
            const next = piece + ch;
            if (piece && measure(next) > maxWidth) {
              lines.push(piece);
              piece = ch;
            } else {
              piece = next;
            }
          }
          current = piece;
        } else {
          current = candidate;
        }
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

/**
 * Lay out headline and CTA overlay boxes inside the placement safe zone.
 * Returns boxes in creative pixel coordinates. Pure given a measure callback.
 */
export function layoutOverlay({ width, height, safeZone, copy, language = "en", measure }) {
  const safe = safeZoneRect(safeZone, width, height);
  const dir = language === "ar" ? "rtl" : "ltr";
  const padding = Math.max(6, Math.round(width * 0.015));
  const maxTextWidth = Math.max(12, safe.width - padding * 2);
  const measureFn = typeof measure === "function"
    ? measure
    : (text, fontSize) => estimateMeasure(text, fontSize, language);
  const boxes = [];
  const candidates = [
    { field: "headline", text: String(copy?.headline || "").trim(), top: true, size: Math.max(14, width * 0.055), weight: 800 },
    { field: "cta", text: String(copy?.cta || "").trim(), top: false, size: Math.max(11, width * 0.03), weight: 700 },
  ];
  const usedTop = safe.y + padding;
  const usedBottom = safe.y + safe.height - padding;
  for (const item of candidates) {
    if (!item.text) continue;
    const fontSize = Math.min(item.size, safe.height * 0.16);
    const lineHeight = fontSize * 1.18;
    const measureLine = (text) => measureFn(text, fontSize, language, item.weight);
    const lines = wrapText(item.text, maxTextWidth, measureLine);
    if (!lines.length) continue;
    const textWidth = Math.max(...lines.map((line) => measureLine(line)));
    const boxWidth = Math.min(safe.width, Math.ceil(textWidth + padding * 2));
    const boxHeight = Math.ceil(lines.length * lineHeight + padding * 1.2);
    const x = dir === "rtl" ? Math.max(safe.x, safe.x + safe.width - padding - boxWidth) : safe.x + padding;
    const y = item.top ? usedTop : Math.max(safe.y + padding, usedBottom - boxHeight);
    boxes.push({
      field: item.field,
      text: item.text,
      lines,
      fontSize: Number(fontSize.toFixed(2)),
      lineHeight: Number(lineHeight.toFixed(2)),
      weight: item.weight,
      padding,
      direction: dir,
      align: dir === "rtl" ? "right" : "left",
      x,
      y,
      width: boxWidth,
      height: boxHeight,
    });
  }
  return { direction: dir, safeZonePx: safe, boxes };
}

export function rectArea(rect) {
  return Math.max(0, rect.width) * Math.max(0, rect.height);
}

export function intersectRect(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return null;
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

export function unionArea(rects) {
  const list = rects.filter((r) => r && r.width > 0 && r.height > 0);
  if (!list.length) return 0;
  const xs = [...new Set(list.flatMap((r) => [r.x, r.x + r.width]))].sort((a, b) => a - b);
  let area = 0;
  for (let i = 0; i < xs.length - 1; i += 1) {
    const x1 = xs[i];
    const x2 = xs[i + 1];
    if (x2 <= x1) continue;
    const intervals = [];
    for (const r of list) {
      if (r.x <= x1 && r.x + r.width >= x2) {
        intervals.push([r.y, r.y + r.height]);
      }
    }
    if (!intervals.length) continue;
    intervals.sort((a, b) => a[0] - b[0]);
    let covered = 0;
    let [start, end] = intervals[0];
    for (let j = 1; j < intervals.length; j += 1) {
      const [s, e] = intervals[j];
      if (s <= end) end = Math.max(end, e);
      else {
        covered += end - start;
        [start, end] = [s, e];
      }
    }
    covered += end - start;
    area += covered * (x2 - x1);
  }
  return area;
}

export function evaluateCoverage({ width, height, boxes, safeZonePx, thresholds }) {
  const warnPct = Number(thresholds?.text_coverage_warn_pct ?? 20);
  const failPct = Number(thresholds?.text_coverage_fail_pct ?? 35);
  const outsideWarnFraction = Number(thresholds?.safe_zone_warn_outside_fraction ?? 0.25);
  const creative = { x: 0, y: 0, width, height };
  const safe = safeZonePx || { x: 0, y: 0, width, height };
  const totalBoxArea = boxes.reduce((sum, b) => sum + rectArea(b), 0);
  const unionBoxArea = unionArea(boxes);
  const coveragePct = width * height > 0 ? (unionBoxArea / (width * height)) * 100 : 0;
  let insideSafeArea = 0;
  let insideCreativeArea = 0;
  for (const box of boxes) {
    const inSafe = intersectRect(box, safe);
    if (inSafe) insideSafeArea += rectArea(inSafe);
    const inCreative = intersectRect(box, creative);
    if (inCreative) insideCreativeArea += rectArea(inCreative);
  }
  const outsideFraction = totalBoxArea > 0 ? Math.max(0, 1 - insideSafeArea / totalBoxArea) : 0;
  const clippedFraction = totalBoxArea > 0 ? Math.max(0, 1 - insideCreativeArea / totalBoxArea) : 0;
  const clipped = clippedFraction > 0.001;
  let coverageStatus = "pass";
  let coverageMessage = `Estimated overlay text coverage is ${coveragePct.toFixed(2)}% (editorial heuristic; excludes baked-in text).`;
  if (!boxes.length) {
    coverageMessage = "No overlay headline or CTA is present, so the overlay text coverage estimate is 0% (baked-in text is not detected).";
  } else if (coveragePct >= failPct) {
    coverageStatus = "fail";
    coverageMessage = `Estimated overlay text coverage is ${coveragePct.toFixed(2)}%, above the editorial ${failPct}% readability ceiling.`;
  } else if (coveragePct >= warnPct) {
    coverageStatus = "warn";
    coverageMessage = `Estimated overlay text coverage is ${coveragePct.toFixed(2)}%, above the editorial ${warnPct}% comfort guide.`;
  }
  let safeZoneStatus = "pass";
  let safeZoneMessage = "All overlay copy boxes sit inside the safe zone.";
  if (!boxes.length) {
    safeZoneMessage = "No overlay copy boxes to check against the safe zone.";
  } else if (clipped) {
    safeZoneStatus = "fail";
    safeZoneMessage = `Overlay copy extends outside the creative bounds (${(clippedFraction * 100).toFixed(1)}% clipped).`;
  } else if (outsideFraction > outsideWarnFraction) {
    safeZoneStatus = "fail";
    safeZoneMessage = `Overlay copy has ${(outsideFraction * 100).toFixed(1)}% of its box area outside the safe zone.`;
  } else if (outsideFraction > 0.0005) {
    safeZoneStatus = "warn";
    safeZoneMessage = `Overlay copy has ${(outsideFraction * 100).toFixed(1)}% of its box area outside the safe zone; important text may be covered or cropped.`;
  }
  return {
    heuristic: true,
    label: "Overlay text coverage estimate (bounding-box heuristic, not OCR)",
    method: "Union area of rendered overlay headline/CTA text boxes divided by creative area. Text baked into uploaded media is not detected. Profile/caption text outside the creative is excluded.",
    limits: {
      warnPct,
      failPct,
      outsideWarnFraction,
      provenance: "editorial",
      note: "Editorial readability heuristics, not platform rules or approval predictions.",
    },
    coveragePct: Number(coveragePct.toFixed(2)),
    unionBoxArea,
    totalBoxArea,
    outsideFraction: Number(outsideFraction.toFixed(4)),
    clippedFraction: Number(clippedFraction.toFixed(4)),
    clipped,
    coverageStatus,
    coverageMessage,
    safeZoneStatus,
    safeZoneMessage,
  };
}

function punctuationSuggestions(text, language) {
  if (language !== "ar" || !isArabicText(text)) return [];
  const suggestions = [];
  if (/[?]/.test(text)) suggestions.push({ from: "?", to: "؟", label: "Arabic question mark" });
  if (/,/.test(text)) suggestions.push({ from: ",", to: "،", label: "Arabic comma" });
  if (/;/.test(text)) suggestions.push({ from: ";", to: "؛", label: "Arabic semicolon" });
  return suggestions;
}

export function evaluateBilingual(normalized, specs) {
  const placement = normalized.placement;
  const thresholds = specs.editorial_thresholds || {};
  const fields = [];
  const copy = normalized.copy;
  const arabicRatio = Number(thresholds.arabic_readability_ratio ?? 0.8);
  const nearFraction = Number(thresholds.character_near_limit_fraction ?? 0.9);
  const language = normalized.language;
  for (const field of COPY_FIELDS) {
    const text = copy[field] || "";
    if (!text) continue;
    const chars = countChars(text);
    const limit = placement?.textLimits?.[field];
    let status = "pass";
    let message = limit
      ? `${FIELD_LABELS[field]}: ${chars} character${chars === 1 ? "" : "s"}.`
      : `${FIELD_LABELS[field]}: ${chars} character${chars === 1 ? "" : "s"}; no limit is set for this placement.`;
    let provenance = limit?.provenance || "editorial";
    const enforcement = limit?.enforcement || (provenance === "official" ? "requirement" : "editorial");
    let expected = null;
    const max = limit?.max;
    const min = limit?.min;
    if (max !== undefined && max !== null) {
      expected = min ? `${min}–${max} characters` : `≤ ${max} characters`;
      if (chars > max) {
        if (provenance === "official" && enforcement === "requirement") {
          status = "fail";
          message = `${FIELD_LABELS[field]} is ${chars} characters, over the official maximum of ${max} characters by ${chars - max}. This is a snapshotted requirement check, not a rejection prediction.`;
        } else if (provenance === "official" && enforcement === "recommendation") {
          status = "warn";
          message = `${FIELD_LABELS[field]} is ${chars} characters, over the official recommendation of ${max} characters by ${chars - max} (recommendation, not a hard limit).`;
        } else {
          status = "warn";
          message = `${FIELD_LABELS[field]} is ${chars} characters, above the editorial ${max}-character guide by ${chars - max}.`;
        }
      } else if (min && chars < min) {
        status = "warn";
        message = enforcement === "recommendation" || provenance === "editorial"
          ? `${FIELD_LABELS[field]} is ${chars} characters, below the recommended minimum of ${min} (guidance, not a hard limit).`
          : `${FIELD_LABELS[field]} is ${chars} characters, below the recommended minimum of ${min}.`;
      } else if (chars >= ceilInt(max * nearFraction) && chars <= max) {
        status = status === "pass" ? "warn" : status;
        message = `${FIELD_LABELS[field]} is ${chars} of ${max} characters; close to the limit (editorial headroom warning).`;
      }
    }
    if (language === "ar" && max && status !== "fail") {
      const arabicTarget = Math.floor(max * arabicRatio);
      if (chars > arabicTarget && chars <= max) {
        status = "warn";
        message = `${FIELD_LABELS[field]} is ${chars} Arabic characters; the editorial Arabic readability guide suggests ≤ ${arabicTarget} (${Math.round(arabicRatio * 100)}% of the ${max} limit).`;
      }
    }
    fields.push({
      field,
      label: FIELD_LABELS[field],
      text,
      chars,
      max: max ?? null,
      min: min ?? null,
      status,
      provenance,
      enforcement,
      limit_note: limit?.note || null,
      expected,
      message,
      source_ids: limit?.source_id ? [limit.source_id] : limit?.source_ids || [],
    });
  }
  const allText = COPY_FIELDS.map((f) => copy[f]).filter(Boolean).join("\n");
  const findings = [];
  const direction = language === "ar" ? "rtl" : "ltr";
  findings.push({
    id: "direction",
    label: "Text direction",
    status: "pass",
    message: language === "ar"
      ? "Arabic copy is rendered right-to-left (dir=rtl); check the RTL preview."
      : "English copy is rendered left-to-right (dir=ltr).",
    provenance: "editorial",
    source_ids: [],
  });
  const hasArabic = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(allText);
  const hasLatin = /[A-Za-z]/.test(allText);
  if (hasArabic && hasLatin && !BIDI_MARKS.test(allText)) {
    findings.push({
      id: "mixed_script",
      label: "Mixed Arabic/Latin direction",
      status: "warn",
      message: "Copy mixes Arabic and Latin script without bidi isolation; check the RTL preview and consider isolating Latin names.",
      suggestion: "Wrap Latin product names with LRI…PDI (U+2066…U+2069) or review the RTL preview order.",
      provenance: "editorial",
      source_ids: [],
    });
  }
  if (hasArabic && /[?,;]/.test(allText)) {
    const punctuation = punctuationSuggestions(allText, "ar");
    findings.push({
      id: "arabic_ascii_punctuation",
      label: "Arabic punctuation",
      status: "warn",
      message: `Arabic copy uses ASCII punctuation (${punctuation.map((p) => p.from).join(" ")}); Arabic punctuation reads more clearly in RTL text.`,
      suggestion: punctuation.map((p) => `Use ${p.label} (${p.to}) instead of ${p.from}.`).join(" "),
      provenance: "editorial",
      source_ids: [],
      punctuation,
    });
  }
  if (/[!?؟]{2,}/.test(allText)) {
    findings.push({
      id: "repeated_punctuation",
      label: "Repeated punctuation",
      status: "warn",
      message: "Copy uses repeated or mixed exclamation/question marks; one mark is clearer.",
      suggestion: "Reduce repeated ! or ? marks to a single mark.",
      provenance: "editorial",
      source_ids: [],
    });
  }
  if (/[0-9]/.test(allText) && /[\u0660-\u0669]/.test(allText)) {
    findings.push({
      id: "mixed_digits",
      label: "Digit style",
      status: "warn",
      message: "Copy mixes Latin and Arabic-Indic digits; use one digit style consistently.",
      suggestion: "Choose either Latin or Arabic-Indic digits for all numbers in this creative.",
      provenance: "editorial",
      source_ids: [],
    });
  }
  if (/\u0640{3,}/.test(allText)) {
    findings.push({
      id: "tatweel_stretch",
      label: "Tatweel stretch",
      status: "warn",
      message: "Long tatweel (kashida) stretching may reduce readability.",
      suggestion: "Remove the repeated tatweel characters.",
      provenance: "editorial",
      source_ids: [],
    });
  }
  return {
    language,
    direction,
    dir: direction,
    fields,
    findings,
    summary: {
      fieldCount: fields.length,
      passing: fields.filter((f) => f.status === "pass").length,
      warnings: fields.filter((f) => f.status === "warn").length + findings.filter((f) => f.status === "warn").length,
      failures: fields.filter((f) => f.status === "fail").length + findings.filter((f) => f.status === "fail").length,
    },
    note: "Character counts use Unicode code points; platform counters can differ. Arabic readability and punctuation findings are editorial guidance, not platform rules.",
  };
}

export function trimToLimit(text, max) {
  const chars = Array.from(String(text ?? ""));
  if (chars.length <= max) return String(text ?? "").trim();
  let cut = chars.slice(0, Math.max(1, max)).join("");
  const lastSpace = Math.max(cut.lastIndexOf(" "), cut.lastIndexOf("\u00A0"));
  if (lastSpace > Math.max(4, Math.floor(max * 0.45))) {
    cut = cut.slice(0, lastSpace);
  }
  return cut.replace(/[\s,.;:!?،؛؟]+$/u, "").trim();
}

export function wrapLatinTokens(text) {
  return String(text ?? "").replace(LATIN_RUN, (match) => `${BIDI_ISOLATE_OPEN}${match}${BIDI_ISOLATE_CLOSE}`);
}

export function buildFixSuggestions(normalized, placement, checks, bilingual, specs) {
  const suggestions = [];
  const copy = normalized.copy;
  const byId = new Map(checks.map((c) => [c.id, c]));
  const thresholds = specs.editorial_thresholds || {};
  const arabicRatio = Number(thresholds.arabic_readability_ratio ?? 0.8);
  // Character-limit rewrites first.
  for (const field of bilingual.fields) {
    if (field.status === "pass" || !field.max) continue;
    let target = field.max;
    if (normalized.language === "ar" && field.status === "warn" && field.chars <= field.max) {
      target = Math.floor(field.max * arabicRatio);
    }
    const trimmed = trimToLimit(copy[field.field], target);
    if (trimmed && trimmed !== copy[field.field]) {
      suggestions.push({
        id: `shorten_${field.field}`,
        title: `Shorten ${field.label.toLowerCase()} to ${target} characters`,
        text: `Suggested ${field.label.toLowerCase()}: “${trimmed}”`,
        reason: field.message,
        provenance: field.provenance,
        apply: { field: field.field, value: trimmed },
        source_ids: field.source_ids || [],
      });
    }
  }
  for (const finding of bilingual.findings) {
    if (finding.status === "pass") continue;
    if (finding.id === "arabic_ascii_punctuation") {
      for (const field of COPY_FIELDS) {
        const raw = copy[field];
        if (!raw || !isArabicText(raw)) continue;
        let next = raw;
        for (const p of finding.punctuation || []) next = next.split(p.from).join(p.to);
        if (next !== raw) {
          suggestions.push({
            id: `arabic_punctuation_${field}`,
            title: `Use Arabic punctuation in ${FIELD_LABELS[field].toLowerCase()}`,
            text: `Suggested ${FIELD_LABELS[field].toLowerCase()}: “${next}”`,
            reason: finding.message,
            provenance: "editorial",
            apply: { field, value: next },
            source_ids: [],
          });
          break;
        }
      }
    } else if (finding.id === "mixed_script") {
      for (const field of COPY_FIELDS) {
        const raw = copy[field];
        if (!raw || !isArabicText(raw) || !/[A-Za-z]/.test(raw)) continue;
        const next = wrapLatinTokens(raw);
        if (next !== raw) {
          suggestions.push({
            id: `isolate_latin_${field}`,
            title: `Isolate Latin text inside ${FIELD_LABELS[field].toLowerCase()}`,
            text: `Suggested ${FIELD_LABELS[field].toLowerCase()} with bidi isolates: “${next}” (invisible direction marks around the Latin run).`,
            reason: finding.message,
            provenance: "editorial",
            apply: { field, value: next },
            source_ids: [],
          });
          break;
        }
      }
    } else if (finding.id === "repeated_punctuation") {
      const field = COPY_FIELDS.find((f) => /[!?؟]{2,}/.test(copy[f]));
      if (field) {
        const next = copy[field].replace(/([!?؟])[!?؟]+/g, "$1");
        suggestions.push({
          id: `single_punctuation_${field}`,
          title: "Reduce repeated punctuation",
          text: `Suggested ${FIELD_LABELS[field].toLowerCase()}: “${next}”`,
          reason: finding.message,
          provenance: "editorial",
          apply: { field, value: next },
          source_ids: [],
        });
      }
    } else {
      suggestions.push({
        id: `finding_${finding.id}`,
        title: finding.label,
        text: finding.suggestion || finding.message,
        reason: finding.message,
        provenance: finding.provenance,
        source_ids: finding.source_ids || [],
      });
    }
  }
  // Placement / layout structural suggestions.
  const ratio = byId.get("ratio");
  if (ratio && ratio.status !== "pass") {
    suggestions.push({
      id: "fix_ratio",
      title: `Reframe to the ${placement.ratio} placement ratio`,
      text: `Crop or export at ${placement.ratio} (for example ${placement.dimensions.recommended.width} × ${placement.dimensions.recommended.height} px) without stretching.`,
      reason: ratio.message,
      provenance: ratio.provenance,
      source_ids: ratio.source_ids,
    });
  }
  const resolution = byId.get("resolution");
  if (resolution && resolution.status !== "pass") {
    if (placement.exactDimensions) {
      const exact = placement.exactDimensions;
      suggestions.push({
        id: "fix_resolution",
        title: `Export exactly ${exact.width} × ${exact.height} px`,
        text: `This placement requires an exact ${exact.width} × ${exact.height} px image, not a larger source. Reframe/crop to ${placement.ratio} first, then export at exactly ${exact.width} × ${exact.height} px; a larger file or different ratio does not satisfy the exact-size requirement.`,
        reason: resolution.message,
        provenance: resolution.provenance,
        source_ids: resolution.source_ids,
      });
    } else {
      const rec = placement.dimensions.recommended;
      suggestions.push({
        id: "fix_resolution",
        title: `Export at ${rec.width} × ${rec.height} px or larger`,
        text: `Use a source image at least ${rec.width} × ${rec.height} px (recommended) for ${placement.label}.`,
        reason: resolution.message,
        provenance: resolution.provenance,
        source_ids: resolution.source_ids,
      });
    }
  }
  const size = byId.get("file_size");
  if (size && size.status !== "pass") {
    const limit = placement.fileSizeByMedia?.[normalized.mediaType];
    const limitText = limit?.maxKB ? `${limit.maxKB} KB` : `${limit?.maxMB ?? "the"} MB`;
    suggestions.push({
      id: "fix_file_size",
      title: `Compress to ${limitText} or less`,
      text: `Re-export or compress the ${normalized.mediaType} below ${limitText} for ${placement.label}.`,
      reason: size.message,
      provenance: size.provenance,
      source_ids: size.source_ids,
    });
  }
  const fileType = byId.get("file_type");
  if (fileType && fileType.status !== "pass") {
    const allowed = placement.fileTypesByMedia?.[normalized.mediaType] || [];
    suggestions.push({
      id: "fix_file_type",
      title: "Use a supported file format",
      text: `Export as one of: ${allowed.map((t) => t.toUpperCase()).join(", ")}.`,
      reason: fileType.message,
      provenance: fileType.provenance,
      source_ids: fileType.source_ids,
    });
  }
  const duration = byId.get("duration");
  if (duration && duration.status !== "pass") {
    const rule = placement.durationByMedia?.[normalized.mediaType];
    suggestions.push({
      id: "fix_duration",
      title: "Adjust video duration",
      text: `Keep the video within the placement duration range (minimum ${rule?.minSeconds ?? "—"}s${rule?.maxSeconds ? `, maximum ${rule.maxSeconds}s` : ""}).`,
      reason: duration.message,
      provenance: duration.provenance,
      source_ids: duration.source_ids,
    });
  }
  const mediaType = byId.get("media_type");
  if (mediaType && mediaType.status !== "pass") {
    suggestions.push({
      id: "fix_media_type",
      title: "Choose a placement that supports this media",
      text: `This snapshot supports ${placement.mediaTypes.join(" and ")} for ${placement.label}. Pick a placement for ${normalized.mediaType} or upload the supported media.`,
      reason: mediaType.message,
      provenance: mediaType.provenance,
      source_ids: mediaType.source_ids,
    });
  }
  const safeZone = byId.get("safe_zone");
  if (safeZone && safeZone.status !== "pass") {
    suggestions.push({
      id: "fix_safe_zone",
      title: "Move overlay copy into the safe zone",
      text: `Keep the headline and CTA inside the safe zone (${Math.round((placement.safeZone?.top || 0) * 100)}% top, ${Math.round((placement.safeZone?.bottom || 0) * 100)}% bottom, ${Math.round((placement.safeZone?.left || 0) * 100)}% sides). Shorten the headline or raise the CTA so no line is cut off.`,
      reason: safeZone.message,
      provenance: placement.safeZone?.provenance || "editorial",
      source_ids: safeZone.source_ids,
    });
  }
  const coverage = byId.get("text_coverage");
  if (coverage && coverage.status !== "pass") {
    suggestions.push({
      id: "fix_coverage",
      title: "Reduce overlay text area",
      text: `Shorten the overlay headline or CTA so the estimated text box area stays under ${Math.round(thresholds.text_coverage_warn_pct ?? 20)}% of the creative.`,
      reason: coverage.message,
      provenance: coverage.provenance,
      source_ids: coverage.source_ids,
    });
  }
  if (!suggestions.length) {
    suggestions.push({
      id: "none",
      title: "No deterministic rewrite needed",
      text: "The checked copy and layout are within the deterministic rules in this snapshot. This is not a compliance or approval prediction; optional AI review can look for policy-risk claims.",
      reason: "All deterministic checks passed.",
      provenance: "editorial",
      source_ids: [],
    });
  }
  for (const suggestion of suggestions) {
    if (!suggestion.check_ids) suggestion.check_ids = fixCheckIds(suggestion.id);
  }
  return suggestions;
}

function fixCheckIds(id) {
  if (id.startsWith("shorten_")) return [`copy_${id.slice("shorten_".length)}`];
  if (id.startsWith("arabic_punctuation_")) return ["bilingual_arabic_ascii_punctuation"];
  if (id.startsWith("isolate_latin_")) return ["bilingual_mixed_script"];
  if (id.startsWith("single_punctuation_")) return ["bilingual_repeated_punctuation"];
  if (id.startsWith("finding_")) return [`bilingual_${id.slice("finding_".length)}`];
  const map = {
    fix_ratio: ["ratio"],
    fix_resolution: ["resolution"],
    fix_file_size: ["file_size"],
    fix_file_type: ["file_type"],
    fix_duration: ["duration"],
    fix_media_type: ["media_type"],
    fix_safe_zone: ["safe_zone"],
    fix_coverage: ["text_coverage"],
  };
  return map[id] || [];
}

export function evaluatePlacement(normalized, specs) {
  const placement = normalized.placement;
  const checks = [];
  if (!placement) {
    checks.push(makeCheck({
      id: "placement",
      category: "placement",
      label: "Placement",
      status: "fail",
      message: `Unknown placement "${normalized.placementId}". Choose one from the ad-specs data pack.`,
      provenance: "official",
      source_ids: [],
    }));
    return checks;
  }
  const { width, height, mediaType, sizeBytes, fileType, durationSeconds } = normalized;
  const thresholds = specs.editorial_thresholds || {};
  const supported = placement.mediaTypes || [];
  const mediaOk = supported.includes(mediaType);
  checks.push(makeCheck({
    id: "media_type",
    category: "placement",
    label: "Media type",
    status: mediaOk ? "pass" : "fail",
    message: mediaOk
      ? `${mediaType[0].toUpperCase()}${mediaType.slice(1)} is listed for ${placement.label}.`
      : `${placement.label} lists ${supported.join(", ")} in this snapshot; ${mediaType} is not specified.`,
    observed: mediaType,
    expected: supported.join(", "),
    provenance: "official",
    source_ids: placement.dimensions?.source_ids || [],
  }));
  if (mediaOk) {
    const allowedTypes = placement.fileTypesByMedia?.[mediaType] || [];
    if (!fileType) {
      checks.push(makeCheck({
        id: "file_type",
        category: "placement",
        label: "File format",
        status: "warn",
        message: "File type was not supplied, so the format check was skipped.",
        observed: null,
        expected: allowedTypes.join(", "),
        provenance: "official",
        source_ids: placement.dimensions?.source_ids || [],
      }));
    } else {
      const ok = allowedTypes.includes(fileType);
      checks.push(makeCheck({
        id: "file_type",
        category: "placement",
        label: "File format",
        status: ok ? "pass" : "fail",
        message: ok
          ? `${fileType.toUpperCase()} is listed for ${placement.label}.`
          : `${fileType.toUpperCase()} is not in the snapshotted formats for ${placement.label}: ${allowedTypes.map((t) => t.toUpperCase()).join(", ")}.`,
        observed: fileType,
        expected: allowedTypes.map((t) => t.toUpperCase()).join(", "),
        provenance: "official",
        source_ids: placement.dimensions?.source_ids || [],
      }));
    }
  }
  const dims = placement.dimensions || {};
  const target = Number(placement.ratio_value);
  const actual = height > 0 ? width / height : 0;
  const tolerancePct = Number(dims.tolerancePct ?? thresholds.aspect_tolerance_pct_when_unspecified ?? 1);
  const toleranceProvenance = dims.toleranceProvenance || "editorial";
  const errorPct = target > 0 && actual > 0 ? (Math.abs(actual - target) / target) * 100 : Infinity;
  const ratioPass = errorPct <= tolerancePct + 1e-6;
  checks.push(makeCheck({
    id: "ratio",
    category: "placement",
    label: "Aspect ratio",
    status: ratioPass ? "pass" : "fail",
    message: ratioPass
      ? `Aspect ratio ${actual.toFixed(3)} matches ${placement.ratio} within ${tolerancePct}% (${toleranceProvenance} tolerance).`
      : `Aspect ratio is ${actual.toFixed(3)} (${width}×${height}); ${placement.label} expects ${placement.ratio} within ${tolerancePct}% (${toleranceProvenance} tolerance).`,
    observed: `${width} × ${height} (${actual.toFixed(3)})`,
    expected: `${placement.ratio} ± ${tolerancePct}%`,
    provenance: dims.provenance || "official",
    source_ids: dims.source_ids || [],
  }));
  // Resolution check.
  const exact = placement.exactDimensions;
  const min = dims.minByMedia?.[mediaType] || {};
  const editorialMin = dims.editorialMinByMedia?.[mediaType] || null;
  const rec = dims.recommended || { width: null, height: null };
  let resStatus = "pass";
  let resMsg = `Resolution ${width} × ${height} meets the ${placement.label} specs.`;
  let resProvenance = dims.provenance || "official";
  let resSourceIds = dims.source_ids || [];
  if (exact) {
    const ok = width === exact.width && height === exact.height;
    resStatus = ok ? "pass" : "fail";
    resMsg = ok
      ? `Exact required size ${exact.width} × ${exact.height} matches the uploaded display spec.`
      : `Uploaded display placement requires an exact ${exact.width} × ${exact.height} image; got ${width} × ${height}.`;
    resProvenance = exact.provenance || "official";
    resSourceIds = [exact.source_id || resSourceIds[0]].filter(Boolean);
  } else {
    const belowOfficialMin = (min.width && width < min.width) || (min.height && height < min.height);
    const belowEditorialMin = editorialMin && ((editorialMin.width && width < editorialMin.width) || (editorialMin.height && height < editorialMin.height));
    const belowRecommended = (rec.width && width < rec.width) || (rec.height && height < rec.height);
    if (belowOfficialMin) {
      const bits = [];
      if (min.width) bits.push(`width ≥ ${min.width}px`);
      if (min.height) bits.push(`height ≥ ${min.height}px`);
      resStatus = "fail";
      resMsg = `Resolution ${width} × ${height} is below the official minimum (${bits.join(", ")}).`;
    } else if (belowEditorialMin) {
      resStatus = "fail";
      resProvenance = "editorial";
      resMsg = `Resolution ${width} × ${height} is below the editorial floor ${editorialMin.width} × ${editorialMin.height}px; the official source lists ${rec.width} × ${rec.height}px recommended.`;
      resSourceIds = [...new Set([...resSourceIds, ...(editorialMin.source_id ? [editorialMin.source_id] : [])])];
    } else if (belowRecommended) {
      resStatus = "warn";
      resMsg = `Resolution ${width} × ${height} is below the recommended ${rec.width} × ${rec.height}px but meets the stated minimum.`;
    } else {
      resMsg = `Resolution ${width} × ${height} meets or exceeds the recommended ${rec.width} × ${rec.height}px.`;
    }
  }
  checks.push(makeCheck({
    id: "resolution",
    category: "placement",
    label: "Resolution",
    status: resStatus,
    message: resMsg,
    observed: `${width} × ${height}`,
    expected: exact
      ? `exact ${exact.width} × ${exact.height} px required`
      : rec.width ? `${rec.width} × ${rec.height} recommended` : "See source",
    provenance: resProvenance,
    source_ids: resSourceIds,
  }));
  // File size.
  if (mediaOk) {
    const sizeSpec = placement.fileSizeByMedia?.[mediaType];
    if (!sizeSpec) {
      checks.push(makeCheck({
        id: "file_size",
        category: "placement",
        label: "File size",
        status: "warn",
        message: `No file size limit is in the snapshot for ${mediaType} on ${placement.label}.`,
        provenance: "editorial",
        source_ids: [],
      }));
    } else {
      const maxBytes = sizeSpec.maxKB ? sizeSpec.maxKB * 1024 : (sizeSpec.maxMB || 0) * 1048576;
      const label = sizeSpec.maxKB ? `${sizeSpec.maxKB} KB` : (sizeSpec.label || `${sizeSpec.maxMB} MB`);
      const warnAt = maxBytes * Number(thresholds.file_size_warn_fraction ?? 0.8);
      let status = "pass";
      let message = `File size ${formatBytes(sizeBytes)} is within the ${label} limit (${sizeSpec.provenance} source).`;
      let provenance = sizeSpec.provenance || "official";
      if (maxBytes > 0 && sizeBytes > maxBytes) {
        status = "fail";
        message = `File size ${formatBytes(sizeBytes)} exceeds the ${label} limit by ${formatBytes(sizeBytes - maxBytes)}.`;
      } else if (maxBytes > 0 && sizeBytes >= warnAt) {
        status = "warn";
        provenance = "editorial";
        message = `File size ${formatBytes(sizeBytes)} is within ${label} but uses ${((sizeBytes / maxBytes) * 100).toFixed(0)}% of the limit (editorial headroom warning).`;
      }
      checks.push(makeCheck({
        id: "file_size",
        category: "placement",
        label: "File size",
        status,
        message,
        observed: formatBytes(sizeBytes),
        expected: `≤ ${label}`,
        provenance,
        source_ids: sizeSpec.source_id ? [sizeSpec.source_id] : [],
      }));
    }
  }
  // Duration checks.
  if (mediaOk && mediaType === "video") {
    const rule = placement.durationByMedia?.video;
    if (rule) {
      if (durationSeconds === null) {
        checks.push(makeCheck({
          id: "duration",
          category: "placement",
          label: "Video duration",
          status: "warn",
          message: "Video duration was not supplied, so the duration check was skipped.",
          provenance: "official",
          source_ids: rule.source_ids || (rule.source_id ? [rule.source_id] : []),
        }));
      } else {
        let status = "pass";
        let message = `Video duration ${durationSeconds}s is inside the ${rule.minSeconds}${rule.maxSeconds ? `–${rule.maxSeconds}` : "+"}s range.`;
        if (durationSeconds < rule.minSeconds) {
          status = "fail";
          message = `Video duration ${durationSeconds}s is shorter than the ${rule.minSeconds}s minimum.`;
        } else if (rule.maxSeconds && durationSeconds > rule.maxSeconds) {
          status = "fail";
          message = `Video duration ${durationSeconds}s is longer than the ${rule.maxSeconds}s maximum.`;
        } else if ((rule.recommendedMinSeconds && durationSeconds < rule.recommendedMinSeconds) || (rule.recommendedMaxSeconds && durationSeconds > rule.recommendedMaxSeconds)) {
          status = "warn";
          message = `Video duration ${durationSeconds}s is inside the official range but outside the recommended ${rule.recommendedMinSeconds}–${rule.recommendedMaxSeconds}s window.`;
        }
        checks.push(makeCheck({
          id: "duration",
          category: "placement",
          label: "Video duration",
          status,
          message,
          observed: `${durationSeconds}s`,
          expected: `${rule.minSeconds}–${rule.maxSeconds ?? "∞"}s`,
          provenance: rule.provenance || "official",
          source_ids: rule.source_ids || (rule.source_id ? [rule.source_id] : []),
        }));
      }
    }
  }
  if (mediaOk && placement.mediaRules?.image?.maxAnimatedSeconds && fileType === "gif" && durationSeconds !== null) {
    const rule = placement.mediaRules.image;
    const ok = durationSeconds <= rule.maxAnimatedSeconds;
    checks.push(makeCheck({
      id: "animated_duration",
      category: "placement",
      label: "Animated GIF duration",
      status: ok ? "pass" : "fail",
      message: ok
        ? `Animated GIF duration ${durationSeconds}s is within the ${rule.maxAnimatedSeconds}s limit.`
        : `Animated GIF duration ${durationSeconds}s exceeds the ${rule.maxAnimatedSeconds}s limit.`,
      observed: `${durationSeconds}s`,
      expected: `≤ ${rule.maxAnimatedSeconds}s`,
      provenance: rule.provenance || "official",
      source_ids: [rule.source_id].filter(Boolean),
    }));
  }
  return checks;
}

export function evaluateImageTextLike(analysis, thresholds = {}) {
  const warnPct = Number(thresholds.image_text_like_warn_pct ?? 20);
  if (!analysis || analysis.analysed !== true || !Number.isFinite(Number(analysis.estimatePct))) {
    return {
      analysed: false,
      status: "unknown",
      estimatePct: null,
      label: "Image text-like regions (rough browser heuristic, not OCR)",
      message: "Not analysed here: image pixels are inspected only in the browser desk canvas. No media bytes are sent to the bridge or headless preflight; 0% overlay coverage does not mean there is no baked-in text.",
      method: "Browser-only canvas pixel heuristic; unavailable when only creative metadata is supplied.",
      thresholds: { warnPct, provenance: "editorial" },
      note: "Distinct from overlay copy bounding boxes. Rough heuristic, not OCR. Unknown means not analysed, not zero.",
    };
  }
  const pct = Math.max(0, Math.min(100, Number(analysis.estimatePct)));
  const status = pct >= warnPct ? "warn" : "pass";
  const message = pct <= 0.05
    ? "Rough browser-only text-like region estimate: 0% of pixels clustered as text-like (not OCR; distinct from overlay copy boxes)."
    : `Rough browser-only text-like region estimate: ${pct.toFixed(1)}% of the image contains text-like edge clusters (not OCR; distinct from overlay copy boxes). Review visually before trusting it.`;
  return {
    analysed: true,
    status,
    estimatePct: Number(pct.toFixed(2)),
    label: "Image text-like regions (rough browser heuristic, not OCR)",
    message,
    method: analysis.method || "Browser canvas pixel heuristic (downscaled grayscale edge/local-contrast block density).",
    thresholds: { warnPct, provenance: "editorial" },
    stats: analysis.stats || null,
    note: "Distinct from overlay copy bounding boxes. Rough heuristic, not OCR; bright or textured photos can be misestimated. No media bytes are sent to the bridge or actions.",
  };
}

export function runPreflight(input, data, options = {}) {
  const specs = data.specs;
  const placement = getPlacement(specs, input?.placementId);
  const normalized = normalizeInput(input, specs);
  if (!placement) {
    const checks = evaluatePlacement(normalized, specs);
    return {
      schema_version: "1.0.0",
      tool: "adlint_preflight",
      meta: {
        deterministic: true,
        specs_snapshot_date: specs.snapshot_date,
        policy_snapshot_date: data.policySnapshot?.snapshot_date || null,
        disclaimer: specs.disclaimer,
      },
      input: { placementId: normalized.placementId, placementLabel: null, ...normalized.copy },
      placement: null,
      overall: "fail",
      scorecard: { pass: 0, warn: 0, fail: 1, unknown: 0 },
      checks,
      overlay: null,
      coverage: null,
      bilingual: null,
      imageTextLike: null,
      fixes: [],
      sources: [],
    };
  }
  const language = normalized.language;
  const safe = safeZoneRect(placement.safeZone, normalized.width, normalized.height);
  let overlay;
  if (options.overlayLayout && options.overlayLayout.by === "canvas") {
    overlay = {
      direction: options.overlayLayout.direction || (language === "ar" ? "rtl" : "ltr"),
      safeZonePx: safe,
      boxes: options.overlayLayout.boxes || [],
      measuredBy: "canvas-text-metrics",
    };
  } else {
    const measured = layoutOverlay({
      width: normalized.width,
      height: normalized.height,
      safeZone: placement.safeZone,
      copy: normalized.copy,
      language,
      measure: options.measure,
    });
    overlay = { ...measured, measuredBy: options.measure ? "custom-measure" : "deterministic-estimate" };
  }
  const placementChecks = evaluatePlacement(normalized, specs);
  const bilingual = evaluateBilingual(normalized, specs);
  const thresholds = specs.editorial_thresholds || {};
  const coverageEval = evaluateCoverage({
    width: normalized.width,
    height: normalized.height,
    boxes: overlay.boxes,
    safeZonePx: safe,
    thresholds,
  });
  const checks = [...placementChecks];
  for (const field of bilingual.fields) {
    checks.push(makeCheck({
      id: `copy_${field.field}`,
      category: "copy",
      label: `${field.label} length`,
      status: field.status,
      message: field.message,
      observed: `${field.chars} chars`,
      expected: field.expected || "—",
      provenance: field.provenance,
      source_ids: field.source_ids,
    }));
  }
  checks.push(makeCheck({
    id: "safe_zone",
    category: "layout",
    label: "Safe zone",
    status: coverageEval.safeZoneStatus,
    message: `${coverageEval.safeZoneMessage} Safe zone: ${Math.round((placement.safeZone.top || 0) * 100)}% top, ${Math.round((placement.safeZone.bottom || 0) * 100)}% bottom, ${Math.round((placement.safeZone.left || 0) * 100)}% sides (${placement.safeZone.provenance}).`,
    observed: overlay.boxes.length ? `${overlay.boxes.length} overlay box${overlay.boxes.length === 1 ? "" : "es"}, ${(coverageEval.outsideFraction * 100).toFixed(1)}% outside safe zone` : "no overlay copy",
    expected: "overlay copy inside safe zone",
    provenance: placement.safeZone.provenance || "editorial",
    source_ids: placement.safeZone.source_ids || [],
  }));
  checks.push(makeCheck({
    id: "text_coverage",
    category: "layout",
    label: "Text coverage estimate",
    status: coverageEval.coverageStatus,
    message: coverageEval.coverageMessage,
    observed: `${coverageEval.coveragePct.toFixed(2)}%`,
    expected: `< ${thresholds.text_coverage_warn_pct ?? 20}% editorial guide`,
    provenance: "editorial",
    source_ids: [],
    details: { heuristic: true, excludesBakedInText: true, method: coverageEval.method },
  }));
  const imageTextLike = evaluateImageTextLike(options.imageTextAnalysis, thresholds);
  checks.push(makeCheck({
    id: "image_text_like",
    category: "image",
    label: "Image text-like regions",
    status: imageTextLike.status,
    message: imageTextLike.message,
    observed: imageTextLike.analysed ? `${imageTextLike.estimatePct.toFixed(2)}% rough estimate` : "not analysed",
    expected: `< ${imageTextLike.thresholds.warnPct}% editorial rough guide`,
    provenance: "editorial",
    source_ids: [],
    details: {
      heuristic: true,
      notOcr: true,
      distinctFromOverlay: true,
      analysedInBrowserOnly: true,
      method: imageTextLike.method,
      limits: imageTextLike.thresholds,
    },
  }));
  for (const finding of bilingual.findings) {
    checks.push(makeCheck({
      id: `bilingual_${finding.id}`,
      category: "bilingual",
      label: finding.label,
      status: finding.status,
      message: finding.message,
      observed: finding.label,
      expected: "clean bilingual review",
      provenance: finding.provenance || "editorial",
      source_ids: finding.source_ids || [],
    }));
  }
  const fixes = buildFixSuggestions(normalized, placement, checks, bilingual, specs);
  const counts = { pass: 0, warn: 0, fail: 0, unknown: 0 };
  for (const check of checks) counts[check.status] = (counts[check.status] || 0) + 1;
  const overall = counts.fail > 0 ? "fail" : counts.warn > 0 ? "warn" : "pass";
  const referencedIds = [...new Set(checks.flatMap((c) => c.source_ids || []))];
  const sources = sourceUrlsFor(specs, referencedIds);
  const result = {
    schema_version: "1.0.0",
    tool: "adlint_preflight",
    meta: {
      deterministic: true,
      specs_pack: specs.pack,
      specs_snapshot_date: specs.snapshot_date,
      policy_pack: data.policySnapshot?.pack || null,
      policy_snapshot_date: data.policySnapshot?.snapshot_date || null,
      disclaimer: specs.disclaimer,
      policy_disclaimer: data.policySnapshot?.disclaimer || null,
    },
    input: {
      placementId: placement.id,
      placementLabel: placement.label,
      ratio: placement.ratio,
      mediaType: normalized.mediaType,
      width: normalized.width,
      height: normalized.height,
      sizeBytes: normalized.sizeBytes,
      fileType: normalized.fileType || null,
      durationSeconds: normalized.durationSeconds,
      language,
      direction: bilingual.direction,
      copy: normalized.copy,
    },
    placement: {
      id: placement.id,
      label: placement.label,
      platform: placement.platform,
      placement: placement.placement,
      ratio: placement.ratio,
      safeZone: placement.safeZone,
      dimensions: placement.dimensions,
      fileSizeByMedia: placement.fileSizeByMedia,
      textLimits: placement.textLimits,
    },
    overall,
    scorecard: counts,
    checks,
    overlay: {
      direction: overlay.direction,
      measuredBy: overlay.measuredBy,
      safeZonePx: overlay.safeZonePx,
      boxes: overlay.boxes.map((b) => ({
        field: b.field,
        text: b.text,
        lines: b.lines,
        fontSize: b.fontSize,
        lineHeight: b.lineHeight,
        padding: b.padding,
        align: b.align,
        x: Number(b.x.toFixed(2)),
        y: Number(b.y.toFixed(2)),
        width: Number(b.width.toFixed(2)),
        height: Number(b.height.toFixed(2)),
      })),
    },
    coverage: {
      ...coverageEval,
      boxesCount: overlay.boxes.length,
    },
    imageTextLike,
    bilingual,
    fixes,
    sources,
  };
  return result;
}

function summarizeChecks(checks) {
  const counts = { pass: 0, warn: 0, fail: 0, unknown: 0 };
  for (const check of checks) counts[check.status] = (counts[check.status] || 0) + 1;
  const overall = counts.fail > 0 ? "fail" : counts.warn > 0 ? "warn" : "pass";
  return { counts, overall };
}

export function runSpecCheck(input, data) {
  const specs = data.specs;
  const result = runPreflight(input, data);
  if (!result.placement) {
    return { ...result, tool: "adlint_spec_check", ok: false, reason: `Unknown placement "${input?.placementId || ""}".` };
  }
  const checks = result.checks.filter((c) => c.category === "placement" || c.category === "copy");
  const { counts, overall } = summarizeChecks(checks);
  const sourceIds = [...new Set(checks.flatMap((c) => c.source_ids || []))];
  return {
    schema_version: "1.0.0",
    tool: "adlint_spec_check",
    ok: true,
    meta: result.meta,
    input: result.input,
    placement: result.placement,
    overall,
    scorecard: counts,
    checks,
    sources: sourceUrlsFor(specs, sourceIds),
    note: "Placement specs and copy character limits only. Official recommendations warn; snapshotted requirements fail. A fail is not a promise of platform rejection and a pass is not an approval assurance.",
  };
}

export function runSafeZoneCheck(input, data) {
  const specs = data.specs;
  const safeInput = {
    ...input,
    mediaType: input?.mediaType === "video" ? "video" : "image",
    sizeBytes: Number.isFinite(Number(input?.sizeBytes)) ? Number(input.sizeBytes) : 0,
    fileType: input?.fileType || "png",
  };
  const result = runPreflight(safeInput, data);
  if (!result.placement) {
    return { ...result, tool: "adlint_safe_zone_check", ok: false, reason: `Unknown placement "${input?.placementId || ""}".` };
  }
  const checks = result.checks.filter((c) => ["safe_zone", "text_coverage", "image_text_like"].includes(c.id));
  const { counts, overall } = summarizeChecks(checks);
  const sourceIds = [...new Set(checks.flatMap((c) => c.source_ids || []))];
  return {
    schema_version: "1.0.0",
    tool: "adlint_safe_zone_check",
    ok: true,
    meta: result.meta,
    input: result.input,
    placement: result.placement,
    overall,
    scorecard: counts,
    checks,
    overlay: result.overlay,
    coverage: result.coverage,
    imageTextLike: result.imageTextLike,
    sources: sourceUrlsFor(specs, sourceIds),
    note: "Safe-zone overlay fit, overlay-copy coverage heuristic and rough image text-like heuristic only. Browser canvas analysis is needed for image pixels; no media bytes are sent to the bridge. Not OCR and not an approval, rejection or legal assurance.",
  };
}

export function validatePolicyFlags(raw, snapshot) {
  let flags = [];
  if (Array.isArray(raw)) flags = raw;
  else if (raw && Array.isArray(raw.flags)) flags = raw.flags;
  else if (raw && typeof raw === "object" && (raw.policy_id || raw.rule_id)) flags = [raw];
  const sources = new Map((snapshot?.sources || []).map((s) => [s.id, s]));
  const rules = new Map((snapshot?.rules || []).map((r) => [r.id, r]));
  const grounded = [];
  const rejected = [];
  for (let index = 0; index < flags.length; index += 1) {
    const item = flags[index];
    if (index >= 20) {
      rejected.push({ index, reason: "too_many_flags" });
      continue;
    }
    if (!item || typeof item !== "object") {
      rejected.push({ index, reason: "invalid_flag" });
      continue;
    }
    const ruleId = String(item.rule_id || item.policy_id || "").trim();
    const sourceUrl = String(item.source_url || item.url || "").trim();
    const rule = rules.get(ruleId);
    if (!rule) {
      rejected.push({ index, reason: "unknown_policy_rule", rule_id: ruleId || null });
      continue;
    }
    const source = sources.get(rule.source_id);
    if (!source || source.verified !== true || Number(source.http_status) !== 200) {
      rejected.push({ index, reason: "unverified_source", rule_id: ruleId });
      continue;
    }
    if (!sourceUrl || sourceUrl !== source.url) {
      rejected.push({ index, reason: "ungrounded_source_url", rule_id: ruleId });
      continue;
    }
    const claim = String(item.claim || "").trim().slice(0, 500);
    const reason = String(item.reason || "").trim().slice(0, 800);
    const suggested = String(item.suggested_edit || "").trim().slice(0, 500);
    if (!claim || !reason) {
      rejected.push({ index, reason: "missing_claim_or_reason", rule_id: ruleId });
      continue;
    }
    const riskRaw = String(item.risk || rule.risk || "medium").toLowerCase();
    const risk = ["low", "medium", "high"].includes(riskRaw) ? riskRaw : "medium";
    grounded.push({
      id: `flag_${index + 1}`,
      rule_id: rule.id,
      rule_title: rule.title,
      policy_id: source.id,
      publisher: source.publisher,
      source_title: source.title,
      source_url: source.url,
      source_retrieved_at: source.retrieved_at,
      source_verified: true,
      risk,
      claim,
      reason,
      suggested_edit: suggested || null,
    });
  }
  return {
    flags: grounded,
    rejected,
    snapshot_date: snapshot?.snapshot_date || null,
    disclaimer: snapshot?.disclaimer || null,
    note: "Grounded advisory flags only. Unverified or ungrounded URLs are rejected. Not legal advice and not an approval prediction.",
  };
}

export function buildPolicyPrompt(snapshot, draft) {
  const sourceMap = new Map((snapshot.sources || []).map((s) => [s.id, s]));
  const rules = (snapshot.rules || []).map((rule) => {
    const source = sourceMap.get(rule.source_id);
    return {
      rule_id: rule.id,
      risk: rule.risk,
      title: rule.title,
      summary: rule.summary,
      policy_id: rule.source_id,
      source_title: source?.title || "",
      source_url: source?.url || "",
      review_prompt: rule.review_prompt,
    };
  });
  const system = [
    "You are an advisory copy preflight reviewer for advertising claims.",
    "Use only the supplied policy snapshot rules and their exact source_url values.",
    "This is not legal advice. Do not promise approval, compliance or legality. Do not use legal conclusions.",
    "Return JSON only, with shape {\"flags\":[{\"rule_id\":\"...\",\"policy_id\":\"...\",\"source_url\":\"exact URL from a rule\",\"risk\":\"low|medium|high\",\"claim\":\"quoted or summarized claim\",\"reason\":\"concise risk explanation tied to the rule\",\"suggested_edit\":\"a safer wording suggestion\"}]}.",
    "If no rule plausibly applies, return {\"flags\":[]}.",
    "Never invent a URL, rule_id or policy source. Only use exact source_url values present in the rules.",
    `Policy snapshot date: ${snapshot.snapshot_date}.`,
    "Policy snapshot rules: " + JSON.stringify(rules),
  ].join("\n");
  const user = [
    `Placement: ${draft.placementLabel || draft.placementId || "not specified"}`,
    `Language: ${draft.language || "auto"}`,
    `Headline: ${draft.headline || ""}`,
    `Primary text: ${draft.primary || ""}`,
    `Description: ${draft.description || ""}`,
    `CTA: ${draft.cta || ""}`,
    "Flag only copy/claims policy-risk items grounded in the supplied rules. Return JSON only.",
  ].join("\n");
  return { system, user };
}

export function parseModelJson(text) {
  const raw = String(text || "").trim();
  const unfenced = raw.replace(/^```(?:json)?\s*/i, "").replace(/```$/i, "").trim();
  try {
    return JSON.parse(unfenced);
  } catch {
    const start = unfenced.indexOf("{");
    const end = unfenced.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(unfenced.slice(start, end + 1));
    }
    throw new Error("Optional model reply was not valid JSON.");
  }
}

export function formatResultJson(result, policy = null, options = {}) {
  const placements = Array.isArray(options.placements) && options.placements.length
    ? options.placements
    : null;
  const output = {
    ...result,
    ...(placements ? {
      multi_placement: {
        active_placement_id: options.activePlacementId || result.input.placementId,
        selected_count: placements.length,
        placements: placements,
      },
    } : {}),
    optional_llm_policy_review: policy
      ? {
          advisory: true,
          source: "optional_llm",
          draft_revision: policy.draft_revision ?? null,
          snapshot_date: policy.snapshot_date,
          flags: policy.flags,
          rejected_ungrounded_count: policy.rejected?.length || 0,
          disclaimer: policy.disclaimer,
        }
      : null,
    exported_by: "AdLint Web Agent (local browser export)",
  };
  return JSON.stringify(output, null, 2);
}

// Escape untrusted/user/model text before putting it in Markdown. Removes line
// breaks so text cannot start a new heading/list, encodes raw HTML characters,
// neutralizes raw links/images, and escapes Markdown punctuation.
export function escapeMarkdownText(value) {
  let text = String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\n\t]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim();
  text = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  text = text.replace(/([\\`*_{}\[\]()#+!|~])/g, "\\$1");
  text = text.replace(/\b(https?):\/\//gi, "$1\\://");
  text = text.replace(/\bwww\./gi, "www\\.");
  return text;
}

function safeMarkdownUrl(url) {
  try {
    const parsed = new URL(String(url));
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.href
      .replace(/\(/g, "%28")
      .replace(/\)/g, "%29")
      .replace(/\s/g, "%20")
      .replace(/</g, "%3C")
      .replace(/>/g, "%3E");
  } catch {
    return null;
  }
}

export function markdownLink(text, url) {
  const safe = safeMarkdownUrl(url);
  if (!safe) return escapeMarkdownText(text);
  return `[${escapeMarkdownText(text)}](${safe})`;
}

function pushChecksTable(lines, checks) {
  lines.push("| Category | Check | Status | Observation | Provenance |");
  lines.push("| --- | --- | --- | --- | --- |");
  for (const check of checks) {
    lines.push(`| ${escapeMarkdownText(check.category)} | ${escapeMarkdownText(check.label)} | ${escapeMarkdownText(check.status.toUpperCase())} | ${escapeMarkdownText(check.message)} | ${escapeMarkdownText(check.provenance)} |`);
  }
  lines.push("");
}

function scorecardLine(scorecard) {
  const bits = [
    `${scorecard.pass} pass`,
    `${scorecard.warn} warn`,
    `${scorecard.fail} fail`,
  ];
  if (scorecard.unknown) bits.push(`${scorecard.unknown} not analysed`);
  return bits.join(", ");
}

function collectMarkdownSources(result, placements) {
  const byId = new Map();
  const add = (source) => {
    if (!source || typeof source !== "object" || !source.url) return;
    const key = source.id || source.url;
    if (!byId.has(key)) byId.set(key, source);
  };
  for (const source of result.sources || []) add(source);
  for (const item of placements || []) {
    for (const source of item.sources || []) add(source);
  }
  return [...byId.values()];
}

export function formatResultMarkdown(result, policy = null, options = {}) {
  const lines = [];
  const activeId = result.input.placementId;
  const placements = Array.isArray(options.placements) && options.placements.length ? options.placements : null;
  const activeLabel = escapeMarkdownText(result.placement?.label || activeId);
  lines.push(`# AdLint preflight — ${activeLabel}`);
  lines.push("");
  lines.push(`**Active placement status (${activeLabel}):** ${escapeMarkdownText(String(result.overall || "fail").toUpperCase())}`);
  lines.push("");
  lines.push(`- Placement: ${activeLabel} (${escapeMarkdownText(result.placement?.ratio || "—")})`);
  lines.push(`- Media: ${escapeMarkdownText(result.input.mediaType)}, ${result.input.width}×${result.input.height}px, ${escapeMarkdownText(formatBytes(result.input.sizeBytes))}, ${escapeMarkdownText(result.input.fileType || "format not supplied")}`);
  lines.push(`- Language / direction: ${escapeMarkdownText(result.input.language)} / ${escapeMarkdownText(result.input.direction)}`);
  lines.push(`- Active placement scorecard: ${scorecardLine(result.scorecard)}`);
  lines.push(`- Ad-specs snapshot: ${escapeMarkdownText(result.meta.specs_snapshot_date)}`);
  lines.push(`- Policy snapshot: ${escapeMarkdownText(result.meta.policy_snapshot_date || "—")}`);
  lines.push("");
  lines.push(`> ${escapeMarkdownText(result.meta.disclaimer)}`);
  lines.push("");
  if (placements) {
    lines.push("## Selected placements (same creative & copy)");
    lines.push("");
    lines.push("| Placement | Ratio | Status | Pass | Warn | Fail | Not analysed | Overlay coverage |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const item of placements) {
      const label = `${escapeMarkdownText(item.placement?.label || item.input.placementId)}${item.input.placementId === activeId ? " (active)" : ""}`;
      const cov = item.coverage ? `${item.coverage.coveragePct.toFixed(2)}%` : "—";
      lines.push(`| ${label} | ${escapeMarkdownText(item.placement?.ratio || "—")} | ${escapeMarkdownText(String(item.overall).toUpperCase())} | ${item.scorecard.pass} | ${item.scorecard.warn} | ${item.scorecard.fail} | ${item.scorecard.unknown ?? 0} | ${escapeMarkdownText(cov)} |`);
    }
    lines.push("");
  }
  lines.push("## Checks");
  lines.push("");
  pushChecksTable(lines, result.checks);
  lines.push("## Copy");
  for (const field of ["headline", "primary", "description", "cta"]) {
    if (result.input.copy[field]) lines.push(`- **${FIELD_LABELS[field]}:** ${escapeMarkdownText(result.input.copy[field])}`);
  }
  lines.push("");
  if (result.coverage) {
    lines.push("## Safe zone & text coverage estimate");
    lines.push("");
    lines.push(`- Coverage estimate: **${result.coverage.coveragePct.toFixed(2)}%** (${escapeMarkdownText(result.coverage.label)})`);
    lines.push(`- Method: ${escapeMarkdownText(result.coverage.method)}`);
    lines.push(`- Limits: warn ${result.coverage.limits.warnPct}%, fail ${result.coverage.limits.failPct}% (editorial heuristics, not platform rules).`);
    lines.push(`- Safe zone: ${escapeMarkdownText(result.placement?.safeZone?.provenance || "editorial")} (top ${Math.round((result.placement?.safeZone?.top || 0) * 100)}%, bottom ${Math.round((result.placement?.safeZone?.bottom || 0) * 100)}%, sides ${Math.round((result.placement?.safeZone?.left || 0) * 100)}%).`);
    lines.push("");
  }
  if (result.imageTextLike) {
    lines.push("## Image text-like region estimate (rough heuristic, not OCR)");
    lines.push("");
    lines.push(`- Status: ${escapeMarkdownText(String(result.imageTextLike.status || "unknown").toUpperCase())}`);
    lines.push(`- Estimate: ${result.imageTextLike.analysed ? `${Number(result.imageTextLike.estimatePct).toFixed(2)}%` : "not analysed / unknown"}`);
    lines.push(`- Method: ${escapeMarkdownText(result.imageTextLike.method)}`);
    lines.push(`- Threshold: warn at ${result.imageTextLike.thresholds?.warnPct ?? "—"}% (editorial rough guide).`);
    lines.push(`- Note: ${escapeMarkdownText(result.imageTextLike.note)}`);
    lines.push("");
  }
  if (result.bilingual) {
    lines.push("## Bilingual EN/AR review");
    lines.push("");
    lines.push(`- Direction: ${escapeMarkdownText(result.bilingual.direction)}`);
    for (const field of result.bilingual.fields) lines.push(`- ${escapeMarkdownText(field.label)}: ${field.chars}/${field.max ?? "—"} characters — ${escapeMarkdownText(field.status.toUpperCase())} — ${escapeMarkdownText(field.message)}`);
    for (const finding of result.bilingual.findings) lines.push(`- ${escapeMarkdownText(finding.label)}: ${escapeMarkdownText(finding.status.toUpperCase())} — ${escapeMarkdownText(finding.message)}`);
    lines.push(`- ${escapeMarkdownText(result.bilingual.note)}`);
    lines.push("");
  }
  lines.push("## Fix Writer suggestions");
  lines.push("");
  for (const fix of result.fixes || []) {
    lines.push(`- **${escapeMarkdownText(fix.title)}** (${escapeMarkdownText(fix.provenance)}): ${escapeMarkdownText(fix.text)}`);
    if (fix.reason) lines.push(`  - Why: ${escapeMarkdownText(fix.reason)}`);
  }
  lines.push("");
  if (policy) {
    lines.push("## Optional LLM policy review (advisory)");
    lines.push("");
    lines.push("> Optional LLM output, not legal advice and not a compliance or approval assurance. Each flag below cites a URL verified in the shipped policy snapshot.");
    lines.push("");
    if (!policy.flags?.length) lines.push("- No grounded policy-risk flags were returned.");
    for (const flag of policy.flags || []) {
      lines.push(`- **${escapeMarkdownText(String(flag.risk || "medium").toUpperCase())} — ${escapeMarkdownText(flag.rule_title)}**`);
      lines.push(`  - Claim: ${escapeMarkdownText(flag.claim)}`);
      lines.push(`  - Reason: ${escapeMarkdownText(flag.reason)}`);
      if (flag.suggested_edit) lines.push(`  - Suggested edit: ${escapeMarkdownText(flag.suggested_edit)}`);
      lines.push(`  - Source: ${markdownLink(flag.source_title, flag.source_url)} (${escapeMarkdownText(flag.publisher)}, retrieved ${escapeMarkdownText(flag.source_retrieved_at)})`);
    }
    if (policy.rejected?.length) lines.push(`- Rejected ungrounded/unverified flags: ${policy.rejected.length}`);
    lines.push("");
  }
  if (placements) {
    const others = placements.filter((item) => item.input.placementId !== activeId);
    if (others.length) {
      lines.push("## Per-placement results");
      lines.push("");
      for (const item of others) {
        lines.push(`### ${escapeMarkdownText(item.placement?.label || item.input.placementId)}`);
        lines.push("");
        lines.push(`- Status: ${escapeMarkdownText(String(item.overall).toUpperCase())}`);
        lines.push(`- Scorecard: ${scorecardLine(item.scorecard)}`);
        if (item.coverage) lines.push(`- Overlay coverage estimate: ${item.coverage.coveragePct.toFixed(2)}%`);
        lines.push("");
        pushChecksTable(lines, item.checks);
      }
    }
  }
  lines.push("## Sources");
  lines.push("");
  for (const source of collectMarkdownSources(result, placements)) {
    lines.push(`- ${markdownLink(source.title, source.url)} — ${escapeMarkdownText(source.publisher)}, retrieved ${escapeMarkdownText(source.retrieved_at)} (${escapeMarkdownText(source.id)})`);
  }
  lines.push("");
  lines.push("_Deterministic checks run locally in the browser. Editorial heuristics are labelled; they are not platform rules. A fail is not a promise of platform rejection; a pass does not assure approval. This report is not legal advice._");
  lines.push("");
  return lines.join("\n");
}
