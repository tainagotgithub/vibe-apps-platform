// Single source of truth lives in @vibe-apps/render — the same schema the
// CI uses to re-render and validate. Re-exported here for convenience.
export { specSchema, SPEC_NAME, riskClass, renderApp } from "@vibe-apps/render";
export type { AppSpec } from "@vibe-apps/render";
