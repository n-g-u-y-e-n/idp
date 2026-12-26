import {
  createApiRef,
  DiscoveryApi,
  FetchApi,
} from '@backstage/frontend-plugin-api';

export interface UatClusterSummary {
  name: string;
  title: string;
  url: string;
  environment: 'dev' | 'sit' | 'uat';
  gitVersion?: string;
  healthy: boolean;
  error?: string;
  observedAt: string;
  namespaces: Array<{
    name: string;
    phase: string;
    domain?: string;
    environment: string;
    enterpriseLayer?: string;
    meshMode?: 'ambient-waypoint' | 'ambient' | 'sidecar' | 'unmeshed';
    hasWaypoint?: boolean;
    waypointName?: string;
    waypointReady?: boolean;
    mtlsMode?: string;
    authorizationPolicyCount?: number;
    serviceEntries?: string[];
  }>;
  counts: {
    namespaces: number;
    deployments: number;
    pods: number;
    runningPods: number;
    services: number;
    configMaps: number;
    argoCdApplications: number;
    argoCdSynced: number;
    istioVirtualServices: number;
    istioGateways: number;
    istioWaypoints?: number;
    istioAuthorizationPolicies?: number;
    istioServiceEntries?: number;
  };
  istioGateways: Array<{
    name: string;
    namespace: string;
    hosts: string[];
  }>;
  istioServiceEntries?: Array<{
    name: string;
    namespace: string;
    hosts: string[];
    location: string;
    useWaypoint: boolean;
    ports: string[];
  }>;
  rbacPolicy: {
    mode: string;
    secretsBlocked: boolean;
    nonProdOnly: boolean;
  };
}

export interface UatWorkloadItem {
  name: string;
  entityName: string;
  cluster: string;
  environment: 'dev' | 'sit' | 'uat';
  namespace: string;
  version: string;
  deployedImage: string;
  desiredReplicas: number;
  readyReplicas: number;
  availableReplicas: number;
  architectureLayer: string;
  enterpriseLayer?: string;
  meshMode?: 'ambient-waypoint' | 'ambient' | 'sidecar' | 'unmeshed';
  hasWaypoint?: boolean;
  criticality: string;
  provenance: 'governed' | 'claimed' | 'observed';
  owner: string;
  system?: string;
  catalogEntityRef: string;
  gitlabSlug?: string;
  argoCd: {
    name: string;
    project: string;
    syncStatus: string;
    healthStatus: string;
    targetRevision: string;
    revision?: string;
    repoURL?: string;
    reconciledAt?: string;
  } | null;
  pods: Array<{
    name: string;
    phase: string;
    podIP: string;
    nodeName: string;
    ready: string;
    restarts: number;
    createdAt?: string;
  }>;
  services: Array<{
    name: string;
    type: string;
    clusterIP: string;
    ports: string[];
  }>;
  configMaps: Array<{
    name: string;
    keys: string[];
  }>;
  istioVirtualServices: Array<{
    name: string;
    hosts: string[];
    gateways: string[];
    paths: string[];
  }>;
  claim: {
    workloadName: string;
    owner: string;
    system?: string;
    domain?: string;
    architectureLayer?: string;
    criticality?: string;
    claimedBy: string;
    claimedAt: string;
  } | null;
}

export interface UatArgoCdAppItem {
  name: string;
  cluster: string;
  environment: string;
  project: string;
  destinationNamespace: string;
  repoURL: string;
  gitlabSlug?: string;
  targetRevision: string;
  path: string;
  autoSync: boolean;
  syncStatus: string;
  healthStatus: string;
  revision: string;
  reconciledAt: string;
  images: string[];
  entityName: string;
  catalogEntityRef: string;
  owner: string;
  provenance: 'governed' | 'claimed' | 'observed';
}

export interface ClaimWorkloadPayload {
  owner: string;
  system?: string;
  domain?: string;
  architectureLayer?:
    | 'channel'
    | 'bff'
    | 'process-api'
    | 'system-api'
    | 'adapter'
    | 'worker'
    | 'service';
  criticality?: 'tier-1' | 'tier-2' | 'tier-3' | 'tier-4';
  dataClassification?: 'public' | 'internal' | 'confidential' | 'restricted';
}

export interface UatK8sOpsApi {
  listClusters(): Promise<UatClusterSummary[]>;
  listWorkloads(params?: {
    cluster?: string;
    namespace?: string;
  }): Promise<UatWorkloadItem[]>;
  listArgoCdApplications(): Promise<UatArgoCdAppItem[]>;
  claimWorkload(
    workloadName: string,
    payload: ClaimWorkloadPayload,
  ): Promise<void>;
}

export const uatK8sOpsApiRef = createApiRef<UatK8sOpsApi>({
  id: 'plugin.uat-k8s-ops.service',
});

export class UatK8sOpsClient implements UatK8sOpsApi {
  constructor(
    private readonly options: {
      discoveryApi: DiscoveryApi;
      fetchApi: FetchApi;
    },
  ) {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const baseUrl = await this.options.discoveryApi.getBaseUrl('uat-k8s-ops');
    const res = await this.options.fetchApi.fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`UAT K8s Ops API ${path} failed (${res.status}): ${text}`);
    }
    return (await res.json()) as T;
  }

  async listClusters(): Promise<UatClusterSummary[]> {
    const data = await this.request<{ items: UatClusterSummary[] }>('/clusters');
    return data.items;
  }

  async listWorkloads(params?: {
    cluster?: string;
    namespace?: string;
  }): Promise<UatWorkloadItem[]> {
    const qs = new URLSearchParams();
    if (params?.cluster) qs.set('cluster', params.cluster);
    if (params?.namespace) qs.set('namespace', params.namespace);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const data = await this.request<{ items: UatWorkloadItem[] }>(
      `/workloads${suffix}`,
    );
    return data.items;
  }

  async listArgoCdApplications(): Promise<UatArgoCdAppItem[]> {
    const data = await this.request<{ items: UatArgoCdAppItem[] }>(
      '/argocd/applications',
    );
    return data.items;
  }

  async claimWorkload(
    workloadName: string,
    payload: ClaimWorkloadPayload,
  ): Promise<void> {
    await this.request(`/claims/${encodeURIComponent(workloadName)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }
}
