import { KubeConfig, CoreV1Api } from "@kubernetes/client-node";
import { GoogleAuth } from "google-auth-library";
import { Logging } from "@google-cloud/logging";

// Read-only access to the cluster and to Cloud Logging. Same code path
// the portal uses — the MCP's identity is its own service account, never
// the user's, and these helpers can only read.
const auth = new GoogleAuth({
  scopes: ["https://www.googleapis.com/auth/cloud-platform"],
});

async function kubeClient(): Promise<CoreV1Api> {
  const cluster = process.env.GKE_CLUSTER!;
  const location = process.env.GKE_LOCATION!;
  const project = process.env.GCP_PROJECT!;

  const token = await auth.getAccessToken();
  const res = await fetch(
    `https://container.googleapis.com/v1/projects/${project}/locations/${location}/clusters/${cluster}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!res.ok) throw new Error(`GKE cluster lookup: ${res.status}`);
  const info = await res.json();

  const kc = new KubeConfig();
  kc.loadFromOptions({
    clusters: [
      {
        name: cluster,
        server: `https://${info.endpoint}`,
        caData: info.masterAuth.clusterCaCertificate,
      },
    ],
    users: [{ name: "mcp", token: token! }],
    contexts: [{ name: "ctx", cluster, user: "mcp" }],
    currentContext: "ctx",
  });
  return kc.makeApiClient(CoreV1Api);
}

export async function podStatus(namespace: string) {
  const api = await kubeClient();
  const res = await api.listNamespacedPod({ namespace });
  return res.items.map((p) => ({
    name: p.metadata?.name ?? "",
    phase: p.status?.phase ?? "Unknown",
    ready: `${(p.status?.containerStatuses ?? []).filter((c) => c.ready).length}/${(p.status?.containerStatuses ?? []).length}`,
    restarts: (p.status?.containerStatuses ?? []).reduce((n, c) => n + (c.restartCount ?? 0), 0),
  }));
}

const logging = new Logging({ projectId: process.env.GCP_PROJECT });

export async function appLogs(namespace: string, minutes: number, pageSize = 100) {
  const since = new Date(Date.now() - minutes * 60_000).toISOString();
  const filter = [
    'resource.type="k8s_container"',
    `resource.labels.namespace_name="${namespace}"`,
    `timestamp>="${since}"`,
  ].join(" AND ");

  const [entries] = await logging.getEntries({
    filter,
    orderBy: "timestamp desc",
    pageSize,
  });
  return entries.map((e) => ({
    ts: e.metadata.timestamp as string,
    severity: e.metadata.severity as string,
    message: typeof e.data === "string" ? e.data : JSON.stringify(e.data),
  }));
}
