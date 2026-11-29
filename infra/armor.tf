# Cloud Armor no backend do portal — IAP é autenticação, não WAF.
# Rate limit global + regras OWASP pré-configuradas do Google.

resource "google_compute_security_policy" "portal" {
  name = "portal-armor"

  # Rate limit: 100 req/min por IP — portal interno não precisa de mais.
  rule {
    action   = "throttle"
    priority = 100
    match {
      versioned_expr = "SRC_IPS_V1"
      config {
        src_ip_ranges = ["*"]
      }
    }
    rate_limit_options {
      conform_action = "allow"
      exceed_action  = "deny(429)"
      rate_limit_threshold {
        count        = 100
        interval_sec = 60
      }
    }
    description = "Rate limit global por IP"
  }

  # Regras WAF pré-configuradas (OWASP top 10) em nível padrão.
  rule {
    action   = "deny(403)"
    priority = 200
    match {
      expr {
        expression = "evaluatePreconfiguredWaf('sqli-v33-stable') || evaluatePreconfiguredWaf('xss-v33-stable') || evaluatePreconfiguredWaf('lfi-v33-stable') || evaluatePreconfiguredWaf('rce-v33-stable')"
      }
    }
    description = "OWASP: SQLi, XSS, LFI, RCE"
  }

  rule {
    action   = "allow"
    priority = 2147483647
    match {
      versioned_expr = "SRC_IPS_V1"
      config {
        src_ip_ranges = ["*"]
      }
    }
    description = "default allow"
  }
}
