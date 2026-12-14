// Actions shared with other agentic sites through the action bridge.
// bridge/agent-manifest.json loads this module in the hidden bridge frame on AdLint's
// origin. It imports no page DOM and only runs the pure deterministic core.
//
// Only adlint_preflight is shared, and it is a read-only check. The page's own draft,
// upload, LLM panel and local exports are never exposed to callers.
import { preflightDefinition } from "../core/preflight-action.mjs";

class BridgeActions {
  static registerActions(actions) {
    actions.register(preflightDefinition({
      availability: "bridge",
      callerOrigins: ["*"],
    }));
  }
}

export const registerActions = BridgeActions.registerActions;
