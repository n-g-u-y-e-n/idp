import {
  DefectDojoAdapter,
  JiraLinearBAdapter,
  LokiObservabilityAdapter,
  parseAccessLogLine,
  redactSensitiveLogLine,
  RedisMetricsAdapter,
  UnifiedLogsAdapter,
} from './index';

describe('ops-integrations-backend adapters', () => {
  it('returns DefectDojo findings and counts cleanly in fixture mode', async () => {
    const adapter = new DefectDojoAdapter({ mode: 'fixture' });
    const summary = await adapter.getFindings();
    expect(summary.findings.length).toBeGreaterThan(0);
    expect(summary.counts.high).toBe(1);
    expect(summary.overdueCount).toBe(1);
  });

  it('returns team-level DORA metrics and Jira issues in fixture mode', async () => {
    const adapter = new JiraLinearBAdapter({ mode: 'fixture' });
    const dora = await adapter.getTeamDoraMetrics('payment-platform', 30);
    expect(dora.deploymentFrequencyPerWeek).toBeGreaterThan(0);
    const issues = await adapter.getJiraIssues('IDP');
    expect(issues).toHaveLength(1);
    expect(issues[0].key).toBe('IDP-104');
  });

  it('enforces non-prod guardrail and bounded limits on unified log search', async () => {
    const adapter = new UnifiedLogsAdapter({ mode: 'fixture' });
    const logs = await adapter.searchLogs({
      source: 'loki',
      environment: 'uat',
      service: 'payment-process-api',
      limit: 10,
    });
    expect(logs.length).toBeGreaterThan(0);

    await expect(
      adapter.searchLogs({
        source: 'loki',
        environment: 'prod' as never,
        service: 'payment-process-api',
      }),
    ).rejects.toThrow(/Production target/);
  });

  it('rejects prod Redis targets and exposes safe read-only telemetry', async () => {
    expect(
      () =>
        new RedisMetricsAdapter({
          mode: 'fixture',
          instanceName: 'app-prod-redis',
          environment: 'uat',
        }),
    ).toThrow(/Production target/);

    const redis = new RedisMetricsAdapter({
      mode: 'fixture',
      instanceName: 'app-uat-redis',
      environment: 'uat',
    });
    const health = await redis.getHealth();
    expect(health.connected).toBe(true);
    expect(health.hitRatePct).toBeGreaterThan(0);
  });
});

describe('LokiObservabilityAdapter (Request ID Tracing)', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('redacts Bearer tokens, JWTs, secrets, and card PANs from log lines', () => {
    const raw =
      'Authorization: Bearer superSecretToken12345 jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyMSJ9.abc123def456 password="mySecretValue" pan=4111-1111-1111-1234';
    const redacted = redactSensitiveLogLine(raw);
    expect(redacted).not.toContain('superSecretToken12345');
    expect(redacted).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(redacted).not.toContain('mySecretValue');
    expect(redacted).not.toContain('4111-1111-1111-1234');
  });

  it('parses Envoy access log lines and rejects LogQL injection in x-request-id', async () => {
    const envoy = parseAccessLogLine(
      '[2026-12-26T10:00:00.000Z] "GET /api/payments/v1/transfer HTTP/1.1" 403 - via_upstream - "-" 0 19 12 10 "-" "curl/8.12.1" "req-pay-9988" "uat-api.org.vn" "10.42.0.55:8080" outbound|8080||core-ledger-atomic.atomic-layer.svc.cluster.local',
    );
    expect(envoy.method).toBe('GET');
    expect(envoy.statusCode).toBe(403);
    expect(envoy.durationMs).toBe(12);
    expect(envoy.requestId).toBe('req-pay-9988');

    const adapter = new LokiObservabilityAdapter({
      mode: 'live',
      lokiUrl: 'http://localhost:3100',
      grafanaBaseUrl: 'http://localhost:3001',
    });

    await expect(
      adapter.traceByRequestId({
        requestId: 'abc" | logfmt | line_format "{{.x}}"',
      }),
    ).rejects.toThrow(/Invalid x-request-id/i);
  });

  it('builds chronological cross-layer hop cascades from Loki query_range', async () => {
    const adapter = new LokiObservabilityAdapter({
      mode: 'live',
      lokiUrl: 'http://localhost:3100',
      grafanaBaseUrl: 'http://localhost:3001',
    });

    const baseNs = BigInt(1735200000000) * BigInt(1_000_000);
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'success',
        data: {
          result: [
            {
              stream: {
                namespace: 'istio-ingress',
                app: 'istio-ingress',
                pod: 'istio-ingressgateway-abc',
                container: 'istio-proxy',
              },
              values: [
                [
                  baseNs.toString(),
                  '[2026-12-26T10:00:00.000Z] "GET /api/payments/v1/transfer HTTP/1.1" 200 - via_upstream - "-" 0 92 18 15 "-" "curl/8.12" "req-trace-1001" "uat-api.org.vn" "10.42.0.11:8080" outbound|8080||payment-orchestrator-api.payment-orchestration.svc.cluster.local',
                ],
              ],
            },
            {
              stream: {
                namespace: 'atomic-layer',
                app: 'core-ledger-atomic',
                pod: 'core-ledger-atomic-xyz',
                container: 'app',
              },
              values: [
                [
                  (baseNs + BigInt(5_000_000)).toString(),
                  '2026-12-26T10:00:00Z level=INFO service=core-ledger-atomic ns=atomic-layer method=GET uri=/api/payments/v1/transfer status=200 x-request-id=req-trace-1001 rt=0.004',
                ],
              ],
            },
          ],
        },
      }),
    }) as unknown as typeof fetch;

    const trace = await adapter.traceByRequestId({
      requestId: 'req-trace-1001',
      lookbackMinutes: 30,
    });
    expect(trace.lokiConnected).toBe(true);
    expect(trace.totalHops).toBe(2);
    expect(trace.hops[0].layer).toBe('L1 Edge');
    expect(trace.hops[1].layer).toBe('L4 Atomic');
    expect(trace.grafanaExploreUrl).toContain('http://localhost:3001/explore');
  });
});
