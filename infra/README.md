# Infra — Terraform

vibe-apps infrastructure that does **not** live in GitOps: the portal (private
Cloud Run behind an HTTPS LB + IAP), the IAP OAuth identity, secrets in Secret
Manager, and the static IP of the GKE Gateway.

## Flow and architecture

![vibe-apps flow and architecture: portal access, app deploys via GitOps, and infrastructure as code](docs/architecture.svg)

The diagram shows three flows: portal access (HTTPS LB, Cloud Armor and
IAP through to Cloud Run), app deploys (MCP, Git, CI and Config Sync through
to GKE), and the infrastructure as code in this directory (Atlantis and
Terraform). Automated security controls are shown in green. A PNG version
is also available: [`docs/architecture.png`](docs/architecture.png).

## What gets created

| Resource | File | Description |
|---|---|---|
| Cloud Run `vibe-apps-portal` | `portal.tf` | Private — `INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER`, no direct access via the `run.app` URL |
| Serverless NEG | `portal.tf` | Connects the backend service to Cloud Run |
| Backend service + URL map + HTTPS proxy + forwarding rule | `portal.tf` | External HTTPS LB with IAP enabled |
| IP global + cert managed + redirect 80→443 | `portal.tf` | `var.portal_domain` (default `portal.apps.example.dev`) |
| `google_iap_brand` + `google_iap_client` | `iap.tf` | IAP OAuth identity (one brand per project) |
| Cloud Armor `portal-armor` | `armor.tf` | OWASP WAF + rate limit of 100 req/min per IP |
| Uptime check + alert | `monitoring.tf` | Public health check via `var.portal_domain` |
| Secrets `portal-github-token`, `iap-oauth-secret` | `secrets.tf` | Created empty; values are added outside TF |
| SA `vibe-apps-portal` | `portal.tf` | `logging.viewer` + `container.viewer` + `artifactregistry.reader` |
| IP global `vibe-apps-ipv4` | `gke-address.tf` | Shared GKE Gateway (`*.apps.example.dev`) |

## Access flow

```
dev → portal.apps.example.dev → LB (cert managed + redirect 80→443)
    → Cloud Armor (WAF + rate limit) → IAP (Google login)
    → backend service → serverless NEG → Cloud Run (private)
```

Cloud Run only accepts invocation from the IAP service account
(`service-<num>@gcp-sa-iap...`). Who passes through IAP is defined in
`iap_members` (`roles/iap.httpsResourceAccessor`). The backend service
logs 100% of requests (`log_config`) for auditing.

## How apps reach the cluster (Config Sync)

This Terraform does not deploy the apps. They reach the GKE cluster through
GitOps: the MCP commits an app's spec to the `gke-apps` repo, CI validates it,
and **Config Sync** applies it. Config Sync runs inside the cluster and is
connected to the repo once, through a `RootSync` object (repo URL, branch,
directory and a read-only credential). After that, a new app is just a new
directory in the same repo, and the cluster pulls the changes on its own.
Manual changes made with `kubectl` are reverted to match Git.

The `RootSync` setup is documented in `docs/runbook.md`, section 9. The only
piece this Terraform provides for that path is the global IP `vibe-apps-ipv4`
used by the shared Gateway.

Resources carry the provider's `default_labels` (`app=vibe-apps`,
`managed-by=terraform`, `env=prod`) + per-resource labels
(`component`, `tier`) for billing and tracking.

## Prerequisites

```bash
gcloud auth login && gcloud auth application-default login
gcloud config set project my-gcp-project

gcloud services enable \
  run.googleapis.com compute.googleapis.com iap.googleapis.com \
  secretmanager.googleapis.com artifactregistry.googleapis.com
```

## Deploy

The real flow goes through **Atlantis** (same pattern as IaC repos like
`iac-pagerduty-data-eng`): PR opens → automatic `atlantis plan` →
`atlantis apply` after approval, always applying the planfile that was
reviewed in the PR. Config is at the root in `atlantis.yaml` (workflow
`infra-prod`: `fmt -check` → `plan -var-file=prod.tfvars -out` →
`apply $PLANFILE`).

State lives in GCS (`my-gcp-project-tfstate`,
`backend "gcs"` in `versions.tf`).

### Variables

- **`prod.tfvars`** — committed on purpose: it is what Atlantis uses
  (`-var-file`). Config only, **never secrets** — those live in Secret
  Manager and are added via `gcloud secrets versions add`.
- **`terraform.tfvars`** — gitignored, for local dev only. Create it from
  `prod.tfvars` if you need to override something.
- **Image** — `portal_image` must be a semver tag or digest
  (`@sha256:...`), bumped by the portal build CI. `:latest` is
  mutable and breaks deploy/rollback reproducibility.

Locally, for dev/testing:

```bash
cd infra
terraform init
terraform plan -var-file=prod.tfvars
terraform apply -var-file=prod.tfvars
```

CI (`.github/workflows/infra-ci.yml`) runs `fmt -check`, `validate`
and `tfsec` on every PR that touches `infra/`.

### IAP brand (created outside TF)

`google_iap_brand` is deprecated in the provider — the brand is created via
gcloud/console and imported:

```bash
gcloud iap oauth-brands create \
  --application_title="Vibe Apps" --support_email=admin@example.com
terraform import google_iap_brand.portal projects/<num>/brands/<num>
```

## Post-apply (required)

1. **Populate the secrets** — TF only creates the envelopes:

   ```bash
   echo -n "<token>" | gcloud secrets versions add portal-github-token --data-file=-
   echo -n "<client_secret>" | gcloud secrets versions add iap-oauth-secret --data-file=-
   ```

   The `iap-oauth-secret` (client ID + secret of `google_iap_client.portal`)
   is referenced by the apps' `GCPBackendPolicy` in GKE.

2. **IAP_AUDIENCE** — circular dependency in TF (the audience is the ID of the
   backend service, which depends on Cloud Run). After the apply:

   ```bash
   gcloud run services update vibe-apps-portal --region us-west1 \
     --update-env-vars IAP_AUDIENCE=$(terraform output -raw portal_iap_audience)
   ```

   You can then set `portal_iap_audience` in the tfvars to pin it.

3. **DNS** — point `portal_domain` (default `portal.apps.example.dev`)
   to the IP from the output:

   ```bash
   terraform output portal_ip
   ```

   A record in Cloudflare. The managed cert only provisions **after** the
   DNS is correct (~15–60 min; until then the LB responds with an SSL error).

## Outputs

| Output | Usage |
|---|---|
| `portal_ip` | IP for the `portal.apps.example.dev` DNS record |
| `portal_url` | Final portal URL |
| `portal_iap_audience` | IAP JWT audience (validated in the portal) |
| `iap_client_id` | Goes into the `iap-oauth-secret` secret used by the apps |

## RBAC in the cluster

The portal SA's `container.viewer` is project-level IAM only. Fine-grained
RBAC in the cluster (ClusterRole `view` in `app-*` namespaces) is applied via
`platform/` in the `gke-apps` repo — outside Terraform.
