# Production vars — committed on purpose (Atlantis uses -var-file).
# NEVER put secrets here: secrets live in Secret Manager.
project_id   = "my-gcp-project"
region       = "us-west1"
gke_location = "us-west1"

# Image pinned by tag/digest — bumped by the portal build CI.
portal_image  = "us-west1-docker.pkg.dev/my-gcp-project/vibe-apps/portal:v0.1.0"
portal_admins = ["admin@example.com"]

# Filled in after the 1st apply (see README — IAP_AUDIENCE cycle).
portal_iap_audience = ""

iap_members = ["group:engineering@example.com"]
