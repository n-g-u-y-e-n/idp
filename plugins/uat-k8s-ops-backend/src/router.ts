import express from 'express';
import Router from 'express-promise-router';
import type { Knex } from 'knex';
import { z } from 'zod';
import {
  AuthService,
  DiscoveryService,
  HttpAuthService,
  LoggerService,
  PermissionsService,
  RootConfigService,
} from '@backstage/backend-plugin-api';
import { CatalogClient } from '@backstage/catalog-client';
import { InputError, NotAllowedError } from '@backstage/errors';
import {
  AuthorizeResult,
  createPermission,
} from '@backstage/plugin-permission-common';
import { AuditClient } from '@internal/audit-client';
import {
  DEFAULT_EXCLUDED_NAMESPACES,
  extractGitLabProjectSlug,
  isIstioWaypointDeployment,
  K8sClusterSnapshot,
  K8sNamespaceItem,
  mergeNonProdClusters,
  NonProdK8sClusterConfig,
  ReadOnlyNonProdK8sClient,
  resolvePortalOrGovernedK8sClusters,
} from '@internal/integration-core';
import { sanitizeEntityName } from '@internal/shared-types';
import { CatalogClaimsStore, WorkloadClaimRecord } from './claimsStore';
import { MeshLayerConfigLoader } from './meshLayerConfig';

export const uatK8sReadPermission = createPermission({
  name: 'uat.k8s.read',
  attributes: { action: 'read' },
});

export const uatK8sClaimPermission = createPermission({
  name: 'uat.k8s.claim',
  attributes: { action: 'update' },
});

const claimInputSchema = z.object({
  owner: z.string().min(1).max(256),
  system: z.string().max(256).optional(),
  domain: z.string().max(256).optional(),
  architectureLayer: z
    .enum(['channel', 'bff', 'process-api', 'system-api', 'adapter', 'worker', 'service'])
    .optional(),
  criticality: z.enum(['tier-1', 'tier-2', 'tier-3', 'tier-4']).optional(),
  dataClassification: z
    .enum(['public', 'internal', 'confidential', 'restricted'])
    .optional(),
});

function readConfiguredClusters(
  config: RootConfigService,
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
      clusters.push({
        name,
        title: item.getOptionalString('title') ?? name,
        url,
        serviceAccountToken: item.getOptionalString('serviceAccountToken'),
        caData: item.getOptionalString('caData'),
        skipTLSVerify: item.getOptionalBoolean('skipTLSVerify') ?? false,
        environment,
      });
    }
  }
  return clusters;
}

export interface UatK8sOpsRouterOptions {
  config: RootConfigService;
  logger: LoggerService;
  httpAuth: HttpAuthService;
  auth: AuthService;
  permissions: PermissionsService;
  discovery: DiscoveryService;
  audit: AuditClient;
  claimsStore: CatalogClaimsStore;
  db?: Knex;
}

export async function createUatK8sOpsRouter(
  options: UatK8sOpsRouterOptions,
): Promise<express.Router> {
  const {
    config,
    logger,
    httpAuth,
    auth,
    permissions,
    discovery,
    audit,
    claimsStore,
    db,
  } = options;

  const router = Router();
  router.use(express.json());
  const meshLayerConfigLoader = new MeshLayerConfigLoader(config, logger);

  const extraExcluded =
    config.getOptionalStringArray('uatK8sDiscovery.excludeNamespaces') ?? [];
  const excludedNamespaces = new Set([
    ...DEFAULT_EXCLUDED_NAMESPACES,
    ...extraExcluded,
  ]);

  async function requirePerm(
    req: express.Request,
    permission: typeof uatK8sReadPermission,
    allowService = false,
  ) {
    const credentials = await httpAuth.credentials(req);
    if (allowService && auth.isPrincipal(credentials, 'service')) {
      return { credentials, actor: 'service' };
    }
    const [decision] = await permissions.authorize([{ permission }], {
      credentials,
    });
    if (decision.result !== AuthorizeResult.ALLOW) {
      throw new NotAllowedError(
        `Denied permission "${permission.name}" by IDP permission policy`,
      );
    }
    const actor = auth.isPrincipal(credentials, 'user')
      ? credentials.principal.userEntityRef
      : 'service';
    return { credentials, actor };
  }

  async function resolveClusterConfigs(): Promise<NonProdK8sClusterConfig[]> {
    const configClusters = readConfiguredClusters(config);
    const portalDbEnabled =
      config.getOptionalBoolean('kubernetes.portalDb.enabled') ?? true;
    const dbClusters = portalDbEnabled
      ? await resolvePortalOrGovernedK8sClusters({
          discovery,
          auth,
          db,
          logger,
        })
      : [];
    return mergeNonProdClusters(configClusters, dbClusters, logger);
  }

  async function listGovernedOrLocalClaims(
    localOnly = false,
  ): Promise<WorkloadClaimRecord[]> {
    if (!localOnly) {
      try {
        const baseUrl = await discovery.getBaseUrl('org-governance');
        const own = await auth.getOwnServiceCredentials();
        const { token } = await auth.getPluginRequestToken({
          onBehalfOf: own,
          targetPluginId: 'org-governance',
        });
        const res = await fetch(`${baseUrl}/claims`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const data = (await res.json()) as { items?: WorkloadClaimRecord[] };
          if (Array.isArray(data.items)) {
            return data.items;
          }
        }
      } catch {
        // Fall back to local claimsStore when org-governance is unavailable
      }
    }
    return claimsStore.listClaims();
  }

  async function upsertGovernedOrLocalClaim(
    claim: WorkloadClaimRecord,
  ): Promise<WorkloadClaimRecord> {
    try {
      const baseUrl = await discovery.getBaseUrl('org-governance');
      const own = await auth.getOwnServiceCredentials();
      const { token } = await auth.getPluginRequestToken({
        onBehalfOf: own,
        targetPluginId: 'org-governance',
      });
      const res = await fetch(
        `${baseUrl}/claims/${encodeURIComponent(claim.workloadName)}`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            owner: claim.owner,
            system: claim.system,
            domain: claim.domain,
            architectureLayer: claim.architectureLayer,
            criticality: claim.criticality,
            dataClassification: claim.dataClassification,
          }),
        },
      );
      if (res.ok) {
        return (await res.json()) as WorkloadClaimRecord;
      }
    } catch {
      // Fall back to local claimsStore when org-governance is unavailable
    }
    return claimsStore.upsertClaim(claim);
  }

  async function collectSnapshots(): Promise<K8sClusterSnapshot[]> {
    const clusterConfigs = await resolveClusterConfigs();
    return Promise.all(
      clusterConfigs.map(async cfg => {
        try {
          const client = new ReadOnlyNonProdK8sClient(cfg);
          return await client.getSnapshot(excludedNamespaces);
        } catch (err) {
          return {
            cluster: {
              name: cfg.name,
              title: cfg.title ?? cfg.name,
              url: cfg.url,
              environment: cfg.environment ?? 'uat',
              healthy: false,
              error: err instanceof Error ? err.message : String(err),
            },
            namespaces: [],
            deployments: [],
            pods: [],
            services: [],
            configMaps: [],
            argoCdApplications: [],
            istioVirtualServices: [],
            istioGateways: [],
            observedAt: new Date().toISOString(),
          };
        }
      }),
    );
  }

  async function fetchCatalogComponents(): Promise<
    Map<
      string,
      {
        entityRef: string;
        owner?: string;
        system?: string;
        provenance: 'governed' | 'claimed' | 'observed';
      }
    >
  > {
    const map = new Map<
      string,
      {
        entityRef: string;
        owner?: string;
        system?: string;
        provenance: 'governed' | 'claimed' | 'observed';
      }
    >();
    try {
      const catalogClient = new CatalogClient({ discoveryApi: discovery });
      const { token } = await auth.getPluginRequestToken({
        onBehalfOf: await auth.getOwnServiceCredentials(),
        targetPluginId: 'catalog',
      });
      const res = await catalogClient.getEntities(
        {
          filter: { kind: 'Component' },
          fields: [
            'metadata.name',
            'metadata.namespace',
            'metadata.annotations',
            'spec.owner',
            'spec.system',
          ],
        },
        { token },
      );
      for (const e of res.items) {
        const ns = e.metadata.namespace ?? 'default';
        const origin =
          e.metadata.annotations?.['backstage.io/managed-by-origin-location'] ??
          '';
        const rawProv = e.metadata.annotations?.['idp.internal/provenance'];
        const provenance: 'governed' | 'claimed' | 'observed' =
          !origin.startsWith('uat-k8s-brownfield:') &&
          !origin.startsWith('brownfield-inventory:')
            ? 'governed'
            : rawProv === 'claimed' || rawProv === 'rule-matched'
              ? 'claimed'
              : 'observed';
        map.set(e.metadata.name.toLowerCase(), {
          entityRef: `component:${ns}/${e.metadata.name}`,
          owner: typeof e.spec?.owner === 'string' ? e.spec.owner : undefined,
          system: typeof e.spec?.system === 'string' ? e.spec.system : undefined,
          provenance,
        });
      }
    } catch (err) {
      logger.warn(
        `Unable to fetch catalog components in uat-k8s-ops: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return map;
  }

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', nonProdOnly: true, secretsAccess: 'denied' });
  });

  router.get('/clusters', async (req, res) => {
    await requirePerm(req, uatK8sReadPermission);
    const snapshots = await collectSnapshots();
    const items = snapshots.map(snap => {
      const runningPods = snap.pods.filter(
        p => p.status?.phase === 'Running',
      ).length;
      const syncedApps = snap.argoCdApplications.filter(
        a => a.status?.sync?.status === 'Synced',
      ).length;
      const gatewayApiGws = snap.gatewayApiGateways ?? [];
      const authzPolicies = snap.istioAuthorizationPolicies ?? [];
      const peerAuths = snap.istioPeerAuthentications ?? [];
      const serviceEntries = snap.istioServiceEntries ?? [];

      const resolveNsPosture = (n: K8sNamespaceItem) => {
        const nsName = n.metadata.name;
        const labels = n.metadata.labels ?? {};
        const waypointGw = gatewayApiGws.find(
          gw =>
            gw.metadata.namespace === nsName &&
            (gw.spec?.gatewayClassName === 'istio-waypoint' ||
              gw.metadata.name === (labels['istio.io/use-waypoint'] ?? 'waypoint')),
        );
        const hasWaypoint = Boolean(
          labels['istio.io/use-waypoint'] || waypointGw,
        );
        const waypointProgrammed = Boolean(
          waypointGw?.status?.conditions?.some(
            c =>
              (c.type === 'Programmed' || c.type === 'Accepted') &&
              c.status === 'True',
          ),
        );
        const dataplaneMode = labels['istio.io/dataplane-mode'];
        const sidecarInjection = labels['istio-injection'];
        const meshMode: 'ambient-waypoint' | 'ambient' | 'sidecar' | 'unmeshed' =
          dataplaneMode === 'ambient' && hasWaypoint
            ? 'ambient-waypoint'
            : dataplaneMode === 'ambient'
              ? 'ambient'
              : sidecarInjection === 'enabled'
                ? 'sidecar'
                : (labels['idp.internal/mesh-mode'] as
                    | 'ambient-waypoint'
                    | 'ambient'
                    | 'sidecar'
                    | 'unmeshed'
                    | undefined) ?? 'unmeshed';
        const enterpriseLayer =
          labels['idp.internal/enterprise-layer'] ?? 'application';
        const nsAuthzCount = authzPolicies.filter(
          p => p.metadata.namespace === nsName,
        ).length;
        const nsPeerAuth = peerAuths.find(p => p.metadata.namespace === nsName);
        const nsServiceEntries = serviceEntries
          .filter(se => se.metadata.namespace === nsName)
          .flatMap(se => se.spec?.hosts ?? []);

        return {
          name: nsName,
          phase: n.status?.phase ?? 'Active',
          domain: labels['idp.internal/domain'],
          environment:
            labels['idp.internal/environment'] ?? snap.cluster.environment,
          enterpriseLayer,
          meshMode,
          hasWaypoint,
          waypointName:
            waypointGw?.metadata.name ?? labels['istio.io/use-waypoint'],
          waypointReady: hasWaypoint ? waypointProgrammed : false,
          mtlsMode: nsPeerAuth?.spec?.mtls?.mode ?? 'INHERITED',
          authorizationPolicyCount: nsAuthzCount,
          serviceEntries: Array.from(new Set(nsServiceEntries)),
        };
      };

      const waypointGateways = gatewayApiGws.filter(
        gw => gw.spec?.gatewayClassName === 'istio-waypoint',
      );

      return {
        ...snap.cluster,
        observedAt: snap.observedAt,
        namespaces: snap.namespaces.map(resolveNsPosture),
        counts: {
          namespaces: snap.namespaces.length,
          deployments: snap.deployments.filter(
            d => !isIstioWaypointDeployment(d),
          ).length,
          pods: snap.pods.length,
          runningPods,
          services: snap.services.length,
          configMaps: snap.configMaps.length,
          argoCdApplications: snap.argoCdApplications.length,
          argoCdSynced: syncedApps,
          istioVirtualServices: snap.istioVirtualServices.length,
          istioGateways: snap.istioGateways.length,
          istioWaypoints: waypointGateways.length,
          istioAuthorizationPolicies: authzPolicies.length,
          istioServiceEntries: serviceEntries.length,
        },
        istioGateways: snap.istioGateways.map(gw => ({
          name: gw.metadata.name,
          namespace: gw.metadata.namespace ?? 'default',
          hosts: (gw.spec?.servers ?? []).flatMap(s => s.hosts ?? []),
        })),
        istioServiceEntries: serviceEntries.map(se => ({
          name: se.metadata.name,
          namespace: se.metadata.namespace ?? 'default',
          hosts: se.spec?.hosts ?? [],
          location: se.spec?.location ?? 'MESH_EXTERNAL',
          useWaypoint: Boolean(se.metadata.labels?.['istio.io/use-waypoint']),
          ports: (se.spec?.ports ?? []).map(
            p => `${p.number ?? 0}/${p.protocol ?? 'TCP'}`,
          ),
        })),
        rbacPolicy: {
          mode: 'read-only',
          secretsBlocked: true,
          nonProdOnly: true,
        },
      };
    });
    res.json({ items });
  });

  router.get('/workloads', async (req, res) => {
    await requirePerm(req, uatK8sReadPermission);
    const clusterFilter = req.query.cluster
      ? String(req.query.cluster).toLowerCase()
      : undefined;
    const nsFilter = req.query.namespace
      ? String(req.query.namespace).toLowerCase()
      : undefined;

    const [snapshots, claimsList, catalogMap] = await Promise.all([
      collectSnapshots(),
      listGovernedOrLocalClaims(),
      fetchCatalogComponents(),
    ]);

    const claimsByName = new Map<string, WorkloadClaimRecord>();
    for (const c of claimsList) {
      claimsByName.set(c.workloadName.toLowerCase(), c);
    }

    const workloads = [];
    for (const snap of snapshots) {
      if (clusterFilter && snap.cluster.name.toLowerCase() !== clusterFilter) {
        continue;
      }

      const nsByName = new Map(
        snap.namespaces.map(n => [n.metadata.name, n.metadata.labels ?? {}]),
      );
      const waypointNsSet = new Set(
        (snap.gatewayApiGateways ?? [])
          .filter(gw => gw.spec?.gatewayClassName === 'istio-waypoint')
          .map(gw => gw.metadata.namespace ?? ''),
      );

      for (const dep of snap.deployments) {
        if (isIstioWaypointDeployment(dep)) {
          continue;
        }
        const ns = dep.metadata.namespace ?? 'default';
        if (nsFilter && ns.toLowerCase() !== nsFilter) {
          continue;
        }
        const nsLabels = nsByName.get(ns) ?? {};
        const hasWaypoint = Boolean(
          nsLabels['istio.io/use-waypoint'] || waypointNsSet.has(ns),
        );
        const meshMode: 'ambient-waypoint' | 'ambient' | 'sidecar' | 'unmeshed' =
          nsLabels['istio.io/dataplane-mode'] === 'ambient' && hasWaypoint
            ? 'ambient-waypoint'
            : nsLabels['istio.io/dataplane-mode'] === 'ambient'
              ? 'ambient'
              : nsLabels['istio-injection'] === 'enabled'
                ? 'sidecar'
                : 'unmeshed';
        const enterpriseLayer =
          nsLabels['idp.internal/enterprise-layer'] ?? 'application';
        const name = dep.metadata.name;
        const entityName = sanitizeEntityName(name);
        const k8sId =
          dep.metadata.labels?.['backstage.io/kubernetes-id'] ?? name;

        const matchingPods = snap.pods
          .filter(
            p =>
              p.metadata.namespace === ns &&
              (p.metadata.labels?.['backstage.io/kubernetes-id'] === k8sId ||
                p.metadata.labels?.app === name ||
                p.metadata.name.startsWith(`${name}-`)),
          )
          .map(p => {
            const statuses = p.status?.containerStatuses ?? [];
            const readyCount = statuses.filter(s => s.ready).length;
            const restarts = statuses.reduce(
              (acc, s) => acc + (s.restartCount ?? 0),
              0,
            );
            return {
              name: p.metadata.name,
              phase: p.status?.phase ?? 'Unknown',
              podIP: p.status?.podIP ?? '—',
              nodeName: p.spec?.nodeName ?? '—',
              ready: `${readyCount}/${statuses.length || 1}`,
              restarts,
              createdAt: p.metadata.creationTimestamp,
            };
          });

        const matchingServices = snap.services
          .filter(
            s =>
              s.metadata.namespace === ns &&
              (s.metadata.labels?.['backstage.io/kubernetes-id'] === k8sId ||
                s.spec?.selector?.app === name ||
                s.metadata.name === name),
          )
          .map(s => ({
            name: s.metadata.name,
            type: s.spec?.type ?? 'ClusterIP',
            clusterIP: s.spec?.clusterIP ?? '—',
            ports: (s.spec?.ports ?? []).map(
              p => `${p.port}->${p.targetPort ?? p.port}/${p.protocol ?? 'TCP'}`,
            ),
          }));

        const matchingConfigMaps = snap.configMaps
          .filter(
            cm =>
              cm.metadata.namespace === ns &&
              (cm.metadata.labels?.['backstage.io/kubernetes-id'] === k8sId ||
                cm.metadata.labels?.app === name ||
                cm.metadata.name.startsWith(name)),
          )
          .map(cm => ({
            name: cm.metadata.name,
            keys: Object.keys(cm.data ?? {}),
          }));

        const matchingVs = snap.istioVirtualServices
          .filter(
            vs =>
              vs.metadata.namespace === ns &&
              (vs.metadata.labels?.['backstage.io/kubernetes-id'] === k8sId ||
                vs.metadata.name.startsWith(name)),
          )
          .map(vs => ({
            name: vs.metadata.name,
            hosts: vs.spec?.hosts ?? [],
            gateways: vs.spec?.gateways ?? [],
            paths: (vs.spec?.http ?? []).flatMap(r =>
              (r.match ?? []).map(m => m.uri?.prefix ?? m.uri?.exact ?? '/'),
            ),
          }));

        const argoApp = snap.argoCdApplications.find(
          a =>
            a.metadata.labels?.['backstage.io/kubernetes-id'] === k8sId ||
            a.metadata.name === dep.metadata.annotations?.['argocd/app-name'],
        );

        const catalogInfo = catalogMap.get(entityName);
        const claim = claimsByName.get(entityName);
        const provenance: 'governed' | 'claimed' | 'observed' =
          catalogInfo?.provenance === 'governed'
            ? 'governed'
            : claim
              ? 'claimed'
              : 'observed';

        const container = dep.spec?.template?.spec?.containers?.[0];
        const deployedImage = container?.image ?? 'unknown';
        const version =
          dep.metadata.labels?.['app.kubernetes.io/version'] ??
          deployedImage.split(':')[1] ??
          'latest';

        workloads.push({
          name,
          entityName,
          cluster: snap.cluster.name,
          environment: snap.cluster.environment,
          namespace: ns,
          version,
          deployedImage,
          desiredReplicas: dep.spec?.replicas ?? 0,
          readyReplicas: dep.status?.readyReplicas ?? 0,
          availableReplicas: dep.status?.availableReplicas ?? 0,
          architectureLayer:
            claim?.architectureLayer ??
            dep.metadata.labels?.['idp.internal/architecture-layer'] ??
            'service',
          enterpriseLayer,
          meshMode,
          hasWaypoint,
          criticality: claim?.criticality ?? (provenance === 'governed' ? 'tier-1' : 'tier-3'),
          provenance,
          owner: claim?.owner ?? catalogInfo?.owner ?? 'unassigned',
          system: claim?.system ?? catalogInfo?.system,
          catalogEntityRef:
            catalogInfo?.entityRef ?? `component:default/${entityName}`,
          gitlabSlug:
            dep.metadata.annotations?.['gitlab.com/project-slug'] ??
            extractGitLabProjectSlug(argoApp?.spec?.source?.repoURL),
          argoCd: argoApp
            ? {
                name: argoApp.metadata.name,
                project: argoApp.spec?.project ?? 'default',
                syncStatus: argoApp.status?.sync?.status ?? 'Unknown',
                healthStatus: argoApp.status?.health?.status ?? 'Unknown',
                targetRevision: argoApp.spec?.source?.targetRevision ?? 'HEAD',
                revision: argoApp.status?.sync?.revision?.slice(0, 8),
                repoURL: argoApp.spec?.source?.repoURL,
                reconciledAt: argoApp.status?.reconciledAt,
              }
            : null,
          pods: matchingPods,
          services: matchingServices,
          configMaps: matchingConfigMaps,
          istioVirtualServices: matchingVs,
          claim: claim ?? null,
        });
      }
    }

    res.json({ items: workloads, observedAt: new Date().toISOString() });
  });

  router.get('/argocd/applications', async (req, res) => {
    await requirePerm(req, uatK8sReadPermission);
    const [snapshots, catalogMap] = await Promise.all([
      collectSnapshots(),
      fetchCatalogComponents(),
    ]);

    const items = [];
    for (const snap of snapshots) {
      for (const app of snap.argoCdApplications) {
        const k8sId =
          app.metadata.labels?.['backstage.io/kubernetes-id'] ??
          app.metadata.name.replace(/-(uat|sit|dev)$/i, '');
        const entityName = sanitizeEntityName(k8sId);
        const cat = catalogMap.get(entityName);
        items.push({
          name: app.metadata.name,
          cluster: snap.cluster.name,
          environment:
            app.metadata.labels?.['idp.internal/environment'] ??
            snap.cluster.environment,
          project: app.spec?.project ?? 'default',
          destinationNamespace: app.spec?.destination?.namespace ?? 'default',
          repoURL: app.spec?.source?.repoURL ?? '',
          gitlabSlug: extractGitLabProjectSlug(app.spec?.source?.repoURL),
          targetRevision: app.spec?.source?.targetRevision ?? 'HEAD',
          path: app.spec?.source?.path ?? '.',
          autoSync: Boolean(app.spec?.syncPolicy?.automated),
          syncStatus: app.status?.sync?.status ?? 'Unknown',
          healthStatus: app.status?.health?.status ?? 'Unknown',
          revision: app.status?.sync?.revision ?? '',
          reconciledAt: app.status?.reconciledAt ?? snap.observedAt,
          images: app.status?.summary?.images ?? [],
          entityName,
          catalogEntityRef:
            cat?.entityRef ?? `component:default/${entityName}`,
          owner: cat?.owner ?? 'unassigned',
          provenance: cat?.provenance ?? 'observed',
        });
      }
    }
    res.json({ items });
  });

  router.get('/claims', async (req, res) => {
    await requirePerm(req, uatK8sReadPermission, true);
    const localOnly = String(req.query.localOnly ?? '') === 'true';
    const items = await listGovernedOrLocalClaims(localOnly);
    res.json({ items });
  });

  router.put('/claims/:workloadName', async (req, res) => {
    const { actor } = await requirePerm(req, uatK8sClaimPermission);
    const parsed = claimInputSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(`Invalid claim payload: ${parsed.error.message}`);
    }
    const workloadName = sanitizeEntityName(req.params.workloadName);
    const saved = await upsertGovernedOrLocalClaim({
      workloadName,
      owner: parsed.data.owner,
      system: parsed.data.system,
      domain: parsed.data.domain,
      architectureLayer: parsed.data.architectureLayer,
      criticality: parsed.data.criticality,
      dataClassification: parsed.data.dataClassification,
      claimedBy: actor,
      claimedAt: new Date().toISOString(),
    });

    await audit.emit({
      actor,
      action: 'uat.k8s.claim',
      resourceType: 'component',
      resourceId: workloadName,
      environment: 'uat',
      result: 'SUCCESS',
      metadata: {
        owner: saved.owner,
        criticality: saved.criticality,
        architectureLayer: saved.architectureLayer,
      },
    });

    // Best-effort trigger catalog entity refresh
    try {
      const catalogClient = new CatalogClient({ discoveryApi: discovery });
      const { token } = await auth.getPluginRequestToken({
        onBehalfOf: await auth.getOwnServiceCredentials(),
        targetPluginId: 'catalog',
      });
      await catalogClient.refreshEntity(
        `component:default/${workloadName}`,
        { token },
      );
    } catch {
      // Refresh will be picked up by next scheduled brownfield sync
    }

    res.json(saved);
  });

  router.get('/mesh-layers', async (req, res) => {
    await requirePerm(req, uatK8sReadPermission, true);
    res.json(meshLayerConfigLoader.load());
  });

  return router;
}
