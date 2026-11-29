# OAuth do IAP — um brand por projeto.
# ATENÇÃO: google_iap_brand está deprecated no provider (fim da IAP OAuth
# Admin API). O caminho correto hoje é criar o brand fora do TF:
#   gcloud iap oauth-brands create --application_title="Vibe Apps" \
#     --support_email=admin@example.com
# e importar:
#   terraform import google_iap_brand.portal projects/<num>/brands/<num>
# Mantido aqui como data-like pra referência do client abaixo.
resource "google_iap_brand" "portal" {
  support_email     = var.iap_support_email
  application_title = "Vibe Apps"
}

resource "google_iap_client" "portal" {
  display_name = "vibe-apps-portal"
  brand        = google_iap_brand.portal.name
}

# O client OAuth também vai pro Secret Manager: o GCPBackendPolicy das apps
# referencia `iap-oauth-secret` no namespace de cada app (replicado pelo sync;
# com ESO isso vira automático — v2).
output "iap_client_id" {
  value = google_iap_client.portal.client_id
}
