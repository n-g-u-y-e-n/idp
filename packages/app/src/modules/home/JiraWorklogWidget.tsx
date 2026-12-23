import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Button,
  Callout,
  Card,
  HTMLTable,
  Intent,
  Pre,
  ProgressBar,
  Section,
  SectionCard,
  SegmentedControl,
  Tag,
  Tooltip,
} from '@blueprintjs/core';
import { useApi } from '@backstage/frontend-plugin-api';
import {
  formatUnknownErrorLog,
  LOADING_DEADLINE_MS,
  withLoadingDeadline,
} from '@internal/shared-types';
import {
  JiraWorklogStatsResponse,
  userConnectionsApiRef,
} from '@internal/plugin-user-connections';

function buildPlaceholderDays(days: number) {
  const labels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const now = new Date();
  const out = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const d = new Date(now.getTime() - offset * 86_400_000);
    out.push({
      date: d.toISOString().slice(0, 10),
      label:
        days <= 7 ? labels[d.getDay()] : `${d.getMonth() + 1}/${d.getDate()}`,
      hours: 0,
      entries: 0,
    });
  }
  return out;
}

function resolveStatusIntent(status: string): Intent {
  if (status === 'CONNECTED') return Intent.SUCCESS;
  if (status === 'NOT_CONFIGURED') return Intent.NONE;
  if (status === 'UNAVAILABLE') return Intent.WARNING;
  return Intent.DANGER;
}

function resolveStatusLabel(status: string): string {
  if (status === 'CONNECTED') return 'Connected';
  if (status === 'NOT_CONFIGURED') return 'Not configured';
  if (status === 'UNAVAILABLE') return 'Unavailable';
  return status;
}

function resolveIssueIntent(category: string): Intent {
  if (category === 'Done') return Intent.SUCCESS;
  if (category === 'In Progress') return Intent.PRIMARY;
  return Intent.NONE;
}

export const JiraWorklogWidget = () => {
  const connectionsApi = useApi(userConnectionsApiRef);
  const navigate = useNavigate();

  const [days, setDays] = useState<number>(7);
  const [loading, setLoading] = useState<boolean>(true);
  const [stats, setStats] = useState<JiraWorklogStatsResponse | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [requestErrorLog, setRequestErrorLog] = useState<string | null>(null);

  const loadStats = useCallback(
    async (windowDays: number, isCancelled?: () => boolean) => {
      const startedAt = Date.now();
      setLoading(true);
      setRequestError(null);
      setRequestErrorLog(null);
      try {
        const result = await withLoadingDeadline(
          connectionsApi.getJiraWorklogStats(windowDays),
          {
            label: `Home · Jira Worklog Stats (${windowDays}d)`,
            deadlineMs: LOADING_DEADLINE_MS,
            details: { windowDays },
          },
        );
        if (!isCancelled?.()) {
          setStats(result);
        }
      } catch (err) {
        if (!isCancelled?.()) {
          setRequestError(err instanceof Error ? err.message : String(err));
          setRequestErrorLog(
            formatUnknownErrorLog(err, {
              label: `Home · Jira Worklog Stats (${windowDays}d)`,
              elapsedMs: Date.now() - startedAt,
              deadlineMs: LOADING_DEADLINE_MS,
              details: { windowDays },
            }),
          );
        }
      } finally {
        if (!isCancelled?.()) {
          setLoading(false);
        }
      }
    },
    [connectionsApi],
  );

  useEffect(() => {
    let cancelled = false;
    loadStats(days, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [days, loadStats]);

  const isConnected = Boolean(
    stats?.configured && stats.status === 'CONNECTED',
  );
  const isUnconfigured = !stats || !stats.configured;
  const hasConnectionIssue = Boolean(
    stats?.configured && stats.status !== 'CONNECTED',
  );

  const dailyHours = stats?.dailyHours ?? buildPlaceholderDays(days);
  const maxDailyHours = Math.max(8, ...dailyHours.map(d => d.hours));

  const targetHours = stats?.summary.targetHours ?? 40;
  const loggedPct =
    isConnected && targetHours > 0
      ? Math.min(
          100,
          Math.round((stats!.summary.totalHoursLogged / targetHours) * 100),
        )
      : 0;

  const totalAssigned = stats?.summary.assignedTotal ?? 0;
  const breakdownRows = [
    {
      label: 'In Progress',
      count: isConnected ? stats!.summary.inProgressCount : null,
      intent: Intent.PRIMARY,
    },
    {
      label: 'To Do',
      count: isConnected ? stats!.summary.toDoCount : null,
      intent: Intent.NONE,
    },
    {
      label: `Done (${days}d)`,
      count: isConnected ? stats!.summary.doneInWindowCount : null,
      intent: Intent.SUCCESS,
    },
  ];

  const statTiles = [
    {
      label: `Hours Logged (${days}d)`,
      value: isConnected ? `${stats!.summary.totalHoursLogged}h` : '—',
      sub: isConnected
        ? `${loggedPct}% of ${targetHours}h target`
        : 'Jira API key not configured',
    },
    {
      label: 'Worklog Entries',
      value: isConnected ? String(stats!.summary.worklogCount) : '—',
      sub: isConnected ? `Logged over last ${days} days` : '—',
    },
    {
      label: 'In Progress',
      value: isConnected ? String(stats!.summary.inProgressCount) : '—',
      sub: isConnected ? `${stats!.summary.toDoCount} queued in To Do` : '—',
    },
    {
      label: 'Assigned Issues',
      value: isConnected ? String(stats!.summary.assignedTotal) : '—',
      sub: isConnected
        ? `${stats!.summary.doneInWindowCount} completed (${days}d)`
        : '—',
    },
  ];

  const statusText =
    stats?.status === 'CONNECTED'
      ? 'CONNECTED'
      : stats?.status ?? 'NOT_CONFIGURED';

  const statusLabel = resolveStatusLabel(statusText);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <strong style={{ fontSize: 13, color: 'var(--idp-fg-primary)' }}>
            Jira Worklogs
          </strong>
          <Tag minimal intent={resolveStatusIntent(statusText)}>
            {statusLabel}
          </Tag>
          {stats?.accountName && (
            <span className="idp-page-subtitle">
              {stats.accountName}
              {stats.baseUrl ? ` · ${stats.baseUrl}` : ''}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <SegmentedControl
            size="small"
            value={String(days)}
            options={[
              { label: '7d', value: '7' },
              { label: '14d', value: '14' },
              { label: '30d', value: '30' },
            ]}
            onValueChange={val => setDays(Number(val))}
          />
          <Tooltip content="Refresh Jira worklog & stats">
            <Button
              size="small"
              variant="outlined"
              icon="refresh"
              aria-label="Refresh Jira worklog stats"
              disabled={loading}
              onClick={() => loadStats(days)}
            />
          </Tooltip>
          {isConnected && (
            <Button
              size="small"
              variant="outlined"
              icon="key"
              onClick={() => navigate('/connections?provider=jira')}
            >
              Manage Key
            </Button>
          )}
        </div>
      </div>

      {loading && <ProgressBar intent="primary" />}

      {requestError && (
        <Callout
          intent="danger"
          icon="error"
          title={`Failed to load Jira stats: ${requestError}`}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {requestErrorLog && (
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
                {requestErrorLog}
              </Pre>
            )}
            <div>
              <Button
                size="small"
                variant="outlined"
                icon="refresh"
                onClick={() => loadStats(days)}
              >
                Retry
              </Button>
            </div>
          </div>
        </Callout>
      )}

      {isUnconfigured && !loading && (
        <Callout
          intent="primary"
          icon="key"
          title="Configure your Jira API key to load personal worklogs & stats"
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 10,
            }}
          >
            <span>
              Add your personal Jira token in Connections. Credentials are
              encrypted per user (AES-256-GCM) and never shared.
            </span>
            <Button
              size="small"
              intent="primary"
              icon="key"
              onClick={() => navigate('/connections?provider=jira')}
            >
              Configure Jira API Key
            </Button>
          </div>
        </Callout>
      )}

      {hasConnectionIssue && !loading && (
        <Callout
          intent="warning"
          icon="warning-sign"
          title={`Jira connection needs attention (${stats?.status})`}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 10,
            }}
          >
            <span>
              {stats?.error ??
                'Unable to fetch Jira worklogs with the saved credential.'}
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <Button
                size="small"
                variant="outlined"
                onClick={() => loadStats(days)}
              >
                Retry
              </Button>
              <Button
                size="small"
                intent="primary"
                onClick={() => navigate('/connections?provider=jira')}
              >
                Update Jira Key
              </Button>
            </div>
          </div>
        </Callout>
      )}

      <div className="idp-kpi-grid">
        {statTiles.map(tile => (
          <Card key={tile.label} className="idp-kpi-card">
            <div className="idp-kpi-label">{tile.label}</div>
            <div className="idp-kpi-value">{tile.value}</div>
            <div className="idp-kpi-sub">{tile.sub}</div>
          </Card>
        ))}
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
          gap: 12,
        }}
      >
        <Section
          compact
          title={`Daily Worklog Hours (Last ${days} days)`}
          rightElement={
            <span className="idp-mono" style={{ color: 'var(--idp-fg-muted)' }}>
              {isConnected
                ? `${stats!.summary.totalHoursLogged}h / ${targetHours}h target`
                : '—'}
            </span>
          }
        >
          <SectionCard padded>
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-end',
                justifyContent: 'space-between',
                height: 126,
                gap: dailyHours.length > 14 ? 3 : 6,
                borderBottom: '1px dashed var(--idp-border-strong)',
              }}
            >
              {dailyHours.map(point => {
                const barHeightPx =
                  isConnected && point.hours > 0
                    ? Math.max(8, Math.round((point.hours / maxDailyHours) * 100))
                    : 4;
                const hasHours = isConnected && point.hours > 0;
                return (
                  <Tooltip
                    key={point.date}
                    fill
                    content={
                      isConnected
                        ? `${point.date}: ${point.hours}h (${point.entries} log${point.entries === 1 ? '' : 's'})`
                        : `${point.date}: —`
                    }
                  >
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'flex-end',
                        width: '100%',
                        height: 120,
                      }}
                    >
                      {hasHours && dailyHours.length <= 14 && (
                        <span
                          style={{
                            fontSize: 10,
                            marginBottom: 3,
                            color: 'var(--idp-fg-secondary)',
                          }}
                        >
                          {point.hours}h
                        </span>
                      )}
                      <div
                        style={{
                          width: '100%',
                          maxWidth: 28,
                          height: barHeightPx,
                          borderRadius: '2px 2px 0 0',
                          background: hasHours
                            ? 'var(--idp-accent)'
                            : 'var(--idp-bg-subtle)',
                        }}
                      />
                    </div>
                  </Tooltip>
                );
              })}
            </div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                marginTop: 6,
              }}
            >
              {dailyHours.map((point, idx) => {
                const showLabel =
                  dailyHours.length <= 7 ||
                  (dailyHours.length <= 14 && idx % 2 === 0) ||
                  idx % 5 === 0 ||
                  idx === dailyHours.length - 1;
                return (
                  <span
                    key={point.date}
                    style={{
                      flex: 1,
                      textAlign: 'center',
                      fontSize: 10.5,
                      color: 'var(--idp-fg-muted)',
                    }}
                  >
                    {showLabel ? point.label : ''}
                  </span>
                );
              })}
            </div>
          </SectionCard>
        </Section>

        <Section compact title="Capacity & Issue Breakdown">
          <SectionCard padded>
            <div style={{ marginBottom: 14 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 12,
                  marginBottom: 4,
                }}
              >
                <span style={{ color: 'var(--idp-fg-secondary)' }}>
                  Logged vs Target ({targetHours}h)
                </span>
                <strong>{isConnected ? `${loggedPct}%` : '—'}</strong>
              </div>
              <ProgressBar
                intent="primary"
                stripes={false}
                animate={false}
                value={loggedPct / 100}
              />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {breakdownRows.map(row => {
                const ratio =
                  isConnected && totalAssigned > 0 && row.count !== null
                    ? row.count / totalAssigned
                    : 0;
                return (
                  <div key={row.label}>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: 12,
                        marginBottom: 3,
                      }}
                    >
                      <span style={{ color: 'var(--idp-fg-secondary)' }}>
                        {row.label}
                      </span>
                      <strong>{row.count !== null ? row.count : '—'}</strong>
                    </div>
                    <ProgressBar
                      intent={row.intent}
                      stripes={false}
                      animate={false}
                      value={ratio}
                    />
                  </div>
                );
              })}
            </div>
          </SectionCard>
        </Section>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))',
          gap: 12,
        }}
      >
        <Section
          compact
          title="Recent Worklogs"
          rightElement={
            <Tag minimal>
              {isConnected ? `${stats!.recentWorklogs.length}` : '0'}
            </Tag>
          }
        >
          <div className="idp-table-wrap" style={{ border: 0 }}>
            <HTMLTable compact striped>
              <thead>
                <tr>
                  <th>Issue</th>
                  <th>Summary</th>
                  <th style={{ textAlign: 'right' }}>Logged</th>
                  <th style={{ textAlign: 'right' }}>Date</th>
                </tr>
              </thead>
              <tbody>
                {isConnected && stats!.recentWorklogs.length > 0 ? (
                  stats!.recentWorklogs.slice(0, 8).map((entry, idx) => (
                    <tr key={`${entry.issueKey}-${entry.started}-${idx}`}>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <a
                          href={entry.issueUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="idp-link idp-mono"
                        >
                          {entry.issueKey}
                        </a>
                      </td>
                      <td
                        style={{
                          maxWidth: 240,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {entry.issueSummary}
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <Tag minimal intent="primary">
                          {entry.timeSpentHours}h
                        </Tag>
                      </td>
                      <td
                        style={{
                          textAlign: 'right',
                          whiteSpace: 'nowrap',
                          color: 'var(--idp-fg-muted)',
                        }}
                      >
                        {new Date(entry.started).toLocaleDateString()}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td
                      colSpan={4}
                      style={{
                        textAlign: 'center',
                        padding: 18,
                        color: 'var(--idp-fg-muted)',
                      }}
                    >
                      {isConnected
                        ? `No Jira worklogs recorded in the last ${days} days.`
                        : 'No worklog data — configure your Jira API key to populate.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </HTMLTable>
          </div>
        </Section>

        <Section
          compact
          title="Assigned Issues"
          rightElement={
            <Tag minimal>
              {isConnected ? `${stats!.assignedIssues.length}` : '0'}
            </Tag>
          }
        >
          <div className="idp-table-wrap" style={{ border: 0 }}>
            <HTMLTable compact striped>
              <thead>
                <tr>
                  <th>Issue</th>
                  <th>Summary</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Priority</th>
                </tr>
              </thead>
              <tbody>
                {isConnected && stats!.assignedIssues.length > 0 ? (
                  stats!.assignedIssues.slice(0, 8).map(issue => (
                    <tr key={issue.key}>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <a
                          href={issue.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="idp-link idp-mono"
                        >
                          {issue.key}
                        </a>
                      </td>
                      <td
                        style={{
                          maxWidth: 240,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {issue.summary}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <Tag
                          minimal
                          intent={resolveIssueIntent(issue.statusCategory)}
                        >
                          {issue.status}
                        </Tag>
                      </td>
                      <td
                        style={{
                          textAlign: 'right',
                          whiteSpace: 'nowrap',
                          color: 'var(--idp-fg-muted)',
                        }}
                      >
                        {issue.priority}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td
                      colSpan={4}
                      style={{
                        textAlign: 'center',
                        padding: 18,
                        color: 'var(--idp-fg-muted)',
                      }}
                    >
                      {isConnected
                        ? 'No Jira issues currently assigned to your account.'
                        : 'No assigned issues — configure your Jira API key to populate.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </HTMLTable>
          </div>
        </Section>
      </div>
    </div>
  );
};
