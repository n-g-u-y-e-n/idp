import fs from 'fs/promises';
import path from 'path';
import { LoggerService } from '@backstage/backend-plugin-api';
import {
  AdapterHealthStatus,
  AdapterMode,
  assertNonProdTarget,
  IntegrationAdapter,
  ResilientExecutor,
} from '@internal/integration-core';
import {
  UatArgoCdAppSnapshot,
  UatClusterSnapshot,
  UatConfigMapSnapshot,
  UatDeploymentSnapshot,
  UatIstioPolicySnapshot,
  UatIstioServiceEntrySnapshot,
  UatIstioVirtualServiceSnapshot,
  UatServiceSnapshot,
} from './types';

export interface UatK8sCollectorOptions {
  clusterName: string;
  mode: AdapterMode;
  namespaces: string[];
  fixturePath?: string;
  kubeconfigPath?: string;
  apiUrl?: string;
  serviceAccountToken?: string;
  skipTlsVerify?: boolean;
  logger: LoggerService;
}

/**
 * Read-only UAT Kubernetes collector using @kubernetes/client-node.
 * Explicitly NEVER reads Secret resources (SRS FR-RT-017) and rejects PROD targets (NFR-SEC-021).
 */
export class UatK8sCollector implements IntegrationAdapter {
  readonly name = 'uat-k8s-collector';
  readonly mode: AdapterMode;
  private readonly executor: ResilientExecutor;

  constructor(private readonly options: UatK8sCollectorOptions) {
    assertNonProdTarget(options.clusterName, this.name);
    this.mode = options.mode;
    this.executor = new ResilientExecutor({
      upstream: `k8s:${options.clusterName}`,
      timeoutMs: 10_000,
      maxRetries: 2,
    });
  }

  async healthCheck(): Promise<AdapterHealthStatus> {
    const start = Date.now();
    try {
      await this.collectSnapshot();
      return {
        adapter: this.name,
        mode: this.mode,
        ok: true,
        checkedAt: new Date().toISOString(),
        latencyMs: Date.now() - start,
      };
    } catch (error) {
      return {
        adapter: this.name,
        mode: this.mode,
        ok: false,
        checkedAt: new Date().toISOString(),
        latencyMs: Date.now() - start,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async collectSnapshot(): Promise<UatClusterSnapshot> {
    assertNonProdTarget(this.options.clusterName, this.name);

    if (this.mode === 'fixture') {
      return this.collectFromFixture();
    }

    return this.executor.executeRead(() => this.collectLiveFromCluster());
  }

  private async collectFromFixture(): Promise<UatClusterSnapshot> {
    const fixtureFile =
      this.options.fixturePath ??
      path.resolve(process.cwd(), 'catalog/fixtures/uat-k8s-snapshot.json');
    const raw = await fs.readFile(fixtureFile, 'utf8');
    const parsed = JSON.parse(raw) as UatClusterSnapshot;
    return {
      ...parsed,
      clusterName: this.options.clusterName,
      collectedAt: new Date().toISOString(),
    };
  }

  private async collectLiveFromCluster(): Promise<UatClusterSnapshot> {
    const k8s = await import('@kubernetes/client-node');
    const kc = new k8s.KubeConfig();

    if (this.options.apiUrl && this.options.serviceAccountToken) {
      kc.loadFromOptions({
        clusters: [
          {
            name: this.options.clusterName,
            server: this.options.apiUrl,
            skipTLSVerify: this.options.skipTlsVerify ?? false,
          },
        ],
        users: [
          {
            name: 'idp-uat-readonly',
            token: this.options.serviceAccountToken,
          },
        ],
        contexts: [
          {
            name: this.options.clusterName,
            cluster: this.options.clusterName,
            user: 'idp-uat-readonly',
          },
        ],
        currentContext: this.options.clusterName,
      });
    } else if (this.options.kubeconfigPath) {
      kc.loadFromFile(this.options.kubeconfigPath);
    } else {
      kc.loadFromDefault();
    }

    const appsApi = kc.makeApiClient(k8s.AppsV1Api);
    const coreApi = kc.makeApiClient(k8s.CoreV1Api);
    const customApi = kc.makeApiClient(k8s.CustomObjectsApi);

    const namespaces =
      this.options.namespaces.length > 0
        ? this.options.namespaces
        : ['default'];

    const deployments: UatDeploymentSnapshot[] = [];
    const services: UatServiceSnapshot[] = [];
    const configMaps: UatConfigMapSnapshot[] = [];
    const virtualServices: UatIstioVirtualServiceSnapshot[] = [];
    const serviceEntries: UatIstioServiceEntrySnapshot[] = [];
    const istioPolicies: UatIstioPolicySnapshot[] = [];

    for (const namespace of namespaces) {
      const depList = await appsApi.listNamespacedDeployment({ namespace });
      for (const dep of depList.items ?? []) {
        const container = dep.spec?.template?.spec?.containers?.[0];
        const envFromCms = (container?.envFrom ?? [])
          .map(e => e.configMapRef?.name)
          .filter((n): n is string => Boolean(n));
        const envCms = (container?.env ?? [])
          .map(e => e.valueFrom?.configMapKeyRef?.name)
          .filter((n): n is string => Boolean(n));

        deployments.push({
          name: dep.metadata?.name ?? 'unknown',
          namespace,
          labels: dep.metadata?.labels ?? {},
          annotations: dep.metadata?.annotations ?? {},
          image: container?.image ?? 'unknown',
          replicas: dep.spec?.replicas ?? 0,
          readyReplicas: dep.status?.readyReplicas ?? 0,
          hasReadinessProbe: Boolean(container?.readinessProbe),
          hasResourceLimits: Boolean(
            container?.resources?.limits?.cpu &&
              container?.resources?.limits?.memory,
          ),
          envConfigMapRefs: Array.from(new Set([...envFromCms, ...envCms])),
        });
      }

      const svcList = await coreApi.listNamespacedService({ namespace });
      for (const svc of svcList.items ?? []) {
        services.push({
          name: svc.metadata?.name ?? 'unknown',
          namespace,
          selector: svc.spec?.selector ?? {},
          ports: (svc.spec?.ports ?? []).map(p => p.port),
        });
      }

      // ConfigMaps only — Secrets are strictly NEVER queried (SRS FR-RT-017)
      const cmList = await coreApi.listNamespacedConfigMap({ namespace });
      for (const cm of cmList.items ?? []) {
        configMaps.push({
          name: cm.metadata?.name ?? 'unknown',
          namespace,
          data: cm.data ?? {},
        });
      }

      // Istio CRDs (best-effort per namespace if Istio is installed)
      await this.collectIstioCrds(
        customApi,
        namespace,
        virtualServices,
        serviceEntries,
        istioPolicies,
      );
    }

    const argoApplications = await this.collectArgoApplications(customApi);

    return {
      clusterName: this.options.clusterName,
      collectedAt: new Date().toISOString(),
      deployments,
      services,
      configMaps,
      argoApplications,
      virtualServices,
      serviceEntries,
      istioPolicies,
    };
  }

  private async collectArgoApplications(
    customApi: {
      listClusterCustomObject: (params: {
        group: string;
        version: string;
        plural: string;
      }) => Promise<unknown>;
    },
  ): Promise<UatArgoCdAppSnapshot[]> {
    try {
      const res = (await customApi.listClusterCustomObject({
        group: 'argoproj.io',
        version: 'v1alpha1',
        plural: 'applications',
      })) as { items?: Array<Record<string, any>> };

      return (res.items ?? []).map(item => ({
        name: String(item.metadata?.name ?? 'unknown'),
        namespace: String(item.metadata?.namespace ?? 'argocd'),
        destinationNamespace: String(
          item.spec?.destination?.namespace ?? 'default',
        ),
        repoUrl: String(item.spec?.source?.repoURL ?? ''),
        targetRevision: String(item.spec?.source?.targetRevision ?? 'HEAD'),
        path: String(item.spec?.source?.path ?? '.'),
        syncStatus: String(item.status?.sync?.status ?? 'Unknown'),
        healthStatus: String(item.status?.health?.status ?? 'Unknown'),
        project: item.spec?.project ? String(item.spec.project) : undefined,
      }));
    } catch (error) {
      this.options.logger.debug(
        `ArgoCD Application CRD not reachable on ${this.options.clusterName}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return [];
    }
  }

  private async collectIstioCrds(
    customApi: {
      listNamespacedCustomObject: (params: {
        group: string;
        version: string;
        namespace: string;
        plural: string;
      }) => Promise<unknown>;
    },
    namespace: string,
    virtualServices: UatIstioVirtualServiceSnapshot[],
    serviceEntries: UatIstioServiceEntrySnapshot[],
    istioPolicies: UatIstioPolicySnapshot[],
  ): Promise<void> {
    try {
      const vsRes = (await customApi.listNamespacedCustomObject({
        group: 'networking.istio.io',
        version: 'v1',
        namespace,
        plural: 'virtualservices',
      })) as { items?: Array<Record<string, any>> };
      for (const item of vsRes.items ?? []) {
        const destHosts: string[] = [];
        for (const httpRule of item.spec?.http ?? []) {
          for (const route of httpRule.route ?? []) {
            if (route.destination?.host) {
              destHosts.push(String(route.destination.host));
            }
          }
        }
        virtualServices.push({
          name: String(item.metadata?.name ?? 'unknown'),
          namespace,
          hosts: (item.spec?.hosts ?? []).map(String),
          destinationHosts: destHosts,
        });
      }
    } catch {
      // Istio networking CRDs optional per cluster
    }

    try {
      const seRes = (await customApi.listNamespacedCustomObject({
        group: 'networking.istio.io',
        version: 'v1',
        namespace,
        plural: 'serviceentries',
      })) as { items?: Array<Record<string, any>> };
      for (const item of seRes.items ?? []) {
        serviceEntries.push({
          name: String(item.metadata?.name ?? 'unknown'),
          namespace,
          hosts: (item.spec?.hosts ?? []).map(String),
        });
      }
    } catch {
      // Optional
    }

    const securityKinds: Array<{
      plural: string;
      kind: UatIstioPolicySnapshot['kind'];
    }> = [
      { plural: 'authorizationpolicies', kind: 'AuthorizationPolicy' },
      { plural: 'requestauthentications', kind: 'RequestAuthentication' },
      { plural: 'peerauthentications', kind: 'PeerAuthentication' },
    ];

    for (const sec of securityKinds) {
      try {
        const secRes = (await customApi.listNamespacedCustomObject({
          group: 'security.istio.io',
          version: 'v1',
          namespace,
          plural: sec.plural,
        })) as { items?: Array<Record<string, any>> };
        for (const item of secRes.items ?? []) {
          istioPolicies.push({
            kind: sec.kind,
            name: String(item.metadata?.name ?? 'unknown'),
            namespace,
            selectorLabels: item.spec?.selector?.matchLabels,
          });
        }
      } catch {
        // Optional
      }
    }
  }
}
