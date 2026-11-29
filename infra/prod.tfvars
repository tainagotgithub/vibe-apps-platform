# Vars de produção — commitado de propósito (o Atlantis usa -var-file).
# NUNCA colocar segredos aqui: secrets ficam no Secret Manager.
project_id   = "my-gcp-project"
region       = "us-west1"
gke_location = "us-west1"

# Imagem pinnada por tag/digest — bumped pelo CI de build do portal.
portal_image  = "us-west1-docker.pkg.dev/my-gcp-project/vibe-apps/portal:v0.1.0"
portal_admins = ["admin@example.com"]

# Preenchido após o 1º apply (ver README — ciclo do IAP_AUDIENCE).
portal_iap_audience = ""

iap_members = ["group:engineering@example.com"]
