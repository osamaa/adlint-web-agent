// Page state and operations for the AdLint creative preflight desk.
// Pure state logic: no DOM access here, so Node tests and the agent site-actions
// module can import the exact same page object.
import specs from "../data/ad-specs.json" with { type: "json" };
import policySnapshot from "../data/policy-snapshot.json" with { type: "json" };
import samplesData from "../data/samples.json" with { type: "json" };
import { runPreflight, getPlacement, COPY_FIELDS } from "../core/adlint-core.mjs";

const DATA = { specs, policySnapshot };

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function sampleState(sample, previousRevision = 0) {
  return {
    placementId: sample.placementId,
    selectedPlacementIds: [sample.placementId],
    placementResults: {},
    mediaType: sample.mediaType,
    width: sample.width,
    height: sample.height,
    sizeBytes: sample.bytes,
    fileType: sample.fileType,
    durationSeconds: null,
    hasMedia: true,
    asset: sample.asset,
    mediaName: `${sample.id}.${sample.fileType}`,
    activeSampleId: sample.id,
    language: sample.language,
    copy: {
      headline: sample.headline,
      primary: sample.primary,
      description: sample.description,
      cta: sample.cta,
    },
    latestResult: null,
    policyResult: null,
    draftRevision: previousRevision + 1,
    imageTextLike: null,
  };
}

export class App {
  constructor() {
    this.data = DATA;
    this.specs = specs;
    this.policySnapshot = policySnapshot;
    this.samples = samplesData.samples;
    this.listeners = new Set();
    const first = this.samples[0];
    this.state = sampleState(first, 0);
    this._recompute();
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  _notify() {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (error) {
        console.error("Desk listener failed", error);
      }
    }
  }

  _touchDraft() {
    this.state.draftRevision = (this.state.draftRevision || 0) + 1;
    this.state.policyResult = null;
  }

  _input(placementId = this.state.placementId) {
    const s = this.state;
    return {
      placementId,
      mediaType: s.mediaType,
      width: s.width,
      height: s.height,
      sizeBytes: s.sizeBytes,
      fileType: s.fileType,
      durationSeconds: s.durationSeconds,
      language: s.language,
      ...s.copy,
    };
  }

  _recompute(options = {}) {
    if (!this.state.hasMedia) {
      this.state.placementResults = {};
      this.state.latestResult = null;
      return null;
    }
    const selected = this.state.selectedPlacementIds.length
      ? this.state.selectedPlacementIds
      : [this.state.placementId];
    if (!selected.includes(this.state.placementId)) this.state.placementId = selected[0];
    const results = {};
    for (const placementId of selected) {
      if (!getPlacement(this.specs, placementId)) continue;
      const input = this._input(placementId);
      const merged = { ...options };
      if (merged.imageTextAnalysis === undefined) merged.imageTextAnalysis = this.state.imageTextLike;
      if (!merged.overlayLayout && typeof this.overlayMeasurer === "function") {
        const overlayLayout = this.overlayMeasurer(input);
        if (overlayLayout) merged.overlayLayout = overlayLayout;
      }
      results[placementId] = runPreflight(input, this.data, merged);
    }
    this.state.placementResults = results;
    this.state.latestResult = results[this.state.placementId]
      || results[selected.find((id) => results[id])]
      || null;
    return this.state.latestResult;
  }

  /**
   * Recompute deterministic preflight for all selected placements. The browser UI
   * installs overlayMeasurer so canvas text metrics are used per placement; the
   * site action uses the core's deterministic estimate.
   */
  recompute(options = {}) {
    const result = this._recompute(options);
    this._notify();
    return result;
  }

  loadSample(sampleId) {
    const sample = this.samples.find((s) => s.id === sampleId);
    if (!sample) return false;
    this.state = sampleState(sample, this.state.draftRevision);
    this._recompute();
    this._notify();
    return true;
  }

  clearCreative() {
    this.state.draftRevision = (this.state.draftRevision || 0) + 1;
    this.state = {
      placementId: this.state.placementId,
      selectedPlacementIds: [this.state.placementId],
      placementResults: {},
      mediaType: "image",
      width: 0,
      height: 0,
      sizeBytes: 0,
      fileType: "",
      durationSeconds: null,
      hasMedia: false,
      asset: null,
      mediaName: "",
      activeSampleId: null,
      language: "auto",
      copy: { headline: "", primary: "", description: "", cta: "" },
      latestResult: null,
      policyResult: null,
      draftRevision: this.state.draftRevision,
      imageTextLike: null,
    };
    this._notify();
  }

  setPlacement(placementId) {
    return this.setActivePlacement(placementId);
  }

  setActivePlacement(placementId) {
    if (!getPlacement(this.specs, placementId)) return false;
    const adding = !this.state.selectedPlacementIds.includes(placementId);
    if (!adding && this.state.placementId === placementId) return true;
    if (adding) this.state.selectedPlacementIds = [...this.state.selectedPlacementIds, placementId];
    this.state.placementId = placementId;
    this._touchDraft();
    this._recompute();
    this._notify();
    return true;
  }

  setSelectedPlacements(ids) {
    const valid = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => getPlacement(this.specs, id)))];
    if (!valid.length) return false;
    this.state.selectedPlacementIds = valid;
    if (!valid.includes(this.state.placementId)) this.state.placementId = valid[0];
    this._touchDraft();
    this._recompute();
    this._notify();
    return true;
  }

  togglePlacement(placementId, selected) {
    if (!getPlacement(this.specs, placementId)) return false;
    const current = this.state.selectedPlacementIds;
    if (selected) {
      if (current.includes(placementId)) return true;
      this.state.selectedPlacementIds = [...current, placementId];
    } else {
      if (!current.includes(placementId)) return true;
      if (current.length <= 1) return false;
      const next = current.filter((id) => id !== placementId);
      this.state.selectedPlacementIds = next;
      if (this.state.placementId === placementId) this.state.placementId = next[0];
    }
    this._touchDraft();
    this._recompute();
    this._notify();
    return true;
  }

  setLanguage(language) {
    if (!["auto", "en", "ar"].includes(language)) return false;
    if (this.state.language === language) return true;
    this.state.language = language;
    this._touchDraft();
    this._recompute();
    this._notify();
    return true;
  }

  setCopyField(field, value) {
    if (!COPY_FIELDS.includes(field)) return false;
    const next = String(value ?? "");
    if (this.state.copy[field] === next) return true;
    this.state.copy[field] = next;
    this.state.activeSampleId = null;
    this._touchDraft();
    this._recompute();
    this._notify();
    return true;
  }

  setCopy(copy = {}) {
    let changed = false;
    for (const field of COPY_FIELDS) {
      if (Object.hasOwn(copy, field)) {
        const next = String(copy[field] ?? "");
        if (this.state.copy[field] !== next) {
          this.state.copy[field] = next;
          changed = true;
        }
      }
    }
    if (!changed) return true;
    this.state.activeSampleId = null;
    this._touchDraft();
    this._recompute();
    this._notify();
    return true;
  }

  setMedia(media = {}) {
    const width = Number(media.width);
    const height = Number(media.height);
    const sizeBytes = Number(media.sizeBytes);
    if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) return false;
    this.state.mediaType = media.mediaType === "video" ? "video" : "image";
    this.state.width = Math.round(width);
    this.state.height = Math.round(height);
    this.state.sizeBytes = Math.max(0, Math.round(Number.isFinite(sizeBytes) ? sizeBytes : 0));
    this.state.fileType = String(media.fileType || "").toLowerCase();
    this.state.durationSeconds = Number.isFinite(Number(media.durationSeconds)) && media.durationSeconds !== null
      ? Number(media.durationSeconds)
      : null;
    this.state.hasMedia = true;
    this.state.asset = media.asset || null;
    this.state.mediaName = String(media.name || "uploaded creative");
    this.state.activeSampleId = null;
    this.state.imageTextLike = null;
    this._touchDraft();
    this._recompute();
    this._notify();
    return true;
  }

  setImageAnalysis(analysis) {
    const next = analysis && analysis.analysed === true ? {
      analysed: true,
      estimatePct: Number(analysis.estimatePct),
      method: analysis.method || "",
      stats: analysis.stats || null,
    } : null;
    const prev = this.state.imageTextLike;
    if (prev === next) return false;
    this.state.imageTextLike = next;
    this._recompute();
    this._notify();
    return true;
  }

  applyFix(fix) {
    if (!fix || !COPY_FIELDS.includes(fix.field)) return false;
    const value = String(fix.value ?? "");
    if (this.state.copy[fix.field] === value) return true;
    this.state.copy[fix.field] = value;
    this.state.activeSampleId = null;
    this._touchDraft();
    this._recompute();
    this._notify();
    return true;
  }

  setPolicyResult(policyResult) {
    if (!policyResult) return false;
    if (policyResult.draft_revision !== this.state.draftRevision) return false;
    if (policyResult.placement_id && policyResult.placement_id !== this.state.placementId) return false;
    this.state.policyResult = policyResult;
    this._notify();
    return true;
  }

  getCurrentPolicyResult() {
    const policy = this.state.policyResult;
    if (!policy) return null;
    if (policy.draft_revision !== this.state.draftRevision) return null;
    if (policy.placement_id && policy.placement_id !== this.state.placementId) return null;
    return policy;
  }

  clearPolicyResult() {
    if (this.state.policyResult) {
      this.state.policyResult = null;
      this._notify();
    }
  }

  getPlacementResults() {
    return this.state.selectedPlacementIds
      .map((id) => this.state.placementResults[id])
      .filter(Boolean);
  }

  getExportContext() {
    return {
      placements: this.getPlacementResults(),
      activePlacementId: this.state.placementId,
    };
  }

  getState() {
    const s = this.state;
    const selected = s.selectedPlacementIds.map((id) => {
      const result = s.placementResults[id];
      return result ? {
        placementId: id,
        placementLabel: result.placement?.label || id,
        ratio: result.placement?.ratio || null,
        overall: result.overall,
        scorecard: clone(result.scorecard),
        coveragePct: result.coverage ? result.coverage.coveragePct : null,
      } : { placementId: id, placementLabel: id, ratio: null, overall: null, scorecard: null, coveragePct: null };
    });
    const currentPolicy = this.getCurrentPolicyResult();
    return {
      placementId: s.placementId,
      selectedPlacementIds: [...s.selectedPlacementIds],
      placementSummaries: selected,
      hasMedia: s.hasMedia,
      media: {
        mediaType: s.mediaType,
        width: s.width,
        height: s.height,
        sizeBytes: s.sizeBytes,
        fileType: s.fileType,
        durationSeconds: s.durationSeconds,
        name: s.mediaName,
        asset: s.activeSampleId ? s.asset : null,
      },
      activeSampleId: s.activeSampleId,
      language: s.language,
      copy: clone(s.copy),
      latestResult: s.latestResult ? clone(s.latestResult) : null,
      policyResult: currentPolicy ? clone(currentPolicy) : null,
      draftRevision: s.draftRevision,
      imageTextLike: s.imageTextLike ? clone(s.imageTextLike) : null,
    };
  }

  placementCatalog() {
    return this.specs.placements.map((p) => ({
      id: p.id,
      label: p.label,
      platform: p.platform,
      placement: p.placement,
      ratio: p.ratio,
      mediaTypes: p.mediaTypes,
      recommended: p.dimensions.recommended,
      minByMedia: p.dimensions.minByMedia,
      fileSizeByMedia: p.fileSizeByMedia,
      textLimits: p.textLimits,
      safeZone: p.safeZone,
      source_ids: p.dimensions.source_ids || [],
    }));
  }
}

App.page = new App();

export { specs, policySnapshot, samplesData, DATA };
