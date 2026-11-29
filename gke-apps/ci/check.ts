import { execSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { specSchema, renderApp, checkManifests, classifyRisk } from "@vibe-apps/render";

// Camada 2 dos guardrails, rodando no CI do repo gke-apps:
//   1. spec.yaml válida contra o schema
//   2. arquivos gerados batem com o que a spec produziria (drift = alguém editou à mão)
//   3. kustomize build funciona
//   4. política sobre o manifest renderizado
//   5. classe de risco decide o caminho do merge
//
// Uso: CHECK_APP=demo-api tsx check.ts        (uma app)
//      tsx check.ts                            (apps alteradas no PR via git diff)

const root = path.resolve(import.meta.dirname, "..");
const RENDERED_FILES = ["kustomization.yaml", "namespace.yaml", "catalog-info.yaml"] as const;

function changedApps(): { name: string; paths: string[] }[] {
  if (process.env.CHECK_APP) {
    const name = process.env.CHECK_APP;
    return [{ name, paths: RENDERED_FILES.map((f) => `apps/${name}/${f}`).concat(`apps/${name}/spec.yaml`) }];
  }
  const base = process.env.PR_BASE ?? "origin/main";
  const diff = execSync(`git diff --name-only ${base}...HEAD`, { cwd: root }).toString();
  const paths = diff.split("\n").filter((p) => p.startsWith("apps/"));
  const names = [...new Set(paths.map((p) => p.split("/")[1]))];
  return names.map((name) => ({ name, paths: paths.filter((p) => p.startsWith(`apps/${name}/`)) }));
}

let failed = false;
const verdicts: { app: string; risk: string; ok: boolean }[] = [];

for (const { name, paths } of changedApps()) {
  const dir = path.join(root, "apps", name);
  const errors: string[] = [];

  // 1. spec válida
  const specPath = path.join(dir, "spec.yaml");
  if (!existsSync(specPath)) {
    console.log(`::error::apps/${name}: spec.yaml ausente`);
    failed = true;
    continue;
  }
  const parsed = specSchema.safeParse(YAML.parse(readFileSync(specPath, "utf8")));
  if (!parsed.success) {
    console.log(`::error::apps/${name}/spec.yaml: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
    failed = true;
    continue;
  }
  const spec = parsed.data;

  // 2. drift: arquivos gerados batem com o render?
  const rendered = renderApp(name, spec);
  for (const f of RENDERED_FILES) {
    const onDisk = path.join(dir, f);
    if (!existsSync(onDisk)) {
      errors.push(`${f} ausente — deveria ter sido gerado pelo deploy`);
    } else if (readFileSync(onDisk, "utf8").trim() !== rendered[f].trim()) {
      errors.push(`${f} diverge do render da spec — edite a spec, não o manifest`);
    }
  }

  // 3+4. kustomize build + política
  try {
    const built = execSync(`kubectl kustomize ${dir}`, { cwd: root }).toString();
    for (const v of checkManifests(built)) {
      errors.push(`[${v.rule}] ${v.object}: ${v.message}`);
    }
  } catch (e) {
    errors.push(`kustomize build falhou: ${e instanceof Error ? e.message : e}`);
  }

  // 5. risco
  const risk = classifyRisk(spec, paths);
  const ok = errors.length === 0;
  if (!ok) failed = true;
  verdicts.push({ app: name, risk, ok });

  for (const e of errors) console.log(`::error::apps/${name}: ${e}`);
}

console.log("\n=== veredito ===");
for (const v of verdicts) {
  console.log(`${v.ok ? "✓" : "✗"} ${v.app} → ${v.risk}${v.ok ? "" : " (BLOQUEADO)"}`);
}
process.exit(failed ? 1 : 0);
