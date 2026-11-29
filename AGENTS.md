# Projeto: vibe-apps no GKE

Plataforma self-service para apps criadas por agentes (Devin) chegarem ao GKE
com guardrails automáticos. Ver `vibe-apps-gke-guardrails.html` para o desenho.

## Preferências

- **Sempre as soluções mais completas e seguras** — não o atalho.
- Tudo em pt-BR no conteúdo voltado a devs; código e comentários em pt-BR ok.

## Layout

- `portal/` — Next.js, read-only (catálogo + status + logs), atrás de IAP.
  Dev: `npm run dev` com `CATALOG_DIR=../fixtures` e `DEV_USER`.
- `mcp/` — servidor MCP (Streamable HTTP) com as tools list_templates/deploy/
  status/logs/destroy. Dev: `CATALOG_DIR=../fixtures npx tsx src/index.ts`.
- `render/` — `@vibe-apps/render`: schema da spec + renderApp + políticas de CI.
  Fonte única — MCP e CI importam daqui.
- `gke-apps/` — esqueleto do repo de apps: `templates/` (bases kustomize),
  `apps/<nome>/` (spec + gerados), `ci/` (check de drift+política+risco),
  `platform/` (admission, gateway), `.github/workflows/`.
- `fixtures/` — espelho local do gke-apps para dev sem GitHub/GCP.
- `infra/` — Terraform da infra que não vive no GitOps (portal Cloud Run
  privado + LB/IAP + Armor + monitoring). Deploy via Atlantis
  (`atlantis.yaml` na raiz), state no GCS. Ver `infra/README.md`.

## Verificação

- Portal: `npm run typecheck && npm run build` em `portal/`.
- MCP: `npm run typecheck` em `mcp/` (rodar `npm run build` em `render/` antes).
- Catálogo: `kubectl kustomize gke-apps/apps/demo-api`.
- CI: `cd gke-apps/ci && CHECK_APP=demo-api npx tsx check.ts`.
