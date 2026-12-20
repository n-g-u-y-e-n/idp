import { createBackend } from '@backstage/backend-defaults';
import {
  coreServices,
  createBackendFeatureLoader,
} from '@backstage/backend-plugin-api';

const backend = createBackend();

// Core SPA hosting & strictly allowlisted proxy (Grafana, Jira, etc.)
backend.add(import('@backstage/plugin-app-backend'));
backend.add(import('@backstage/plugin-proxy-backend'));

// Authentication: Microsoft Entra SSO + Superadmin credentials + dev-only guest provider
backend.add(import('@backstage/plugin-auth-backend'));
backend.add(import('@internal/module-auth-microsoft-entra'));
backend.add(import('@internal/module-auth-superadmin'));
if (process.env.NODE_ENV !== 'production') {
  backend.add(import('@backstage/plugin-auth-backend-module-guest-provider'));
}

// Default-deny Permission Framework (SRS Section 21, NFR-SEC-002, NFR-SEC-021)
backend.add(import('@backstage/plugin-permission-backend'));
backend.add(import('@internal/module-permission-policy'));

// Real Software Catalog + Official GitLab, MSGraph, Stage 1 UAT K8s Brownfield, Scaffolder & Logging modules
backend.add(import('@backstage/plugin-catalog-backend'));
backend.add(import('@backstage/plugin-catalog-backend-module-gitlab'));
backend.add(import('@backstage/plugin-catalog-backend-module-msgraph'));
backend.add(import('@internal/module-catalog-backend-module-uat-k8s-brownfield'));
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

// User settings, notifications, signals, MCP actions & optional community MCP Chat
backend.add(import('@backstage/plugin-user-settings-backend'));
backend.add(import('@backstage/plugin-notifications-backend'));
backend.add(import('@backstage/plugin-signals-backend'));
backend.add(import('@backstage/plugin-mcp-actions-backend'));
backend.add(
  createBackendFeatureLoader({
    deps: {
      config: coreServices.rootConfig,
      logger: coreServices.rootLogger,
    },
    *loader({ config, logger }) {
      const providers =
        config.getOptionalConfigArray('mcpChat.providers') ?? [];
      if (providers.length === 0) {
        logger.info(
          'Skipping mcp-chat backend plugin: no providers configured in mcpChat.providers',
        );
        return;
      }
      yield import('@backstage-community/plugin-mcp-chat-backend');
    },
  }),
);

// Ops Integrations, UAT K8s/Argo CD Explorer & Per-User Connections
backend.add(import('@internal/plugin-ops-integrations-backend'));
backend.add(import('@internal/plugin-uat-k8s-ops-backend'));
backend.add(import('@internal/plugin-user-connections-backend'));

backend.start();
