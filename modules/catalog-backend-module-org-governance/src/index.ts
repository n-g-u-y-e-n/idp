import {
  coreServices,
  createBackendModule,
} from '@backstage/backend-plugin-api';
import { catalogProcessingExtensionPoint } from '@backstage/plugin-catalog-node';
import { eventsServiceRef } from '@backstage/plugin-events-node';
import {
  BROWNFIELD_INVENTORY_PROVIDER_ID,
  BrownfieldInventoryEntityProvider,
  buildBrownfieldInventoryEntities,
} from './BrownfieldInventoryEntityProvider';
import {
  normalizeBackstageApiType,
  synthesizeApiDefinition,
} from './openapiSynthesizer';
import {
  buildOrgCatalogEntities,
  ORG_ENTITY_PROVIDER_ID,
  OrgEntityProvider,
} from './OrgEntityProvider';
import {
  applyOwnershipResolutionToEntity,
  globMatchesPath,
  OwnershipResolutionProcessor,
} from './OwnershipResolutionProcessor';
import {
  isEntityContributorCondition,
  isEntityContributorRule,
} from './permissionRules';

const ORG_GOVERNANCE_CATALOG_DELTA_TOPIC = 'org-governance.catalog-delta';

export const catalogModuleOrgGovernance = createBackendModule({
  pluginId: 'catalog',
  moduleId: 'org-governance',
  register(reg) {
    reg.registerInit({
      deps: {
        catalog: catalogProcessingExtensionPoint,
        permissionsRegistry: coreServices.permissionsRegistry,
        discovery: coreServices.discovery,
        auth: coreServices.auth,
        logger: coreServices.logger,
        scheduler: coreServices.scheduler,
        events: eventsServiceRef,
      },
      async init({
        catalog,
        permissionsRegistry,
        discovery,
        auth,
        logger,
        scheduler,
        events,
      }) {
        permissionsRegistry.addPermissionRules([isEntityContributorRule]);
        const orgProvider = new OrgEntityProvider(discovery, auth, logger);
        const brownfieldProvider = new BrownfieldInventoryEntityProvider(
          discovery,
          auth,
          logger,
        );
        const ownershipProcessor = new OwnershipResolutionProcessor(
          discovery,
          auth,
          logger,
        );

        catalog.addEntityProvider(orgProvider);
        catalog.addEntityProvider(brownfieldProvider);
        catalog.addProcessor(ownershipProcessor);

        await events.subscribe({
          id: 'catalog-org-governance-delta-subscriber',
          topics: [ORG_GOVERNANCE_CATALOG_DELTA_TOPIC],
          async onEvent(params) {
            ownershipProcessor.invalidateCache();
            const payload = (params.eventPayload ?? {}) as { reason?: string };
            await orgProvider.sync();
            if (
              payload.reason === 'legacy-migration-completed' ||
              payload.reason === 'startup-legacy-migration' ||
              payload.reason?.startsWith('ownership-rule') ||
              payload.reason?.startsWith('claim-')
            ) {
              await brownfieldProvider.sync();
            }
          },
        });

        await scheduler.scheduleTask({
          id: 'org-governance-catalog-sync',
          frequency: { minutes: 3 },
          timeout: { minutes: 2 },
          initialDelay: { seconds: 3 },
          fn: async () => {
            await orgProvider.sync();
            await brownfieldProvider.sync();
          },
        });

        logger.info(
          'Registered OrgEntityProvider, BrownfieldInventoryEntityProvider, and OwnershipResolutionProcessor',
        );
      },
    });
  },
});

export default catalogModuleOrgGovernance;
export {
  ORG_ENTITY_PROVIDER_ID,
  OrgEntityProvider,
  buildOrgCatalogEntities,
  BROWNFIELD_INVENTORY_PROVIDER_ID,
  BrownfieldInventoryEntityProvider,
  buildBrownfieldInventoryEntities,
  OwnershipResolutionProcessor,
  applyOwnershipResolutionToEntity,
  globMatchesPath,
  synthesizeApiDefinition,
  normalizeBackstageApiType,
  isEntityContributorRule,
  isEntityContributorCondition,
};
