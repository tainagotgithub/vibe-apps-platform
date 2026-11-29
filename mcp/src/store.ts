import YAML from "yaml";
import { promises as fs } from "fs";
import path from "path";

// Specs and templates live in the gke-apps repo (or a local dir in dev).
// Writes go through the same path either way — in prod this is where a
// GitHub commit/PR would be created instead of a plain file write.
const repo = process.env.GKE_APPS_REPO ?? "";
const token = process.env.GITHUB_TOKEN;
const catalogDir = process.env.CATALOG_DIR;

async function ghText(relPath: string): Promise<string | null> {
  const res = await fetch(`https://api.github.com/repos/${repo}/contents/${relPath}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github.raw",
    },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub ${relPath}: ${res.status}`);
  return res.text();
}

export async function readFile(relPath: string): Promise<string | null> {
  if (catalogDir) {
    try {
      return await fs.readFile(path.join(catalogDir, relPath), "utf8");
    } catch {
      return null;
    }
  }
  return ghText(relPath);
}

export async function writeFile(relPath: string, content: string): Promise<void> {
  if (catalogDir) {
    const p = path.join(catalogDir, relPath);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, content);
    return;
  }
  // TODO(prod): o author do commit deve ser o usuário (via OAuth token
  // propagado), não a identidade do MCP.
  const meta = await fetch(`https://api.github.com/repos/${repo}/contents/${relPath}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
  });
  const sha = meta.ok ? (await meta.json()).sha : undefined;
  const res = await fetch(`https://api.github.com/repos/${repo}/contents/${relPath}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: `spec: ${relPath}`,
      content: Buffer.from(content).toString("base64"),
      ...(sha ? { sha } : {}),
    }),
  });
  if (!res.ok) throw new Error(`GitHub PUT ${relPath}: ${res.status}`);
}

export async function deleteDir(relPath: string): Promise<void> {
  if (catalogDir) {
    await fs.rm(path.join(catalogDir, relPath), { recursive: true, force: true });
    return;
  }
  // Contents API deleta arquivo a arquivo — cada DELETE vira um commit
  // na trilha de auditoria.
  const res = await fetch(`https://api.github.com/repos/${repo}/contents/${relPath}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
  });
  if (res.status === 404) return;
  if (!res.ok) throw new Error(`GitHub ls ${relPath}: ${res.status}`);
  for (const item of (await res.json()) as { path: string; sha: string; type: string }[]) {
    if (item.type !== "file") continue;
    const del = await fetch(`https://api.github.com/repos/${repo}/contents/${item.path}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: `destroy: ${item.path}`, sha: item.sha }),
    });
    if (!del.ok) throw new Error(`GitHub DELETE ${item.path}: ${del.status}`);
  }
}

export async function listDir(relPath: string): Promise<string[]> {
  if (catalogDir) {
    const entries = await fs.readdir(path.join(catalogDir, relPath), { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => e.name);
  }
  const res = await fetch(`https://api.github.com/repos/${repo}/contents/${relPath}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
  });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`GitHub ${relPath}: ${res.status}`);
  const items = (await res.json()) as { name: string; type: string }[];
  return items.filter((i) => i.type === "dir").map((i) => i.name);
}
