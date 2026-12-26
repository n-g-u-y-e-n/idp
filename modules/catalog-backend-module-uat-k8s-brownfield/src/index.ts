import {
  AuthService,
  coreServices,
  createBackendModule,
  DiscoveryService,
  LoggerService,
  RootConfigService,
  SchedulerService,
} from '@backstage/backend-plugin-api';
import { CatalogClient } from '@backstage/catalog-client';
import {
  ANNOTATION_LOCATION,
  ANNOTATION_ORIGIN_LOCATION,
  ComponentEntity,
  DEFAULT_NAMESPACE,
} from '@backstage/catalog-model';
import {
  catalogProcessingExtensionPoint,
  EntityProvider,
  EntityProviderConnection,
} from '@backstage/plugin-catalog-node';
import {
  DEFAULT_EXCLUDED_NAMESPACES,
  extractGitLabProjectSlug,
  isIstioWaypointDeployment,
  mergeNonProdClusters,
  NonProdK8sClusterConfig,
  ReadOnlyNonProdK8sClient,
  resolvePortalOrGovernedK8sClusters,
} from '@internal/integration-core';
import type { Knex } from 'knex';
import {
  IDP_ANNOTATIONS,
  sanitizeEntityName,
} from '@internal/shared-types';

const PROVIDER_ID = 'uat-k8s-brownfield';

interface WorkloadClaim {
  workloadName: string;
  owner: string;
  system?: string;
  domain?: string;
  architectureLayer?: string;
  criticality?: string;
  dataClassification?: string;
  claimedBy: string;
  claimedAt: string;
}

export function readConfiguredNonProdClusters(
  config: RootConfigService,
  logger: LoggerService,
): NonProdK8sClusterConfig[] {
  const methods =
    config.getOptionalConfigArray('kubernetes.clusterLocatorMethods') ?? [];
  const clusters: NonProdK8sClusterConfig[] = [];

  for (const method of methods) {
    if (method.getOptionalString('type') !== 'config') {
      continue;
    }
    const items = method.getOptionalConfigArray('clusters') ?? [];
    for (const item of items) {
      const name = item.getOptionalString('name');
      const url = item.getOptionalString('url');
      if (!name || !url) {
        continue;
      }
      const envRaw =
        item.getOptionalString('customMeta.environment') ??
        (name.includes('sit') ? 'sit' : name.includes('dev') ? 'dev' : 'uat');
      const environment: 'dev' | 'sit' | 'uat' =
        envRaw === 'dev' || envRaw === 'sit' ? envRaw : 'uat';
      try {
        // Validate non-prod target eagerly
        clusters.push({
          name,
          title: item.getOptionalString('title') ?? name,
          url,
          serviceAccountToken: item.getOptionalString('serviceAccountToken'),
          caData: item.getOptionalString('caData'),
          skipTLSVerify: item.getOptionalBoolean('skipTLSVerify') ?? false,
          environment,
        });
      } catch (err) {
        logger.warn(
          `Skipping cluster "${name}" for UAT brownfield discovery: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }
  return clusters;
}

export class UatK8sBrownfieldEntityProvider implements EntityProvider {
  private connection?: EntityProviderConnection;

  constructor(
    private readonly config: RootConfigService,
    private readonly logger: LoggerService,
    private readonly discovery: DiscoveryService,
    private readonly auth: AuthService,
    private readonly getDb?: () => Promise<Knex>,
  ) {}

  getProviderName(): string {
    return PROVIDER_ID;
  }

  async connect(connection: EntityProviderConnection): Promise<void> {
    this.connection = connection;
  }

  private async fetchClaims(): Promise<Map<string, WorkloadClaim>> {
    const map = new Map<string, WorkloadClaim>();
    const own = await this.auth
      .getOwnServiceCredentials()
      .catch(() => undefined);
    if (!own) return map;

    for (const targetPluginId of ['org-governance', 'uat-k8s-ops'] as const) {
      try {
        const baseUrl = await this.discovery.getBaseUrl(targetPluginId);
        const { token } = await this.auth.getPluginRequestToken({
          onBehalfOf: own,
          targetPluginId,
        });
        const res = await fetch(`${baseUrl}/claims`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
          continue;
        }
        const data = (await res.json()) as { items?: WorkloadClaim[] };
        for (const item of data.items ?? []) {
          map.set(item.workloadName.toLowerCase(), item);
        }
        if (map.size > 0 || targetPluginId === 'org-governance') {
          return map;
        }
      } catch {
        // Target plugin may still be starting up; try fallback
      }
    }
    return map;
  }

  private async fetchGovernedComponentNames(): Promise<Set<string>> {
    const governed = new Set<string>();
    try {
      const catalogClient = new CatalogClient({ discoveryApi: this.discovery });
      const { token } = await this.auth.getPluginRequestToken({
        onBehalfOf: await this.auth.getOwnServiceCredentials(),
        targetPluginId: 'catalog',
      });
      const response = await catalogClient.getEntities(
        {
          filter: { kind: 'Component' },
          fields: ['metadata.name', 'metadata.annotations'],
        },
        { token },
      );
      for (const entity of response.items) {
        const origin =
          entity.metadata.annotations?.[ANNOTATION_ORIGIN_LOCATION] ?? '';
        if (!origin.startsWith(`${PROVIDER_ID}:`)) {
          governed.add(entity.metadata.name.toLowerCase());
        }
      }
    } catch (err) {
      this.logger.warn(
        `Could not query existing catalog components during brownfield sync: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return governed;
  }

  async sync(): Promise<void> {
    if (!this.connection) {
      return;
    }

    const configClusters = readConfiguredNonProdClusters(
      this.config,
      this.logger,
    );
    const portalDbEnabled =
      this.config.getOptionalBoolean('kubernetes.portalDb.enabled') ?? true;
    const dbClusters = portalDbEnabled
      ? await resolvePortalOrGovernedK8sClusters({
          discovery: this.discovery,
          auth: this.auth,
          db: this.getDb ? await this.getDb() : undefined,
          logger: this.logger,
        })
      : [];
    const clusters = mergeNonProdClusters(
      configClusters,
      dbClusters,
      this.logger,
    );
    if (clusters.length === 0) {
      this.logger.info(
        'UAT K8s brownfield discovery: no non-prod clusters found in kubernetes.clusterLocatorMethods or public.portal_k8s_clusters',
      );
      return;
    }

    const extraExcluded =
      this.config.getOptionalStringArray('uatK8sDiscovery.excludeNamespaces') ??
      [];
    const excluded = new Set([
      ...DEFAULT_EXCLUDED_NAMESPACES,
      ...extraExcluded,
    ]);

    const [claims, governedNames] = await Promise.all([
      this.fetchClaims(),
      this.fetchGovernedComponentNames(),
    ]);

    const entities: ComponentEntity[] = [];
    const seenNames = new Set<string>();

    for (const clusterCfg of clusters) {
      let client: ReadOnlyNonProdK8sClient;
      try {
        client = new ReadOnlyNonProdK8sClient(clusterCfg);
      } catch (err) {
        this.logger.warn(
          `Blocked cluster "${clusterCfg.name}" in brownfield discovery: ${err instanceof Error ? err.message : String(err)}`,
        );
        continue;
      }

      const snapshot = await client.getSnapshot(excluded);
      if (!snapshot.cluster.healthy) {
        this.logger.warn(
          `UAT K8s cluster "${clusterCfg.name}" unreachable: ${snapshot.cluster.error}`,
        );
        continue;
      }

      // Index Argo CD apps & Istio VirtualServices by kubernetes-id / namespace+name
      const argoByK8sId = new Map<
        string,
        (typeof snapshot.argoCdApplications)[number]
      >();
      for (const app of snapshot.argoCdApplications) {
        const k8sId =
          app.metadata.labels?.['backstage.io/kubernetes-id'] ??
          app.metadata.name.replace(/-(uat|sit|dev)$/i, '');
        argoByK8sId.set(k8sId.toLowerCase(), app);
      }

      const vsByK8sId = new Map<string, string[]>();
      for (const vs of snapshot.istioVirtualServices) {
        const k8sId =
          vs.metadata.labels?.['backstage.io/kubernetes-id'] ??
          vs.metadata.name.replace(/-vs$/i, '');
        const hosts = vs.spec?.hosts ?? [];
        const existing = vsByK8sId.get(k8sId.toLowerCase()) ?? [];
        vsByK8sId.set(k8sId.toLowerCase(), [...existing, ...hosts]);
      }

      for (const dep of snapshot.deployments) {
        if (isIstioWaypointDeployment(dep)) {
          continue;
        }
        const rawName = dep.metadata.name;
        const entityName = sanitizeEntityName(rawName);
        if (governedNames.has(entityName) || seenNames.has(entityName)) {
          continue;
        }
        seenNames.add(entityName);

        const namespace = dep.metadata.namespace ?? 'default';
        const k8sId =
          dep.metadata.labels?.['backstage.io/kubernetes-id'] ?? rawName;
        const argoApp = argoByK8sId.get(k8sId.toLowerCase());
        const istioHosts = vsByK8sId.get(k8sId.toLowerCase()) ?? [];
        const container = dep.spec?.template?.spec?.containers?.[0];
        const deployedImage = container?.image ?? 'unknown';
        const version =
          dep.metadata.labels?.['app.kubernetes.io/version'] ??
          deployedImage.split(':')[1] ??
          'latest';
        const gitlabSlug =
          dep.metadata.annotations?.['gitlab.com/project-slug'] ??
          extractGitLabProjectSlug(argoApp?.spec?.source?.repoURL);
        const argoAppName =
          dep.metadata.annotations?.['argocd/app-name'] ??
          argoApp?.metadata.name;

        const claim = claims.get(entityName);
        const provenance = claim ? 'claimed' : 'observed';
        const archLayer =
          claim?.architectureLayer ??
          dep.metadata.labels?.['idp.internal/architecture-layer'] ??
          'service';
        const owner = claim?.owner ?? 'group:default/architecture';
        const system = claim?.system;
        const criticality = claim?.criticality ?? 'tier-3';

        const locationKey = `${PROVIDER_ID}:${clusterCfg.name}/${namespace}/${rawName}`;
        const annotations: Record<string, string> = {
          [ANNOTATION_LOCATION]: locationKey,
          [ANNOTATION_ORIGIN_LOCATION]: locationKey,
          'backstage.io/kubernetes-id': k8sId,
          'backstage.io/kubernetes-namespace': namespace,
          [IDP_ANNOTATIONS.PROVENANCE]: provenance,
          [IDP_ANNOTATIONS.ENVIRONMENT]: snapshot.cluster.environment,
          [IDP_ANNOTATIONS.K8S_NAMESPACE]: namespace,
          [IDP_ANNOTATIONS.DEPLOYED_IMAGE]: deployedImage,
          [IDP_ANNOTATIONS.ARCHITECTURE_LAYER]: archLayer,
          [IDP_ANNOTATIONS.CRITICALITY]: criticality,
          [IDP_ANNOTATIONS.LAST_OBSERVED_AT]: snapshot.observedAt,
          'idp.internal/k8s-cluster': clusterCfg.name,
          'idp.internal/runtime-version': version,
        };

        if (argoAppName) {
          annotations['argocd/app-name'] = argoAppName;
        }
        if (gitlabSlug) {
          annotations['gitlab.com/project-slug'] = gitlabSlug;
        }
        if (istioHosts.length > 0) {
          annotations[IDP_ANNOTATIONS.ISTIO_POLICIES] = istioHosts.join(', ');
        }
        if (claim?.dataClassification) {
          annotations[IDP_ANNOTATIONS.DATA_CLASSIFICATION] =
            claim.dataClassification;
        }

        const componentType =
          archLayer === 'worker' || archLayer === 'adapter'
            ? archLayer
            : 'service';

        const entity: ComponentEntity = {
          apiVersion: 'backstage.io/v1alpha1',
          kind: 'Component',
          metadata: {
            name: entityName,
            namespace: DEFAULT_NAMESPACE,
            title: rawName
              .split('-')
              .map(part => part.charAt(0).toUpperCase() + part.slice(1))
              .join(' '),
            description: `Discovered in ${clusterCfg.name}/${namespace} (${version}).`,
            tags: [
              snapshot.cluster.environment,
              provenance,
              archLayer,
              namespace,
            ].filter(Boolean),
            annotations,
          },
          spec: {
            type: componentType,
            lifecycle: 'experimental',
            owner,
            ...(system ? { system } : {}),
          },
        };

        entities.push(entity);
      }
    }

    await this.connection.applyMutation({
      type: 'full',
      entities: entities.map(entity => ({
        entity,
        locationKey: PROVIDER_ID,
      })),
    });

    this.logger.info(
      `UAT K8s brownfield discovery synced ${entities.length} brownfield component(s) into Software Catalog`,
    );
  }
}

export const catalogModuleUatK8sBrownfield = createBackendModule({
  pluginId: 'catalog',
  moduleId: 'uat-k8s-brownfield',
  register(reg) {
    reg.registerInit({
      deps: {
        catalog: catalogProcessingExtensionPoint,
        config: coreServices.rootConfig,
        database: coreServices.database,
        logger: coreServices.logger,
        scheduler: coreServices.scheduler,
        discovery: coreServices.discovery,
        auth: coreServices.auth,
      },
      async init({
        catalog,
        config,
        database,
        logger,
        scheduler,
        discovery,
        auth,
      }) {
        let dbPromise: Promise<Knex> | undefined;
        const getDb = () => {
          if (!dbPromise) {
            dbPromise = database.getClient();
          }
          return dbPromise;
        };
        const provider = new UatK8sBrownfieldEntityProvider(
          config,
          logger,
          discovery,
          auth,
          getDb,
        );
        catalog.addEntityProvider(provider);

        const taskRunner: SchedulerService = scheduler;
        await taskRunner.scheduleTask({
          id: 'uat-k8s-brownfield-discovery',
          frequency: { minutes: 2 },
          timeout: { minutes: 1 },
          initialDelay: { seconds: 6 },
          fn: async () => {
            await provider.sync();
          },
        });
      },
    });
  },
});

export default catalogModuleUatK8sBrownfield;
