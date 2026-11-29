# Project: vibe-apps on GKE

Self-service platform for apps created by agents (Devin) to reach GKE
with automatic guardrails. See `vibe-apps-gke-guardrails.html` for the design.

## Preferences

- **Always the most complete and secure solutions** — not the shortcut.
- Everything in English for developer-facing content; code and comments in English.

## Layout

- `portal/` — Next.js, read-only (catalog + status + logs), behind IAP.
  Dev: `npm run dev` with `CATALOG_DIR=../fixtures` and `DEV_USER`.
- `mcp/` — MCP server (Streamable HTTP) with the tools list_templates/deploy/
  status/logs/destroy. Dev: `CATALOG_DIR=../fixtures npx tsx src/index.ts`.
- `render/` — `@vibe-apps/render`: spec schema + renderApp + CI policies.
  Single source — MCP and CI import from here.
- `gke-apps/` — skeleton of the apps repo: `templates/` (kustomize bases),
  `apps/<name>/` (spec + generated files), `ci/` (drift+policy+risk check),
  `platform/` (admission, gateway), `.github/workflows/`.
  The cluster is connected to this repo once through a Config Sync `RootSync`
  (pull-based, read-only credential, restricted permissions). Never use
  `kubectl apply` for apps: commit to the repo and Config Sync applies it.
  Setup is in `docs/runbook.md`, section 9.
- `fixtures/` — local mirror of gke-apps for dev without GitHub/GCP.
- `infra/` — Terraform for infra that does not live in GitOps (private Cloud Run
  portal + LB/IAP + Armor + monitoring). Deployed via Atlantis
  (`atlantis.yaml` at the root), state in GCS. See `infra/README.md`.

## Verification

- Portal: `npm run typecheck && npm run build` in `portal/`.
- MCP: `npm run typecheck` in `mcp/` (run `npm run build` in `render/` first).
- Catalog: `kubectl kustomize gke-apps/apps/demo-api`.
- CI: `cd gke-apps/ci && CHECK_APP=demo-api npx tsx check.ts`.
