# Internal Developer Portal (Backstage IDP)

An Internal Developer Portal built on **Backstage `1.58.0`** using the **New Frontend System (NFS)**, **New Backend System**, and **Yarn `4.19.0`**. It combines the Backstage Software Catalog, TechDocs, and Scaffolder with internal operational plugins, UAT Kubernetes/Argo CD visibility, default-deny permissions, and embedded micro-frontend experiences for **HashiCorp Vault** and **Grafana**.

---

## Table of Contents

- [Source Layout](#source-layout)
  - [Top-Level Directory Tree](#top-level-directory-tree)
  - [Core Applications (`packages/`)](#core-applications-packages)
  - [Internal Plugins (`plugins/`)](#internal-plugins-plugins)
  - [Backend Modules (`modules/`)](#backend-modules-modules)
  - [Shared Libraries (`libraries/`)](#shared-libraries-libraries)
  - [Catalog, Templates & Deployment](#catalog-templates--deployment)
- [Architecture & Key Patterns](#architecture--key-patterns)
- [Development Guide](#development-guide)
  - [Prerequisites](#prerequisites)
  - [Quick Start](#quick-start)
  - [Local Infrastructure Setup](#local-infrastructure-setup)
  - [Common Commands](#common-commands)
  - [Configuration Layers & Environment Variables](#configuration-layers--environment-variables)
  - [Extending the Portal](#extending-the-portal)
  - [Building the Production Container](#building-the-production-container)
  - [Troubleshooting](#troubleshooting)

---

## Source Layout

### Top-Level Directory Tree

```text
.
├── .yarn/                      # Pinned Yarn 4.19.0 release binary
├── .yarnrc.yml                 # Yarn 4 configuration (nodeLinker: node-modules)
├── AGENTS.md                   # Package manager & agent working conventions
├── app-config.yaml             # Base configuration (local defaults, CSP, proxy, plugins)
├── app-config.local.yaml.example # Template for gitignored local overrides (Postgres/Redis)
├── app-config.production.yaml  # Production overlay (Entra SSO, Postgres SSL, live integrations)
├── backstage.json              # Backstage version metadata (1.58.0)
├── catalog/                    # Seed organization & example catalog entities
│   ├── org/org.yaml            # Domains, Groups, Users
│   └── examples/entities.yaml  # Sample Systems, Components, APIs, Resources
├── deployment/                 # Container & local/UAT Kubernetes manifests
│   ├── Dockerfile              # Multi-stage production container (Node 24 + Yarn 4)
│   ├── compose.yml             # Local PostgreSQL 16 + Redis 7 via Docker Compose
│   └── k8s/                    # Local K8s dev infra + simulated UAT cluster & RBAC
├── examples/                   # Upstream scaffold example catalog & template files
├── libraries/                  # Internal shared TypeScript libraries (workspace packages)
├── modules/                    # Custom Backstage backend modules (workspace packages)
├── packages/                   # Deployable Backstage frontend (`app`) & backend (`backend`)
├── plugins/                    # Custom internal frontend & backend plugins
├── templates/                  # Software Templates (`process-api`, `system-api`)
├── package.json                # Monorepo root scripts, Yarn workspaces, resolutions
├── playwright.config.ts        # End-to-end Playwright test configuration
└── tsconfig.json               # Root TypeScript configuration
```

### Core Applications (`packages/`)

| Path               | Package   | Description                                                                                                                                                                                          |
| ------------------ | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/app`     | `app`     | Backstage New Frontend System SPA (`createApp`). Registers official, community, and internal plugins/modules in `src/App.tsx`.                                                                       |
| `packages/backend` | `backend` | Backstage New Backend System server (`createBackend`). Wires auth, permissions, catalog, search, techdocs, scaffolder, proxy, official integrations, and internal backend plugins in `src/index.ts`. |

Inside `packages/app/src/`:

```text
packages/app/src/
├── App.tsx                     # Root feature registration (plugins + app modules)
├── components/
│   └── MicroFrontendContainer.tsx  # Reusable iframe host shell (toolbar/frameless, fullscreen, reload)
└── modules/
    ├── argocd/                 # Argo CD page module (/argocd)
    ├── auth/                   # Custom SignInPage (Guest, Superadmin, Microsoft Entra)
    ├── grafana/                # Embedded Grafana micro-frontend & dashboard browser (/tools/grafana)
    ├── home/                   # Custom Home layout & Jira Worklog widget (/)
    ├── nav/                    # Custom Sidebar with collapsible `Tools` section & branding
    └── vault/                  # Embedded Vault micro-frontend & KV metadata browser (/tools/vault)
```

### Internal Plugins (`plugins/`)

| Plugin Directory                   | Package Name                                | Type     | Route / Role                                                                                                                                          |
| ---------------------------------- | ------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugins/dev-toolbox`              | `@internal/plugin-dev-toolbox`              | Frontend | `/toolbox` — Developer utility toolbox.                                                                                                               |
| `plugins/ops-integrations`         | `@internal/plugin-ops-integrations`         | Frontend | `/operations` (Operations Hub) and `/tools/defectdojo` (DefectDojo security view).                                                                    |
| `plugins/ops-integrations-backend` | `@internal/plugin-ops-integrations-backend` | Backend  | Adapters & API router for DefectDojo, Jira/LinearB DORA metrics, non-prod logs (Loki/Kibana/Splunk), and Redis (supports `fixture` and `live` modes). |
| `plugins/squad-hub`                | `@internal/plugin-squad-hub`                | Frontend | `/squads` — Squad-centric portal overview.                                                                                                            |
| `plugins/uat-k8s-ops`              | `@internal/plugin-uat-k8s-ops`              | Frontend | `/k8s-explorer` — Non-prod UAT Kubernetes & Argo CD explorer.                                                                                         |
| `plugins/uat-k8s-ops-backend`      | `@internal/plugin-uat-k8s-ops-backend`      | Backend  | Read-only UAT K8s inspection and service ownership claim store.                                                                                       |
| `plugins/user-connections`         | `@internal/plugin-user-connections`         | Frontend | `/connections` — Per-user external tool connection settings.                                                                                          |
| `plugins/user-connections-backend` | `@internal/plugin-user-connections-backend` | Backend  | Per-user connection storage and Jira worklog service powering the Home widget.                                                                        |

### Backend Modules (`modules/`)

| Directory                                           | Package Name                                                 | Responsibility                                                                             |
| --------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `modules/auth-microsoft-entra`                      | `@internal/module-auth-microsoft-entra`                      | Microsoft Entra ID SSO provider with domain allowlist and optional catalog-user bootstrap. |
| `modules/auth-superadmin`                           | `@internal/module-auth-superadmin`                           | Local/break-glass username & password authentication provider.                             |
| `modules/catalog-backend-module-uat-k8s-brownfield` | `@internal/module-catalog-backend-module-uat-k8s-brownfield` | Auto-discovers brownfield UAT Kubernetes workloads as `observed` catalog entities.         |
| `modules/permission-policy`                         | `@internal/module-permission-policy`                         | Default-deny Backstage Permission Framework policy with `adminGroups` and `leadGroups`.    |

### Shared Libraries (`libraries/`)

| Directory                    | Package Name                 | Responsibility                                                                                                                                                        |
| ---------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `libraries/audit-client`     | `@internal/audit-client`     | Structured audit logging client used by backend plugins/modules.                                                                                                      |
| `libraries/integration-core` | `@internal/integration-core` | Shared adapter base, error taxonomy, resilient HTTP helpers, K8s client wrapper, non-prod environment guard (`nonProdGuard`), and secret redactor (`secretRedactor`). |
| `libraries/shared-types`     | `@internal/shared-types`     | Common TypeScript contracts (external systems, lineage, error models, SRS types).                                                                                     |

### Catalog, Templates & Deployment

- **Database-Backed Software Catalog (`org-governance-backend`)**: Domains, Groups, Users, Systems, Components, APIs, and Resources are projected from PostgreSQL via `@internal/module-catalog-backend-module-org-governance` (`OrgEntityProvider` and `BrownfieldInventoryEntityProvider`), rather than loaded from static example YAML files.
- **`templates/process-api/` & `templates/system-api/`**: Backstage Scaffolder templates for scaffolding new Process API and System API services.
- **`deployment/Dockerfile`**: Multi-stage `node:24-bookworm-slim` container running as non-root `node` user on port `7007`.
- **`deployment/compose.yml`**: Minimal Docker Compose stack (PostgreSQL 16 + Redis 7).
- **`deployment/k8s/local-infra.yaml`**: Full local Kubernetes dev infrastructure in namespace `idp-system` (PostgreSQL 16, Redis 7, HashiCorp Vault 1.18 dev, Grafana OSS 11.6.0 with pre-provisioned Payment Hub dashboards).
- **`deployment/k8s/uat-readonly-rbac.yaml`**, **`uat-sim-cluster.yaml`**, **`uat-sim-crds-resources.yaml`**: Least-privilege read-only Kubernetes RBAC (no `cluster-admin`, no `Secrets` access) plus simulated UAT workloads, Argo CD Applications, and Istio Gateways/VirtualServices for local cluster testing.

---

## Architecture & Key Patterns

1. **New Frontend System & 2-Level `Tools` Sidebar**
   - All frontend extensions are registered via `createApp({ features: [...] })` in `packages/app/src/App.tsx`.
   - `packages/app/src/modules/nav/Sidebar.tsx` groups tool pages (`page:vault`, `page:grafana`, `page:ops-integrations/defectdojo`, `page:uat-k8s-ops`, `page:ops-integrations`, `page:dev-toolbox`, `page:explore`) inside an inline collapsible **Tools** section (`SidebarCollapsibleSection`).
2. **Micro-Frontend Embedding Pattern**
   - `packages/app/src/components/MicroFrontendContainer.tsx` provides a full-bleed iframe host with controlled reload, fullscreen (`Esc` to exit), loading progress bar, and optional help drawer.
   - Embedded pages (`/tools/vault`, `/tools/grafana`) omit the large purple `<Header>` banner, use `<Content noPadding>`, and merge compact tabs + entity jump selectors + iframe actions into a single 44px top bar above `<MicroFrontendContainer frameless hideToolbar minHeight="calc(100vh - 96px)" />`.
   - `app-config.yaml` allows framing via `backend.csp.frame-src: ["'self'", 'http:', 'https:']`. Embedded target apps must permit framing from the Backstage origin (e.g., Vault `Content-Security-Policy: frame-ancestors` or Grafana `GF_SECURITY_ALLOW_EMBEDDING=true`).
3. **Security & Non-Prod Boundaries**
   - **Default-deny permissions** (`permission.enabled: true`) enforced by `@internal/module-permission-policy`; do not disable default auth policies.
   - **Vault metadata-only boundary**: Backstage's Vault backend lists KV v2 metadata and UI links only — secret values are never proxied or returned by Backstage; users authenticate directly in the embedded Vault UI when inspecting secrets.
   - **Non-prod enforcement**: `portal.allowedEnvironments` is restricted to `[dev, sit, uat]` and UAT Kubernetes RBAC explicitly excludes `Secrets` and write verbs.

---

## Development Guide

### Prerequisites

- **Node.js**: `^24.15.0 || ^26.13.0` (enforced by `engines.node` in `package.json`).
- **Yarn 4.19.0**: Pinned in `.yarn/releases/yarn-4.19.0.cjs` and `.yarnrc.yml`. Run `yarn` normally (Corepack/Yarn picks up `yarnPath`), or invoke `node .yarn/releases/yarn-4.19.0.cjs` directly.
  - **Do not** revert to Yarn 1 or create a legacy `.yarnrc` file (see `AGENTS.md`).
- **Optional (for full local integrations)**: A local Kubernetes cluster with LoadBalancer support (OrbStack, Docker Desktop, Rancher Desktop, or k3d) **or** Docker Compose.

### Quick Start

1. **Install dependencies**

   ```sh
   yarn install
   ```

   _(In CI or clean environments, use `yarn install --immutable`.)_

2. **Optional: configure local PostgreSQL & Redis**

   By default, `app-config.yaml` uses `embedded-postgres` and `opsIntegrations.mode: fixture`, so you can start the portal with zero external services. To use external PostgreSQL/Redis instead, copy the example config:

   ```sh
   cp app-config.local.yaml.example app-config.local.yaml
   ```

3. **Start frontend and backend in watch mode**

   ```sh
   yarn start
   ```

   - **Frontend SPA**: [http://localhost:3000](http://localhost:3000)
   - **Backend API**: [http://localhost:7007](http://localhost:7007)

4. **Sign in locally**

   In development (`NODE_ENV !== 'production'`), two local sign-in options are enabled out of the box:

   - **Guest** provider (one-click sign-in).
   - **Superadmin** credentials: `superadmin` / `idp-admin` (override via `AUTH_SUPERADMIN_USERNAME` and `AUTH_SUPERADMIN_PASSWORD`).

### Local Infrastructure Setup

#### Option A: Local Kubernetes Stack (Recommended for Vault, Grafana, Postgres & Redis)

Deploy PostgreSQL 16, Redis 7, HashiCorp Vault 1.18 (dev mode with CSP `frame-ancestors` and seeded sample secrets), and Grafana OSS 11.6.0 (embedding enabled + pre-provisioned Payment Hub dashboards):

```sh
kubectl apply -f deployment/k8s/local-infra.yaml
kubectl -n idp-system rollout status statefulset/idp-postgres
kubectl -n idp-system rollout status deployment/idp-redis
kubectl -n idp-system rollout status deployment/idp-vault
kubectl -n idp-system rollout status deployment/idp-grafana
```

Local LoadBalancer endpoints exposed by `local-infra.yaml` (matching `app-config.yaml` defaults):

| Service              | Endpoint                | Default Local Credentials / Notes                                                             |
| -------------------- | ----------------------- | --------------------------------------------------------------------------------------------- |
| PostgreSQL 16        | `localhost:5432`        | DB `backstage_idp`, user `idp`, password `idp_local_dev_password`                             |
| Redis 7              | `localhost:6379`        | No auth (dev only)                                                                            |
| HashiCorp Vault 1.18 | `http://localhost:8200` | Token `dev-placeholder`; sample KV v2 secrets seeded under `secrets/` and `secret/`           |
| Grafana OSS 11.6.0   | `http://localhost:3001` | Anonymous Viewer enabled; admin login `admin` / `admin`; `Payment Hub` dashboards provisioned |
| WireMock 3.12.1      | `http://localhost:8089` | Mocks Jira, DefectDojo, LinearB, GitLab, Jenkins, Argo CD, Loki & Splunk (`/__admin/mappings`) |

_(If using `minikube`, run `minikube tunnel`; if using `kind`, install `cloud-provider-kind`.)_

To also spin up the simulated UAT cluster workloads, read-only ServiceAccount RBAC, and Argo CD / Istio CRDs:

```sh
kubectl apply -f deployment/k8s/uat-readonly-rbac.yaml
kubectl apply -f deployment/k8s/uat-sim-cluster.yaml
kubectl apply -f deployment/k8s/uat-sim-crds-resources.yaml
```

#### Option B: Docker Compose (PostgreSQL & Redis Only)

```sh
docker compose -f deployment/compose.yml up -d
```

### Common Commands

| Command                                    | Description                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------------- |
| `yarn start`                               | Run frontend (`:3000`) and backend (`:7007`) concurrently in dev mode.          |
| `yarn tsc`                                 | Type-check all workspaces (`yarn tsc:full` for a clean non-incremental check).  |
| `yarn lint`                                | Lint changed packages since `origin/main` (`yarn lint:all` for all workspaces). |
| `yarn workspace app lint`                  | Lint only the frontend app package.                                             |
| `yarn test`                                | Run Jest unit tests across workspaces (`yarn test:all` with coverage).          |
| `yarn workspace app test --watchAll=false` | Run frontend unit tests in non-interactive mode.                                |
| `yarn test:e2e`                            | Run Playwright end-to-end tests (`playwright.config.ts`).                       |
| `yarn prettier:check`                      | Check formatting across the repository.                                         |
| `yarn build:all`                           | Build all packages, plugins, modules, and libraries.                            |
| `yarn build:backend`                       | Build the backend bundle (`packages/backend/dist/{skeleton,bundle}.tar.gz`).    |
| `yarn clean`                               | Remove build artifacts across workspaces.                                       |
| `yarn new`                                 | Scaffold a new Backstage plugin or module via `@backstage/cli`.                 |

### Configuration Layers & Environment Variables

Backstage merges config files in order:

1. **`app-config.yaml`** — Base defaults, sidebar/home extension config, local catalog locations, CSP, proxy allowlist (`/grafana/api`), and fallback URLs for local dev.
2. **`app-config.local.yaml`** _(gitignored)_ — Developer-specific overrides (e.g., local Postgres/Redis connection, local K8s cluster config, personal tokens).
3. **`app-config.production.yaml`** — Production overrides requiring explicit environment variables (PostgreSQL SSL, Microsoft Entra SSO, GitLab & MSGraph catalog providers, UAT K8s/Argo CD/Jenkins/Vault/Grafana/DefectDojo/Jira/LinearB/Logs).

Key environment variables used in `app-config.yaml` / `app-config.production.yaml`:

- **Core / Auth**: `APP_BASE_URL`, `BACKEND_BASE_URL`, `BACKEND_SECRET`, `AUTH_SUPERADMIN_USERNAME`, `AUTH_SUPERADMIN_PASSWORD`, `AUTH_MICROSOFT_CLIENT_ID`, `AUTH_MICROSOFT_CLIENT_SECRET`, `AUTH_MICROSOFT_TENANT_ID`
- **Database**: `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`
- **Integrations**: `GITLAB_HOST`, `GITLAB_API_BASE_URL`, `GITLAB_TOKEN`, `GITLAB_WEBHOOK_SECRET`, `VAULT_URL`, `VAULT_PUBLIC_URL`, `VAULT_TOKEN`, `GRAFANA_URL`, `GRAFANA_TOKEN`, `JENKINS_URL`, `JENKINS_USERNAME`, `JENKINS_API_KEY`, `UAT_K8S_API_URL`, `UAT_K8S_READONLY_SA_TOKEN`, `UAT_ARGOCD_URL`, `UAT_ARGOCD_READONLY_TOKEN`
- **Ops Integrations**: `DEFECTDOJO_URL`, `DEFECTDOJO_API_TOKEN`, `JIRA_URL`, `JIRA_API_TOKEN`, `LINEARB_URL`, `LINEARB_API_TOKEN`, `UAT_LOKI_URL`, `UAT_KIBANA_URL`, `UAT_SPLUNK_URL`

### Extending the Portal

#### Adding a New Embedded Micro-Frontend Tool Page

Follow the pattern established by `packages/app/src/modules/vault` and `packages/app/src/modules/grafana`:

1. Create a new frontend module under `packages/app/src/modules/<tool>/` (`<Tool>Page.tsx`, `index.tsx`, `<Tool>Page.test.tsx`).
2. Render the page with `<Page themeId="tool"><Content noPadding>`, a single 44px unified top bar (tabs + entity jump selector + controls), and `<MicroFrontendContainer frameless hideToolbar minHeight="calc(100vh - 96px)" />`.
3. Export a `createFrontendModule` with a `PageBlueprint` routed under `/tools/<tool>` and a `NavItemBlueprint`.
4. Register the module in `packages/app/src/App.tsx`.
5. Add its page extension ID (e.g. `page:<tool>`) to `TOOL_NAV_ITEM_IDS` in `packages/app/src/modules/nav/Sidebar.tsx` so it nests inside the collapsible **Tools** sidebar section.
6. Ensure the target web application allows framing from the Backstage origin (`Content-Security-Policy: frame-ancestors` / no blocking `X-Frame-Options`).

#### Adding a New Workspace Plugin, Module, or Library

1. Scaffold via `yarn new` (or create a package under `plugins/*`, `modules/*`, or `libraries/*`).
2. Run `yarn install` after adding, removing, or modifying workspace dependencies so `yarn.lock` stays compatible with `yarn install --immutable`.
3. Register frontend plugins in `packages/app/src/App.tsx` and backend plugins/modules in `packages/backend/src/index.ts`.
4. Verify with `yarn tsc`, `yarn lint`, `yarn test`, and `yarn build:all`.

### Building the Production Container

The repository includes a hardened multi-stage Dockerfile at `deployment/Dockerfile` that uses Yarn 4 (`yarn install --immutable` during build and `yarn workspaces focus --all --production` in the runtime image):

```sh
docker build -f deployment/Dockerfile -t backstage-idp:local .
```

Run the image with production environment variables and `--config app-config.yaml --config app-config.production.yaml` (default `CMD`). Health readiness is exposed at `GET /.backstage/health/v1/readiness` on port `7007`.

### Troubleshooting

- **Yarn errors or legacy lockfile warnings**: Always use the pinned Yarn 4 release (`.yarn/releases/yarn-4.19.0.cjs`). Never delete `.yarnrc.yml` or run Yarn 1 (`--frozen-lockfile` is replaced by `--immutable`).
- **Embedded Vault or Grafana iframe shows blank / refused to connect**:
  - Confirm the backing service is running (`kubectl -n idp-system get pods,svc`).
  - Confirm the target app permits framing from `http://localhost:3000` (Vault `sys/config/ui/headers/Content-Security-Policy` `frame-ancestors`, Grafana `GF_SECURITY_ALLOW_EMBEDDING=true` and `GF_SECURITY_COOKIE_SAMESITE=lax`).
- **Vault secret browser returns 500 or 403**: Ensure `VAULT_URL` (`http://localhost:8200`) and `VAULT_TOKEN` (`dev-placeholder` locally) match the running Vault instance and that the entity's `vault.io/secrets-path` exists in KV v2.
- **Grafana dashboard list fails via proxy**: Verify `GRAFANA_URL` (`http://localhost:3001`) is reachable from the Backstage backend and `proxy.endpoints['/grafana/api']` in `app-config.yaml` points to the right host/token.
