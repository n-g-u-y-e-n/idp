import {
  AuthService,
  BackstageCredentials,
  coreServices,
  createBackendModule,
  DiscoveryService,
  LoggerService,
} from '@backstage/backend-plugin-api';
import { ANNOTATION_KUBERNETES_AUTH_PROVIDER } from '@backstage/plugin-kubernetes-common';
import {
  AuthenticationStrategy,
  AuthMetadata,
  ClusterDetails,
  kubernetesAuthStrategyExtensionPoint,
  KubernetesClustersSupplier,
  kubernetesClusterSupplierExtensionPoint,
  KubernetesCredential,
} from '@backstage/plugin-kubernetes-node';
import {
  PortalK8sCluster,
  resolvePortalOrGovernedK8sClusters,
} from '@internal/integration-core';
import type { Knex } from 'knex';

export const PORTAL_DB_X509_AUTH_PROVIDER = 'x509';

export class PortalDbX509AuthStrategy implements AuthenticationStrategy {
  async getCredential(
    clusterDetails: ClusterDetails,
  ): Promise<KubernetesCredential> {
    const cert = clusterDetails.authMetadata.clientCert;
    const key = clusterDetails.authMetadata.clientKey;
    if (!cert || !key) {
      throw new Error(
        `Cluster "${clusterDetails.name}" is missing x509 clientCert or clientKey`,
      );
    }
    return {
      type: 'x509 client certificate',
      cert,
      key,
    };
  }

  validateCluster(authMetadata: AuthMetadata): Error[] {
    const errors: Error[] = [];
    if (!authMetadata.clientCert) {
      errors.push(new Error('x509 auth provider requires clientCert'));
    }
    if (!authMetadata.clientKey) {
      errors.push(new Error('x509 auth provider requires clientKey'));
    }
    return errors;
  }

  presentAuthMetadata(_authMetadata: AuthMetadata): AuthMetadata {
    // Never expose client certificate or private key in public API responses.
    return {};
  }
}

export function toBackstageClusterDetails(
  cluster: PortalK8sCluster,
): ClusterDetails {
  let authMetadata: AuthMetadata;
  if (cluster.serviceAccountToken) {
    authMetadata = {
      [ANNOTATION_KUBERNETES_AUTH_PROVIDER]: 'serviceAccount',
      serviceAccountToken: cluster.serviceAccountToken,
    };
  } else if (cluster.clientCert && cluster.clientKey) {
    authMetadata = {
      [ANNOTATION_KUBERNETES_AUTH_PROVIDER]: PORTAL_DB_X509_AUTH_PROVIDER,
      clientCert: cluster.clientCert,
      clientKey: cluster.clientKey,
    };
  } else {
    authMetadata = {
      [ANNOTATION_KUBERNETES_AUTH_PROVIDER]: 'serviceAccount',
    };
  }

  return {
    name: cluster.name,
    title: cluster.title,
    url: cluster.url,
    authMetadata,
    skipTLSVerify: cluster.skipTLSVerify,
    ...(cluster.caData ? { caData: cluster.caData } : {}),
  };
}

export interface PortalDbClusterSupplierOptions {
  defaultSupplier: KubernetesClustersSupplier;
  getDb: () => Promise<Knex>;
  logger: LoggerService;
  discovery?: DiscoveryService;
  auth?: AuthService;
  refreshIntervalMs?: number;
  enabled?: boolean;
  now?: () => number;
}

export class PortalDbClusterSupplier implements KubernetesClustersSupplier {
  private readonly refreshIntervalMs: number;
  private readonly enabled: boolean;
  private readonly now: () => number;
  private cachedDbClusters: ClusterDetails[] = [];
  private cacheExpiresAt = 0;
  private inFlight?: Promise<ClusterDetails[]>;

  constructor(private readonly options: PortalDbClusterSupplierOptions) {
    this.refreshIntervalMs = Math.max(
      1_000,
      options.refreshIntervalMs ?? 60_000,
    );
    this.enabled = options.enabled ?? true;
    this.now = options.now ?? Date.now;
  }

  private async getDbClusters(): Promise<ClusterDetails[]> {
    if (!this.enabled) {
      return [];
    }
    if (this.now() < this.cacheExpiresAt) {
      return this.cachedDbClusters;
    }
    if (!this.inFlight) {
      this.inFlight = (async () => {
        try {
          const db = await this.options.getDb();
          const rows = await resolvePortalOrGovernedK8sClusters({
            discovery: this.options.discovery,
            auth: this.options.auth,
            db,
            logger: this.options.logger,
          });
          const mapped = rows.map(toBackstageClusterDetails);
          this.cachedDbClusters = mapped;
          this.cacheExpiresAt = this.now() + this.refreshIntervalMs;
          return mapped;
        } catch (err) {
          this.options.logger.warn(
            `Portal DB Kubernetes cluster refresh failed: ${err instanceof Error ? err.message : String(err)}`,
          );
          // Back off briefly to avoid hammering an unavailable DB while preserving last known clusters.
          this.cacheExpiresAt = this.now() + Math.min(this.refreshIntervalMs, 10_000);
          return this.cachedDbClusters;
        } finally {
          this.inFlight = undefined;
        }
      })();
    }
    return this.inFlight;
  }

  async getClusters(options: {
    credentials: BackstageCredentials;
  }): Promise<ClusterDetails[]> {
    const [configClusters, dbClusters] = await Promise.all([
      this.options.defaultSupplier.getClusters(options),
      this.getDbClusters(),
    ]);

    const merged = new Map<string, ClusterDetails>();
    for (const cluster of configClusters) {
      merged.set(cluster.name, cluster);
    }
    for (const cluster of dbClusters) {
      if (!merged.has(cluster.name)) {
        merged.set(cluster.name, cluster);
      }
    }
    return Array.from(merged.values());
  }
}

export const kubernetesModulePortalDb = createBackendModule({
  pluginId: 'kubernetes',
  moduleId: 'portal-db',
  register(reg) {
    reg.registerInit({
      deps: {
        clusterSupplier: kubernetesClusterSupplierExtensionPoint,
        authStrategy: kubernetesAuthStrategyExtensionPoint,
        config: coreServices.rootConfig,
        database: coreServices.database,
        discovery: coreServices.discovery,
        auth: coreServices.auth,
        logger: coreServices.logger,
      },
      async init({
        clusterSupplier,
        authStrategy,
        config,
        database,
        discovery,
        auth,
        logger,
      }) {
        authStrategy.addAuthStrategy(
          PORTAL_DB_X509_AUTH_PROVIDER,
          new PortalDbX509AuthStrategy(),
        );

        const enabled =
          config.getOptionalBoolean('kubernetes.portalDb.enabled') ?? true;
        const refreshSeconds =
          config.getOptionalNumber(
            'kubernetes.portalDb.refreshIntervalSeconds',
          ) ?? 60;

        let dbPromise: Promise<Knex> | undefined;
        const getDb = () => {
          if (!dbPromise) {
            dbPromise = database.getClient();
          }
          return dbPromise;
        };

        clusterSupplier.addClusterSupplier(async ({ getDefault }) => {
          const defaultSupplier = await getDefault();
          return new PortalDbClusterSupplier({
            defaultSupplier,
            getDb,
            discovery,
            auth,
            logger,
            enabled,
            refreshIntervalMs: refreshSeconds * 1000,
          });
        });

        logger.info(
          `Registered Kubernetes portal-db cluster supplier (enabled=${enabled}, refresh=${refreshSeconds}s)`,
        );
      },
    });
  },
});

export default kubernetesModulePortalDb;
