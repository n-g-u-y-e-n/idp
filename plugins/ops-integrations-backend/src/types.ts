import { NonProdEnvironment } from '@internal/shared-types';

export interface DefectDojoFinding {
  id: number;
  title: string;
  product: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Low' | 'Info';
  cve?: string;
  status: 'Active' | 'Verified' | 'Mitigated';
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
  source: 'linearb' | 'devlake' | 'fixture';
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

export type LogBackendSource = 'loki' | 'kibana-esb' | 'splunk';

export interface LogSearchQuery {
  source: LogBackendSource;
  environment: NonProdEnvironment;
  service: string;
  query?: string;
  correlationId?: string;
  level?: 'ERROR' | 'WARN' | 'INFO' | 'DEBUG';
  limit?: number;
}

export interface LogEntry {
  timestamp: string;
  source: LogBackendSource;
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
