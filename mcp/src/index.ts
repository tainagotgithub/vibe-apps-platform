import express from "express";
import YAML from "yaml";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { specSchema, SPEC_NAME, riskClass, renderApp, type AppSpec } from "./spec.js";
import { readFile, writeFile, deleteDir, listDir } from "./store.js";
import { podStatus, appLogs } from "./gcloud.js";

const namespace = (name: string) => `app-${name}`;

// Platform team can destroy any app (human kill switch). Same env var as the portal.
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
    "Lists the templates available in the catalog and the fields each one accepts.",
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
    "Validates the spec against the schema, generates spec.yaml + catalog-info.yaml and commits. Returns the risk class.",
    {
      name: z.string().regex(SPEC_NAME, "name: lowercase letters, digits and hyphens, 3-30 chars"),
      spec: specSchema,
    },
    async ({ name, spec }) => {
      const existing = await readFile(`apps/${name}/spec.yaml`);
      const isNew = !existing;
      if (!isNew) {
        const cur = YAML.parse(existing!);
        if (cur.owner !== spec.owner && !cur.collaborators?.includes(spec.owner)) {
          return text({ error: "only the owner or collaborators can change this app's spec" });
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
    "Pod status for the app in its namespace — read-only.",
    { name: z.string().regex(SPEC_NAME) },
    async ({ name }) => {
      const spec = await readFile(`apps/${name}/spec.yaml`);
      if (!spec) return text({ error: `app '${name}' does not exist in the catalog` });
      return text({ app: name, namespace: namespace(name), pods: await podStatus(namespace(name)) });
    }
  );

  server.tool(
    "logs",
    "Recent app logs via Cloud Logging — query scoped to the namespace.",
    {
      name: z.string().regex(SPEC_NAME),
      minutes: z.number().min(1).max(1440).default(30),
    },
    async ({ name, minutes }) => {
      const spec = await readFile(`apps/${name}/spec.yaml`);
      if (!spec) return text({ error: `app '${name}' does not exist in the catalog` });
      return text({ app: name, logs: await appLogs(namespace(name), minutes) });
    }
  );

  server.tool(
    "destroy",
    "Removes the app directory from the repo; Config Sync cleans up the cluster. Owner, collaborator or admin.",
    {
      name: z.string().regex(SPEC_NAME),
      requested_by: z.string().email(),
    },
    async ({ name, requested_by }) => {
      const spec = await readFile(`apps/${name}/spec.yaml`);
      if (!spec) return text({ error: `app '${name}' does not exist in the catalog` });
      const cur = YAML.parse(spec) as AppSpec;
      if (cur.owner !== requested_by && !(cur.collaborators ?? []).includes(requested_by) && !isAdmin(requested_by)) {
        return text({ error: "only the owner, collaborators or an admin can destroy the app" });
      }
      await deleteDir(`apps/${name}`);
      return text({ destroyed: name, note: "Config Sync will remove the resources from the cluster" });
    }
  );

  return server;
}

// Stateless Streamable HTTP transport: each POST gets a fresh server+transport.
// Auth TODO(prod): validate the user's OAuth here and propagate it as the commit
// author / requested_by, instead of trusting the field.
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
app.listen(port, () => console.log(`vibe-apps MCP at http://localhost:${port}/mcp`));
