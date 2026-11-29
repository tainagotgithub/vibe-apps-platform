import { Logging } from "@google-cloud/logging";

// The dev never writes a query. The backend builds a fixed filter per app —
// namespace-scoped, container logs only — and the user picks the time window.
const logging = new Logging({ projectId: process.env.GCP_PROJECT });

export interface LogLine {
  ts: string;
  severity: string;
  pod: string;
  message: string;
}

export async function getLogs(
  namespace: string,
  minutes: number,
  pageSize = 100
): Promise<LogLine[]> {
  const since = new Date(Date.now() - minutes * 60_000).toISOString();
  const filter = [
    'resource.type="k8s_container"',
    `resource.labels.namespace_name="${namespace}"`,
    `resource.labels.project_id="${process.env.GCP_PROJECT}"`,
    `timestamp>="${since}"`,
  ].join(" AND ");

  const [entries] = await logging.getEntries({
    filter,
    orderBy: "timestamp desc",
    pageSize,
    resourceNames: [`projects/${process.env.GCP_PROJECT}`],
  });

  return entries.map((e) => ({
    ts: (e.metadata.timestamp as string) ?? "",
    severity: (e.metadata.severity as string) ?? "DEFAULT",
    pod:
      (e.metadata.labels as Record<string, string>)?.["k8s-pod/pod_name"] ??
      (e.metadata.resource as { labels?: Record<string, string> })?.labels?.pod_name ??
      "",
    message:
      typeof e.data === "string"
        ? e.data
        : ((e.data as { message?: string })?.message ?? JSON.stringify(e.data)),
  }));
}
