terraform {
  required_version = ">= 1.6"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }
  # State remoto no GCS — o bucket existe fora do TF (criado uma vez à mão
  # ou pelo projeto de bootstrap), com versionamento + uniform bucket access.
  # Atlantis passa -backend-config ou usa o padrão do repo (ex.: iac-pagerduty-data-eng).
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
