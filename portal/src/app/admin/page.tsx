import Link from "next/link";
import { notFound } from "next/navigation";
import { listApps } from "@/lib/catalog";
import { currentUser } from "@/lib/iap";
import { isAdmin } from "@/lib/admins";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const user = await currentUser();
  if (!isAdmin(user)) notFound();

  const apps = await listApps();
  apps.sort((a, b) => a.spec.owner.localeCompare(b.spec.owner));

  return (
    <>
      <header>
        <div>
          <div className="eyebrow"><Link href="/">← apps</Link> · admin</div>
          <h1>Todas as apps</h1>
        </div>
        <span className="who">{user}</span>
      </header>

      <div className="card" style={{ padding: 0, overflow: "hidden" }}>
        {apps.length === 0 ? (
          <div style={{ padding: 16, color: "var(--muted)" }}>Nenhuma app no catálogo.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>App</th><th>Owner</th><th>Template</th>
                <th>DB</th><th>TTL</th><th>Risco</th><th>Namespace</th>
              </tr>
            </thead>
            <tbody>
              {apps.map(({ spec }) => (
                <tr key={spec.name}>
                  <td><Link href={`/apps/${spec.name}`}>{spec.name}</Link></td>
                  <td style={{ color: "var(--muted)" }}>{spec.owner}</td>
                  <td>{spec.template ?? "—"}</td>
                  <td>{spec.database ?? "—"}</td>
                  <td>{spec.ttl ?? "—"}</td>
                  <td>{spec.riskClass ?? "—"}</td>
                  <td style={{ color: "var(--muted)" }}>{spec.namespace}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p style={{ color: "var(--muted)", fontSize: 12, marginTop: 12 }}>
        {apps.length} app{apps.length !== 1 ? "s" : ""} no catálogo.
        Admins são definidos pela env <code>PORTAL_ADMINS</code>.
      </p>
    </>
  );
}
