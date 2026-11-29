# Segredos no Secret Manager — valores entram por fora do Terraform
# (gcloud secrets versions add ...), nunca em tfvars commitado.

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
  secret_id = "iap-oauth-secret" # mesmo nome referenciado pelo GCPBackendPolicy
  labels = {
    component = "apps"
  }
  replication {
    auto {}
  }
}

# O portal lê o token do GitHub em runtime.
resource "google_secret_manager_secret_iam_member" "portal_github" {
  secret_id = google_secret_manager_secret.github_token.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.portal.email}"
}
