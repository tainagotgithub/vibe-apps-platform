# Hosting vibe apps on GKE without turning the infra team into an approval queue

*I designed a self-service platform on GKE where a coding agent publishes apps on its own, and a policy, not a person reviewing PRs, decides what can ship.*

Personal project · GKE, Terraform, MCP, Next.js · 9 min read

---

If you have ever asked a coding agent to “whip up a quick app,” you know the scene. Ten minutes later there is a working prototype. Then comes the question nobody wants to answer: where does this run?

In many companies that question has become routine. People in product, data, operations and support now build small apps with the help of agents, and the number grows every week. Somebody has to decide where they are hosted.

An app built with an agent is usually small and simple, but hosting it still requires infrastructure decisions: where to run it, how to expose it, how to protect it, where the database comes from. The person who built the app often does not know those answers. And every new app or config change becomes a PR for the infra team, in a process designed for production services, not for many lightweight apps.

This project started from one question: **where do you host vibe apps in a practical way?** My answer was GKE with a repeatable path, where the agent creates, updates and removes apps on its own. As a side effect, the infra team stops reviewing every PR and becomes the owner of the rules.

This post covers the design, the decisions, and what I would do differently.

## Hosting has to be the easy path

For the person building the app, hosting should mean asking the agent and getting a URL back. No choosing a cluster, no configuring networking, no opening a ticket. That only works if the platform delivers a ready environment: namespace, quota, authentication, a shared database and logs.

This design also reduces the infra team’s workload. The most common requests (a new app from a template, an image bump, an environment variable, a shared database) always follow the same pattern. The design question became **which decisions actually need a human?** Whatever can become a rule stops being a review. What remains for the infra team is what needs judgment, such as a dedicated database, a larger quota or egress to the internal network.

## The default today: share the file and run it locally

When there is no easy place to host, people improvise. The most common workaround is to send the app to a colleague, as a zip or a repo link, and let them run it on their own machine. It feels harmless, and it solves the immediate problem. It also creates a set of problems that grows with every copy.

- **Credentials and data end up on laptops.** The app needs API keys and sometimes real data. They land in `.env` files, spreadsheet exports and database dumps on each person’s machine, with no record of who holds what.
- **Nobody knows the app exists.** There is no owner, no catalog and no list of what is in use. When the author changes teams or leaves, the app and the access it had are orphaned.
- **No access control or audit trail.** The file travels through chat or a shared drive. Nobody knows who opened it or who forwarded it.
- **Every copy drifts.** Each person runs a different version, and a fix never reaches everyone.
- **Dependencies go unpatched.** No one updates libraries or fixes vulnerabilities across scattered copies.
- **No logs.** When something goes wrong, there is nothing to investigate, and where logs do exist, reading them usually requires access most people do not have.

None of this comes from bad intent. People do it because it is the fastest way to get an app into someone’s hands. That is why the platform has to be faster than the workaround: if deploying is as easy as sharing a file, there is no reason to share the file.

## Why GKE and not a PaaS or Cloud Run

I considered three paths: a managed PaaS in the Heroku style, Cloud Run, and GKE. All three can host a simple app without trouble. The difference shows up when the question changes to *who enforces the rules* and *how this scales to many apps*.

- **Rules become part of the platform.** In Kubernetes, ValidatingAdmissionPolicy, NetworkPolicy, Pod Security and ResourceQuota are native resources. They apply to any change, whether it comes from the agent, a person or a mistake. In a PaaS, the possible rules are whatever the vendor offers.
- **Pull-based GitOps.** Config Sync runs inside the cluster and reconciles from Git. The agent only needs to commit and never receives cluster credentials. If someone changes something by hand, the drift is corrected.
- **Cheap isolation per app.** Each app gets a namespace with quota, default-deny networking and restricted Pod Security. A shared Gateway serves all of them with one wildcard DNS record and authentication at the edge.
- **Autopilot removes the boring part.** No nodes to manage, native autoscaling and per-pod billing. For ephemeral apps, a Spot ComputeClass lowers the cost.
- **An existing base.** I started from an Autopilot cluster that already had Config Sync, Gateway API, Cloud Armor and NetworkPolicy via Dataplane V2. Building on top of that cost less than standing up another platform from scratch.
- **Standard manifests.** Everything is plain Kubernetes. If the environment changes, the specs and templates move with it.

The cost is complexity. GKE demands more knowledge than Cloud Run, and for a handful of apps with no networking or isolation requirements, Cloud Run would be the simpler choice. In fact, the platform’s own portal runs on it. GKE pays off here because the complexity is hidden behind the spec: whoever creates the app never sees a manifest, and the infra team maintains templates and policies in one place.

## Speed without safety becomes risk

If the common path has no human review, safety has to live somewhere else. Giving an agent speed is easy. All it takes is a broad credential and a prompt. The hard part is keeping that speed from turning into risk: an image from an unknown source, a privileged container, an app exposed without login, a password pasted into an environment variable.

The most common approach is to write a prose guide and ask a human to review every pull request. That works while volume is low. When the agent creates ten apps a day, the reviewer becomes the bottleneck and the guide becomes a suggestion.

> Rules that depend on someone remembering do not scale. Rules enforced by machines do.

Four principles came out of that:

- **Policy decides.** Automatic rules approve or reject. Humans only handle exceptions.
- **The agent fills in, it does not write.** It sends a spec with closed fields. Kubernetes manifests come from versioned templates.
- **Secure by default.** Isolation, authentication and limits are part of the base.
- **Every app has a human owner.** Whoever asks is the owner and answers for the app. No bot owns anything.

## The path of a deploy

The agent talks to an MCP server that exposes five tools: `list_templates`, `deploy`, `status`, `logs` and `destroy`. None of them touches the cluster directly. What they do is validate a spec and commit a directory to a Git repository.

```yaml
template: web-app
owner: dev@example.com
image: us-central1-docker.pkg.dev/vibe-apps/registry/demo@sha256:…
env:
  LOG_LEVEL: info
database: shared
```

From there, Git drives everything. CI renders the manifests, runs the policies and computes a risk class. Config Sync, which runs inside the cluster, watches the main branch and reconciles state. Nobody runs `kubectl apply`.

```mermaid
flowchart LR
  A[Agent] --> B[MCP validates schema]
  B --> C[Spec commit]
  C --> D[CI: render + policy]
  D --> E[Merge by risk class]
  E --> F[Config Sync]
  F --> G[Admission in cluster]
  G --> H[App namespace]
```

Automatic controls: MCP schema validation, CI policy, merge by risk class and admission in the cluster.

A nice side effect of this design is auditability. Every change is a commit with an author, a date and a diff. To find out who created what and when, you read the history.

### How Config Sync gets the spec to the cluster

Config Sync is the piece that makes “Git is the source of truth” real. It runs inside the cluster and is pointed at a repository by a one-time `RootSync` object: the repo URL, the branch, the directory and a read-only credential.

```yaml
apiVersion: configsync.gke.io/v1beta1
kind: RootSync
metadata:
  name: root-sync
  namespace: config-management-system
spec:
  sourceFormat: unstructured
  git:
    repo: https://github.com/OWNER/gke-apps
    branch: main
    dir: apps
    auth: token
    secretRef:
      name: git-creds
```

After that setup, it polls the repository and applies what it finds. Adding an app is just a new directory in the same repository, so there is no repo per app and no extra setup per deploy.

Because the cluster pulls, Git never needs access to it, and manual changes made with `kubectl` are reverted to match Git. A few things to keep in mind:

- **The credential is a secret.** The read-only token lives in the cluster, so it should have the smallest scope possible.
- **Permissions are broad by default.** The design uses a `RootSync` with restricted permissions, so a commit that adds a `ClusterRole` or a privileged workload cannot take effect.
- **It is not instant.** From merge to a running app takes seconds to a few minutes. Invalid manifests show up as sync errors, which is why CI validates them first.

## Risk classes: who approves what

The most important decision in the project was taking the judgment call away from the reviewer. A CI check looks at the spec diff and assigns a class. The class defines the path.

| Class | Who approves | Examples |
|---|---|---|
| **Automatic** | Nobody | New app from a template; new image version (digest); shared database; destroying your own app |
| **App owner** | The owner | Granting access to someone else; changing the owner |
| **Platform** | CODEOWNERS | Dedicated Cloud SQL; quota above the default; egress to the internal network; app without authentication |
| **Forbidden** | No exceptions | Login bypass; image outside the registry; `privileged` and `hostPath`; skipping CI |

Notice that the last row does not go through approval. Anyone who wants to change a forbidden rule has to open a PR against the policy, not the app. The discussion happens where it should.

## Seven layers, none depends on someone watching

I wanted each layer to work even if the previous one failed. If the schema lets something through, CI catches it. If CI is bypassed, the cluster rejects it.

1. **Schema in the MCP.** A typed spec with template and size as enums, an environment variable denylist, and images only by digest from our registry. The agent gets the error immediately and fixes it on its own.
2. **Policy in CI.** Rules run against the rendered manifest and compute the risk class.
3. **Admission in the cluster.** A native ValidatingAdmissionPolicy applies the same rules and holds even for changes made outside the MCP.
4. **Runtime containment.** ResourceQuota, default-deny NetworkPolicy and restricted Pod Security limit the damage any app can do.
5. **Authentication at the edge.** IAP on the shared gateway. The app does not implement login, so it cannot forget to.
6. **Human identity.** The MCP propagates the token of whoever asked. The owner is a real person.
7. **Control after the fact.** A periodic summary of created apps, exceptions and cost, with anomaly alerts and a kill switch.

Layer five is my favorite for what it removes. When authentication lives in the gateway, the question “does this app have login?” stops existing. The answer is always yes.

## What nobody remembers to plan: the database

Most apps need state. If a database becomes a ticket for another team, autonomy ends right there.

The default path is automatic. The app declares `database: shared` and the pipeline creates a dedicated database and user on a shared Cloud SQL instance. Credentials arrive through Secret Manager as a reference. They never pass through Git, the spec or the agent.

Anyone who needs more (sensitive data, high volume) asks for `database: dedicated`, which lands in the “Platform” class and requires approval. Even then a rule I keep repeating applies: **approving is not executing**. A human approves the PR, automation provisions.

## A place to look, without the power to change

The agent acts through the MCP. People need a place to see what exists. I built a read-only Next.js portal that reads the same specs repository and shows the app catalog, sync and pod status, links to commits, and logs.

Logs deserve a special mention, because they were one of the biggest pains. To read the logs of their own app, people needed access to the logging system, which meant asking for permissions and, often, getting broader access than they needed. Many gave up. Without logs, debugging turns into guesswork or another request to the infra team, which is exactly the kind of dependency the platform is meant to remove.

The portal fixes this by giving each person the logs of their own apps and nothing else, with no cloud permissions to request. Two details matter here. First, the portal has no write buttons: the button is the agent. Second, logs can contain sensitive data, so access is limited to the owner and the collaborators listed in the spec. The backend builds the query per app and the person never writes one. The same query powers the MCP `logs` tool, so the agent can debug within its own session.

### Why not Backstage?

Backstage was the obvious candidate for this portal, and I decided against it, at least for now.

- **The scope is small.** The portal needs a catalog, sync and pod status, and logs. Backstage is a full developer portal, and using it for this would be like renting a warehouse to store one box.
- **It is another system to run.** Backstage is an application you host, with plugins, a database and frequent upgrades, and it usually needs people dedicated to it. I did not want the platform to create a new thing for the infra team to maintain.
- **The action path already exists.** Its scaffolder would duplicate what the MCP does. Here the agent is the interface for creating and changing apps, so the portal stays read-only.
- **Access control is already solved.** IAP handles who gets in, and the spec defines who can see an app’s logs. Backstage would add a second permission model to keep in sync.
- **Time to value.** A small Next.js app reading a Git repository was faster to build and is easy to replace.

I kept the door open. Each app gets a `catalog-info.yaml` in the Backstage format, generated by the pipeline. If the catalog grows beyond apps, with services, APIs and teams, adopting Backstage becomes worth the cost, and the migration is a matter of pointing its provider at the same repository.

## What if everyone starts deploying everything?

Making deployment easy has a predictable consequence: people will deploy more. Many of them are not technical, and they will not always know when something should be published, or whether it should exist at all. Removing the friction also removes the moment where someone used to ask “is this a good idea?”

The platform answers part of this with limits instead of judgment:

- **A cap per person.** Each owner can have a limited number of apps. Volume cannot grow without anyone noticing.
- **Contained cost.** Every app has a ResourceQuota, ephemeral apps run on Spot, and a periodic digest shows who is consuming what.
- **Everything expires.** Each app has an owner and a deadline. Expired apps get a warning and are then removed, so forgotten prototypes do not pile up.
- **Private by default.** Authentication lives at the edge, so nothing is born exposed. The person publishing never chooses visibility.
- **No infrastructure choices.** A non-technical user fills in closed fields from a template and never decides about networking or permissions.

What policy cannot decide on its own is whether the content is safe to publish. Someone can build an app on top of a spreadsheet with customer data and not realize that it is sensitive. I treat this as an open problem and plan to approach it in two ways: a required data classification field in the spec, with anything above “internal” escalating to the platform class, and a short check from the agent before deploying, asking what data the app touches and who should see it.

Neither replaces judgment. The goal is to make the safe choice the easy one, and to make the risky choice visible to someone who can evaluate it.

## What I learned

- **Closed fields beat free text.** When the agent only fills in options from a list, half the risks disappear before they exist.
- **Fast errors are a feature.** Rejecting in the MCP with a clear message lets the agent correct itself in seconds. Finding the problem at admission would be a lost round trip.
- **GitOps fits agents.** An agent that can only commit is far easier to trust than one with cluster access.
- **Reducing review means deciding what becomes a rule.** Classifying recurring requests and automating their approval takes the infra team out of the common path. What remains for human review is small and relevant.
- **Define the lifecycle early.** Every app has an owner and an expiry. Without expiration, the platform turns into a graveyard of prototypes.

## Next steps

The design covers the essentials, but some pieces are still open: secrets through Secret Manager with External Secrets, a weekly cost digest per owner, and automated tests that try to violate every rule, to prove the policy rejects what it promises to reject.

If you are building something similar, my suggestion is to start with the cheapest pieces: a closed schema, a specs repository, and a policy that runs in CI. That is already enough to stop depending on someone’s memory.

---

*Stack: GKE Autopilot, Config Sync, Gateway API, IAP, Cloud SQL, Secret Manager, Terraform, Next.js, TypeScript.*
