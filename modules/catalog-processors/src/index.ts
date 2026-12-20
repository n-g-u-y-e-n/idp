import {
  coreServices,
  createBackendModule,
} from '@backstage/backend-plugin-api';
import {
  Entity,
  getCompoundEntityRef,
  parseEntityRef,
} from '@backstage/catalog-model';
import { LocationSpec } from '@backstage/plugin-catalog-common';
import {
  CatalogProcessor,
  CatalogProcessorEmit,
  catalogProcessingExtensionPoint,
  processingResult,
} from '@backstage/plugin-catalog-node';
import {
  DirectionalRelationType,
  IDP_ANNOTATIONS,
  INVERSE_RELATION_MAP,
} from '@internal/shared-types';

const CUSTOM_DATAFLOW_SPEC_FIELDS: Array<{
  field: Exclude<DirectionalRelationType, 'dependsOn'>;
  defaultTargetKind: string;
}> = [
  { field: 'producesTo', defaultTargetKind: 'Resource' },
  { field: 'consumesFrom', defaultTargetKind: 'Resource' },
  { field: 'readsFrom', defaultTargetKind: 'Resource' },
  { field: 'writesTo', defaultTargetKind: 'Resource' },
  { field: 'callsExternal', defaultTargetKind: 'Resource' },
];

/**
 * Emits first-class Backstage directional lineage relations (producesTo/consumesFrom,
 * readsFrom/writesTo, callsExternal) plus their inverse pairs into Backstage's native
 * catalog relations table.
 */
export class DataFlowRelationProcessor implements CatalogProcessor {
  getProcessorName(): string {
    return 'DataFlowRelationProcessor';
  }

  async postProcessEntity(
    entity: Entity,
    _location: LocationSpec,
    emit: CatalogProcessorEmit,
  ): Promise<Entity> {
    const selfRef = getCompoundEntityRef(entity);
    const spec = (entity.spec ?? {}) as Record<string, unknown>;

    for (const { field, defaultTargetKind } of CUSTOM_DATAFLOW_SPEC_FIELDS) {
      const rawRefs = spec[field];
      if (!Array.isArray(rawRefs)) {
        continue;
      }
      const inverseType = INVERSE_RELATION_MAP[field];

      for (const rawTarget of rawRefs) {
        if (typeof rawTarget !== 'string' || !rawTarget.trim()) {
          continue;
        }
        const targetRef = parseEntityRef(rawTarget.trim(), {
          defaultKind: defaultTargetKind,
          defaultNamespace: selfRef.namespace,
        });

        emit(
          processingResult.relation({
            source: selfRef,
            type: field,
            target: targetRef,
          }),
        );
        emit(
          processingResult.relation({
            source: targetRef,
            type: inverseType,
            target: selfRef,
          }),
        );
      }
    }

    return entity;
  }
}

/**
 * Enforces Observed -> Claimed -> Governed provenance tagging without breaking catalog ingestion
 * when metadata is incomplete (SRS Section 7 & Section 18: no last-write-wins destruction).
 */
export class ObservedClaimedReconcilerProcessor implements CatalogProcessor {
  getProcessorName(): string {
    return 'ObservedClaimedReconcilerProcessor';
  }

  async preProcessEntity(
    entity: Entity,
    location: LocationSpec,
  ): Promise<Entity> {
    const annotations: Record<string, string> = {
      ...(entity.metadata.annotations ?? {}),
    };

    if (!annotations[IDP_ANNOTATIONS.PROVENANCE]) {
      const isObservedLocation =
        location.type.startsWith('uat-k8s') ||
        location.type.startsWith('lineage-runtime') ||
        location.type.startsWith('gitlab-ast');
      annotations[IDP_ANNOTATIONS.PROVENANCE] = isObservedLocation
        ? 'observed'
        : 'claimed';
    }

    if (entity.kind === 'Component') {
      const owner = typeof entity.spec?.owner === 'string' ? entity.spec.owner : '';
      if (!owner || owner.includes('observed-unowned') || owner.includes('unclaimed')) {
        annotations[IDP_ANNOTATIONS.RECONCILIATION_STATUS] = 'needs-owner';
      } else if (annotations[IDP_ANNOTATIONS.PROVENANCE] === 'claimed') {
        annotations[IDP_ANNOTATIONS.RECONCILIATION_STATUS] = 'claimed-ok';
      } else {
        annotations[IDP_ANNOTATIONS.RECONCILIATION_STATUS] = 'observed-only';
      }
    }

    return {
      ...entity,
      metadata: {
        ...entity.metadata,
        annotations,
      },
    };
  }
}

export const catalogModuleIdpProcessors = createBackendModule({
  pluginId: 'catalog',
  moduleId: 'idp-dataflow-processors',
  register(env) {
    env.registerInit({
      deps: {
        catalog: catalogProcessingExtensionPoint,
        logger: coreServices.logger,
      },
      async init({ catalog, logger }) {
        logger.info(
          'Registering DataFlowRelationProcessor and ObservedClaimedReconcilerProcessor',
        );
        catalog.addProcessor(new ObservedClaimedReconcilerProcessor());
        catalog.addProcessor(new DataFlowRelationProcessor());
      },
    });
  },
});

export default catalogModuleIdpProcessors;
