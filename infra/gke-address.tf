# Static global IP for the shared Gateway — Cloudflare points
# *.apps.example.dev here. Referenced by the annotation
# networking.gke.io/load-balancer-ip-addresses in platform/gateway.
resource "google_compute_global_address" "vibe_apps" {
  name = "vibe-apps-ipv4"
}
