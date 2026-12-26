import { InputError } from '@backstage/errors';
import {
  AdapterHealthStatus,
  AdapterMode,
  IntegrationAdapter,
  redactUrl,
  ResilientExecutor,
} from '@internal/integration-core';
import {
  LokiEnterpriseLayer,
  LokiRecentRequestSummary,
  LokiRequestTraceResult,
  LokiTraceHop,
} from '../types';

export interface LokiLabelConfig {
  namespaceLabel: string;
  appLabel: string;
  podLabel: string;
  containerLabel: string;
  grafanaDatasourceUid: string;
  ingressNamespaces: string[];
  ingressAppRegex: string;
  traceNamespaces: string[];
}

export interface LokiObservabilityAdapterOptions {
  mode: AdapterMode;
  lokiUrl?: string;
  grafanaBaseUrl?: string;
  labels?: Partial<LokiLabelConfig>;
}

interface LokiQueryRangeResponse {
  status?: string;
  data?: {
    resultType?: string;
    result?: Array<{
      stream?: Record<string, string>;
      values?: Array<[string, string]>;
    }>;
  };
}

interface RawLokiLine {
  timestampMs: number;
  timestampIso: string;
  stream: Record<string, string>;
  line: string;
}

const DEFAULT_LABELS: LokiLabelConfig = {
  namespaceLabel: 'namespace',
  appLabel: 'app',
  podLabel: 'pod',
  containerLabel: 'container',
  grafanaDatasourceUid: 'logging-loki',
  ingressNamespaces: ['istio-ingress', 'istio-system'],
  ingressAppRegex: 'istio-ingress|istio-ingressgateway',
  traceNamespaces: [
    'istio-ingress',
    'istio-system',
    'open-banking-hub',
    'payment-orchestration',
    'org-new-mcs',
    'org-retail-squad',
    'composite-domain',
    'composite-customer',
    'atomic-layer',
    'support-tools',
    'mcp',
  ],
};

const REQUEST_ID_PATTERN = /^[a-zA-Z0-9._-]{4,128}$/;

export function redactSensitiveLogLine(raw: string): string {
  return redactUrl(raw)
    .replace(
      /(authorization["\s:=]+(?:bearer\s+)?)[A-Za-z0-9._~+/=-]{8,}/gi,
      '$1[REDACTED_TOKEN]',
    )
    .replace(
      /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
      'Bearer [REDACTED_TOKEN]',
    )
    .replace(
      /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
      '[REDACTED_JWT]',
    )
    .replace(
      /("?(?:password|passwd|secret|api[_-]?key|client_secret|access_token)"?\s*[:=]\s*"?)([^"\s,}]+)/gi,
      '$1[REDACTED]',
    )
    .replace(/\b(?:\d[ -]?){15,16}\b/g, '[REDACTED_PAN]');
}

function escapeLogQlRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\"]/g, '\\$&');
}

export function classifyEnterpriseLayer(
  namespace: string,
): LokiEnterpriseLayer {
  const ns = namespace.toLowerCase();
  if (ns === 'istio-ingress') return 'L1 Edge';
  if (
    ns === 'open-banking-hub' ||
    ns === 'payment-orchestration' ||
    ns.startsWith('org-')
  ) {
    return 'L2 Channel';
  }
  if (ns.startsWith('composite-')) return 'L3 Composite';
  if (ns === 'atomic-layer' || ns.startsWith('atomic-')) return 'L4 Atomic';
  if (
    ['vault', 'keycloak', 'argocd', 'temporal', 'airflow', 'devlake'].includes(
      ns,
    )
  ) {
    return 'L5 Platform';
  }
  if (ns === 'support-tools' || ns === 'mcp') return 'L6 DevEx / AI';
  return 'Mesh / Other';
}

export interface ParsedAccessLogFields {
  method?: string;
  path?: string;
  statusCode?: number;
  durationMs?: number;
  responseFlags?: string;
  requestId?: string;
  upstreamCluster?: string;
  level: 'ERROR' | 'WARN' | 'INFO';
}

export function parseAccessLogLine(line: string): ParsedAccessLogFields {
  let method: string | undefined;
  let path: string | undefined;
  let statusCode: number | undefined;
  let durationMs: number | undefined;
  let responseFlags: string | undefined;
  let requestId: string | undefined;
  let upstreamCluster: string | undefined;

  const envoyMatch = line.match(
    /"(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+([^\s"]+)\s+HTTP\/[0-9.]+"\s+(\d{3})\s+([^\s]+)\s+[^\s]+\s+[^\s]+\s+"[^"]*"\s+\d+\s+\d+\s+(\d+)/,
  );
  if (envoyMatch) {
    method = envoyMatch[1];
    path = envoyMatch[2];
    statusCode = Number(envoyMatch[3]);
    responseFlags = envoyMatch[4] === '-' ? undefined : envoyMatch[4];
    durationMs = Number(envoyMatch[5]);

    const quotedTokens = Array.from(line.matchAll(/"([^"]*)"/g)).map(m => m[1]);
    const candidateReqId = quotedTokens[4];
    if (
      candidateReqId &&
      candidateReqId !== '-' &&
      REQUEST_ID_PATTERN.test(candidateReqId)
    ) {
      requestId = candidateReqId;
    }

    const clusterMatch = line.match(
      /\b((?:inbound|outbound)\|[^\s"]+|PassthroughCluster|BlackHoleCluster)\b/,
    );
    if (clusterMatch) {
      upstreamCluster = clusterMatch[1];
    }
  } else {
    const mMatch = line.match(/\bmethod=(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/);
    if (mMatch) method = mMatch[1];
    const uMatch = line.match(/\b(?:uri|path)=([^\s"]+)/);
    if (uMatch) path = uMatch[1];
    const sMatch = line.match(/\bstatus=(\d{3})\b/);
    if (sMatch) statusCode = Number(sMatch[1]);
    const rtMatch = line.match(/\brt=([0-9.]+)\b/);
    if (rtMatch) {
      const sec = Number.parseFloat(rtMatch[1]);
      if (Number.isFinite(sec)) durationMs = Math.round(sec * 1000);
    }
    const reqMatch = line.match(/\bx-request-id=([a-zA-Z0-9._-]{4,128})\b/i);
    if (reqMatch && reqMatch[1] !== '-') {
      requestId = reqMatch[1];
    }
  }

  let level: 'ERROR' | 'WARN' | 'INFO' = 'INFO';
  if (
    (statusCode !== undefined && statusCode >= 500) ||
    /\b(ERROR|FATAL)\b|level=(error|fatal)/i.test(line)
  ) {
    level = 'ERROR';
  } else if (
    (statusCode !== undefined && statusCode >= 400) ||
    /RBAC:\s*access denied|\bWARN(ING)?\b|level=warn/i.test(line)
  ) {
    level = 'WARN';
  }

  return {
    method,
    path,
    statusCode,
    durationMs,
    responseFlags,
    requestId,
    upstreamCluster,
    level,
  };
}

function buildGrafanaExploreUrl(
  grafanaBaseUrl: string | undefined,
  datasourceUid: string,
  logQl: string,
  windowMinutes: number,
): string | undefined {
  if (!grafanaBaseUrl) return undefined;
  const base = grafanaBaseUrl.replace(/\/+$/, '');
  const panes = {
    a: {
      datasource: datasourceUid,
      queries: [
        {
          refId: 'A',
          expr: logQl,
          queryType: 'range',
          datasource: { type: 'loki', uid: datasourceUid },
        },
      ],
      range: {
        from: `now-${Math.max(5, Math.min(windowMinutes, 1440))}m`,
        to: 'now',
      },
    },
  };
  return `${base}/explore?schemaVersion=1&panes=${encodeURIComponent(
    JSON.stringify(panes),
  )}&orgId=1`;
}

/**
 * Lightweight Loki x-request-id cross-layer request tracer ("Poor-Man's Distributed Tracing").
 */
export class LokiObservabilityAdapter implements IntegrationAdapter {
  readonly name = 'loki-request-trace';
  readonly mode: AdapterMode;
  private readonly executor: ResilientExecutor;
  private readonly labels: LokiLabelConfig;

  constructor(private readonly options: LokiObservabilityAdapterOptions) {
    this.mode = options.mode;
    this.labels = {
      ...DEFAULT_LABELS,
      ...(options.labels ?? {}),
    };
    this.executor = new ResilientExecutor({
      upstream: 'loki-request-trace',
      timeoutMs: 15_000,
      maxRetries: 1,
    });
  }

  async healthCheck(): Promise<AdapterHealthStatus> {
    const start = Date.now();
    if (!this.options.lokiUrl) {
      return {
        adapter: this.name,
        mode: this.mode,
        ok: this.mode === 'fixture',
        checkedAt: new Date().toISOString(),
        latencyMs: Date.now() - start,
      };
    }
    try {
      const base = this.options.lokiUrl.replace(/\/+$/, '');
      const res = await fetch(`${base}/ready`, {
        signal: AbortSignal.timeout(4000),
      });
      return {
        adapter: this.name,
        mode: 'live',
        ok: res.ok,
        checkedAt: new Date().toISOString(),
        latencyMs: Date.now() - start,
      };
    } catch {
      return {
        adapter: this.name,
        mode: 'live',
        ok: false,
        checkedAt: new Date().toISOString(),
        latencyMs: Date.now() - start,
      };
    }
  }

  private async queryRange(
    logQl: string,
    windowMinutes: number,
    limit: number,
    direction: 'forward' | 'backward' = 'backward',
  ): Promise<RawLokiLine[]> {
    if (!this.options.lokiUrl) {
      throw new Error('Loki URL is not configured (opsIntegrations.logs.lokiUrl)');
    }
    const safeMinutes = Math.min(Math.max(windowMinutes, 5), 1440);
    const safeLimit = Math.min(Math.max(limit, 1), 200);
    const endNs = BigInt(Date.now()) * BigInt(1_000_000);
    const startNs =
      endNs - BigInt(safeMinutes) * BigInt(60) * BigInt(1_000_000_000);

    const base = this.options.lokiUrl.replace(/\/+$/, '');
    const qs = new URLSearchParams({
      query: logQl,
      start: startNs.toString(),
      end: endNs.toString(),
      limit: String(safeLimit),
      direction,
    });

    return this.executor.executeRead(async signal => {
      const res = await fetch(`${base}/loki/api/v1/query_range?${qs.toString()}`, {
        signal,
      });
      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        throw new Error(`Loki HTTP ${res.status}: ${bodyText.slice(0, 180)}`);
      }
      const json = (await res.json()) as LokiQueryRangeResponse;
      const lines: RawLokiLine[] = [];
      for (const streamEntry of json.data?.result ?? []) {
        const stream = streamEntry.stream ?? {};
        for (const [nsTs, rawLine] of streamEntry.values ?? []) {
          const tsMs = Math.floor(Number(nsTs) / 1_000_000);
          lines.push({
            timestampMs: tsMs,
            timestampIso: new Date(tsMs).toISOString(),
            stream,
            line: redactSensitiveLogLine(rawLine),
          });
        }
      }
      return lines;
    });
  }

  private streamNamespace(stream: Record<string, string>): string {
    return (
      stream[this.labels.namespaceLabel] ??
      stream.namespace ??
      stream.k8s_namespace_name ??
      'unknown'
    );
  }

  private streamApp(stream: Record<string, string>): string {
    return (
      stream[this.labels.appLabel] ??
      stream.app ??
      stream.backstage_id ??
      stream.service_name ??
      stream.pod ??
      'unknown'
    );
  }

  private streamPod(stream: Record<string, string>): string {
    return (
      stream[this.labels.podLabel] ??
      stream.pod ??
      stream.k8s_pod_name ??
      'unknown'
    );
  }

  private streamContainer(stream: Record<string, string>): string {
    return (
      stream[this.labels.containerLabel] ??
      stream.container ??
      stream.k8s_container_name ??
      'app'
    );
  }

  async traceByRequestId(params: {
    requestId: string;
    lookbackMinutes?: number;
  }): Promise<LokiRequestTraceResult> {
    const requestId = params.requestId.trim();
    if (!REQUEST_ID_PATTERN.test(requestId)) {
      throw new InputError(
        'Invalid x-request-id: must be 4-128 alphanumeric, dash, dot, or underscore characters.',
      );
    }

    const lookbackMinutes = Math.min(
      Math.max(params.lookbackMinutes ?? 60, 5),
      1440,
    );
    const nsRegex = this.labels.traceNamespaces
      .map(escapeLogQlRegexLiteral)
      .join('|');
    const logQl = `{${this.labels.namespaceLabel}=~"${nsRegex}"} |= "${requestId}"`;
    const grafanaExploreUrl = buildGrafanaExploreUrl(
      this.options.grafanaBaseUrl,
      this.labels.grafanaDatasourceUid,
      logQl,
      lookbackMinutes,
    );

    if (!this.options.lokiUrl) {
      return {
        requestId,
        lokiConnected: false,
        lookbackMinutes,
        totalHops: 0,
        hasErrors: false,
        layersTouched: [],
        logQl,
        grafanaExploreUrl,
        hops: [],
        warning: 'Loki URL is not configured.',
      };
    }

    try {
      const rows = await this.queryRange(logQl, lookbackMinutes, 150, 'forward');
      rows.sort((a, b) => a.timestampMs - b.timestampMs);

      const hops: LokiTraceHop[] = rows.map(row => {
        const ns = this.streamNamespace(row.stream);
        const parsed = parseAccessLogLine(row.line);
        const isError =
          parsed.level === 'ERROR' ||
          (parsed.statusCode !== undefined && parsed.statusCode >= 400);
        return {
          timestamp: row.timestampIso,
          layer: classifyEnterpriseLayer(ns),
          namespace: ns,
          app: this.streamApp(row.stream),
          pod: this.streamPod(row.stream),
          container: this.streamContainer(row.stream),
          method: parsed.method,
          path: parsed.path,
          statusCode: parsed.statusCode,
          durationMs: parsed.durationMs,
          responseFlags: parsed.responseFlags,
          upstreamCluster: parsed.upstreamCluster,
          isError,
          message: row.line,
        };
      });

      const layersTouched = Array.from(new Set(hops.map(h => h.layer)));
      return {
        requestId,
        lokiConnected: true,
        lookbackMinutes,
        totalHops: hops.length,
        hasErrors: hops.some(h => h.isError),
        layersTouched,
        logQl,
        grafanaExploreUrl,
        hops,
      };
    } catch (err) {
      return {
        requestId,
        lokiConnected: false,
        lookbackMinutes,
        totalHops: 0,
        hasErrors: false,
        layersTouched: [],
        logQl,
        grafanaExploreUrl,
        hops: [],
        warning: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async listRecentRequestIds(params?: {
    windowMinutes?: number;
  }): Promise<LokiRecentRequestSummary[]> {
    if (!this.options.lokiUrl) return [];

    const windowMinutes = Math.min(Math.max(params?.windowMinutes ?? 30, 5), 360);
    const ingressNs = this.labels.ingressNamespaces
      .map(escapeLogQlRegexLiteral)
      .join('|');
    const logQl = `{${this.labels.namespaceLabel}=~"${ingressNs}", ${this.labels.appLabel}=~"${this.labels.ingressAppRegex}"} |~ "HTTP/1\\.[01]\\""`;

    try {
      const rows = await this.queryRange(logQl, windowMinutes, 100, 'backward');
      const seen = new Set<string>();
      const items: LokiRecentRequestSummary[] = [];

      for (const row of rows) {
        const parsed = parseAccessLogLine(row.line);
        if (!parsed.requestId || seen.has(parsed.requestId)) continue;
        seen.add(parsed.requestId);
        items.push({
          requestId: parsed.requestId,
          timestamp: row.timestampIso,
          namespace: this.streamNamespace(row.stream),
          service: this.streamApp(row.stream),
          method: parsed.method,
          path: parsed.path,
          statusCode: parsed.statusCode,
          durationMs: parsed.durationMs,
        });
        if (items.length >= 12) break;
      }

      return items;
    } catch {
      return [];
    }
  }
}
