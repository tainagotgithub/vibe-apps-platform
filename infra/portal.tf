# SA do portal — privilégio mínimo: lê logs, lê o cluster, lê o secret.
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

# RBAC no cluster (fora do Terraform): ClusterRole view com bind à SA do
# portal, escopada nos namespaces app-* — aplicada via platform/ no GitOps.

resource "google_cloud_run_v2_service" "portal" {
  name                = "vibe-apps-portal"
  location            = var.region
  deletion_protection = true
  # Sem acesso direto pela URL run.app — só pelo LB com IAP.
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
      # IAP_AUDIENCE é /projects/<num>/global/backendServices/<id do backend>:
      # depende do backend service, que depende do service → ciclo no TF.
      # Pós-apply: gcloud run services update vibe-apps-portal \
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

# Pull da imagem: garante acesso ao Artifact Registry mesmo se a imagem
# morar em outro projeto ou repo com permissões restritas.
resource "google_project_iam_member" "portal_artifact_registry" {
  project = var.project_id
  role    = "roles/artifactregistry.reader"
  member  = "serviceAccount:${google_service_account.portal.email}"
}

# --- LB + IAP na frente do Cloud Run ----------------------------------------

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

  # Sem isso não há registro de requests no LB/IAP — auditoria do portal.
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

# Redirect HTTP → HTTPS na porta 80 — sem isso a porta fica morta.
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

# Quem passa pelo IAP: o grupo de engenharia (ou quem var iap_members definir).
resource "google_iap_web_backend_service_iam_binding" "portal" {
  project             = var.project_id
  web_backend_service = google_compute_backend_service.portal.name
  role                = "roles/iap.httpsResourceAccessor"
  members             = var.iap_members
}

# Cloud Run aceita invocação apenas do IAP/LB.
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
