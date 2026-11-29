import Link from "next/link";
import { listApps, canView } from "@/lib/catalog";
import { currentUser } from "@/lib/iap";
import { isAdmin } from "@/lib/admins";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await currentUser();
  const admin = isAdmin(user);
  const apps = (await listApps()).filter((a) => admin || canView(a.spec, user));

  return (
    <>
      <header>
        <div>
          <div className="eyebrow">Vibe Apps · GKE</div>
          <h1>Seus apps</h1>
        </div>
        <span className="who">
          {admin && <Link href="/admin" style={{ marginRight: 12 }}>admin</Link>}
          {user}
        </span>
      </header>
      {apps.length === 0 ? (
        <div className="card">Nenhuma app onde você é owner ou colaborador.</div>
      ) : (
        <div className="apps">
          {apps.map(({ spec }) => (
            <Link key={spec.name} href={`/apps/${spec.name}`} className="card app">
              <div className="nm">{spec.name}</div>
              <div className="meta">
                {spec.template && <span className="badge">{spec.template}</span>}
                {spec.database && <span className="badge">db: {spec.database}</span>}
                {spec.ttl && <span className="badge">ttl: {spec.ttl}</span>}
              </div>
              <div className="meta">owner: {spec.owner}</div>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
