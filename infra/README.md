# Infra — Terraform

Infra do vibe-apps que **não** vive no GitOps: o portal (Cloud Run privado
atrás de HTTPS LB + IAP), a identidade OAuth do IAP, secrets no Secret
Manager e o IP estático do Gateway do GKE.

## Fluxo e arquitetura

![Fluxo e arquitetura do vibe-apps: acesso ao portal, deploy das apps via GitOps e infra como código](docs/architecture.svg)

O diagrama mostra três fluxos: o acesso ao portal (HTTPS LB, Cloud Armor e
IAP até o Cloud Run), o deploy das apps (MCP, Git, CI e Config Sync até o
GKE) e a infra como código deste diretório (Atlantis e Terraform). Em
verde, os controles de segurança automáticos. Há também uma versão em
PNG: [`docs/architecture.png`](docs/architecture.png).

## O que é criado

| Recurso | Arquivo | Descrição |
|---|---|---|
| Cloud Run `vibe-apps-portal` | `portal.tf` | Privado — `INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER`, sem acesso direto pela URL `run.app` |
| Serverless NEG | `portal.tf` | Conecta o backend service ao Cloud Run |
| Backend service + URL map + HTTPS proxy + forwarding rule | `portal.tf` | LB externo HTTPS com IAP habilitado |
| IP global + cert managed + redirect 80→443 | `portal.tf` | `var.portal_domain` (default `portal.apps.example.dev`) |
| `google_iap_brand` + `google_iap_client` | `iap.tf` | Identidade OAuth do IAP (um brand por projeto) |
| Cloud Armor `portal-armor` | `armor.tf` | WAF OWASP + rate limit 100 req/min por IP |
| Uptime check + alerta | `monitoring.tf` | Healthcheck público via `var.portal_domain` |
| Secrets `portal-github-token`, `iap-oauth-secret` | `secrets.tf` | Criados vazios; valores entram fora do TF |
| SA `vibe-apps-portal` | `portal.tf` | `logging.viewer` + `container.viewer` + `artifactregistry.reader` |
| IP global `vibe-apps-ipv4` | `gke-address.tf` | Gateway compartilhado do GKE (`*.apps.example.dev`) |

## Fluxo de acesso

```
dev → portal.apps.example.dev → LB (cert managed + redirect 80→443)
    → Cloud Armor (WAF + rate limit) → IAP (login Google)
    → backend service → NEG serverless → Cloud Run (privado)
```

O Cloud Run só aceita invocação da service account do IAP
(`service-<num>@gcp-sa-iap...`). Quem passa pelo IAP é definido em
`iap_members` (`roles/iap.httpsResourceAccessor`). O backend service
loga 100% dos requests (`log_config`) pra auditoria.

Recursos carregam `default_labels` do provider (`app=vibe-apps`,
`managed-by=terraform`, `env=prod`) + labels por recurso
(`component`, `tier`) pra billing e rastreio.

## Pré-requisitos

```bash
gcloud auth login && gcloud auth application-default login
gcloud config set project my-gcp-project

gcloud services enable \
  run.googleapis.com compute.googleapis.com iap.googleapis.com \
  secretmanager.googleapis.com artifactregistry.googleapis.com
```

## Deploy

O fluxo real é via **Atlantis** (mesmo padrão dos repos IaC como
`iac-pagerduty-data-eng`): PR abre → `atlantis plan` automático →
`atlantis apply` após aprovação, sempre aplicando o planfile que foi
revisado no PR. Config na raiz em `atlantis.yaml` (workflow
`infra-prod`: `fmt -check` → `plan -var-file=prod.tfvars -out` →
`apply $PLANFILE`).

O state vive no GCS (`my-gcp-project-tfstate`,
`backend "gcs"` em `versions.tf`).

### Variáveis

- **`prod.tfvars`** — commitado de propósito: é o que o Atlantis usa
  (`-var-file`). Só config, **nunca segredos** — estes ficam no Secret
  Manager e entram por `gcloud secrets versions add`.
- **`terraform.tfvars`** — gitignored, só pra dev local. Crie a partir
  do `prod.tfvars` se precisar sobrescrever algo.
- **Imagem** — `portal_image` deve ser tag semver ou digest
  (`@sha256:...`), bumped pelo CI de build do portal. `:latest` é
  mutável e quebra a reprodutibilidade de deploy/rollback.

Local, pra dev/teste:

```bash
cd infra
terraform init
terraform plan -var-file=prod.tfvars
terraform apply -var-file=prod.tfvars
```

O CI (`.github/workflows/infra-ci.yml`) roda `fmt -check`, `validate`
e `tfsec` em todo PR que toca `infra/`.

### IAP brand (criado fora do TF)

`google_iap_brand` está deprecated no provider — o brand é criado via
gcloud/console e importado:

```bash
gcloud iap oauth-brands create \
  --application_title="Vibe Apps" --support_email=admin@example.com
terraform import google_iap_brand.portal projects/<num>/brands/<num>
```

## Pós-apply (obrigatório)

1. **Popular os secrets** — o TF só cria os envelopes:

   ```bash
   echo -n "<token>" | gcloud secrets versions add portal-github-token --data-file=-
   echo -n "<client_secret>" | gcloud secrets versions add iap-oauth-secret --data-file=-
   ```

   O `iap-oauth-secret` (client ID + secret do `google_iap_client.portal`)
   é referenciado pelo `GCPBackendPolicy` das apps no GKE.

2. **IAP_AUDIENCE** — dependência circular no TF (o audience é o ID do
   backend service, que depende do Cloud Run). Após o apply:

   ```bash
   gcloud run services update vibe-apps-portal --region us-west1 \
     --update-env-vars IAP_AUDIENCE=$(terraform output -raw portal_iap_audience)
   ```

   Depois pode-se preencher `portal_iap_audience` no tfvars pra fixar.

3. **DNS** — apontar `portal_domain` (default `portal.apps.example.dev`)
   para o IP do output:

   ```bash
   terraform output portal_ip
   ```

   Registro A na Cloudflare. O cert managed só provisiona **depois** do
   DNS correto (~15–60 min; até lá o LB responde com erro SSL).

## Outputs

| Output | Uso |
|---|---|
| `portal_ip` | IP do registro DNS `portal.apps.example.dev` |
| `portal_url` | URL final do portal |
| `portal_iap_audience` | Audience do JWT do IAP (validação no portal) |
| `iap_client_id` | Vai pro secret `iap-oauth-secret` usado pelas apps |

## RBAC no cluster

O `container.viewer` da SA do portal é só IAM de projeto. O RBAC fino
no cluster (ClusterRole `view` em namespaces `app-*`) é aplicado via
`platform/` no repo `gke-apps` — fora do Terraform.
