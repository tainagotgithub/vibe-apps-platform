# Portal SA — least privilege: reads logs, reads the cluster, reads the secret.
resource "google_service_account" "portal" {
  account_id   = "vibe-apps-portal"
  display_name = "Vibe Apps Portal"
}

resource "google_project_iam_member" "portal_logs" {
  project = var.project_id
  role    = "roles/logging.viewer"
  member  = "serviceAccount:${google_service_account.portal.email}"
}

resource "google_project_iam_member" "portal_gke" {
  project = var.project_id
  role    = "roles/container.viewer"
  member  = "serviceAccount:${google_service_account.portal.email}"
}

# RBAC in the cluster (outside Terraform): ClusterRole view bound to the portal
# SA, scoped to the app-* namespaces — applied via platform/ in GitOps.

resource "google_cloud_run_v2_service" "portal" {
  name                = "vibe-apps-portal"
  location            = var.region
  deletion_protection = true
  # No direct access via the run.app URL — only through the LB with IAP.
  ingress = "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER"

  labels = {
    component = "portal"
    tier      = "frontend"
  }

  template {
    service_account = google_service_account.portal.email
    scaling {
      min_instance_count = var.portal_min_instances
    }
    containers {
      image = var.portal_image
      env {
        name  = "GCP_PROJECT"
        value = var.project_id
      }
      env {
        name  = "GKE_CLUSTER"
        value = var.gke_cluster
      }
      env {
        name  = "GKE_LOCATION"
        value = var.gke_location
      }
      env {
        name  = "GKE_APPS_REPO"
        value = var.gke_apps_repo
      }
      env {
        name  = "PORTAL_ADMINS"
        value = join(",", var.portal_admins)
      }
      # IAP_AUDIENCE is /projects/<num>/global/backendServices/<backend id>:
      # it depends on the backend service, which depends on the service → cycle in TF.
      # Post-apply: gcloud run services update vibe-apps-portal \
      #   --update-env-vars IAP_AUDIENCE=$(terraform output -raw portal_iap_audience)
      env {
        name  = "IAP_AUDIENCE"
        value = var.portal_iap_audience
      }
      env {
        name = "GITHUB_TOKEN"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.github_token.secret_id
            version = "latest"
          }
        }
      }
    }
  }
}

data "google_project" "current" {}

# Image pull: ensures Artifact Registry access even if the image
# lives in another project or a repo with restricted permissions.
resource "google_project_iam_member" "portal_artifact_registry" {
  project = var.project_id
  role    = "roles/artifactregistry.reader"
  member  = "serviceAccount:${google_service_account.portal.email}"
}

# --- LB + IAP in front of Cloud Run ----------------------------------------

resource "google_compute_region_network_endpoint_group" "portal" {
  name                  = "portal-neg"
  region                = var.region
  network_endpoint_type = "SERVERLESS"
  cloud_run {
    service = google_cloud_run_v2_service.portal.name
  }
}

resource "google_compute_backend_service" "portal" {
  name            = "portal-backend"
  protocol        = "HTTP"
  timeout_sec     = 30
  security_policy = google_compute_security_policy.portal.id
  iap {
    enabled              = true
    oauth2_client_id     = google_iap_client.portal.client_id
    oauth2_client_secret = google_iap_client.portal.secret
  }
  backend {
    group = google_compute_region_network_endpoint_group.portal.id
  }

  # Without this there is no request logging on the LB/IAP — portal audit trail.
  log_config {
    enable      = true
    sample_rate = 1.0
  }
}

resource "google_compute_url_map" "portal" {
  name            = "portal-urlmap"
  default_service = google_compute_backend_service.portal.id
}

resource "google_compute_global_address" "portal" {
  name = "portal-ipv4"
}

resource "google_compute_managed_ssl_certificate" "portal" {
  name = "portal-cert"
  managed {
    domains = [var.portal_domain]
  }
}

resource "google_compute_target_https_proxy" "portal" {
  name             = "portal-https"
  url_map          = google_compute_url_map.portal.id
  ssl_certificates = [google_compute_managed_ssl_certificate.portal.id]
}

resource "google_compute_global_forwarding_rule" "portal" {
  name       = "portal-https-rule"
  target     = google_compute_target_https_proxy.portal.id
  ip_address = google_compute_global_address.portal.address
  port_range = "443"
}

# HTTP → HTTPS redirect on port 80 — without it the port is dead.
resource "google_compute_url_map" "portal_redirect" {
  name = "portal-redirect"
  default_url_redirect {
    https_redirect         = true
    redirect_response_code = "MOVED_PERMANENTLY_DEFAULT"
    strip_query            = false
  }
}

resource "google_compute_target_http_proxy" "portal" {
  name    = "portal-http"
  url_map = google_compute_url_map.portal_redirect.id
}

resource "google_compute_global_forwarding_rule" "portal_http" {
  name       = "portal-http-rule"
  target     = google_compute_target_http_proxy.portal.id
  ip_address = google_compute_global_address.portal.address
  port_range = "80"
}

# Who passes through IAP: the engineering group (or whoever var iap_members defines).
resource "google_iap_web_backend_service_iam_binding" "portal" {
  project             = var.project_id
  web_backend_service = google_compute_backend_service.portal.name
  role                = "roles/iap.httpsResourceAccessor"
  members             = var.iap_members
}

# Cloud Run only accepts invocation from IAP/LB.
resource "google_cloud_run_v2_service_iam_binding" "portal" {
  name     = google_cloud_run_v2_service.portal.name
  location = var.region
  role     = "roles/run.invoker"
  members  = ["serviceAccount:service-${data.google_project.current.number}@gcp-sa-iap.iam.gserviceaccount.com"]
}

output "portal_ip" {
  value = google_compute_global_address.portal.address
}

output "portal_url" {
  value = "https://${var.portal_domain}"
}

output "portal_iap_audience" {
  value = "/projects/${data.google_project.current.number}/global/backendServices/${google_compute_backend_service.portal.generated_id}"
}
