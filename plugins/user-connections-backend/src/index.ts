import {
  coreServices,
  createBackendPlugin,
} from '@backstage/backend-plugin-api';
import { AuditClient } from '@internal/audit-client';
import { createUserConnectionsRouter } from './router';
import { TokenCipher, UserConnectionsStore } from './store';

export const userConnectionsPlugin = createBackendPlugin({
  pluginId: 'user-connections',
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
      },
      async init({
        httpRouter,
        logger,
        config,
        database,
        httpAuth,
        auth,
        permissions,
      }) {
        const db = await database.getClient();
        const encryptionKey =
          config.getOptionalString('userConnections.encryptionKey') ??
          config
            .getOptionalConfigArray('backend.auth.keys')?.[0]
            ?.getOptionalString('secret') ??
          'idp-local-dev-connections-key';

        const cipher = new TokenCipher(encryptionKey);
        const store = new UserConnectionsStore(db, cipher);
        const audit = new AuditClient({
          write: event => {
            logger.info('IDP User Connections audit event', {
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

        const router = await createUserConnectionsRouter({
          config,
          httpAuth,
          auth,
          permissions,
          audit,
          store,
          logger,
        });

        httpRouter.use(router);
        httpRouter.addAuthPolicy({
          path: '/health',
          allow: 'unauthenticated',
        });

        logger.info(
          'Initialized User Connections backend plugin (AES-256-GCM encrypted store)',
        );
      },
    });
  },
});

export default userConnectionsPlugin;
