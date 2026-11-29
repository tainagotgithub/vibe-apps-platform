variable "project_id" {
  type = string
}

variable "region" {
  type    = string
  default = "us-central1"
}

variable "gke_location" {
  type    = string
  default = "us-central1"
}

variable "gke_cluster" {
  type    = string
  default = "vibe-apps"
}

variable "gke_apps_repo" {
  type    = string
  default = "OWNER/gke-apps"
}

variable "portal_image" {
  description = "Portal image (Artifact Registry)"
  type        = string
}

variable "portal_admins" {
  description = "Platform team emails — can see all apps and logs"
  type        = list(string)
}

variable "portal_iap_audience" {
  description = "IAP JWT audience — empty on the 1st apply, then = output portal_iap_audience"
  type        = string
  default     = ""
}

variable "iap_members" {
  description = "Who can pass through IAP to the portal (e.g. group:engineering@example.com)"
  type        = list(string)
  default     = ["group:engineering@example.com"]
}

variable "portal_domain" {
  description = "Public domain of the portal — used in the managed cert and the output"
  type        = string
  default     = "portal.apps.example.dev"
}

variable "iap_support_email" {
  description = "Email shown on the IAP consent screen (must belong to the group/project)"
  type        = string
  default     = "admin@example.com"
}

variable "notification_channels" {
  description = "Monitoring notification channel IDs for alerts (uptime, etc.)"
  type        = list(string)
  default     = []
}

variable "portal_min_instances" {
  description = "Warm portal instances — 1 avoids Next.js cold starts"
  type        = number
  default     = 1
}
