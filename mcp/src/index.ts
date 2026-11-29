import express from "express";
import YAML from "yaml";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { specSchema, SPEC_NAME, riskClass, renderApp, type AppSpec } from "./spec.js";
import { readFile, writeFile, deleteDir, listDir } from "./store.js";
import { podStatus, appLogs } from "./gcloud.js";

const namespace = (name: string) => `app-${name}`;

// Platform team pode destruir qualquer app (kill switch humano). Mesma env do portal.
const isAdmin = (email: string) =>
  (process.env.PORTAL_ADMINS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .includes(email.toLowerCase());

function text(data: unknown) {
  return { content: [{ type: "text" as const, text: typeof data === "string" ? data : YAML.stringify(data) }] };
}

function buildServer(): McpServer {
  const server = new McpServer({ name: "vibe-apps", version: "0.1.0" });

  server.tool(
    "list_templates",
    "Lista as bases disponíveis no catálogo e os campos que cada uma aceita.",
    {},
    async () => {
      const names = await listDir("templates");
      const templates = await Promise.all(
        names.map(async (n) => YAML.parse((await readFile(`templates/${n}/template.yaml`)) ?? "{}"))
      );
      return text(templates);
    }
  );

  server.tool(
    "deploy",
    "Valida a spec contra o schema, gera spec.yaml + catalog-info.yaml e commita. Retorna a classe de risco.",
    {
      name: z.string().regex(SPEC_NAME, "nome: minúsculas, dígitos e hífens, 3-30 chars"),
      spec: specSchema,
    },
    async ({ name, spec }) => {
      const existing = await readFile(`apps/${name}/spec.yaml`);
      const isNew = !existing;
      if (!isNew) {
        const cur = YAML.parse(existing!);
        if (cur.owner !== spec.owner && !cur.collaborators?.includes(spec.owner)) {
          return text({ error: "apenas o owner ou colaboradores podem alterar a spec desta app" });
        }
      }

      const rendered = renderApp(name, spec);

      await writeFile(`apps/${name}/spec.yaml`, YAML.stringify({ ...spec }));
      for (const [file, content] of Object.entries(rendered)) {
        await writeFile(`apps/${name}/${file}`, content);
      }

      return text({
        app: name,
        namespace: namespace(name),
        risk_class: riskClass(spec, isNew),
        url: spec.url ?? `https://${name}.apps.example.dev`,
        commit_path: `apps/${name}`,
      });
    }
  );

  server.tool(
    "status",
    "Estado dos pods da app no namespace — somente leitura.",
    { name: z.string().regex(SPEC_NAME) },
    async ({ name }) => {
      const spec = await readFile(`apps/${name}/spec.yaml`);
      if (!spec) return text({ error: `app '${name}' não existe no catálogo` });
      return text({ app: name, namespace: namespace(name), pods: await podStatus(namespace(name)) });
    }
  );

  server.tool(
    "logs",
    "Últimos logs da app via Cloud Logging — query escopada no namespace.",
    {
      name: z.string().regex(SPEC_NAME),
      minutes: z.number().min(1).max(1440).default(30),
    },
    async ({ name, minutes }) => {
      const spec = await readFile(`apps/${name}/spec.yaml`);
      if (!spec) return text({ error: `app '${name}' não existe no catálogo` });
      return text({ app: name, logs: await appLogs(namespace(name), minutes) });
    }
  );

  server.tool(
    "destroy",
    "Remove o diretório da app do repo; o Config Sync faz a limpeza no cluster. Owner, colaborador ou admin.",
    {
      name: z.string().regex(SPEC_NAME),
      requested_by: z.string().email(),
    },
    async ({ name, requested_by }) => {
      const spec = await readFile(`apps/${name}/spec.yaml`);
      if (!spec) return text({ error: `app '${name}' não existe no catálogo` });
      const cur = YAML.parse(spec) as AppSpec;
      if (cur.owner !== requested_by && !(cur.collaborators ?? []).includes(requested_by) && !isAdmin(requested_by)) {
        return text({ error: "apenas o owner, colaboradores ou um admin podem destruir a app" });
      }
      await deleteDir(`apps/${name}`);
      return text({ destroyed: name, note: "Config Sync removerá os recursos do cluster" });
    }
  );

  return server;
}

// Stateless Streamable HTTP transport: each POST gets a fresh server+transport.
// Auth TODO(prod): validar o OAuth do usuário aqui e propagar como author
// do commit / requested_by, em vez de confiar no campo.
const app = express();
app.use(express.json());

app.post("/mcp", async (req, res) => {
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  const server = buildServer();
  res.on("close", () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

app.get("/mcp", (_req, res) => {
  res.json({
    name: "vibe-apps MCP",
    endpoint: "POST /mcp (JSON-RPC 2.0, MCP Streamable HTTP)",
    tools: ["list_templates", "deploy", "status", "logs", "destroy"],
  });
});

app.get("/healthz", (_req, res) => res.send("ok"));

const port = Number(process.env.PORT ?? 8080);
app.listen(port, () => console.log(`vibe-apps MCP em http://localhost:${port}/mcp`));
