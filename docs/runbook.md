# Runbook — vibe-apps infra

Steps to bring up the platform infrastructure, in order.

## 0. Prerequisites

```bash
gcloud auth login
gcloud config set project <PROJECT_ID>
```

Required permission: Editor on the project (or the minimum set: `compute.admin`,
`run.admin`, `secretmanager.admin`, `iap.admin`, `iam.serviceAccountAdmin`,
`serviceusage.admin`).

## 1. Enable APIs

```bash
gcloud services enable \
  compute.googleapis.com container.googleapis.com run.googleapis.com \
  secretmanager.googleapis.com iap.googleapis.com logging.googleapis.com \
  artifactregistry.googleapis.com config.googleapis.com
```

## 2. Terraform SA + state

```bash
gcloud iam service-accounts create tf-vibe-apps
# roles as per the set above
gsutil mb gs://<PROJECT_ID>-tfstate
```

Configure `backend "gcs"` in `infra/versions.tf` with the bucket.

## 3. Portal image

```bash
gcloud artifacts repositories create vibe-apps \
  --repository-format=docker --location=us-central1

cd portal
docker build -t us-central1-docker.pkg.dev/<PROJECT_ID>/vibe-apps/portal:0.1.0 .
docker push us-central1-docker.pkg.dev/<PROJECT_ID>/vibe-apps/portal:0.1.0
```

## 4. First apply (without portal_iap_audience)

```bash
cd infra
terraform init
terraform apply \
  -var="portal_image=us-central1-docker.pkg.dev/<PROJECT_ID>/vibe-apps/portal:0.1.0" \
  -var="portal_admins=[\"dev@example.com\"]"
```

Creates: IP `vibe-apps-ipv4`, portal SA, secrets (empty), IAP brand/client,
Cloud Run and the portal's LB+IAP.

## 5. Populate the secrets

```bash
echo -n "<github-pat-contents-read-on-OWNER/gke-apps>" \
  | gcloud secrets versions add portal-github-token --data-file=-

# IAP client secret: terraform output iap_client_id + IAP console
echo -n "<iap-oauth-client-secret>" \
  | gcloud secrets versions add iap-oauth-secret --data-file=-
```

## 6. Second apply (with the audience)

```bash
terraform apply \
  -var="portal_image=us-central1-docker.pkg.dev/<PROJECT_ID>/vibe-apps/portal:0.1.0" \
  -var="portal_admins=[\"dev@example.com\"]" \
  -var="portal_iap_audience=$(terraform output -raw portal_iap_audience)"
```

## 7. DNS on Cloudflare

- `*.apps.example.dev` → IP of `vibe-apps-ipv4` (same as the Gateway)
- `portal.apps.example.dev` → `terraform output portal_ip`
- WAF: rule restricted to the VPN (same model as the current Heroku flow)

## 8. Cluster — platform via GitOps

Contents of `gke-apps/platform/` go into the repo (RootSync). Equivalent manual
apply for the first boot:

```bash
kubectl apply -k platform/gateway
kubectl apply -k platform/admission
kubectl apply -f platform/rbac/portal.yaml   # replace PROJECT_ID first
```

Replicate `iap-oauth-secret` into each `app-*` namespace until ESO (v2):

```bash
kubectl create secret generic iap-oauth-secret \
  --from-literal=client_id=<id> --from-literal=client_secret=<secret> \
  -n app-<name>
```

## 9. OWNER/gke-apps repository

- Push: `templates/`, `platform/`, `ci/`, `.github/workflows/`, `apps/` (empty)
- Config Sync: RootSync → repo (one-time setup, see below)
- Branch protection: `validate` check required
- CODEOWNERS: sensitive spec fields → Platform/Security team

### Config Sync: connecting the cluster to the repo

This is done once. After it, every new app is just a new directory under
`apps/` in the same repo: no repo per app and no per-deploy setup.

1. Create a **read-only** credential for the repo (token, deploy key or a
   service account with Workload Identity) and store it as a Secret in
   `config-management-system`:

   ```bash
   kubectl create secret generic git-creds -n config-management-system \
     --from-literal=username=<user> --from-literal=token=<read-only-token>
   ```

2. Create the `RootSync` pointing at the repo, branch and directory:

   ```yaml
   apiVersion: configsync.gke.io/v1beta1
   kind: RootSync
   metadata:
     name: root-sync
     namespace: config-management-system
   spec:
     sourceFormat: unstructured
     git:
       repo: https://github.com/OWNER/gke-apps
       branch: main
       dir: apps
       auth: token
       secretRef:
         name: git-creds
   ```

3. Check the sync status:

   ```bash
   kubectl get rootsync root-sync -n config-management-system
   ```

Notes:

- The cluster pulls from Git, so Git needs no access to the cluster. Manual
  changes with `kubectl` are reverted to match the repo (drift correction).
- By default a `RootSync` has broad permissions. The design uses restricted
  permissions so a commit cannot add a `ClusterRole` or a privileged workload.
- The credential is a secret that lives in the cluster. Keep its scope minimal.
- Merge to running app takes seconds to a few minutes. Invalid manifests show
  up as sync errors in the `RootSync` status.

## 10. Smoke test

1. MCP → `deploy` of a test app → commit to `gke-apps`
2. CI `validate` green → merge (automatic for the default class)
3. Config Sync brings up the namespace
4. `https://<app>.apps.example.dev` responds behind IAP
5. Portal `https://portal.apps.example.dev` shows the app, pods and logs
