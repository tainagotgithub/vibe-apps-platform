# Runbook — infra vibe-apps

Passos para subir a infraestrutura da plataforma, na ordem.

## 0. Pré-requisitos

```bash
gcloud auth login
gcloud config set project <PROJECT_ID>
```

Permissão necessária: Editor no projeto (ou conjunto mínimo: `compute.admin`,
`run.admin`, `secretmanager.admin`, `iap.admin`, `iam.serviceAccountAdmin`,
`serviceusage.admin`).

## 1. Ativar APIs

```bash
gcloud services enable \
  compute.googleapis.com container.googleapis.com run.googleapis.com \
  secretmanager.googleapis.com iap.googleapis.com logging.googleapis.com \
  artifactregistry.googleapis.com config.googleapis.com
```

## 2. SA do Terraform + state

```bash
gcloud iam service-accounts create tf-vibe-apps
# roles conforme o conjunto acima
gsutil mb gs://<PROJECT_ID>-tfstate
```

Configurar `backend "gcs"` em `infra/versions.tf` com o bucket.

## 3. Imagem do portal

```bash
gcloud artifacts repositories create vibe-apps \
  --repository-format=docker --location=us-central1

cd portal
docker build -t us-central1-docker.pkg.dev/<PROJECT_ID>/vibe-apps/portal:0.1.0 .
docker push us-central1-docker.pkg.dev/<PROJECT_ID>/vibe-apps/portal:0.1.0
```

## 4. Primeiro apply (sem portal_iap_audience)

```bash
cd infra
terraform init
terraform apply \
  -var="portal_image=us-central1-docker.pkg.dev/<PROJECT_ID>/vibe-apps/portal:0.1.0" \
  -var="portal_admins=[\"dev@example.com\"]"
```

Cria: IP `vibe-apps-ipv4`, SA do portal, secrets (vazios), IAP brand/client,
Cloud Run e o LB+IAP do portal.

## 5. Popular os secrets

```bash
echo -n "<github-pat-contents-read-em-OWNER/gke-apps>" \
  | gcloud secrets versions add portal-github-token --data-file=-

# Client secret do IAP: terraform output iap_client_id + console do IAP
echo -n "<iap-oauth-client-secret>" \
  | gcloud secrets versions add iap-oauth-secret --data-file=-
```

## 6. Segundo apply (com a audience)

```bash
terraform apply \
  -var="portal_image=us-central1-docker.pkg.dev/<PROJECT_ID>/vibe-apps/portal:0.1.0" \
  -var="portal_admins=[\"dev@example.com\"]" \
  -var="portal_iap_audience=$(terraform output -raw portal_iap_audience)"
```

## 7. DNS na Cloudflare

- `*.apps.example.dev` → IP de `vibe-apps-ipv4` (mesmo do Gateway)
- `portal.apps.example.dev` → `terraform output portal_ip`
- WAF: regra restrita à VPN (mesmo modelo do fluxo Heroku atual)

## 8. Cluster — platform via GitOps

Conteúdo de `gke-apps/platform/` vai para o repo (RootSync). Aplicação manual
equivalente para o primeiro boot:

```bash
kubectl apply -k platform/gateway
kubectl apply -k platform/admission
kubectl apply -f platform/rbac/portal.yaml   # trocar PROJECT_ID antes
```

Replicar `iap-oauth-secret` para cada namespace `app-*` até o ESO (v2):

```bash
kubectl create secret generic iap-oauth-secret \
  --from-literal=client_id=<id> --from-literal=client_secret=<secret> \
  -n app-<nome>
```

## 9. Repositório OWNER/gke-apps

- Subir: `templates/`, `platform/`, `ci/`, `.github/workflows/`, `apps/` (vazio)
- Config Sync: RootSync → repo
- Branch protection: check `validate` obrigatório
- CODEOWNERS: campos sensíveis da spec → Platform/Security team

## 10. Fumaça

1. MCP → `deploy` de app de teste → commit no `gke-apps`
2. CI `validate` verde → merge (automático na classe padrão)
3. Config Sync sobe o namespace
4. `https://<app>.apps.example.dev` responde atrás do IAP
5. Portal `https://portal.apps.example.dev` mostra a app, pods e logs
