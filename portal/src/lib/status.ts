import { KubeConfig, CoreV1Api } from "@kubernetes/client-node";
import { GoogleAuth } from "google-auth-library";

// Read-only status, same source the MCP `status` tool uses: pods in the
// app's namespace. Credentials = the portal's own identity (Workload
// Identity on Cloud Run -> service account with container.viewer).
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
    users: [{ name: "portal", token: token! }],
    contexts: [{ name: "ctx", cluster, user: "portal" }],
    currentContext: "ctx",
  });
  return kc.makeApiClient(CoreV1Api);
}

export interface PodStatus {
  name: string;
  phase: string;
  ready: string;
  restarts: number;
}

export async function getPods(namespace: string): Promise<PodStatus[]> {
  const api = await kubeClient();
  const res = await api.listNamespacedPod({ namespace });
  return res.items.map((p) => {
    const containers = p.status?.containerStatuses ?? [];
    return {
      name: p.metadata?.name ?? "",
      phase: p.status?.phase ?? "Unknown",
      ready: `${containers.filter((c) => c.ready).length}/${containers.length}`,
      restarts: containers.reduce((n, c) => n + (c.restartCount ?? 0), 0),
    };
  });
}
