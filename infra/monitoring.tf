# Public uptime check for the portal + alert for the Platform team.
# Goes through the LB with IAP: a 302 to the login screen already proves LB/IAP/Run are up.

resource "google_monitoring_uptime_check_config" "portal" {
  display_name = "vibe-apps-portal"
  timeout      = "10s"
  period       = "60s"

  http_check {
    path         = "/"
    port         = 443
    use_ssl      = true
    validate_ssl = true
    accepted_response_status_codes {
      status_class = "STATUS_CLASS_2XX"
    }
    accepted_response_status_codes {
      status_class = "STATUS_CLASS_3XX" # IAP redirect = healthy
    }
  }

  monitored_resource {
    type = "uptime_url"
    labels = {
      project_id = var.project_id
      host       = var.portal_domain
    }
  }
}

resource "google_monitoring_alert_policy" "portal_down" {
  display_name = "Portal down (uptime check)"
  combiner     = "OR"

  user_labels = {
    component = "portal"
  }

  conditions {
    display_name = "Uptime check failing"
    condition_threshold {
      filter          = "resource.type=\"uptime_url\" AND metric.type=\"monitoring.googleapis.com/uptime_check/check_passed\" AND metric.label.check_id=\"${google_monitoring_uptime_check_config.portal.uptime_check_id}\""
      duration        = "120s"
      comparison      = "COMPARISON_LT"
      threshold_value = 1
      aggregations {
        alignment_period     = "60s"
        per_series_aligner   = "ALIGN_NEXT_OLDER"
        cross_series_reducer = "REDUCE_COUNT_TRUE"
        group_by_fields      = ["resource.label.project_id"]
      }
    }
  }

  notification_channels = var.notification_channels
}
