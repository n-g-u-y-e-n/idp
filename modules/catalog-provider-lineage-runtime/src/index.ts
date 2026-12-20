import {
  AuthService,
  coreServices,
  createBackendModule,
  DiscoveryService,
  LoggerService,
  SchedulerService,
} from '@backstage/backend-plugin-api';
import {
  catalogProcessingExtensionPoint,
  EntityProvider,
  EntityProviderConnection,
} from '@backstage/plugin-catalog-node';
import { resolveAdapterMode } from '@internal/integration-core';
import { LineageServiceClient } from '@internal/plugin-lineage-backend';
import { RuntimeLineageCollector } from './collector';
import { mapRuntimeLineageSnapshot } from './mapper';

export class RuntimeLineageEntityProvider implements EntityProvider {
  private connection?: EntityProviderConnection;

  constructor(
    private readonly options: {
      clusterName: string;
      collector: RuntimeLineageCollector;
      lineageClient: LineageServiceClient;
      logger: LoggerService;
      scheduler: SchedulerService;
      frequencyMinutes: number;
    },
  ) {}

  getProviderName(): string {
    return `lineage-runtime:${this.options.clusterName}`;
  }

  async connect(connection: EntityProviderConnection): Promise<void> {
    this.connection = connection;

    await this.options.scheduler.scheduleTask({
      id: `idp:lineage-runtime:${this.options.clusterName}`,
      frequency: { minutes: this.options.frequencyMinutes },
      timeout: { minutes: 5 },
      initialDelay: { seconds: 8 },
      fn: async () => {
        await this.refresh();
      },
    });
  }

  async refresh(): Promise<void> {
    if (!this.connection) {
      throw new Error('RuntimeLineageEntityProvider is not connected');
    }

    const snapshot = await this.options.collector.collectSnapshot();
    const mapped = mapRuntimeLineageSnapshot(snapshot);

    await this.connection.applyMutation({
      type: 'full',
      entities: mapped.entities.map(entity => ({
        entity,
        locationKey: this.getProviderName(),
      })),
    });

    try {
      await this.options.lineageClient.publishBatch({
        providerName: this.getProviderName(),
        nodes: mapped.nodes,
        edges: mapped.edges,
      });
    } catch (error) {
      this.options.logger.warn(
        `Catalog updated from ${this.getProviderName()}, lineage publish deferred: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    this.options.logger.info(
      `Runtime lineage (${this.options.clusterName}) synced ${mapped.entities.length} resources and ${mapped.edges.length} edges`,
    );
  }
}

export const catalogModuleLineageRuntimeProvider = createBackendModule({
  pluginId: 'catalog',
  moduleId: 'lineage-runtime-entity-provider',
  register(env) {
    env.registerInit({
      deps: {
        catalog: catalogProcessingExtensionPoint,
        config: coreServices.rootConfig,
        logger: coreServices.logger,
        scheduler: coreServices.scheduler,
        discovery: coreServices.discovery,
        auth: coreServices.auth,
      },
      async init({ catalog, config, logger, scheduler, discovery, auth }) {
        const enabled =
          config.getOptionalBoolean('idp.observed.runtimeLineage.enabled') ??
          true;
        if (!enabled) {
          return;
        }

        const mode = resolveAdapterMode(
          config.getOptionalString('idp.observed.mode'),
        );
        const clusterName =
          config.getOptionalString('idp.observed.runtimeLineage.clusterName') ??
          'ocb-uat-kafka';
        const kafkaBrokers =
          config.getOptionalStringArray(
            'idp.observed.runtimeLineage.kafkaBrokers',
          ) ?? [];
        const frequencyMinutes =
          config.getOptionalNumber(
            'idp.observed.runtimeLineage.frequencyMinutes',
          ) ?? 15;

        const collector = new RuntimeLineageCollector({
          clusterName,
          mode,
          kafkaBrokers,
          kafkaClientId: config.getOptionalString(
            'idp.observed.runtimeLineage.kafkaClientId',
          ),
          kafkaUsername: config.getOptionalString(
            'idp.observed.runtimeLineage.kafkaUsername',
          ),
          kafkaPassword: config.getOptionalString(
            'idp.observed.runtimeLineage.kafkaPassword',
          ),
          otelSummaryEndpoint: config.getOptionalString(
            'idp.observed.runtimeLineage.otelSummaryEndpoint',
          ),
          fixturePath: config.getOptionalString(
            'idp.observed.runtimeLineage.fixturePath',
          ),
          logger,
        });

        const lineageClient = new LineageServiceClient({
          discovery: discovery as DiscoveryService,
          auth: auth as AuthService,
          logger,
        });

        catalog.addEntityProvider(
          new RuntimeLineageEntityProvider({
            clusterName,
            collector,
            lineageClient,
            logger,
            scheduler,
            frequencyMinutes,
          }),
        );
      },
    });
  },
});

export default catalogModuleLineageRuntimeProvider;
export { mapRuntimeLineageSnapshot } from './mapper';
export { RuntimeLineageCollector } from './collector';
export * from './types';
