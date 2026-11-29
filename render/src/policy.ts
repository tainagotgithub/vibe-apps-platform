import YAML from "yaml";

// Guardrail layer 2: rules over the RENDERED manifests. Runs in CI before
// merge; the same rules become ValidatingAdmissionPolicy in the cluster.
// Returns violations — empty array means the app is clean.
export interface Violation {
  rule: string;
  object: string;
  message: string;
}

const registry = () => process.env.REGISTRY ?? "us-central1-docker.pkg.dev/vibe-apps/registry";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Doc = any;

const containers = (doc: Doc): Doc[] => [
  ...(doc.spec?.template?.spec?.containers ?? []),
  ...(doc.spec?.template?.spec?.initContainers ?? []),
];

const id = (d: Doc) => `${d.kind}/${d.metadata?.namespace ?? ""}/${d.metadata?.name}`;

export function checkManifests(renderedYaml: string): Violation[] {
  const docs = YAML.parseAllDocuments(renderedYaml).map((d) => d.toJSON());
  const violations: Violation[] = [];
  const push = (rule: string, doc: Doc, message: string) =>
    violations.push({ rule, object: id(doc), message });

  for (const doc of docs) {
    if (!doc || !doc.kind) continue;

    // --- proibido ---------------------------------------------------------
    if (doc.kind === "Service" && ["NodePort", "LoadBalancer"].includes(doc.spec?.type)) {
      push("no-external-svc", doc, `Service tipo ${doc.spec.type} — apps só saem pelo Gateway compartilhado`);
    }
    if (doc.kind === "ClusterRoleBinding" || doc.kind === "ClusterRole") {
      push("no-cluster-rbac", doc, "RBAC de cluster é proibido — nada escapa do namespace");
    }
    if (doc.kind === "Ingress") {
      push("no-ingress", doc, "Ingress é proibido — use o HTTPRoute no Gateway compartilhado");
    }

    for (const c of containers(doc)) {
      if (c.securityContext?.privileged) push("no-privileged", doc, `container ${c.name} privileged`);
      if (c.securityContext?.allowPrivilegeEscalation !== false) {
        push("no-priv-escalation", doc, `container ${c.name} sem allowPrivilegeEscalation: false`);
      }
      if (!String(c.image ?? "").startsWith(`${registry()}/`) || !String(c.image).includes("@sha256:")) {
        push("registry-digest", doc, `imagem ${c.image} — só digest do nosso registry`);
      }
    }

    const podSpec = doc.spec?.template?.spec;
    if (podSpec) {
      for (const v of podSpec.volumes ?? []) {
        if (v.hostPath) push("no-hostpath", doc, `volume ${v.name} usa hostPath`);
      }
      if (podSpec.hostNetwork || podSpec.hostPID || podSpec.hostIPC) {
        push("no-host-ns", doc, "hostNetwork/hostPID/hostIPC proibidos");
      }
    }

    // --- obrigatório --------------------------------------------------------
    if (doc.kind === "Namespace") {
      const enforce = doc.metadata?.labels?.["pod-security.kubernetes.io/enforce"];
      if (enforce !== "restricted") {
        push("psa-restricted", doc, `namespace sem PSA restricted (enforce=${enforce ?? "ausente"})`);
      }
    }
    if (doc.kind === "Deployment" && !podSpec?.securityContext?.runAsNonRoot) {
      push("nonroot", doc, "pod sem runAsNonRoot");
    }
  }

  // Toda app precisa de pelo menos uma NetworkPolicy no namespace.
  const hasNetPol = docs.some((d) => d?.kind === "NetworkPolicy");
  if (!hasNetPol) {
    violations.push({ rule: "netpol-required", object: "(app)", message: "nenhuma NetworkPolicy renderizada" });
  }

  return violations;
}

// Risk classification from the spec — same logic the merge queue consults.
export function classifyRisk(
  spec: { database?: string; size?: string; egress?: string[] },
  changedPaths: string[]
): "automatico" | "plataforma" | "negado" {
  if (spec.database === "dedicated") return "plataforma";
  if (spec.size && !["small", "medium"].includes(spec.size)) return "plataforma";
  if ((spec.egress ?? []).length > 0) return "plataforma";
  // Mudança fora dos arquivos conhecidos da app? Humano olha.
  const known = /^apps\/[^/]+\/(spec\.yaml|kustomization\.yaml|namespace\.yaml|catalog-info\.yaml)$/;
  if (changedPaths.some((p) => !known.test(p))) return "plataforma";
  return "automatico";
}
