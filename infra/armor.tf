# Cloud Armor on the portal backend — IAP is authentication, not a WAF.
# Global rate limit + Google's preconfigured OWASP rules.

resource "google_compute_security_policy" "portal" {
  name = "portal-armor"

  # Rate limit: 100 req/min per IP — an internal portal needs no more.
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
    description = "Global rate limit per IP"
  }

  # Preconfigured WAF rules (OWASP top 10) at the default level.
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
