import { z } from "zod";

// Guardrail layer 1: the spec is typed BEFORE anything reaches Git.
// Closed fields only — the agent fills, it doesn't write manifests.
// This schema is the single source: MCP validates with it, CI re-renders
// with it, and the portal reads the same shape.
export const SPEC_NAME = /^[a-z][a-z0-9-]{1,28}[a-z0-9]$/;

// env vars that may never come through a spec — credentials live in
// Secret Manager references, not here.
const ENV_DENYLIST = /(SECRET|PASSWORD|PASSWD|TOKEN|PRIVATE_?KEY|CREDENTIAL|API_?KEY)/i;

const registry = () => process.env.REGISTRY ?? "us-central1-docker.pkg.dev/vibe-apps/registry";

export const specSchema = z.object({
  template: z.enum(["web-app", "worker"]),
  owner: z.string().email(),
  collaborators: z.array(z.string().email()).default([]),
  image: z
    .string()
    .refine(
      (v) => v.startsWith(`${registry()}/`) && v.includes("@sha256:"),
      `image must be a digest from our registry (${registry()}/...@sha256:...)`
    ),
  size: z.enum(["small", "medium"]).default("small"),
  database: z.enum(["shared", "dedicated"]).optional(),
  ttl: z
    .string()
    .regex(/^\d+d$/, "ttl in the format '30d'")
    .default("30d"),
  env: z
    .record(z.string())
    .refine(
      (e) => !Object.keys(e).some((k) => ENV_DENYLIST.test(k)),
      "environment variables with credential-like names are rejected — use secrets via Secret Manager"
    )
    .default({}),
  url: z.string().url().optional(),
  // Egress to an internal network or API — outside the default path, treated as an exception.
  egress: z.array(z.string()).default([]),
});

export type AppSpec = z.infer<typeof specSchema>;

// Same classification the CI computes — returned to the agent so it
// already knows whether the merge will be automatic or need approval.
export function riskClass(spec: AppSpec, isNew: boolean): string {
  if (spec.database === "dedicated") return "plataforma";
  return "automatico";
}
