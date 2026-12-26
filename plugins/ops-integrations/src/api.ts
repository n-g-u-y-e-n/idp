import {
  createApiRef,
  DiscoveryApi,
  FetchApi,
} from '@backstage/frontend-plugin-api';
import { NonProdEnvironment } from '@internal/shared-types';

export interface DefectDojoFinding {
  id: number;
  title: string;
  product: string;
  severity: string;
  cve?: string;
  status: string;
  ageDays: number;
  overdue: boolean;
  url?: string;
}

export interface DefectDojoSummary {
  product?: string;
  counts: { critical: number; high: number; medium: number; low: number };
  overdueCount: number;
  findings: DefectDojoFinding[];
}

export interface DoraMetricsSnapshot {
  scope: string;
  windowDays: number;
  deploymentFrequencyPerWeek: number;
  leadTimeHours: number;
  changeFailureRatePct: number;
  mttrMinutes: number;
  source: string;
}

export interface JiraIssueItem {
  key: string;
  summary: string;
  status: string;
  priority: string;
  project: string;
  assignee?: string;
  url?: string;
}

export interface LogEntry {
  timestamp: string;
  source: 'loki' | 'kibana-esb' | 'splunk';
  environment: NonProdEnvironment;
  service: string;
  level: string;
  correlationId?: string;
  message: string;
}

export interface RedisInstanceHealth {
  instance: string;
  environment: NonProdEnvironment;
  connected: boolean;
  usedMemoryMb: number;
  connectedClients: number;
  hitRatePct: number;
  evictedKeys: number;
  role: string;
  checkedAt: string;
}

export type LokiEnterpriseLayer =
  | 'L1 Edge'
  | 'L2 Channel'
  | 'L3 Composite'
  | 'L4 Atomic'
  | 'L5 Platform'
  | 'L6 DevEx / AI'
  | 'Mesh / Other';

export interface LokiTraceHop {
  timestamp: string;
  layer: LokiEnterpriseLayer;
  namespace: string;
  app: string;
  pod: string;
  container: string;
  method?: string;
  path?: string;
  statusCode?: number;
  durationMs?: number;
  responseFlags?: string;
  upstreamCluster?: string;
  isError: boolean;
  message: string;
}

export interface LokiRequestTraceResult {
  requestId: string;
  lokiConnected: boolean;
  lookbackMinutes: number;
  totalHops: number;
  hasErrors: boolean;
  layersTouched: LokiEnterpriseLayer[];
  logQl: string;
  grafanaExploreUrl?: string;
  hops: LokiTraceHop[];
  warning?: string;
}

export interface LokiRecentRequestSummary {
  requestId: string;
  timestamp: string;
  namespace: string;
  service: string;
  method?: string;
  path?: string;
  statusCode?: number;
  durationMs?: number;
}

export interface OpsIntegrationsApi {
  getDefectDojoFindings(product?: string): Promise<DefectDojoSummary>;
  getDoraMetrics(scope?: string, windowDays?: number): Promise<DoraMetricsSnapshot>;
  getJiraIssues(project?: string): Promise<JiraIssueItem[]>;
  searchLogs(params: {
    source: 'loki' | 'kibana-esb' | 'splunk';
    environment: NonProdEnvironment;
    service: string;
    query?: string;
    correlationId?: string;
    level?: string;
    limit?: number;
  }): Promise<LogEntry[]>;
  traceByRequestId(params: {
    requestId: string;
    lookbackMinutes?: number;
  }): Promise<LokiRequestTraceResult>;
  listRecentRequestIds(params?: {
    windowMinutes?: number;
  }): Promise<LokiRecentRequestSummary[]>;
  getRedisHealth(): Promise<RedisInstanceHealth>;
}

export const opsIntegrationsApiRef = createApiRef<OpsIntegrationsApi>({
  id: 'plugin.ops-integrations.api',
});

export class OpsIntegrationsClient implements OpsIntegrationsApi {
  constructor(
    private readonly options: {
      discoveryApi: DiscoveryApi;
      fetchApi: FetchApi;
    },
  ) {}

  private async requestJson<T>(path: string): Promise<T> {
    const baseUrl = await this.options.discoveryApi.getBaseUrl(
      'ops-integrations',
    );
    const res = await this.options.fetchApi.fetch(`${baseUrl}${path}`);
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Ops Integrations API ${path} failed (${res.status}): ${txt}`);
    }
    return (await res.json()) as T;
  }

  getDefectDojoFindings(product?: string): Promise<DefectDojoSummary> {
    const qs = product ? `?product=${encodeURIComponent(product)}` : '';
    return this.requestJson<DefectDojoSummary>(`/defectdojo/findings${qs}`);
  }

  getDoraMetrics(
    scope = 'payment-platform',
    windowDays = 30,
  ): Promise<DoraMetricsSnapshot> {
    return this.requestJson<DoraMetricsSnapshot>(
      `/dora?scope=${encodeURIComponent(scope)}&windowDays=${windowDays}`,
    );
  }

  async getJiraIssues(project?: string): Promise<JiraIssueItem[]> {
    const qs = project ? `?project=${encodeURIComponent(project)}` : '';
    const data = await this.requestJson<{ items: JiraIssueItem[] }>(
      `/jira/issues${qs}`,
    );
    return data.items;
  }

  async searchLogs(params: {
    source: 'loki' | 'kibana-esb' | 'splunk';
    environment: NonProdEnvironment;
    service: string;
    query?: string;
    correlationId?: string;
    level?: string;
    limit?: number;
  }): Promise<LogEntry[]> {
    const qs = new URLSearchParams({
      source: params.source,
      environment: params.environment,
      service: params.service,
      limit: String(params.limit ?? 50),
    });
    if (params.query) qs.set('query', params.query);
    if (params.correlationId) qs.set('correlationId', params.correlationId);
    if (params.level) qs.set('level', params.level);
    const data = await this.requestJson<{ items: LogEntry[] }>(
      `/logs/search?${qs.toString()}`,
    );
    return data.items;
  }

  traceByRequestId(params: {
    requestId: string;
    lookbackMinutes?: number;
  }): Promise<LokiRequestTraceResult> {
    const qs = new URLSearchParams({
      requestId: params.requestId,
      lookbackMinutes: String(params.lookbackMinutes ?? 60),
    });
    return this.requestJson<LokiRequestTraceResult>(`/loki/trace?${qs.toString()}`);
  }

  async listRecentRequestIds(params?: {
    windowMinutes?: number;
  }): Promise<LokiRecentRequestSummary[]> {
    const qs = new URLSearchParams({
      windowMinutes: String(params?.windowMinutes ?? 30),
    });
    const data = await this.requestJson<{ items: LokiRecentRequestSummary[] }>(
      `/loki/recent-traces?${qs.toString()}`,
    );
    return data.items;
  }

  getRedisHealth(): Promise<RedisInstanceHealth> {
    return this.requestJson<RedisInstanceHealth>('/redis/health');
  }
}
