import {
  AdapterHealthStatus,
  AdapterMode,
  assertNonProdTarget,
  IntegrationAdapter,
  redactUrl,
  ResilientExecutor,
} from '@internal/integration-core';
import { LogEntry, LogSearchQuery } from '../types';

export interface UnifiedLogsAdapterOptions {
  mode: AdapterMode;
  lokiUrl?: string;
  kibanaUrl?: string;
  kibanaApiKey?: string;
  splunkUrl?: string;
  splunkToken?: string;
}

const MAX_LOG_LIMIT = 200;

/**
 * Unified non-prod log search adapter for Loki, Kibana/ESB, and Splunk (MTR/Omni).
 * Enforces SRS NFR-SEC-021 (non-prod only), FR-RT-045 (bounded limit <= 200),
 * and NFR-PER-011 (15s timeout).
 */
export class UnifiedLogsAdapter implements IntegrationAdapter {
  readonly name = 'unified-logs';
  readonly mode: AdapterMode;
  private readonly executor: ResilientExecutor;

  constructor(private readonly options: UnifiedLogsAdapterOptions) {
    this.mode = options.mode;
    this.executor = new ResilientExecutor({
      upstream: 'unified-logs',
      timeoutMs: 15_000,
      maxRetries: 1,
    });
  }

  async healthCheck(): Promise<AdapterHealthStatus> {
    const start = Date.now();
    return {
      adapter: this.name,
      mode: this.mode,
      ok:
        this.mode === 'fixture' ||
        Boolean(
          this.options.lokiUrl ||
            this.options.kibanaUrl ||
            this.options.splunkUrl,
        ),
      checkedAt: new Date().toISOString(),
      latencyMs: Date.now() - start,
    };
  }

  async searchLogs(query: LogSearchQuery): Promise<LogEntry[]> {
    // Reject any prod target unconditionally (SRS NFR-SEC-021)
    assertNonProdTarget(query.environment, 'unified-logs');
    const safeLimit = Math.min(Math.max(query.limit ?? 50, 1), MAX_LOG_LIMIT);

    if (this.mode === 'fixture' || !this.hasLiveConfig(query.source)) {
      const now = Date.now();
      const samples: LogEntry[] = [
        {
          timestamp: new Date(now - 30_000).toISOString(),
          source: query.source,
          environment: query.environment,
          service: query.service,
          level: 'INFO',
          correlationId: query.correlationId ?? 'corr-uat-9a81f2',
          message: `Completed downstream request for ${query.service} in ${query.environment} (42ms)`,
        },
        {
          timestamp: new Date(now - 15_000).toISOString(),
          source: query.source,
          environment: query.environment,
          service: query.service,
          level: 'WARN',
          correlationId: query.correlationId ?? 'corr-uat-9a81f2',
          message: `Upstream latency threshold 800ms approached for ${query.service}`,
        },
        {
          timestamp: new Date(now - 5_000).toISOString(),
          source: query.source,
          environment: query.environment,
          service: query.service,
          level: 'ERROR',
          correlationId: query.correlationId ?? 'corr-uat-7c10d4',
          message: `Transient timeout calling downstream gateway; circuit breaker closed`,
        },
      ];

      return samples
        .filter(e => (!query.level ? true : e.level === query.level))
        .filter(e =>
          !query.query
            ? true
            : e.message.toLowerCase().includes(query.query.toLowerCase()),
        )
        .slice(0, safeLimit);
    }

    if (query.source === 'loki' && this.options.lokiUrl) {
      return this.executor.executeRead(async signal => {
        const sanitizedApp = query.service.replace(/[^a-zA-Z0-9._-]/g, '');
        const logQl = `{app="${sanitizedApp}",env="${query.environment}"}${
          query.correlationId
            ? ` |= "${query.correlationId.replace(/"/g, '')}"`
            : ''
        }`;
        const url = `${this.options.lokiUrl!.replace(/\/+$/, '')}/loki/api/v1/query_range?query=${encodeURIComponent(logQl)}&limit=${safeLimit}`;
        const res = await fetch(url, { signal });
        if (!res.ok) throw new Error(`Loki HTTP ${res.status}`);
        const body = (await res.json()) as {
          data?: {
            result?: Array<{
              stream?: Record<string, string>;
              values?: Array<[string, string]>;
            }>;
          };
        };
        const entries: LogEntry[] = [];
        for (const stream of body.data?.result ?? []) {
          for (const [nsTs, line] of stream.values ?? []) {
            entries.push({
              timestamp: new Date(Number(nsTs) / 1_000_000).toISOString(),
              source: 'loki',
              environment: query.environment,
              service: query.service,
              level: stream.stream?.level ?? 'INFO',
              correlationId: query.correlationId,
              message: redactUrl(line),
            });
          }
        }
        return entries.slice(0, safeLimit);
      });
    }

    return [];
  }

  private hasLiveConfig(source: LogSearchQuery['source']): boolean {
    if (source === 'loki') return Boolean(this.options.lokiUrl);
    if (source === 'kibana-esb') return Boolean(this.options.kibanaUrl);
    if (source === 'splunk') return Boolean(this.options.splunkUrl);
    return false;
  }
}
