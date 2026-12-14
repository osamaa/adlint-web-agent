// DOM rendering and interactions for the AdLint preflight desk.
// No innerHTML: all dynamic content is created with DOM APIs and textContent,
// so the page works under require-trusted-types-for 'script'.
import { App, specs, policySnapshot, samplesData } from "./app.js";
import { analyzeImageTextLike } from "./image-analysis.js";
import {
  COPY_FIELDS,
  FIELD_LABELS,
  countChars,
  layoutOverlay,
  buildPolicyPrompt,
  validatePolicyFlags,
  parseModelJson,
  formatResultJson,
  formatResultMarkdown,
  formatBytes,
  getPlacement,
} from "../core/adlint-core.mjs";

const FONT_STACK = '"Segoe UI", Tahoma, "Noto Sans Arabic", "Geeza Pro", Arial, sans-serif';
const CATEGORY_LABELS = {
  placement: "Placement specs",
  copy: "Copy & character limits",
  layout: "Safe zone & text coverage",
  image: "Image text-like estimate (rough heuristic)",
  bilingual: "Bilingual EN/AR reviewer",
};

const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "htmlFor") node.htmlFor = value;
    else if (key.startsWith("data-")) node.setAttribute(key, String(value));
    else if (key.startsWith("aria-") || key === "role" || key === "tabindex" || key === "dir") node.setAttribute(key, String(value));
    else if (key === "checked" || key === "disabled" || key === "hidden" || key === "selected" || key === "required" || key === "open") node[key] = Boolean(value);
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
    else node.setAttribute(key, String(value));
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
};

const refs = {};
let currentPreview = null;
let currentObjectUrl = null;
let measureCtx = null;
let assistantEngine = null;
let assistantReadyState = "pending";
let currentPolicyBusy = false;

function $(id) {
  return document.getElementById(id);
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("The image could not be loaded."));
    img.src = url;
  });
}

function fileExtension(name, mime) {
  const fromName = String(name || "").split(".").pop();
  if (fromName && fromName !== name && fromName.length <= 8) return fromName.toLowerCase();
  const map = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/svg+xml": "svg",
    "video/mp4": "mp4",
    "video/quicktime": "mov",
    "video/webm": "webm",
    "video/mpeg": "mpeg",
  };
  return map[mime] || "";
}

function sourceLink(source) {
  return el("a", {
    class: "source-link",
    href: source.url,
    target: "_blank",
    rel: "noopener noreferrer",
  }, `${source.publisher || "Source"} · ${source.title}`);
}

function sourcesForIds(ids) {
  const wanted = new Set(ids || []);
  return (specs.sources || []).filter((s) => wanted.has(s.id));
}

function setDeskStatus(text) {
  if (refs.deskStatus) refs.deskStatus.textContent = text;
}

function setupCanvasMeasurer() {
  const canvas = document.createElement("canvas");
  measureCtx = canvas.getContext("2d");
  App.page.overlayMeasurer = (input) => {
    const placement = getPlacement(specs, input.placementId);
    if (!placement || !measureCtx) return null;
    const width = Number(input.width) || 0;
    const height = Number(input.height) || 0;
    if (!width || !height) return null;
    const language = input.language === "ar" || input.language === "en"
      ? input.language
      : (/[\u0600-\u06FF]/.test([input.headline, input.primary, input.description, input.cta].join(" ")) ? "ar" : "en");
    const measure = (text, fontSize, lang, weight = 700) => {
      measureCtx.save();
      measureCtx.font = `${weight} ${fontSize}px ${FONT_STACK}`;
      measureCtx.direction = lang === "ar" ? "rtl" : "ltr";
      const w = measureCtx.measureText(text).width;
      measureCtx.restore();
      return w;
    };
    const overlay = layoutOverlay({
      width,
      height,
      safeZone: placement.safeZone,
      copy: input,
      language,
      measure,
    });
    return { by: "canvas", direction: overlay.direction, boxes: overlay.boxes };
  };
}

function runImageAnalysis() {
  if (!currentPreview || !currentPreview.element) {
    App.page.setImageAnalysis(null);
    return null;
  }
  const analysis = analyzeImageTextLike(currentPreview.element, currentPreview.width, currentPreview.height);
  App.page.setImageAnalysis(analysis);
  return analysis;
}

function populatePlacements() {
  const container = refs.placementList;
  container.replaceChildren();
  for (const p of specs.placements) {
    const input = el("input", {
      type: "checkbox",
      class: "placement-checkbox",
      value: p.id,
      id: `placement-${p.id}`,
    });
    input.addEventListener("change", () => {
      const ok = App.page.togglePlacement(p.id, input.checked);
      if (!ok) {
        input.checked = true;
        setDeskStatus("Keep at least one placement selected. Add another before removing the last one.");
        return;
      }
      const state = App.page.state;
      setDeskStatus(`${input.checked ? "Added" : "Removed"} ${p.label}. ${state.selectedPlacementIds.length} placement${state.selectedPlacementIds.length === 1 ? "" : "s"} selected for this creative.`);
    });
    const ratioSwatch = el("span", { class: "ratio-swatch", "aria-hidden": "true" }, el("span", { class: "ratio-shape" }));
    ratioSwatch.style.setProperty("--ratio", String(p.ratio_value));
    const card = el("label", { class: "placement-card", htmlFor: `placement-${p.id}` },
      input,
      el("span", { class: "placement-body" },
        el("span", { class: "placement-top" },
          el("strong", { text: p.label }),
          el("span", { class: "ratio-chip", text: p.ratio }),
        ),
        el("span", { class: "placement-meta", text: `${p.platform} · ${p.mediaTypes.join(" / ")} · ${p.dimensions.recommended.width}×${p.dimensions.recommended.height}` }),
      ),
      ratioSwatch,
    );
    container.append(card);
  }
}

function populateSamples() {
  const container = refs.sampleChips;
  container.replaceChildren();
  for (const sample of samplesData.samples) {
    const button = el("button", {
      type: "button",
      class: "sample-chip",
      "data-sample": sample.id,
      dir: "auto",
      lang: sample.language === "ar" ? "ar" : "en",
      title: sample.description,
    },
      el("span", { class: "sample-label", text: sample.label }),
      el("span", { class: "sample-desc", dir: "auto", text: sample.description }),
    );
    button.addEventListener("click", () => loadSample(sample.id));
    container.append(button);
  }
}

async function loadSample(sampleId) {
  const sample = samplesData.samples.find((s) => s.id === sampleId);
  if (!sample) return;
  try {
    const img = await loadImage(sample.asset);
    if (currentObjectUrl) {
      URL.revokeObjectURL(currentObjectUrl);
      currentObjectUrl = null;
    }
    currentPreview = { kind: "image", element: img, width: img.naturalWidth, height: img.naturalHeight };
    App.page.loadSample(sampleId);
    runImageAnalysis();
    setDeskStatus(`Loaded ${sample.label} sample and ran the deterministic preflight.`);
  } catch (error) {
    setDeskStatus(`Could not load sample: ${error.message}`);
  }
}

async function handleUpload(file) {
  if (!file) return;
  const ext = fileExtension(file.name, file.type);
  const url = URL.createObjectURL(file);
  try {
    if (file.type.startsWith("image/")) {
      const img = await loadImage(url);
      if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
      currentObjectUrl = url;
      currentPreview = { kind: "image", element: img, width: img.naturalWidth, height: img.naturalHeight };
      App.page.setMedia({
        mediaType: "image",
        width: img.naturalWidth,
        height: img.naturalHeight,
        sizeBytes: file.size,
        fileType: ext,
        name: file.name,
        asset: url,
      });
      runImageAnalysis();
      setDeskStatus(`Loaded image ${file.name}, ${img.naturalWidth}×${img.naturalHeight}, ${formatBytes(file.size)}.`);
      return;
    }
    if (file.type.startsWith("video/")) {
      const video = document.createElement("video");
      video.preload = "auto";
      video.muted = true;
      video.playsInline = true;
      video.src = url;
      await new Promise((resolve, reject) => {
        video.addEventListener("loadedmetadata", resolve, { once: true });
        video.addEventListener("error", () => reject(new Error("The video metadata could not be read.")), { once: true });
      });
      const targetTime = Number.isFinite(video.duration) && video.duration > 0.15 ? 0.1 : 0;
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        video.addEventListener("seeked", finish, { once: true });
        setTimeout(finish, 1800);
        try {
          video.currentTime = targetTime;
        } catch {
          finish();
        }
      });
      const frame = document.createElement("canvas");
      const w = video.videoWidth || 1;
      const h = video.videoHeight || 1;
      frame.width = w;
      frame.height = h;
      const ctx = frame.getContext("2d");
      try {
        ctx.drawImage(video, 0, 0, w, h);
      } catch {
        ctx.fillStyle = "#0b4f52";
        ctx.fillRect(0, 0, w, h);
      }
      if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
      currentObjectUrl = null;
      URL.revokeObjectURL(url);
      currentPreview = { kind: "image", element: frame, width: w, height: h };
      const duration = Number.isFinite(video.duration) ? video.duration : null;
      App.page.setMedia({
        mediaType: "video",
        width: w,
        height: h,
        sizeBytes: file.size,
        fileType: ext,
        durationSeconds: duration,
        name: file.name,
        asset: null,
      });
      runImageAnalysis();
      setDeskStatus(`Captured a frame from ${file.name}, ${w}×${h}, ${formatBytes(file.size)}${duration ? `, ${duration.toFixed(1)}s` : ""}.`);
      return;
    }
    URL.revokeObjectURL(url);
    setDeskStatus("Unsupported file. Drop an image or a video file (the first frame is used for video).");
  } catch (error) {
    URL.revokeObjectURL(url);
    setDeskStatus(`Could not read that file: ${error.message}`);
  }
}

function syncInputsFromState() {
  const state = App.page.state;
  for (const input of refs.placementList.querySelectorAll('input[name="placement"], input.placement-checkbox')) {
    const selected = state.selectedPlacementIds.includes(input.value);
    input.checked = selected;
    const card = input.closest(".placement-card");
    if (card) card.classList.toggle("is-active", input.value === state.placementId);
  }
  refs.language.value = state.language;
  for (const field of COPY_FIELDS) {
    const input = refs.copyFields[field];
    if (!input) continue;
    const value = state.copy[field] || "";
    if (input.value !== value) input.value = value;
    input.dir = "auto";
    const limit = getPlacement(specs, state.placementId)?.textLimits?.[field];
    const counter = refs.counters[field];
    const hint = refs.limitHints[field];
    const count = countChars(value);
    if (counter) {
      counter.textContent = limit?.max !== undefined
        ? `${count} / ${limit.max} chars`
        : `${count} chars`;
      counter.classList.toggle("over", Boolean(limit?.max !== undefined && count > limit.max));
    }
    if (hint) {
      if (!limit) {
        hint.textContent = "No limit in snapshot.";
      } else if (limit.provenance === "official" && limit.enforcement === "recommendation") {
        hint.textContent = limit.min
          ? `Official recommendation: ${limit.min}–${limit.max} chars (over-limit warns)`
          : `Official recommendation: ≤ ${limit.max} chars (over-limit warns)`;
      } else if (limit.provenance === "official") {
        hint.textContent = limit.min ? `Official: ${limit.min}–${limit.max} chars` : `Official: ≤ ${limit.max} chars`;
      } else {
        hint.textContent = `Editorial guide: ≤ ${limit.max} chars`;
      }
      hint.dataset.provenance = limit?.provenance || "editorial";
    }
  }
  for (const chip of refs.sampleChips.querySelectorAll(".sample-chip")) {
    const active = chip.dataset.sample === state.activeSampleId;
    chip.classList.toggle("active", active);
    chip.setAttribute("aria-pressed", active ? "true" : "false");
  }
}

function drawCanvas(result) {
  const canvas = refs.canvas;
  const state = App.page.state;
  const maxDim = 900;
  let width = state.width || 1080;
  let height = state.height || 1080;
  if (currentPreview) {
    width = currentPreview.width || width;
    height = currentPreview.height || height;
  }
  const scale = Math.min(1, maxDim / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!currentPreview || !state.hasMedia) {
    const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    grad.addColorStop(0, "#0b4f52");
    grad.addColorStop(1, "#134e4a");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#d7f2ea";
    ctx.font = `600 ${Math.max(18, canvas.width * 0.04)}px ${FONT_STACK}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Drop an ad image or video frame", canvas.width / 2, canvas.height / 2 - 12);
    ctx.font = `400 ${Math.max(13, canvas.width * 0.025)}px ${FONT_STACK}`;
    ctx.fillStyle = "#a7dcd1";
    ctx.fillText("or choose a fictional sample to try the desk instantly", canvas.width / 2, canvas.height / 2 + 22);
    canvas.setAttribute("aria-label", "Empty creative preview. Drop an image or video frame, or choose a sample.");
    return;
  }
  try {
    ctx.drawImage(currentPreview.element, 0, 0, canvas.width, canvas.height);
  } catch {
    ctx.fillStyle = "#0b4f52";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  const safe = result?.placement?.safeZone || { top: 0, bottom: 0, left: 0, right: 0, provenance: "editorial" };
  const sx = canvas.width / (result?.input?.width || width);
  const sy = canvas.height / (result?.input?.height || height);
  if (refs.showSafeZone.checked) {
    const safeX = safe.left * canvas.width;
    const safeY = safe.top * canvas.height;
    const safeW = Math.max(0, canvas.width - (safe.left + safe.right) * canvas.width);
    const safeH = Math.max(0, canvas.height - (safe.top + safe.bottom) * canvas.height);
    ctx.save();
    ctx.fillStyle = "rgba(6, 20, 23, 0.52)";
    ctx.fillRect(0, 0, canvas.width, safeY);
    ctx.fillRect(0, safeY + safeH, canvas.width, canvas.height - (safeY + safeH));
    ctx.fillRect(0, safeY, safeX, safeH);
    ctx.fillRect(safeX + safeW, safeY, canvas.width - (safeX + safeW), safeH);
    ctx.setLineDash([Math.max(5, canvas.width * 0.012), Math.max(4, canvas.width * 0.008)]);
    ctx.lineWidth = Math.max(1.5, canvas.width * 0.003);
    ctx.strokeStyle = safe.provenance === "official" ? "#f8d58b" : "#99f6e4";
    ctx.strokeRect(safeX + 1, safeY + 1, Math.max(0, safeW - 2), Math.max(0, safeH - 2));
    ctx.setLineDash([]);
    ctx.font = `700 ${Math.max(10, Math.min(16, canvas.width * 0.018))}px ${FONT_STACK}`;
    const label = `SAFE ZONE · ${String(safe.provenance || "editorial").toUpperCase()}`;
    const textW = ctx.measureText(label).width;
    const pad = 6;
    const lx = 8;
    const ly = 8;
    ctx.fillStyle = "rgba(6, 20, 23, 0.82)";
    ctx.fillRect(lx, ly, textW + pad * 2, 22);
    ctx.fillStyle = safe.provenance === "official" ? "#f8d58b" : "#99f6e4";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, lx + pad, ly + 11);
    ctx.restore();
  }
  if (refs.showOverlayCopy.checked && result?.overlay?.boxes?.length) {
    for (const box of result.overlay.boxes) {
      const bx = box.x * sx;
      const by = box.y * sy;
      const bw = box.width * sx;
      const bh = box.height * sy;
      ctx.save();
      ctx.fillStyle = "rgba(6, 20, 23, 0.64)";
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.42)";
      ctx.lineWidth = 1;
      ctx.strokeRect(bx + 0.5, by + 0.5, Math.max(0, bw - 1), Math.max(0, bh - 1));
      ctx.font = `${box.weight || 700} ${Math.max(9, box.fontSize * sy)}px ${FONT_STACK}`;
      ctx.direction = box.direction || result.overlay.direction;
      ctx.textAlign = box.align || "left";
      ctx.textBaseline = "top";
      ctx.fillStyle = "#ffffff";
      const padX = (box.padding || 0) * sx;
      const tx = box.align === "right" ? bx + bw - padX : bx + padX;
      let ty = by + (box.padding || 0) * sy * 0.5;
      for (const line of box.lines) {
        ctx.fillText(line, tx, ty);
        ty += box.lineHeight * sy;
      }
      ctx.restore();
    }
  }
  const placement = result?.placement;
  const safeText = placement
    ? `Safe zone ${Math.round((safe.top || 0) * 100)}% top, ${Math.round((safe.bottom || 0) * 100)}% bottom, ${Math.round((safe.left || 0) * 100)}% sides (${safe.provenance}).`
    : "";
  const imageText = result?.imageTextLike?.analysed
    ? ` Rough image text-like estimate ${result.imageTextLike.estimatePct} percent (not OCR).`
    : " Image text-like estimate not analysed.";
  canvas.setAttribute("aria-label", `Creative preview ${width} by ${height} pixels${placement ? `, ${placement.label}` : ""}. ${safeText} Overlay text coverage estimate ${result?.coverage?.coveragePct ?? 0} percent.${imageText}`);
}

function checkRow(check, className = "check-row") {
  const row = el("article", { class: `${className} check-${check.status}` },
    el("div", { class: "check-head" },
      el("span", { class: `status-pill pill-${check.status}`, text: check.status }),
      el("strong", { class: "check-label", text: check.label }),
      el("span", { class: `provenance-tag prov-${check.provenance}`, text: check.provenance }),
    ),
    el("p", { class: "check-message", text: check.message }),
  );
  if (check.observed || check.expected) {
    row.append(el("p", { class: "check-facts" },
      check.observed ? el("span", { text: `Observed: ${check.observed}` }) : null,
      check.expected ? el("span", { text: `Expected: ${check.expected}` }) : null,
    ));
  }
  const links = sourcesForIds(check.source_ids);
  if (links.length) {
    const sourceLine = el("p", { class: "check-source" }, "Source: ");
    links.forEach((source, index) => {
      if (index) sourceLine.append(" · ");
      sourceLine.append(sourceLink(source));
    });
    row.append(sourceLine);
  }
  return row;
}

function fixCard(fix) {
  const item = el("article", { class: "fix-item" },
    el("div", { class: "fix-head" },
      el("strong", { text: fix.title }),
      el("span", { class: `provenance-tag prov-${fix.provenance}`, text: fix.provenance }),
    ),
    el("p", { class: "fix-text", text: fix.text }),
  );
  if (fix.reason) item.append(el("p", { class: "fix-reason", text: fix.reason }));
  if (fix.apply) {
    const applyBtn = el("button", { type: "button", class: "button button-small", text: `Apply suggested ${FIELD_LABELS[fix.apply.field]?.toLowerCase() || "copy"}` });
    applyBtn.addEventListener("click", () => {
      const field = fix.apply.field;
      App.page.applyFix(fix.apply);
      setDeskStatus(`Applied the deterministic suggestion to ${FIELD_LABELS[field] || field}. You can edit it freely.`);
      const target = refs.copyFields[field];
      if (target) target.focus();
    });
    item.append(applyBtn);
  }
  return item;
}

function renderPlacementSummary() {
  const container = refs.placementSummary;
  if (!container) return;
  const state = App.page.state;
  container.replaceChildren();
  if (!state.hasMedia) {
    container.append(el("p", { class: "placement-summary-hint", text: "Select placements to compare one creative." }));
    return;
  }
  const ids = state.selectedPlacementIds.filter((id) => state.placementResults[id]);
  container.append(el("p", { class: "placement-summary-title", text: `Selected placements (${ids.length}) — same creative & copy` }));
  const list = el("div", { class: "placement-summary-list" });
  for (const id of ids) {
    const result = state.placementResults[id];
    const active = id === state.placementId;
    const counts = result.scorecard;
    const btn = el("button", {
      type: "button",
      class: `placement-summary-row${active ? " active" : ""}`,
      "data-placement-id": id,
      "aria-pressed": active ? "true" : "false",
      title: `Show detailed preview and checks for ${result.placement?.label || id}`,
    },
      el("span", { class: `status-pill pill-${result.overall}`, text: result.overall }),
      el("span", { class: "placement-summary-main" },
        el("strong", { text: `${result.placement?.label || id}${active ? " · viewing" : ""}` }),
        el("span", { class: "placement-summary-meta", text: `${result.placement?.ratio || "—"} · ${result.input.width}×${result.input.height}px · ${result.bilingual?.direction || "ltr"}` }),
      ),
      el("span", { class: "placement-summary-counts", text: `${counts.pass}P ${counts.warn}W ${counts.fail}F${counts.unknown ? ` ${counts.unknown}?` : ""}` }),
    );
    btn.addEventListener("click", () => {
      App.page.setActivePlacement(id);
      setDeskStatus(`Showing detailed preview and scorecard for ${result.placement?.label || id}.`);
    });
    list.append(btn);
  }
  container.append(list);
  if (ids.length < 2) {
    container.append(el("p", { class: "placement-summary-hint", text: "Tick another placement above to compare pass/fail for the same creative and copy; click a row to switch the detailed preview." }));
  } else {
    container.append(el("p", { class: "placement-summary-hint", text: "Click a row to switch the detailed preview and active scorecard. Exports include every selected placement." }));
  }
}

function renderScorecard(result) {
  const badge = refs.overallBadge;
  const summary = refs.scorecardSummary;
  const issuesList = refs.issuesList;
  const groups = refs.checkGroups;
  issuesList.replaceChildren();
  groups.replaceChildren();
  if (!result) {
    badge.className = "status-badge status-idle";
    badge.textContent = "NO CREATIVE";
    summary.textContent = "Load a sample or drop a creative to run the keyless deterministic preflight.";
    refs.passedSummary.textContent = "Passed & not-analysed checks";
    return;
  }
  badge.className = `status-badge status-${result.overall}`;
  badge.textContent = result.overall.toUpperCase();
  const counts = result.scorecard;
  const countBits = [`${counts.pass} pass`, `${counts.warn} warn`, `${counts.fail} fail`];
  if (counts.unknown) countBits.push(`${counts.unknown} not analysed`);
  summary.textContent = `${countBits.join(" · ")} — deterministic checks, not an approval or rejection prediction.`;

  const order = { fail: 0, warn: 1 };
  const issues = result.checks
    .filter((c) => c.status === "fail" || c.status === "warn")
    .map((c, index) => ({ check: c, index }))
    .sort((a, b) => (order[a.check.status] - order[b.check.status]) || (a.index - b.index))
    .map((entry) => entry.check);
  const renderedFixes = new Set();
  if (!issues.length) {
    issuesList.append(el("p", { class: "no-issues", text: "No warnings or failures for this placement in the snapshotted deterministic checks. Editorial heuristics and official recommendations are labelled; this is not an approval or rejection prediction." }));
  }
  for (const check of issues) {
    const card = checkRow(check, "check-row issue-card");
    const fixes = (result.fixes || []).filter((fix) => (fix.check_ids || []).includes(check.id) && !renderedFixes.has(fix.id));
    if (fixes.length) {
      const wrap = el("div", { class: "issue-fixes" },
        el("span", { class: "issue-fixes-label", text: fixes.length === 1 ? "Associated Fix Writer suggestion" : "Associated Fix Writer suggestions" }),
      );
      for (const fix of fixes) {
        renderedFixes.add(fix.id);
        wrap.append(fixCard(fix));
      }
      card.append(wrap);
    }
    issuesList.append(card);
  }

  const passed = result.checks.filter((c) => c.status === "pass" || c.status === "unknown");
  refs.passedSummary.textContent = `Passed & not-analysed checks (${passed.length}) — sources included`;
  const byCategory = new Map();
  for (const check of passed) {
    const key = check.category || "other";
    if (!byCategory.has(key)) byCategory.set(key, []);
    byCategory.get(key).push(check);
  }
  const categoryOrder = [...Object.keys(CATEGORY_LABELS), ...byCategory.keys()];
  for (const category of [...new Set(categoryOrder)]) {
    const list = byCategory.get(category);
    if (!list || !list.length) continue;
    const section = el("section", { class: "check-group", "aria-label": CATEGORY_LABELS[category] || category },
      el("h3", { text: CATEGORY_LABELS[category] || category }),
    );
    for (const check of list) section.append(checkRow(check, "check-row"));
    groups.append(section);
  }
}

function policyRouterText() {
  const engine = assistantEngine;
  if (!engine) return "";
  const host = (() => {
    try {
      return new URL(engine.top?.llm?.baseUrl || engine.byokRouter || "").host;
    } catch {
      return engine.byokRouter || "selected provider";
    }
  })();
  const model = engine.modelOverride
    || engine.top?.network?.config?.llm_config?.model_name
    || "configured model";
  return `${model} via ${host}`;
}

function hasUsableKey(engine) {
  return Boolean(engine && engine.byokKey && engine.byokKey !== "demo" && !engine.mockLLM);
}

function renderPolicyPanel() {
  const state = App.page.state;
  const container = refs.policyResults;
  const button = refs.policyRunBtn;
  const status = refs.policyStatus;
  container.replaceChildren();
  if (currentPolicyBusy) {
    button.disabled = true;
    status.textContent = "Running optional LLM policy review… changes to the draft will discard a late result.";
  } else if (!assistantEngine) {
    button.disabled = true;
    status.textContent = assistantReadyState === "failed"
      ? "Assistant runtime did not load. The deterministic desk works; optional LLM review is unavailable."
      : "Checking the assistant runtime… deterministic desk checks already work keyless.";
  } else if (!hasUsableKey(assistantEngine)) {
    button.disabled = true;
    status.textContent = "Keyless mode: no third-party requests. Add your own API key in the ⚙ AI model settings in the assistant section below to enable optional LLM policy review. The reference runtime stores saved setups in this origin's localStorage and, on localhost/127.0.0.1/[::1], also in a host cookie (runtime/byok.js); any page on that host can read it. Use a small key, delete the setup and close the tab when done.";
  } else if (!state.latestResult) {
    button.disabled = true;
    status.textContent = "Load a creative and copy first, then run the optional LLM policy review.";
  } else {
    button.disabled = false;
    status.textContent = `Optional LLM review ready with ${policyRouterText()}. It sends only the copy fields and shipped policy-snapshot rules to that router; the reference runtime stores the setup in origin localStorage and, on loopback, a host cookie (runtime/byok.js). Use a small key, delete the setup and close the tab after tests. Output is advisory, not legal advice; ungrounded links are rejected.`;
  }
  const policy = App.page.getCurrentPolicyResult();
  if (!policy) return;
  const header = el("div", { class: "policy-result-head" },
    el("span", { class: "llm-badge", text: "OPTIONAL LLM · ADVISORY" }),
    el("span", { class: "muted", text: `Snapshot ${policy.snapshot_date || policySnapshot.snapshot_date}` }),
  );
  container.append(header);
  if (policy.error) {
    container.append(el("p", { class: "policy-error", role: "alert", text: `Optional LLM review could not complete: ${policy.error}` }));
  }
  if (!policy.flags?.length && !policy.error) {
    container.append(el("p", { class: "muted", text: "The optional model returned no grounded policy-risk flags. This is not a compliance approval." }));
  }
  for (const flag of policy.flags || []) {
    const card = el("article", { class: `policy-flag risk-${flag.risk}` },
      el("div", { class: "policy-flag-head" },
        el("span", { class: `risk-pill risk-${flag.risk}`, text: flag.risk.toUpperCase() }),
        el("strong", { text: flag.rule_title }),
      ),
      el("p", { class: "policy-claim", text: `Claim: ${flag.claim}` }),
      el("p", { class: "policy-reason", text: flag.reason }),
    );
    if (flag.suggested_edit) card.append(el("p", { class: "policy-edit", text: `Suggested edit: ${flag.suggested_edit}` }));
    const sourceLine = el("p", { class: "check-source" }, "Verified source: ");
    sourceLine.append(el("a", {
      class: "source-link",
      href: flag.source_url,
      target: "_blank",
      rel: "noopener noreferrer",
    }, `${flag.source_title}`));
    sourceLine.append(` (${flag.publisher}, retrieved ${flag.source_retrieved_at})`);
    card.append(sourceLine);
    container.append(card);
  }
  if (policy.rejected?.length) {
    container.append(el("p", { class: "policy-rejected", text: `Rejected ${policy.rejected.length} ungrounded or unverified flag${policy.rejected.length === 1 ? "" : "s"} (source URL not in the verified snapshot).` }));
  }
  container.append(el("p", { class: "policy-disclaimer", text: policy.disclaimer || policySnapshot.disclaimer }));
}

function renderSourcesSection() {
  const specList = refs.specSources;
  const policyList = refs.policySources;
  specList.replaceChildren();
  policyList.replaceChildren();
  for (const source of specs.sources) {
    specList.append(el("li", {},
      el("a", { href: source.url, target: "_blank", rel: "noopener noreferrer", text: `${source.publisher}: ${source.title}` }),
      el("span", { class: "muted", text: ` — retrieved ${source.retrieved_at}, HTTP ${source.http_status}` }),
    ));
  }
  for (const source of policySnapshot.sources) {
    policyList.append(el("li", {},
      el("a", { href: source.url, target: "_blank", rel: "noopener noreferrer", text: `${source.publisher}: ${source.title}` }),
      el("span", { class: "muted", text: ` — retrieved ${source.retrieved_at}${source.last_revised ? `, last revised ${source.last_revised}` : ""}, HTTP ${source.http_status}` }),
    ));
  }
  refs.dataPackInfo.textContent = `Shipped snapshots: ad-specs v${specs.schema_version} dated ${specs.snapshot_date}; policy-snapshot v${policySnapshot.schema_version} dated ${policySnapshot.snapshot_date}.`;
}

function renderAll() {
  if (!refs.initialized) return;
  const state = App.page.state;
  const result = state.latestResult;
  syncInputsFromState();
  drawCanvas(result);
  const media = state.mediaName && state.hasMedia
    ? `${state.mediaName} · ${state.width}×${state.height}px · ${formatBytes(state.sizeBytes)} · ${state.fileType || "format unknown"}`
    : "No creative loaded";
  const imageText = result?.imageTextLike?.analysed
    ? ` · rough image text-like estimate ${result.imageTextLike.estimatePct.toFixed(2)}% (not OCR)`
    : (result ? " · image text-like estimate not analysed" : "");
  refs.previewCaption.textContent = result
    ? `${media} · ${result.placement?.label || state.placementId} · overlay copy coverage ${result.coverage.coveragePct.toFixed(2)}%${imageText}`
    : media;
  renderPlacementSummary();
  renderScorecard(result);
  renderPolicyPanel();
  refs.downloadJson.disabled = !result;
  refs.downloadMd.disabled = !result;
}

function downloadText(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function exportBaseName() {
  const result = App.page.state.latestResult;
  const count = App.page.state.selectedPlacementIds.length;
  return `adlint-preflight-${result?.input?.placementId || "creative"}-${result?.overall || "result"}${count > 1 ? `-${count}placements` : ""}`;
}

function exportCurrent(kind) {
  const state = App.page.state;
  const result = state.latestResult;
  if (!result) return;
  const policy = App.page.getCurrentPolicyResult();
  const context = App.page.getExportContext();
  if (kind === "json") {
    downloadText(`${exportBaseName()}.json`, formatResultJson(result, policy, context), "application/json");
    setDeskStatus(`Downloaded local JSON report for ${context.placements.length} selected placement${context.placements.length === 1 ? "" : "s"}. Current optional LLM review: ${policy ? "included" : "none"}. Nothing was uploaded.`);
  } else {
    downloadText(`${exportBaseName()}.md`, formatResultMarkdown(result, policy, context), "text/markdown");
    setDeskStatus(`Downloaded local Markdown report for ${context.placements.length} selected placement${context.placements.length === 1 ? "" : "s"}. Current optional LLM review: ${policy ? "included" : "none"}. Nothing was uploaded.`);
  }
}

async function runOptionalPolicyReview() {
  const engine = assistantEngine;
  const result = App.page.state.latestResult;
  if (!engine || !result || !hasUsableKey(engine) || currentPolicyBusy) return;
  const requestRevision = App.page.state.draftRevision;
  const requestPlacementId = App.page.state.placementId;
  currentPolicyBusy = true;
  renderPolicyPanel();
  const draft = {
    placementId: result.input.placementId,
    placementLabel: result.placement?.label,
    language: result.input.language,
    ...result.input.copy,
  };
  const prompt = buildPolicyPrompt(policySnapshot, draft);
  const stale = () => App.page.state.draftRevision !== requestRevision
    || App.page.state.placementId !== requestPlacementId;
  try {
    const model = engine.modelOverride
      || engine.top?.network?.config?.llm_config?.model_name
      || "alibaba/qwen3.8-flash";
    const reply = await engine.top.llm.chat({
      model,
      messages: [
        { role: "system", content: prompt.system },
        { role: "user", content: prompt.user },
      ],
      tools: [],
      origin: location.origin,
    });
    const parsed = parseModelJson(reply.content);
    const validated = validatePolicyFlags(parsed, policySnapshot);
    currentPolicyBusy = false;
    if (stale()) {
      renderPolicyPanel();
      setDeskStatus("Discarded a late optional LLM policy result because the copy, placement or creative changed while it was running.");
      return;
    }
    const applied = App.page.setPolicyResult({
      ...validated,
      advisory: true,
      source: "optional_llm",
      model,
      draft_revision: requestRevision,
      placement_id: requestPlacementId,
      ran_at: new Date().toISOString(),
    });
    if (!applied) {
      renderPolicyPanel();
      setDeskStatus("Discarded a late optional LLM policy result because the draft revision changed.");
      return;
    }
    setDeskStatus(`Optional LLM policy review finished for the current draft with ${validated.flags.length} grounded flag${validated.flags.length === 1 ? "" : "s"} and ${validated.rejected.length} rejected ungrounded flag${validated.rejected.length === 1 ? "" : "s"}.`);
  } catch (error) {
    currentPolicyBusy = false;
    if (stale()) {
      renderPolicyPanel();
      setDeskStatus("Discarded a late optional LLM policy error because the copy, placement or creative changed while it was running.");
      return;
    }
    const key = engine.byokKey || "";
    let message = String(error?.message || error);
    if (key) message = message.split(key).join("[redacted]");
    const applied = App.page.setPolicyResult({
      advisory: true,
      source: "optional_llm",
      error: message,
      flags: [],
      rejected: [],
      draft_revision: requestRevision,
      placement_id: requestPlacementId,
      snapshot_date: policySnapshot.snapshot_date,
      disclaimer: policySnapshot.disclaimer,
    });
    if (!applied) {
      renderPolicyPanel();
      setDeskStatus("Discarded a late optional LLM policy error because the draft revision changed.");
      return;
    }
    renderPolicyPanel();
    setDeskStatus("Optional LLM policy review could not complete. Deterministic checks above still work.");
  }
}

function bindEvents() {
  refs.language.addEventListener("change", () => {
    App.page.setLanguage(refs.language.value);
    setDeskStatus("Copy language changed; preflight and bilingual review updated.");
  });
  for (const field of COPY_FIELDS) {
    const input = refs.copyFields[field];
    if (!input) continue;
    input.addEventListener("input", () => {
      App.page.setCopyField(field, input.value);
    });
  }
  refs.browseBtn.addEventListener("click", () => refs.fileInput.click());
  refs.dropzone.addEventListener("click", (event) => {
    if (event.target === refs.dropzone) refs.fileInput.click();
  });
  refs.dropzone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      refs.fileInput.click();
    }
  });
  refs.fileInput.addEventListener("change", () => {
    const file = refs.fileInput.files?.[0];
    if (file) handleUpload(file);
    refs.fileInput.value = "";
  });
  for (const type of ["dragenter", "dragover"]) {
    refs.dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      refs.dropzone.classList.add("dragging");
    });
  }
  for (const type of ["dragleave", "drop"]) {
    refs.dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      refs.dropzone.classList.remove("dragging");
    });
  }
  refs.dropzone.addEventListener("drop", (event) => {
    const file = event.dataTransfer?.files?.[0];
    if (file) handleUpload(file);
  });
  refs.clearBtn.addEventListener("click", () => {
    if (currentObjectUrl) {
      URL.revokeObjectURL(currentObjectUrl);
      currentObjectUrl = null;
    }
    currentPreview = null;
    App.page.clearCreative();
    setDeskStatus("Cleared the creative. Load a sample or drop a new image/video frame.");
  });
  refs.showSafeZone.addEventListener("change", renderAll);
  refs.showOverlayCopy.addEventListener("change", renderAll);
  refs.downloadJson.addEventListener("click", () => exportCurrent("json"));
  refs.downloadMd.addEventListener("click", () => exportCurrent("md"));
  refs.policyRunBtn.addEventListener("click", runOptionalPolicyReview);
  App.page.subscribe(renderAll);
}

async function waitForAssistant() {
  if (window.__adlintAssistant?.ready) {
    try {
      assistantEngine = await window.__adlintAssistant.ready;
    } catch {
      assistantEngine = null;
    }
    assistantReadyState = assistantEngine ? "ready" : "failed";
    renderPolicyPanel();
    return;
  }
  document.addEventListener("adlint:assistant-ready", (event) => {
    assistantEngine = event.detail?.engine || null;
    assistantReadyState = assistantEngine ? "ready" : "failed";
    renderPolicyPanel();
  }, { once: true });
  setTimeout(() => {
    if (assistantReadyState === "pending") {
      assistantEngine = window.__nsweb?.engine || null;
      assistantReadyState = assistantEngine ? "ready" : "failed";
      renderPolicyPanel();
    }
  }, 2500);
}

function init() {
  refs.placementList = $("placement-list");
  refs.sampleChips = $("sample-chips");
  refs.dropzone = $("dropzone");
  refs.fileInput = $("file-input");
  refs.browseBtn = $("browse-btn");
  refs.clearBtn = $("clear-btn");
  refs.language = $("language-select");
  refs.copyFields = {
    headline: $("copy-headline"),
    primary: $("copy-primary"),
    description: $("copy-description"),
    cta: $("copy-cta"),
  };
  refs.counters = {
    headline: $("count-headline"),
    primary: $("count-primary"),
    description: $("count-description"),
    cta: $("count-cta"),
  };
  refs.limitHints = {
    headline: $("limit-headline"),
    primary: $("limit-primary"),
    description: $("limit-description"),
    cta: $("limit-cta"),
  };
  refs.canvas = $("preview-canvas");
  refs.previewCaption = $("preview-caption");
  refs.showSafeZone = $("show-safe-zone");
  refs.showOverlayCopy = $("show-overlay-copy");
  refs.overallBadge = $("overall-badge");
  refs.scorecardSummary = $("scorecard-summary");
  refs.checkGroups = $("check-groups");
  refs.placementSummary = $("placement-summary");
  refs.issuesList = $("issues-list");
  refs.passedDetails = $("passed-details");
  refs.passedSummary = $("passed-summary");
  refs.policyRunBtn = $("policy-run-btn");
  refs.policyStatus = $("policy-status");
  refs.policyResults = $("policy-results");
  refs.downloadJson = $("download-json");
  refs.downloadMd = $("download-md");
  refs.deskStatus = $("desk-status");
  refs.specSources = $("spec-sources");
  refs.policySources = $("policy-sources");
  refs.dataPackInfo = $("data-pack-info");
  refs.initialized = true;
  setupCanvasMeasurer();
  populatePlacements();
  populateSamples();
  bindEvents();
  renderSourcesSection();
  loadSample(samplesData.samples[0].id);
  renderAll();
  waitForAssistant();
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
}
