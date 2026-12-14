// Mounts the AdLint browser assistant. Load with <script type="module" src="site.js"></script>.
// The page's deterministic desk works even if this file fails to boot.
export class AssistantMount {
  static GREETING = "I can run a read-only AdLint preflight for a placement, review English/Arabic direction and punctuation, look up the dated policy snapshot and suggest rewrites. I never upload or publish ads. Deterministic desk checks work without a key; chat and optional LLM review need your own key in AI model settings below.";

  static DIALOGS = {};

  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;
      const needsKey = AssistantMount.needsKey(booted.engine);
      if (status) {
        status.textContent = needsKey
          ? "Assistant needs your own AI provider key. Add it in AI model settings below. The deterministic preflight desk above works without a key."
          : "Assistant connected. Website actions are read-only.";
      }
      if (!needsKey) AssistantMount.greet();
      document.dispatchEvent(new CustomEvent("adlint:assistant-ready", { detail: { engine: booted.engine } }));
      return booted.engine;
    } catch (error) {
      if (status) {
        status.textContent = "The assistant could not load. You can still use the deterministic preflight desk and local exports above.";
      }
      console.error("Assistant startup failed", error);
      document.dispatchEvent(new CustomEvent("adlint:assistant-ready", { detail: { engine: null } }));
      return null;
    }
  }

  static needsKey(engine) {
    return !engine.mockLLM
      && !engine.publisherFundedLLM
      && (!engine.byokKey || engine.byokKey === "demo");
  }

  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) first.textContent = AssistantMount.GREETING;
  }

  static async review(items) {
    const confirmed = await AssistantMount.defaultReview(items);
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  static async consent(info) {
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    AssistantMount.keepFocusInChat();
    return decision;
  }

  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) return;
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) return;
    title.tabIndex = -1;
    title.focus();
  }

  static reviewDetails() {
    return {};
  }

  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

if (typeof window !== "undefined") {
  const ready = AssistantMount.start();
  window.__adlintAssistant = { ready };
}
