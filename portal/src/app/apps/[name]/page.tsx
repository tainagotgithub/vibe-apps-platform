import Link from "next/link";
import { notFound } from "next/navigation";
import { getApp, canView } from "@/lib/catalog";
import { currentUser } from "@/lib/iap";
import { isAdmin } from "@/lib/admins";
import { getPods } from "@/lib/status";
import LogViewer from "./log-viewer";

export const dynamic = "force-dynamic";

export default async function AppPage({
  params,
}: {
  params: Promise<{ name: string }>;
}) {
  const { name } = await params;
  const user = await currentUser();
  const app = await getApp(name);
  if (!app) notFound();
  if (!canView(app.spec, user) && !isAdmin(user)) notFound();

  const { spec } = app;
  let pods: Awaited<ReturnType<typeof getPods>> = [];
  let podsError: string | null = null;
  try {
    pods = await getPods(spec.namespace);
  } catch (e) {
    podsError = e instanceof Error ? e.message : String(e);
  }

  return (
    <>
      <header>
        <div>
          <div className="eyebrow">
            <Link href="/">← apps</Link>
          </div>
          <h1>{spec.name}</h1>
        </div>
        <span className="who">{user}</span>
      </header>

      <div className="grid">
        <div className="card kv">
          <div><b>Owner:</b> {spec.owner}</div>
          {spec.collaborators.length > 0 && (
            <div><b>Colaboradores:</b> {spec.collaborators.join(", ")}</div>
          )}
          {spec.template && <div><b>Template:</b> {spec.template}</div>}
          {spec.riskClass && <div><b>Classe de risco:</b> {spec.riskClass}</div>}
          {spec.ttl && <div><b>TTL:</b> {spec.ttl}</div>}
          <div><b>Namespace:</b> {spec.namespace}</div>
        </div>
        <div className="card kv">
          <div><b>URL:</b> <a href={spec.url}>{spec.url}</a></div>
          <div>
            <b>Spec:</b>{" "}
            <a href={`https://github.com/${process.env.GKE_APPS_REPO}/tree/main/${app.specPath}`}>
              {app.specPath}
            </a>
          </div>
          {spec.database && <div><b>Banco:</b> {spec.database}</div>}
        </div>
      </div>

      <h2 style={{ fontSize: 18, margin: "0 0 10px" }}>Pods</h2>
      <div className="card" style={{ marginBottom: 24, padding: 0, overflow: "hidden" }}>
        {podsError ? (
          <div style={{ padding: 16, color: "var(--muted)" }}>{podsError}</div>
        ) : pods.length === 0 ? (
          <div style={{ padding: 16, color: "var(--muted)" }}>Nenhum pod.</div>
        ) : (
          <table>
            <thead>
              <tr><th>Pod</th><th>Fase</th><th>Ready</th><th>Restarts</th></tr>
            </thead>
            <tbody>
              {pods.map((p) => (
                <tr key={p.name}>
                  <td>{p.name}</td>
                  <td style={{ color: p.phase === "Running" ? "var(--green)" : "var(--yellow)" }}>{p.phase}</td>
                  <td>{p.ready}</td>
                  <td>{p.restarts}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <h2 style={{ fontSize: 18, margin: "0 0 10px" }}>Logs</h2>
      <LogViewer appName={spec.name} />
    </>
  );
}
