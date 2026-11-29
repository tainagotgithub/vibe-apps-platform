# IP global estático do Gateway compartilhado — a Cloudflare aponta
# *.apps.example.dev para cá. Referenciado pela annotation
# networking.gke.io/load-balancer-ip-addresses em platform/gateway.
resource "google_compute_global_address" "vibe_apps" {
  name = "vibe-apps-ipv4"
}
