terraform {
  required_version = ">= 1.6"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }
  # Remote state in GCS — the bucket exists outside TF (created once by hand
  # or by the bootstrap project), with versioning + uniform bucket access.
  # Atlantis passes -backend-config or uses the repo default (e.g. iac-pagerduty-data-eng).
  backend "gcs" {
    bucket = "my-gcp-project-tfstate"
    prefix = "vibe-apps/infra"
  }
}

provider "google" {
  project = var.project_id
  region  = var.region

  default_labels = {
    app        = "vibe-apps"
    managed-by = "terraform"
    env        = "prod"
  }
}
