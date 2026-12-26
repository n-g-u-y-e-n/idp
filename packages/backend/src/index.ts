import { createBackend } from '@backstage/backend-defaults';
import { rootHttpRouterServiceFactory } from '@backstage/backend-defaults/rootHttpRouter';
import {
  coreServices,
  createBackendFeatureLoader,
} from '@backstage/backend-plugin-api';
import { applyDropInEnvAliases } from './bootstrapEnv';
import { createKialiReverseProxy } from './kialiProxy';
import { installMicrosoftProxyDispatcher } from './microsoftProxyDispatcher';

// Must run before createBackend() loads config / makes outbound calls.
applyDropInEnvAliases();
installMicrosoftProxyDispatcher();

function basePathOf(url: string | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

const backend = createBackend();

// Microsoft egress proxy from app config (microsoftProxy.*), for deployments that
// set it in config rather than env. Feature loaders run before any plugin
// starts, so the patch is in place before auth / MSGraph make outbound calls.
// No-op if the env-based install above already ran or the keys are unset.
backend.add(
  createBackendFeatureLoader({
    deps: { config: coreServices.rootConfig },
    *loader({ config }) {
      installMicrosoftProxyDispatcher({
        authUrl: config.getOptionalString('microsoftProxy.authUrl'),
        graphUrl: config.getOptionalString('microsoftProxy.graphUrl'),
      });
    },
  }),
);

// Subpath hosting (e.g. /backstage) + unauthenticated K8s probe endpoint.
backend.add(
  rootHttpRouterServiceFactory({
    configure: ({ app, config, logger, applyDefaults }) => {
      const prefixes = Array.from(
        new Set(
          [
            config.getOptionalString('backend.baseUrl'),
            config.getOptionalString('app.baseUrl'),
          ]
            .map(basePathOf)
            .filter(Boolean),
        ),
      ).sort((a, b) => b.length - a.length);
      if (prefixes.length > 0) {
        app.use((req, _res, next) => {
          for (const prefix of prefixes) {
            if (req.url === prefix || req.url.startsWith(`${prefix}/`) ||
              req.url.startsWith(`${prefix}?`)) {
              req.url = req.url.slice(prefix.length) || '/';
              if (!req.url.startsWith('/')) req.url = `/${req.url}`;
              break;
            }
          }
          next();
        });
      }
      app.get('/api/module/health', (_req, res) => {
        res.status(200).json({ ok: true, status: 'ok' });
      });
      const kialiProxy = createKialiReverseProxy({ config, logger });
      if (kialiProxy) {
        app.use('/kiali', kialiProxy);
      }
      applyDefaults();
    },
  }),
);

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
backend.add(
  createBackendFeatureLoader({
    deps: {
      config: coreServices.rootConfig,
      logger: coreServices.rootLogger,
    },
    *loader({ config, logger }) {
      const hasToken = Boolean(process.env.GITLAB_TOKEN?.trim());
      const configured = config.has('catalog.providers.gitlab');
      if (!hasToken || !configured) {
        logger.info(
          'Skipping GitLab catalog discovery: set GITLAB_TOKEN and configure catalog.providers.gitlab to enable',
        );
        return;
      }
      yield import('@backstage/plugin-catalog-backend-module-gitlab');
    },
  }),
);
backend.add(
  createBackendFeatureLoader({
    deps: {
      config: coreServices.rootConfig,
      logger: coreServices.rootLogger,
    },
    *loader({ config, logger }) {
      const enabled = process.env.MSGRAPH_ORG_SYNC_ENABLED === 'true';
      const configured = config.has('catalog.providers.microsoftGraphOrg');
      if (!enabled || !configured) {
        logger.info(
          'Skipping MSGraph org sync: set MSGRAPH_ORG_SYNC_ENABLED=true and configure catalog.providers.microsoftGraphOrg to enable',
        );
        return;
      }
      yield import('@backstage/plugin-catalog-backend-module-msgraph');
    },
  }),
);
backend.add(import('@internal/module-catalog-backend-module-org-governance'));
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
backend.add(import('@internal/module-kubernetes-backend-module-portal-db'));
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

// Org Governance Control Plane, Ops Integrations, UAT K8s/Argo CD Explorer & Per-User Connections
backend.add(import('@internal/plugin-org-governance-backend'));
backend.add(import('@internal/plugin-ops-integrations-backend'));
backend.add(import('@internal/plugin-uat-k8s-ops-backend'));
backend.add(import('@internal/plugin-user-connections-backend'));

backend.start();
