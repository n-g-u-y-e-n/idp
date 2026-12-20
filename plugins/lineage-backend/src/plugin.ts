import {
  coreServices,
  createBackendPlugin,
} from '@backstage/backend-plugin-api';
import { AuditClient } from '@internal/audit-client';
import { LineageDatabase } from './database/LineageDatabase';
import { createLineageRouter } from './service/router';

export const lineagePlugin = createBackendPlugin({
  pluginId: 'lineage',
  register(env) {
    env.registerInit({
      deps: {
        httpRouter: coreServices.httpRouter,
        httpAuth: coreServices.httpAuth,
        auth: coreServices.auth,
        discovery: coreServices.discovery,
        permissions: coreServices.permissions,
        database: coreServices.database,
        logger: coreServices.logger,
      },
      async init({
        httpRouter,
        httpAuth,
        auth,
        discovery,
        permissions,
        database,
        logger,
      }) {
        const knex = await database.getClient();
        const lineageDb = new LineageDatabase(knex);
        await lineageDb.applyMigrations();

        const audit = new AuditClient({
          write: event => {
            logger.info('IDP audit event', { audit: event });
          },
        });

        const router = await createLineageRouter({
          database: lineageDb,
          logger,
          httpAuth,
          auth,
          discovery,
          permissions,
          audit,
        });

        httpRouter.use(router);
        // Only /health is unauthenticated for Kubernetes liveness/readiness probes
        httpRouter.addAuthPolicy({
          path: '/health',
          allow: 'unauthenticated',
        });
      },
    });
  },
});

export default lineagePlugin;
