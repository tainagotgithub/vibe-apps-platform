// Platform team/platform team: sees every app, every log. For now a plain env
// list; if this grows, move it to a platform.yaml in the gke-apps repo.
export function isAdmin(email: string): boolean {
  const admins = (process.env.PORTAL_ADMINS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return admins.includes(email.toLowerCase());
}
