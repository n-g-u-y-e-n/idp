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
import { UatK8sCollector } from './collector';
import { mapUatClusterSnapshot } from './mapper';

export class UatK8sEntityProvider implements EntityProvider {
  private connection?: EntityProviderConnection;

  constructor(
    private readonly options: {
      clusterName: string;
      collector: UatK8sCollector;
      excludedServices: string[];
      lineageClient: LineageServiceClient;
      logger: LoggerService;
      scheduler: SchedulerService;
      frequencyMinutes: number;
    },
  ) {}

  getProviderName(): string {
    return `uat-k8s:${this.options.clusterName}`;
  }

  async connect(connection: EntityProviderConnection): Promise<void> {
    this.connection = connection;

    await this.options.scheduler.scheduleTask({
      id: `idp:uat-k8s-discovery:${this.options.clusterName}`,
      frequency: { minutes: this.options.frequencyMinutes },
      timeout: { minutes: 5 },
      initialDelay: { seconds: 5 },
      fn: async () => {
        await this.refresh();
      },
    });
  }

  /**
   * Runs one discovery cycle. On collection failure, aborts WITHOUT calling applyMutation
   * so existing catalog entities are never wiped or replaced with stale data.
   */
  async refresh(): Promise<void> {
    if (!this.connection) {
      throw new Error('UatK8sEntityProvider is not connected');
    }

    const snapshot = await this.options.collector.collectSnapshot();
    const mapped = mapUatClusterSnapshot(
      snapshot,
      this.options.excludedServices,
    );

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
        `Catalog updated from ${this.getProviderName()}, but lineage-backend publish deferred: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    this.options.logger.info(
      `UAT K8s discovery (${this.options.clusterName}) synced ${mapped.entities.length} entities and ${mapped.edges.length} edges`,
    );
  }
}

export const catalogModuleUatK8sProvider = createBackendModule({
  pluginId: 'catalog',
  moduleId: 'uat-k8s-entity-provider',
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
          config.getOptionalBoolean('idp.observed.uatK8s.enabled') ?? true;
        if (!enabled) {
          logger.info('UAT K8s EntityProvider is disabled by configuration');
          return;
        }

        const mode = resolveAdapterMode(
          config.getOptionalString('idp.observed.mode'),
        );
        const clusterName =
          config.getOptionalString('idp.observed.uatK8s.clusterName') ??
          'ocb-uat-k8s';
        const namespaces = config.getOptionalStringArray(
          'idp.observed.uatK8s.namespaces',
        ) ?? ['payment-uat', 'integration-uat'];
        const excludedServices =
          config.getOptionalStringArray('idp.observed.excludedServices') ?? [];
        const frequencyMinutes =
          config.getOptionalNumber('idp.observed.uatK8s.frequencyMinutes') ??
          15;

        const collector = new UatK8sCollector({
          clusterName,
          mode,
          namespaces,
          fixturePath: config.getOptionalString(
            'idp.observed.uatK8s.fixturePath',
          ),
          kubeconfigPath: config.getOptionalString(
            'idp.observed.uatK8s.kubeconfigPath',
          ),
          apiUrl: config.getOptionalString('idp.observed.uatK8s.apiUrl'),
          serviceAccountToken: config.getOptionalString(
            'idp.observed.uatK8s.serviceAccountToken',
          ),
          skipTlsVerify: config.getOptionalBoolean(
            'idp.observed.uatK8s.skipTlsVerify',
          ),
          logger,
        });

        const lineageClient = new LineageServiceClient({
          discovery: discovery as DiscoveryService,
          auth: auth as AuthService,
          logger,
        });

        const provider = new UatK8sEntityProvider({
          clusterName,
          collector,
          excludedServices,
          lineageClient,
          logger,
          scheduler,
          frequencyMinutes,
        });

        catalog.addEntityProvider(provider);
      },
    });
  },
});

export default catalogModuleUatK8sProvider;
export { mapUatClusterSnapshot } from './mapper';
export { UatK8sCollector } from './collector';
export * from './types';
