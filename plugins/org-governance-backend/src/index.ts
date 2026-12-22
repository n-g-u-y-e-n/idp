import {
  coreServices,
  createBackendPlugin,
} from '@backstage/backend-plugin-api';
import { eventsServiceRef } from '@backstage/plugin-events-node';
import { AuditClient } from '@internal/audit-client';
import { GovernanceCipher } from './crypto';
import { LegacyPortalMigrator } from './legacyMigration';
import {
  createOrgGovernanceRouter,
  fetchExistingUatClaims,
  forwardLegacyUserConnections,
  ORG_GOVERNANCE_CATALOG_DELTA_TOPIC,
  ORG_GOVERNANCE_RBAC_UPDATED_TOPIC,
  ORG_GOVERNANCE_PERMISSIONS,
  orgGovernanceAuditReadPermission,
  orgGovernanceMigrationExecutePermission,
  orgGovernanceOrgWritePermission,
  orgGovernanceOwnershipWritePermission,
  orgGovernanceRbacReadPermission,
  orgGovernanceRbacWritePermission,
  orgGovernanceReadPermission,
} from './router';
import { OrgGovernanceStore } from './store';

export const orgGovernancePlugin = createBackendPlugin({
  pluginId: 'org-governance',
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
        permissionsRegistry: coreServices.permissionsRegistry,
        discovery: coreServices.discovery,
        events: eventsServiceRef,
      },
      async init({
        httpRouter,
        logger,
        config,
        database,
        httpAuth,
        auth,
        permissions,
        permissionsRegistry,
        discovery,
        events,
      }) {
        permissionsRegistry.addPermissions(ORG_GOVERNANCE_PERMISSIONS);
        const db = await database.getClient();
        const secret =
          config.getOptionalString('orgGovernance.encryptionKey') ??
          config
            .getOptionalConfigArray('backend.auth.keys')?.[0]
            ?.getOptionalString('secret') ??
          'idp-org-governance-default-dev-key';

        const cipher = new GovernanceCipher(secret);
        const store = new OrgGovernanceStore(db, cipher);
        await store.ensureSchema();

        const audit = new AuditClient({
          write: async event => {
            logger.info('IDP Org Governance audit event', {
              eventId: event.eventId,
              timestampUtc: event.timestampUtc,
              actor: event.actor,
              action: event.action,
              resourceType: event.resourceType,
              resourceId: event.resourceId,
              environment: event.environment,
              result: event.result,
            });
            await store.insertAuditEvent({
              eventId: event.eventId,
              occurredAt: event.timestampUtc,
              actor: event.actor,
              action: event.action,
              resourceType: event.resourceType,
              resourceId: event.resourceId,
              environment: event.environment,
              result: event.result,
              correlationId: event.correlationId,
              metadata: event.metadata,
            });
          },
        });

        const router = await createOrgGovernanceRouter({
          store,
          sourceDb: db,
          config,
          logger,
          httpAuth,
          auth,
          permissions,
          discovery,
          events,
          audit,
        });

        httpRouter.use(router);
        httpRouter.addAuthPolicy({
          path: '/health',
          allow: 'unauthenticated',
        });

        const autoMigrate =
          config.getOptionalBoolean('orgGovernance.autoMigrateLegacyOnStartup') ??
          false;
        if (autoMigrate) {
          setImmediate(async () => {
            try {
              const existingClaims = await fetchExistingUatClaims({
                discovery,
                auth,
              });
              const migrator = new LegacyPortalMigrator({
                sourceDb: db,
                store,
                legacyEncryptionKey:
                  config.getOptionalString('orgGovernance.legacyEncryptionKey') ??
                  process.env.LEGACY_PORTAL_ENCRYPTION_KEY,
                existingClaims,
                onImportUserConnections: items =>
                  forwardLegacyUserConnections(
                    { discovery, auth, logger },
                    items,
                  ),
                logger,
              });
              await migrator.run();
              await events.publish({
                topic: ORG_GOVERNANCE_CATALOG_DELTA_TOPIC,
                eventPayload: {
                  reason: 'startup-legacy-migration',
                  occurredAt: new Date().toISOString(),
                },
              });
            } catch (err) {
              logger.warn(
                `Startup legacy portal migration skipped/failed: ${err instanceof Error ? err.message : String(err)}`,
              );
            }
          });
        }

        logger.info('Initialized Org Governance & RBAC Control Plane plugin');
      },
    });
  },
});

export default orgGovernancePlugin;
export * from './crypto';
export * from './store';
export * from './legacyMigration';
export {
  createOrgGovernanceRouter,
  ORG_GOVERNANCE_CATALOG_DELTA_TOPIC,
  ORG_GOVERNANCE_RBAC_UPDATED_TOPIC,
  ORG_GOVERNANCE_PERMISSIONS,
  orgGovernanceReadPermission,
  orgGovernanceOrgWritePermission,
  orgGovernanceOwnershipWritePermission,
  orgGovernanceRbacReadPermission,
  orgGovernanceRbacWritePermission,
  orgGovernanceAuditReadPermission,
  orgGovernanceMigrationExecutePermission,
};
