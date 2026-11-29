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
  description = "Imagem do portal (Artifact Registry)"
  type        = string
}

variable "portal_admins" {
  description = "Emails Platform team — veem todas as apps e logs"
  type        = list(string)
}

variable "portal_iap_audience" {
  description = "Audience do JWT do IAP — vazio no 1º apply, depois = output portal_iap_audience"
  type        = string
  default     = ""
}

variable "iap_members" {
  description = "Quem pode passar pelo IAP no portal (ex.: group:engineering@example.com)"
  type        = list(string)
  default     = ["group:engineering@example.com"]
}

variable "portal_domain" {
  description = "Domínio público do portal — vai no cert managed e no output"
  type        = string
  default     = "portal.apps.example.dev"
}

variable "iap_support_email" {
  description = "Email exibido na tela de consentimento do IAP (precisa ser do grupo/projeto)"
  type        = string
  default     = "admin@example.com"
}

variable "notification_channels" {
  description = "IDs de notification channels do Monitoring pros alertas (uptime, etc.)"
  type        = list(string)
  default     = []
}

variable "portal_min_instances" {
  description = "Instâncias quentes do portal — 1 evita cold start do Next.js"
  type        = number
  default     = 1
}
