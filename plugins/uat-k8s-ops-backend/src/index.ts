import {
  coreServices,
  createBackendPlugin,
} from '@backstage/backend-plugin-api';
import { AuditClient } from '@internal/audit-client';
import { CatalogClaimsStore } from './claimsStore';
import { createUatK8sOpsRouter } from './router';

export const uatK8sOpsPlugin = createBackendPlugin({
  pluginId: 'uat-k8s-ops',
  register(env) {
    env.registerInit({
      deps: {
        httpRouter: coreServices.httpRouter,
        logger: coreServices.logger,
        config: coreServices.rootConfig,
        database: coreServices.database,
        httpAuth: coreServices.httpAuth,
        auth: coreServices.auth,
        permissions: coreServices.permissions,
        discovery: coreServices.discovery,
      },
      async init({
        httpRouter,
        logger,
        config,
        database,
        httpAuth,
        auth,
        permissions,
        discovery,
      }) {
        const db = await database.getClient();
        const claimsStore = new CatalogClaimsStore(db);
        const audit = new AuditClient({
          write: event => {
            logger.info('IDP UAT K8s Ops audit event', {
              eventId: event.eventId,
              timestampUtc: event.timestampUtc,
              actor: event.actor,
              action: event.action,
              resourceType: event.resourceType,
              resourceId: event.resourceId,
              environment: event.environment,
              result: event.result,
            });
          },
        });

        const router = await createUatK8sOpsRouter({
          config,
          logger,
          httpAuth,
          auth,
          permissions,
          discovery,
          audit,
          claimsStore,
          db,
        });

        httpRouter.use(router);
        httpRouter.addAuthPolicy({
          path: '/health',
          allow: 'unauthenticated',
        });

        logger.info(
          'Initialized UAT K8s & Argo CD Ops backend plugin (read-only, non-prod only)',
        );
      },
    });
  },
});

export default uatK8sOpsPlugin;
