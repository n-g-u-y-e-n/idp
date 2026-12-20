import {
  DefectDojoAdapter,
  JiraLinearBAdapter,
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
