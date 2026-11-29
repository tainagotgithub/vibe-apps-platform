# Secrets in Secret Manager — values are added outside Terraform
# (gcloud secrets versions add ...), never in a committed tfvars.

resource "google_secret_manager_secret" "github_token" {
  secret_id = "portal-github-token"
  labels = {
    component = "portal"
  }
  replication {
    auto {}
  }
}

resource "google_secret_manager_secret" "iap_oauth" {
  secret_id = "iap-oauth-secret" # same name referenced by the GCPBackendPolicy
  labels = {
    component = "apps"
  }
  replication {
    auto {}
  }
}

# The portal reads the GitHub token at runtime.
resource "google_secret_manager_secret_iam_member" "portal_github" {
  secret_id = google_secret_manager_secret.github_token.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.portal.email}"
}
