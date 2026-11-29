# IAP OAuth — one brand per project.
# WARNING: google_iap_brand is deprecated in the provider (end of the IAP OAuth
# Admin API). The correct approach today is to create the brand outside TF:
#   gcloud iap oauth-brands create --application_title="Vibe Apps" \
#     --support_email=admin@example.com
# and import it:
#   terraform import google_iap_brand.portal projects/<num>/brands/<num>
# Kept here as data-like, as a reference for the client below.
resource "google_iap_brand" "portal" {
  support_email     = var.iap_support_email
  application_title = "Vibe Apps"
}

resource "google_iap_client" "portal" {
  display_name = "vibe-apps-portal"
  brand        = google_iap_brand.portal.name
}

# The OAuth client also goes into Secret Manager: the apps' GCPBackendPolicy
# references `iap-oauth-secret` in each app's namespace (replicated by the sync;
# with ESO this becomes automatic — v2).
output "iap_client_id" {
  value = google_iap_client.portal.client_id
}
