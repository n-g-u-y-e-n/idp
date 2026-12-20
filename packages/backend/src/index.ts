import { createBackend } from '@backstage/backend-defaults';

const backend = createBackend();

// Core SPA hosting & strictly allowlisted proxy (Grafana, Jira, etc.)
backend.add(import('@backstage/plugin-app-backend'));
backend.add(import('@backstage/plugin-proxy-backend'));

// Authentication: Entra SSO (@ocb.com.vn) + dev-only guest provider for local verification
backend.add(import('@backstage/plugin-auth-backend'));
backend.add(import('@internal/module-auth-microsoft-ocb'));
if (process.env.NODE_ENV !== 'production') {
  backend.add(import('@backstage/plugin-auth-backend-module-guest-provider'));
}

// Default-deny Permission Framework (SRS Section 21, NFR-SEC-002, NFR-SEC-021)
backend.add(import('@backstage/plugin-permission-backend'));
backend.add(import('@internal/module-permission-policy'));

// Real Software Catalog + Official GitLab, MSGraph, Scaffolder & Logging modules
backend.add(import('@backstage/plugin-catalog-backend'));
backend.add(import('@backstage/plugin-catalog-backend-module-gitlab'));
backend.add(import('@backstage/plugin-catalog-backend-module-msgraph'));
backend.add(
  import('@backstage/plugin-catalog-backend-module-scaffolder-entity-model'),
);
backend.add(import('@backstage/plugin-catalog-backend-module-logs'));

// Events backend & GitLab webhook intake
backend.add(import('@backstage/plugin-events-backend'));
backend.add(import('@backstage/plugin-events-backend-module-gitlab'));

// Official & Community Platform Integrations (replacing legacy shims & inert configs)
backend.add(import('@backstage/plugin-kubernetes-backend'));
backend.add(import('@backstage-community/plugin-redhat-argocd-backend'));
backend.add(import('@backstage-community/plugin-jenkins-backend'));
backend.add(import('@backstage-community/plugin-vault-backend'));
backend.add(import('@backstage-community/plugin-explore-backend'));
backend.add(import('@backstage/plugin-techdocs-backend'));
backend.add(import('@backstage/plugin-scaffolder-backend'));
backend.add(import('@backstage/plugin-scaffolder-backend-module-gitlab'));
backend.add(
  import('@backstage/plugin-scaffolder-backend-module-notifications'),
);

// Search engine & collators
backend.add(import('@backstage/plugin-search-backend'));
backend.add(import('@backstage/plugin-search-backend-module-pg'));
backend.add(import('@backstage/plugin-search-backend-module-catalog'));
backend.add(import('@backstage/plugin-search-backend-module-techdocs'));

// User settings, notifications, signals, MCP actions & community MCP Chat
backend.add(import('@backstage/plugin-user-settings-backend'));
backend.add(import('@backstage/plugin-notifications-backend'));
backend.add(import('@backstage/plugin-signals-backend'));
backend.add(import('@backstage/plugin-mcp-actions-backend'));
backend.add(import('@backstage-community/plugin-mcp-chat-backend'));

// Isolated OCB Ops Integrations (DefectDojo, Jira/LinearB DORA, Unified Non-Prod Logs, Redis)
backend.add(import('@internal/plugin-ops-integrations-backend'));

backend.start();
