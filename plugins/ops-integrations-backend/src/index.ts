import {
  coreServices,
  createBackendPlugin,
} from '@backstage/backend-plugin-api';
import {
  AuditClient,
  createGovernanceServiceAuditSink,
} from '@internal/audit-client';
import { resolveAdapterMode } from '@internal/integration-core';
import { NonProdEnvironment } from '@internal/shared-types';
import { DefectDojoAdapter } from './adapters/DefectDojoAdapter';
import { JiraLinearBAdapter } from './adapters/JiraLinearBAdapter';
import {
  LokiLabelConfig,
  LokiObservabilityAdapter,
} from './adapters/LokiObservabilityAdapter';
import { RedisMetricsAdapter } from './adapters/RedisMetricsAdapter';
import { UnifiedLogsAdapter } from './adapters/UnifiedLogsAdapter';
import {
  createOpsIntegrationsRouter,
  opsIntegrationsReadPermission,
  opsLogsReadPermission,
  opsRedisReadPermission,
} from './router';

export const opsIntegrationsPlugin = createBackendPlugin({
  pluginId: 'ops-integrations',
  register(env) {
    env.registerInit({
      deps: {
        httpRouter: coreServices.httpRouter,
        httpAuth: coreServices.httpAuth,
        auth: coreServices.auth,
        permissions: coreServices.permissions,
        permissionsRegistry: coreServices.permissionsRegistry,
        discovery: coreServices.discovery,
        config: coreServices.rootConfig,
        logger: coreServices.logger,
      },
      async init({
        httpRouter,
        httpAuth,
        auth,
        permissions,
        permissionsRegistry,
        discovery,
        config,
        logger,
      }) {
        permissionsRegistry.addPermissions([
          opsIntegrationsReadPermission,
          opsLogsReadPermission,
          opsRedisReadPermission,
        ]);
        const mode = resolveAdapterMode(
          config.getOptionalString('opsIntegrations.mode'),
        );

        const defectDojo = new DefectDojoAdapter({
          mode,
          baseUrl: config.getOptionalString('opsIntegrations.defectDojo.url'),
          apiToken: config.getOptionalString(
            'opsIntegrations.defectDojo.token',
          ),
        });

        const jiraLinearB = new JiraLinearBAdapter({
          mode,
          jiraBaseUrl: config.getOptionalString('opsIntegrations.jira.url'),
          jiraToken: config.getOptionalString('opsIntegrations.jira.token'),
          linearBBaseUrl: config.getOptionalString(
            'opsIntegrations.linearB.url',
          ),
          linearBToken: config.getOptionalString(
            'opsIntegrations.linearB.token',
          ),
        });

        const lokiUrl = config.getOptionalString('opsIntegrations.logs.lokiUrl');
        const logs = new UnifiedLogsAdapter({
          mode,
          lokiUrl,
          kibanaUrl: config.getOptionalString('opsIntegrations.logs.kibanaUrl'),
          kibanaApiKey: config.getOptionalString(
            'opsIntegrations.logs.kibanaApiKey',
          ),
          splunkUrl: config.getOptionalString('opsIntegrations.logs.splunkUrl'),
          splunkToken: config.getOptionalString(
            'opsIntegrations.logs.splunkToken',
          ),
        });

        const lokiCfg = config.getOptionalConfig('opsIntegrations.logs.loki');
        const labelOverrides: Partial<LokiLabelConfig> = {};
        if (lokiCfg) {
          const nsLabel = lokiCfg.getOptionalString('namespaceLabel');
          const appLabel = lokiCfg.getOptionalString('appLabel');
          const podLabel = lokiCfg.getOptionalString('podLabel');
          const containerLabel = lokiCfg.getOptionalString('containerLabel');
          const dsUid = lokiCfg.getOptionalString('grafanaDatasourceUid');
          const ingressNamespaces = lokiCfg.getOptionalStringArray('ingressNamespaces');
          const ingressAppRegex = lokiCfg.getOptionalString('ingressAppRegex');
          const traceNamespaces = lokiCfg.getOptionalStringArray('traceNamespaces');

          if (nsLabel) labelOverrides.namespaceLabel = nsLabel;
          if (appLabel) labelOverrides.appLabel = appLabel;
          if (podLabel) labelOverrides.podLabel = podLabel;
          if (containerLabel) labelOverrides.containerLabel = containerLabel;
          if (dsUid) labelOverrides.grafanaDatasourceUid = dsUid;
          if (ingressNamespaces) labelOverrides.ingressNamespaces = ingressNamespaces;
          if (ingressAppRegex) labelOverrides.ingressAppRegex = ingressAppRegex;
          if (traceNamespaces) labelOverrides.traceNamespaces = traceNamespaces;
        }

        const loki = new LokiObservabilityAdapter({
          mode,
          lokiUrl,
          grafanaBaseUrl: config.getOptionalString('grafana.domain'),
          labels: labelOverrides,
        });

        const redisEnv =
          (config.getOptionalString(
            'opsIntegrations.redis.environment',
          ) as NonProdEnvironment) ?? 'uat';
        const redis = new RedisMetricsAdapter({
          mode,
          instanceName:
            config.getOptionalString('opsIntegrations.redis.instanceName') ??
            'uat-redis',
          environment: redisEnv,
        });

        const audit = new AuditClient(
          createGovernanceServiceAuditSink({
            logger,
            discovery,
            auth,
            logMessage: 'IDP ops audit event',
          }),
        );

        const router = await createOpsIntegrationsRouter({
          httpAuth,
          auth,
          permissions,
          logger,
          audit,
          defectDojo,
          jiraLinearB,
          logs,
          loki,
          redis,
        });

        httpRouter.use(router);
        httpRouter.addAuthPolicy({
          path: '/health',
          allow: 'unauthenticated',
        });
      },
    });
  },
});

export default opsIntegrationsPlugin;
export * from './types';
export { DefectDojoAdapter } from './adapters/DefectDojoAdapter';
export { JiraLinearBAdapter } from './adapters/JiraLinearBAdapter';
export {
  LokiObservabilityAdapter,
  parseAccessLogLine,
  redactSensitiveLogLine,
} from './adapters/LokiObservabilityAdapter';
export { UnifiedLogsAdapter } from './adapters/UnifiedLogsAdapter';
export { RedisMetricsAdapter } from './adapters/RedisMetricsAdapter';
export {
  createOpsIntegrationsRouter,
  opsIntegrationsReadPermission,
  opsLogsReadPermission,
  opsRedisReadPermission,
} from './router';
