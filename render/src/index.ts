import YAML from "yaml";
import type { AppSpec } from "./spec.js";

export { specSchema, SPEC_NAME, riskClass } from "./spec.js";
export { checkManifests, classifyRisk } from "./policy.js";
export type { Violation } from "./policy.js";
export type { AppSpec } from "./spec.js";

export interface RenderedApp {
  "kustomization.yaml": string;
  "namespace.yaml": string;
  "catalog-info.yaml": string;
}

const ns = (name: string) => `app-${name}`;

const SIZES = {
  small: { cpu: "100m", memory: "128Mi", limCpu: "1", limMemory: "512Mi" },
  medium: { cpu: "250m", memory: "256Mi", limCpu: "2", limMemory: "1Gi" },
} as const;

// spec -> the two generated files the pipeline commits next to spec.yaml.
// Everything else comes from the versioned template under templates/.
// The CI re-runs this same function and compares: drift = rejected PR.
export function renderApp(name: string, spec: AppSpec): RenderedApp {
  const size = SIZES[spec.size];

  const namespaceYaml = [
    {
      apiVersion: "v1",
      kind: "Namespace",
      metadata: {
        name: ns(name),
        labels: {
          "app.kubernetes.io/part-of": "vibe-apps",
          "vibe-apps.dev/route-access": "allowed",
          "pod-security.kubernetes.io/enforce": "restricted",
          "pod-security.kubernetes.io/audit": "restricted",
          "pod-security.kubernetes.io/warn": "restricted",
        },
        annotations: {
          "vibe-apps/owner": spec.owner,
        },
      },
    },
    {
      apiVersion: "v1",
      kind: "ResourceQuota",
      metadata: { name: "app-quota", namespace: ns(name) },
      spec: {
        hard: {
          "requests.cpu": "2",
          "requests.memory": "4Gi",
          "limits.cpu": "4",
          "limits.memory": "8Gi",
          pods: "10",
          services: "5",
        },
      },
    },
    {
      apiVersion: "v1",
      kind: "LimitRange",
      metadata: { name: "app-defaults", namespace: ns(name) },
      spec: {
        limits: [
          {
            type: "Container",
            defaultRequest: { cpu: size.cpu, memory: size.memory },
            default: { cpu: size.limCpu, memory: size.limMemory },
          },
        ],
      },
    },
    {
      apiVersion: "networking.k8s.io/v1",
      kind: "NetworkPolicy",
      metadata: { name: "default-deny", namespace: ns(name) },
      spec: { podSelector: {}, policyTypes: ["Ingress", "Egress"] },
    },
    {
      apiVersion: "networking.k8s.io/v1",
      kind: "NetworkPolicy",
      metadata: { name: "allow-essentials", namespace: ns(name) },
      spec: {
        podSelector: {},
        policyTypes: ["Ingress", "Egress"],
        ingress: [
          {
            from: [
              {
                namespaceSelector: {
                  matchLabels: { "kubernetes.io/metadata.name": "gateway-system" },
                },
              },
            ],
          },
        ],
        egress: [
          {
            to: [
              {
                namespaceSelector: {
                  matchLabels: { "kubernetes.io/metadata.name": "kube-system" },
                },
              },
            ],
            ports: [
              { port: 53, protocol: "UDP" },
              { port: 53, protocol: "TCP" },
            ],
          },
        ],
      },
    },
  ]
    .map((d) => YAML.stringify(d))
    .join("---\n");

  const patches: { target: { kind: string; name: string }; patch: string }[] = [];

  if (spec.template === "web-app") {
    const hostname = spec.url ? new URL(spec.url).hostname : `${name}.apps.example.dev`;
    patches.push({
      target: { kind: "HTTPRoute", name: "app" },
      patch: `- op: replace\n  path: /spec/hostnames/0\n  value: ${hostname}`,
    });
  }

  if (spec.size !== "small") {
    patches.push({
      target: { kind: "Deployment", name: "app" },
      patch: [
        `- op: replace\n  path: /spec/template/spec/containers/0/resources/requests/cpu\n  value: ${size.cpu}`,
        `- op: replace\n  path: /spec/template/spec/containers/0/resources/requests/memory\n  value: ${size.memory}`,
        `- op: replace\n  path: /spec/template/spec/containers/0/resources/limits/cpu\n  value: ${size.limCpu}`,
        `- op: replace\n  path: /spec/template/spec/containers/0/resources/limits/memory\n  value: ${size.limMemory}`,
      ].join("\n"),
    });
  }

  const kustomization = {
    apiVersion: "kustomize.config.k8s.io/v1beta1",
    kind: "Kustomization",
    namespace: ns(name),
    resources: ["namespace.yaml", `../../templates/${spec.template}`],
    labels: [
      {
        pairs: {
          "app.kubernetes.io/name": name,
          "app.kubernetes.io/part-of": "vibe-apps",
        },
        includeSelectors: true,
        includeTemplates: true,
      },
    ],
    images: [{ name: "app-image", newName: spec.image }],
    ...(Object.keys(spec.env).length > 0
      ? {
          configMapGenerator: [
            {
              name: "app-env",
              literals: Object.entries(spec.env).map(([k, v]) => `${k}=${v}`),
            },
          ],
        }
      : {}),
    ...(patches.length > 0 ? { patches } : {}),
  };

  const catalogInfo = {
    apiVersion: "backstage.io/v1alpha1",
    kind: "Component",
    metadata: {
      name,
      annotations: {
        "vibe-apps/namespace": ns(name),
        "vibe-apps/spec-path": `apps/${name}/spec.yaml`,
      },
    },
    spec: {
      type: spec.template === "web-app" ? "service" : "worker",
      lifecycle: "experimental",
      owner: spec.owner,
    },
  };

  return {
    "kustomization.yaml": YAML.stringify(kustomization),
    "namespace.yaml": namespaceYaml,
    "catalog-info.yaml": YAML.stringify(catalogInfo),
  };
}
