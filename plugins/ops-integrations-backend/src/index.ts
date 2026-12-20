import {
  coreServices,
  createBackendPlugin,
} from '@backstage/backend-plugin-api';
import { AuditClient } from '@internal/audit-client';
import { resolveAdapterMode } from '@internal/integration-core';
import { NonProdEnvironment } from '@internal/shared-types';
import { DefectDojoAdapter } from './adapters/DefectDojoAdapter';
import { JiraLinearBAdapter } from './adapters/JiraLinearBAdapter';
import { RedisMetricsAdapter } from './adapters/RedisMetricsAdapter';
import { UnifiedLogsAdapter } from './adapters/UnifiedLogsAdapter';
import { createOpsIntegrationsRouter } from './router';

export const opsIntegrationsPlugin = createBackendPlugin({
  pluginId: 'ops-integrations',
  register(env) {
    env.registerInit({
      deps: {
        httpRouter: coreServices.httpRouter,
        httpAuth: coreServices.httpAuth,
        auth: coreServices.auth,
        permissions: coreServices.permissions,
        config: coreServices.rootConfig,
        logger: coreServices.logger,
      },
      async init({
        httpRouter,
        httpAuth,
        auth,
        permissions,
        config,
        logger,
      }) {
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

        const logs = new UnifiedLogsAdapter({
          mode,
          lokiUrl: config.getOptionalString('opsIntegrations.logs.lokiUrl'),
          kibanaUrl: config.getOptionalString('opsIntegrations.logs.kibanaUrl'),
          kibanaApiKey: config.getOptionalString(
            'opsIntegrations.logs.kibanaApiKey',
          ),
          splunkUrl: config.getOptionalString('opsIntegrations.logs.splunkUrl'),
          splunkToken: config.getOptionalString(
            'opsIntegrations.logs.splunkToken',
          ),
        });

        const redisEnv =
          (config.getOptionalString(
            'opsIntegrations.redis.environment',
          ) as NonProdEnvironment) ?? 'uat';
        const redis = new RedisMetricsAdapter({
          mode,
          instanceName:
            config.getOptionalString('opsIntegrations.redis.instanceName') ??
            'ocb-uat-redis',
          environment: redisEnv,
        });

        const audit = new AuditClient({
          write: event => {
            logger.info('IDP ops audit event', {
              eventId: event.eventId,
              timestampUtc: event.timestampUtc,
              actor: event.actor,
              action: event.action,
              resourceType: event.resourceType,
              resourceId: event.resourceId,
              environment: event.environment,
              result: event.result,
              correlationId: event.correlationId,
            });
          },
        });

        const router = await createOpsIntegrationsRouter({
          httpAuth,
          auth,
          permissions,
          logger,
          audit,
          defectDojo,
          jiraLinearB,
          logs,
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
export { UnifiedLogsAdapter } from './adapters/UnifiedLogsAdapter';
export { RedisMetricsAdapter } from './adapters/RedisMetricsAdapter';
export {
  createOpsIntegrationsRouter,
  opsIntegrationsReadPermission,
  opsLogsReadPermission,
  opsRedisReadPermission,
} from './router';
