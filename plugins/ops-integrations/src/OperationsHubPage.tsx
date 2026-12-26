import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Button,
  Callout,
  Card,
  HTMLSelect,
  HTMLTable,
  InputGroup,
  Intent,
  Pre,
  ProgressBar,
  Section,
  SectionCard,
  Tab,
  Tabs,
  Tag,
} from '@blueprintjs/core';
import { useApi } from '@backstage/frontend-plugin-api';
import {
  formatUnknownErrorLog,
  LOADING_DEADLINE_MS,
  NonProdEnvironment,
  withLoadingDeadline,
} from '@internal/shared-types';
import {
  DefectDojoSummary,
  DoraMetricsSnapshot,
  JiraIssueItem,
  LogEntry,
  opsIntegrationsApiRef,
  RedisInstanceHealth,
} from './api';
import { LokiRequestTracePanel } from './components/LokiRequestTracePanel';

type OpsTabId = 'dora' | 'security' | 'trace' | 'logs' | 'redis';

const VALID_TABS = new Set<OpsTabId>([
  'dora',
  'security',
  'trace',
  'logs',
  'redis',
]);

export const OperationsHubPage = () => {
  const api = useApi(opsIntegrationsApiRef);
  const [searchParams, setSearchParams] = useSearchParams();

  const initialTabParam = searchParams.get('tab') as OpsTabId | null;
  const initialTab: OpsTabId =
    initialTabParam && VALID_TABS.has(initialTabParam) ? initialTabParam : 'dora';

  const [tab, setTab] = useState<OpsTabId>(initialTab);
  const [traceRequestId] = useState(searchParams.get('requestId') ?? '');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorLog, setErrorLog] = useState<string | null>(null);

  const [dojo, setDojo] = useState<DefectDojoSummary | null>(null);
  const [dora, setDora] = useState<DoraMetricsSnapshot | null>(null);
  const [issues, setIssues] = useState<JiraIssueItem[]>([]);
  const [redis, setRedis] = useState<RedisInstanceHealth | null>(null);

  const [logSource, setLogSource] = useState<'loki' | 'kibana-esb' | 'splunk'>(
    'loki',
  );
  const [logEnv, setLogEnv] = useState<NonProdEnvironment>('uat');
  const [logService, setLogService] = useState('payment-process-api');
  const [logCorrelationId, setLogCorrelationId] = useState('');
  const [logResults, setLogResults] = useState<LogEntry[]>([]);

  const selectTab = (next: OpsTabId) => {
    setTab(next);
    const params = new URLSearchParams(searchParams);
    params.set('tab', next);
    setSearchParams(params, { replace: true });
  };

  const loadOps = useCallback(async () => {
    const startedAt = Date.now();
    setLoading(true);
    setError(null);
    setErrorLog(null);
    try {
      const [d, m, j, r] = await withLoadingDeadline(
        Promise.all([
          api.getDefectDojoFindings(),
          api.getDoraMetrics('payment-platform', 30),
          api.getJiraIssues(),
          api.getRedisHealth(),
        ]),
        {
          label: 'Operations Hub · Load Telemetry',
          deadlineMs: LOADING_DEADLINE_MS,
        },
      );
      setDojo(d);
      setDora(m);
      setIssues(j);
      setRedis(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Operations Hub · Load Telemetry',
          elapsedMs: Date.now() - startedAt,
          deadlineMs: LOADING_DEADLINE_MS,
        }),
      );
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    loadOps();
  }, [loadOps]);

  const handleLogSearch = async () => {
    setError(null);
    try {
      const entries = await api.searchLogs({
        source: logSource,
        environment: logEnv,
        service: logService,
        correlationId: logCorrelationId || undefined,
      });
      setLogResults(entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="idp-page">
      {loading && <ProgressBar intent="primary" />}
      {error && (
        <Callout
          intent="danger"
          icon="error"
          title={error}
          style={{ marginBottom: 12 }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {errorLog && (
              <Pre
                style={{
                  margin: 0,
                  maxHeight: 200,
                  overflow: 'auto',
                  fontSize: 11.5,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                {errorLog}
              </Pre>
            )}
            <div>
              <Button
                size="small"
                variant="outlined"
                icon="refresh"
                onClick={() => loadOps()}
              >
                Retry
              </Button>
            </div>
          </div>
        </Callout>
      )}

      <div style={{ marginBottom: 12 }}>
        <Tabs
          id="idp-ops-tabs"
          selectedTabId={tab}
          onChange={id => selectTab(id as OpsTabId)}
        >
          <Tab id="dora" title="DORA & Jira" icon="timeline-line-chart" />
          <Tab id="security" title="Security" icon="warning-sign" />
          <Tab id="trace" title="Request Trace" icon="path-search" />
          <Tab id="logs" title="Unified Logs" icon="console" />
          <Tab id="redis" title="Redis Telemetry" icon="database" />
        </Tabs>
      </div>

      {tab === 'dora' && dora && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="idp-kpi-grid">
            {[
              {
                label: 'Deploy Frequency',
                value: `${dora.deploymentFrequencyPerWeek}/wk`,
              },
              { label: 'Lead Time', value: `${dora.leadTimeHours}h` },
              {
                label: 'Change Failure Rate',
                value: `${dora.changeFailureRatePct}%`,
              },
              { label: 'MTTR', value: `${dora.mttrMinutes} min` },
            ].map(card => (
              <Card key={card.label} className="idp-kpi-card">
                <div className="idp-kpi-label">{card.label}</div>
                <div className="idp-kpi-value">{card.value}</div>
              </Card>
            ))}
          </div>

          <Section compact title={`Jira Issues (${issues.length})`}>
            <div className="idp-table-wrap" style={{ border: 0 }}>
              <HTMLTable compact striped>
                <thead>
                  <tr>
                    <th>Key</th>
                    <th>Summary</th>
                    <th>Status</th>
                    <th>Priority</th>
                    <th>Project</th>
                  </tr>
                </thead>
                <tbody>
                  {issues.map(issue => (
                    <tr key={issue.key}>
                      <td className="idp-mono">
                        <strong>{issue.key}</strong>
                      </td>
                      <td>{issue.summary}</td>
                      <td>
                        <Tag minimal>{issue.status}</Tag>
                      </td>
                      <td>{issue.priority}</td>
                      <td>{issue.project}</td>
                    </tr>
                  ))}
                </tbody>
              </HTMLTable>
            </div>
          </Section>
        </div>
      )}

      {tab === 'security' && dojo && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="idp-kpi-grid">
            {[
              { label: 'Critical', value: dojo.counts.critical },
              { label: 'High', value: dojo.counts.high },
              { label: 'Medium', value: dojo.counts.medium },
              { label: 'Overdue SLA', value: dojo.overdueCount },
            ].map(c => (
              <Card key={c.label} className="idp-kpi-card">
                <div className="idp-kpi-label">{c.label}</div>
                <div className="idp-kpi-value">{c.value}</div>
              </Card>
            ))}
          </div>

          <Section compact title="Vulnerability Findings">
            <div className="idp-table-wrap" style={{ border: 0 }}>
              <HTMLTable compact striped>
                <thead>
                  <tr>
                    <th>Severity</th>
                    <th>Product</th>
                    <th>Title</th>
                    <th>CVE</th>
                    <th>Age</th>
                  </tr>
                </thead>
                <tbody>
                  {dojo.findings.map(f => {
                    let sevIntent: Intent = Intent.NONE;
                    if (f.severity === 'Critical' || f.severity === 'High') {
                      sevIntent = Intent.DANGER;
                    } else if (f.severity === 'Medium') {
                      sevIntent = Intent.WARNING;
                    }
                    return (
                      <tr key={f.id}>
                        <td>
                          <Tag minimal intent={sevIntent}>
                            {f.severity}
                          </Tag>
                        </td>
                        <td>{f.product}</td>
                        <td>{f.title}</td>
                        <td className="idp-mono">{f.cve ?? '—'}</td>
                        <td>
                          {f.ageDays}d{' '}
                          {f.overdue && (
                            <Tag minimal intent="danger">
                              Overdue
                            </Tag>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </HTMLTable>
            </div>
          </Section>
        </div>
      )}

      {tab === 'trace' && (
        <LokiRequestTracePanel initialRequestId={traceRequestId} />
      )}

      {tab === 'logs' && (
        <Section compact title="Unified Non-Prod Log Search">
          <SectionCard padded>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 8,
                marginBottom: 12,
              }}
            >
              <HTMLSelect
                aria-label="Log source"
                value={logSource}
                onChange={e =>
                  setLogSource(
                    e.target.value as 'loki' | 'kibana-esb' | 'splunk',
                  )
                }
              >
                <option value="loki">Loki</option>
                <option value="kibana-esb">Kibana</option>
                <option value="splunk">Splunk</option>
              </HTMLSelect>

              <HTMLSelect
                aria-label="Log environment"
                value={logEnv}
                onChange={e => setLogEnv(e.target.value as NonProdEnvironment)}
              >
                <option value="dev">DEV</option>
                <option value="sit">SIT</option>
                <option value="uat">UAT</option>
              </HTMLSelect>

              <InputGroup
                placeholder="Service name..."
                value={logService}
                onChange={e => setLogService(e.target.value)}
              />

              <InputGroup
                placeholder="Correlation ID..."
                value={logCorrelationId}
                onChange={e => setLogCorrelationId(e.target.value)}
              />

              <Button
                intent="primary"
                icon="search"
                onClick={handleLogSearch}
              >
                Search
              </Button>
            </div>

            <div className="idp-table-wrap">
              <HTMLTable compact striped>
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Level</th>
                    <th>Correlation ID</th>
                    <th>Message</th>
                  </tr>
                </thead>
                <tbody>
                  {logResults.map((entry, idx) => (
                    <tr key={`${entry.timestamp}-${idx}`}>
                      <td className="idp-mono" style={{ whiteSpace: 'nowrap' }}>
                        {entry.timestamp}
                      </td>
                      <td>
                        <Tag minimal>{entry.level}</Tag>
                      </td>
                      <td className="idp-mono">
                        {entry.correlationId ?? '—'}
                      </td>
                      <td className="idp-mono">{entry.message}</td>
                    </tr>
                  ))}
                  {logResults.length === 0 && (
                    <tr>
                      <td
                        colSpan={4}
                        style={{
                          textAlign: 'center',
                          padding: 16,
                          color: 'var(--idp-fg-muted)',
                        }}
                      >
                        Run a log query above to inspect non-prod log streams.
                      </td>
                    </tr>
                  )}
                </tbody>
              </HTMLTable>
            </div>
          </SectionCard>
        </Section>
      )}

      {tab === 'redis' && redis && (
        <Section
          compact
          title={`${redis.instance} (${redis.environment.toUpperCase()})`}
        >
          <SectionCard padded>
            <div className="idp-kpi-grid">
              {[
                {
                  label: 'Status',
                  value: redis.connected ? 'Connected' : 'Disconnected',
                },
                { label: 'Used Memory', value: `${redis.usedMemoryMb} MB` },
                {
                  label: 'Connected Clients',
                  value: String(redis.connectedClients),
                },
                { label: 'Cache Hit Rate', value: `${redis.hitRatePct}%` },
                { label: 'Evicted Keys', value: String(redis.evictedKeys) },
                { label: 'Role', value: redis.role },
              ].map(stat => (
                <Card key={stat.label} className="idp-kpi-card">
                  <div className="idp-kpi-label">{stat.label}</div>
                  <div className="idp-kpi-value">{stat.value}</div>
                </Card>
              ))}
            </div>
          </SectionCard>
        </Section>
      )}
    </div>
  );
};
