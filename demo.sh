#!/usr/bin/env bash
# Demo do fluxo vibe-apps — simula o papel do Devin chamando o MCP.
# Pré-requisito: rodando localmente
#   portal: cd portal && npm run dev        (porta 3001)
#   mcp:    cd mcp && CATALOG_DIR=../fixtures PORTAL_ADMINS=<seu-email> npx tsx src/index.ts  (porta 8085)
set -euo pipefail

MCP=${MCP_URL:-http://localhost:8085/mcp}
PORTAL=${PORTAL_URL:-http://localhost:3001}
APPDIR="$(cd "$(dirname "$0")" && pwd)/fixtures/apps"
APP="demo-live"

say()  { printf "\n\033[1;36m== %s\033[0m\n" "$*"; }
note() { printf "\033[0;90m   %s\033[0m\n" "$*"; }
rpc()  { curl -s -X POST "$MCP" -H 'Content-Type: application/json' \
         -H 'Accept: application/json, text/event-stream' -d "$1" | grep '^data:' | sed 's/^data: //'; }
pause() { read -r -p $'\n   [enter] ' || true; }

clear
say "VIBE APPS — do pedido à app rodando"
note "A pessoa pede ao Devin: 'sobe uma API de teste chamada $APP'"
note "O Devin conversa com o servidor MCP. Por trás: spec validada → commit no gke-apps → CI → Config Sync."
pause

say "1. list_templates — o agente descobre as bases disponíveis"
rpc '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_templates","arguments":{}}}' | head -c 800
pause

say "2. deploy — a spec com campos fechados (o agente preenche, não escreve)"
cat <<EOF
   spec = { template: web-app, owner: dev@example.com,
            image: <registry>/demo-live@sha256:demo01, env: { LOG_LEVEL: info } }
EOF
rpc "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/call\",\"params\":{\"name\":\"deploy\",\"arguments\":{\"name\":\"$APP\",\"spec\":{\"template\":\"web-app\",\"owner\":\"dev@example.com\",\"image\":\"us-central1-docker.pkg.dev/vibe-apps/registry/demo-live@sha256:demo01\",\"env\":{\"LOG_LEVEL\":\"info\"}}}}}"
note ""
note "→ risk_class: automatico = nenhum humano precisa aprovar."
pause

say "3. O que o commit carregou (spec + manifests gerados pelo template)"
ls -1 "$APPDIR/$APP/"
echo "--- spec.yaml (o que o agente escreveu) ---"; cat "$APPDIR/$APP/spec.yaml"
echo "--- kustomization.yaml (gerado do template) ---"; head -20 "$APPDIR/$APP/kustomization.yaml"
pause

say "4. Guardrail: tentar enviar credencial pela spec é rejeitado na hora"
rpc "{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/call\",\"params\":{\"name\":\"deploy\",\"arguments\":{\"name\":\"hack-app\",\"spec\":{\"template\":\"web-app\",\"owner\":\"dev@example.com\",\"image\":\"us-central1-docker.pkg.dev/vibe-apps/registry/x@sha256:a\",\"env\":{\"DB_PASSWORD\":\"segredo\"}}}}}"
pause

say "5. CI — o mesmo render valida drift, build e política"
(cd "$(dirname "$0")/gke-apps/ci" 2>/dev/null && CHECK_APP=demo-api npx tsx check.ts) || \
  note "(CI roda no repo gke-apps — aqui mostramos o check no exemplo demo-api)"
pause

say "6. Portal — onde a pessoa OLHA a app (read-only)"
note "Lista, status, pods e logs — só owner/colaborador/admin."
note "Abra: $PORTAL/apps/$APP"
note "Da app nova: $PORTAL/apps/$APP   ·   Visão admin: $PORTAL/admin"
pause

say "7. destroy — só owner, colaborador ou Platform team"
rpc "{\"jsonrpc\":\"2.0\",\"id\":4,\"method\":\"tools/call\",\"params\":{\"name\":\"destroy\",\"arguments\":{\"name\":\"$APP\",\"requested_by\":\"someone@example.com\"}}}"
note "↑ negado: não é owner. Agora o owner:"
rpc "{\"jsonrpc\":\"2.0\",\"id\":5,\"method\":\"tools/call\",\"params\":{\"name\":\"destroy\",\"arguments\":{\"name\":\"$APP\",\"requested_by\":\"dev@example.com\"}}}"
note "↑ diretório removido — no cluster real o Config Sync faria a limpeza."

say "FIM — deploy e destroy ficam auditados no Git; nenhum humano tocou em YAML."
