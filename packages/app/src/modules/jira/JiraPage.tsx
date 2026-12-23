import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AnchorButton,
  Button,
  Callout,
  Card,
  HTMLSelect,
  HTMLTable,
  InputGroup,
  Intent,
  Pre,
  ProgressBar,
  Tab,
  Tabs,
  Tag,
} from '@blueprintjs/core';
import { useApi } from '@backstage/frontend-plugin-api';
import {
  JiraIssueItem,
  opsIntegrationsApiRef,
} from '@internal/plugin-ops-integrations';
import { userConnectionsApiRef } from '@internal/plugin-user-connections';
import {
  formatUnknownErrorLog,
  LOADING_DEADLINE_MS,
  withLoadingDeadline,
} from '@internal/shared-types';
import { JiraWorklogWidget } from '../home/JiraWorklogWidget';

type JiraTabId = 'issues' | 'worklogs';

function statusIntent(status: string): Intent {
  const s = status.toLowerCase();
  if (s.includes('done') || s.includes('closed') || s.includes('resolved')) {
    return Intent.SUCCESS;
  }
  if (s.includes('progress') || s.includes('review')) {
    return Intent.PRIMARY;
  }
  return Intent.NONE;
}

function priorityIntent(priority: string): Intent {
  const p = priority.toLowerCase();
  if (p === 'highest' || p === 'critical' || p === 'blocker') {
    return Intent.DANGER;
  }
  if (p === 'high') return Intent.WARNING;
  if (p === 'low' || p === 'lowest') return Intent.NONE;
  return Intent.PRIMARY;
}

export const JiraPage = () => {
  const opsApi = useApi(opsIntegrationsApiRef);
  const connectionsApi = useApi(userConnectionsApiRef);
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<JiraTabId>('issues');
  const [issues, setIssues] = useState<JiraIssueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorLog, setErrorLog] = useState<string | null>(null);

  const [selectedProject, setSelectedProject] = useState('All');
  const [selectedStatus, setSelectedStatus] = useState('All');
  const [selectedPriority, setSelectedPriority] = useState('All');
  const [searchText, setSearchText] = useState('');

  const [connectingMock, setConnectingMock] = useState(false);
  const [worklogRefreshKey, setWorklogRefreshKey] = useState(0);

  const isLocalDev =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1');

  const loadIssues = useCallback(async () => {
    const startedAt = Date.now();
    setLoading(true);
    setError(null);
    setErrorLog(null);
    try {
      const items = await withLoadingDeadline(opsApi.getJiraIssues(), {
        label: 'Jira · Load Team Issues',
        deadlineMs: LOADING_DEADLINE_MS,
      });
      setIssues(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Jira · Load Team Issues',
          elapsedMs: Date.now() - startedAt,
          deadlineMs: LOADING_DEADLINE_MS,
        }),
      );
    } finally {
      setLoading(false);
    }
  }, [opsApi]);

  useEffect(() => {
    loadIssues();
  }, [loadIssues]);

  const handleConnectLocalMock = async () => {
    setConnectingMock(true);
    try {
      await withLoadingDeadline(
        connectionsApi.saveConnection('jira', {
          baseUrl: 'http://localhost:8089',
          username: 'admin',
          token: 'wiremock-local-token',
        }),
        {
          label: 'Jira · Save Local WireMock Connection',
          deadlineMs: LOADING_DEADLINE_MS,
        },
      );
      setWorklogRefreshKey(k => k + 1);
      setActiveTab('worklogs');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Jira · Save Local WireMock Connection',
        }),
      );
    } finally {
      setConnectingMock(false);
    }
  };

  const projects = useMemo(() => {
    const set = new Set<string>();
    for (const issue of issues) {
      if (issue.project) set.add(issue.project);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [issues]);

  const statuses = useMemo(() => {
    const set = new Set<string>();
    for (const issue of issues) {
      if (issue.status) set.add(issue.status);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [issues]);

  const priorities = useMemo(() => {
    const set = new Set<string>();
    for (const issue of issues) {
      if (issue.priority) set.add(issue.priority);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [issues]);

  const filteredIssues = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return issues.filter(issue => {
      if (selectedProject !== 'All' && issue.project !== selectedProject) {
        return false;
      }
      if (selectedStatus !== 'All' && issue.status !== selectedStatus) {
        return false;
      }
      if (selectedPriority !== 'All' && issue.priority !== selectedPriority) {
        return false;
      }
      if (q) {
        const hay = [
          issue.key,
          issue.summary,
          issue.project,
          issue.status,
          issue.priority,
          issue.assignee ?? '',
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [issues, selectedProject, selectedStatus, selectedPriority, searchText]);

  const kpis = useMemo(() => {
    let inProgress = 0;
    let inReview = 0;
    let toDo = 0;
    let highPriority = 0;
    for (const issue of filteredIssues) {
      const s = issue.status.toLowerCase();
      if (s.includes('review')) inReview += 1;
      else if (s.includes('progress')) inProgress += 1;
      else if (!s.includes('done') && !s.includes('closed')) toDo += 1;

      const p = issue.priority.toLowerCase();
      if (p === 'highest' || p === 'high' || p === 'critical') {
        highPriority += 1;
      }
    }
    return [
      { label: 'Total Issues', value: filteredIssues.length },
      { label: 'In Progress', value: inProgress },
      { label: 'In Review', value: inReview },
      { label: 'To Do', value: toDo },
      { label: 'High Priority', value: highPriority },
    ];
  }, [filteredIssues]);

  return (
    <div className="idp-page">
      <div className="idp-toolbar">
        <div className="idp-toolbar-left">
          <Tabs
            id="idp-jira-tabs"
            selectedTabId={activeTab}
            onChange={id => setActiveTab(id as JiraTabId)}
          >
            <Tab
              id="issues"
              title={`Sprint & Issues (${filteredIssues.length})`}
              icon="projects"
            />
            <Tab id="worklogs" title="My Worklogs" icon="time" />
          </Tabs>
        </div>

        <div className="idp-toolbar-right">
          {activeTab === 'issues' && (
            <>
              <HTMLSelect
                aria-label="Filter by project"
                value={selectedProject}
                onChange={e => setSelectedProject(e.target.value)}
              >
                <option value="All">Project: All</option>
                {projects.map(p => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </HTMLSelect>

              <HTMLSelect
                aria-label="Filter by status"
                value={selectedStatus}
                onChange={e => setSelectedStatus(e.target.value)}
              >
                <option value="All">Status: All</option>
                {statuses.map(s => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </HTMLSelect>

              <HTMLSelect
                aria-label="Filter by priority"
                value={selectedPriority}
                onChange={e => setSelectedPriority(e.target.value)}
              >
                <option value="All">Priority: All</option>
                {priorities.map(p => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </HTMLSelect>

              <InputGroup
                size="small"
                leftIcon="search"
                placeholder="Search key, summary, assignee..."
                value={searchText}
                onChange={e => setSearchText(e.target.value)}
              />

              <Button
                size="small"
                variant="outlined"
                icon="refresh"
                disabled={loading}
                onClick={loadIssues}
              >
                Refresh
              </Button>
            </>
          )}

          {isLocalDev && (
            <Button
              size="small"
              variant="outlined"
              icon="link"
              loading={connectingMock}
              onClick={handleConnectLocalMock}
            >
              Use WireMock
            </Button>
          )}

          <Button
            size="small"
            variant="outlined"
            icon="key"
            onClick={() => navigate('/connections?provider=jira')}
          >
            Jira Key
          </Button>
        </div>
      </div>

      {activeTab === 'issues' ? (
        <>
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
                    onClick={loadIssues}
                  >
                    Retry
                  </Button>
                </div>
              </div>
            </Callout>
          )}

          <div className="idp-kpi-grid">
            {kpis.map(tile => (
              <Card key={tile.label} className="idp-kpi-card">
                <div className="idp-kpi-label">{tile.label}</div>
                <div className="idp-kpi-value">{tile.value}</div>
              </Card>
            ))}
          </div>

          <div className="idp-table-wrap">
            <HTMLTable compact interactive striped>
              <thead>
                <tr>
                  <th>Key</th>
                  <th>Project</th>
                  <th>Summary</th>
                  <th>Status</th>
                  <th>Priority</th>
                  <th>Assignee</th>
                  <th style={{ textAlign: 'right' }}>Link</th>
                </tr>
              </thead>
              <tbody>
                {filteredIssues.length > 0 ? (
                  filteredIssues.map(issue => (
                    <tr key={issue.key}>
                      <td className="idp-mono" style={{ whiteSpace: 'nowrap' }}>
                        {issue.url ? (
                          <a
                            href={issue.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="idp-link"
                          >
                            {issue.key}
                          </a>
                        ) : (
                          issue.key
                        )}
                      </td>
                      <td className="idp-mono" style={{ whiteSpace: 'nowrap' }}>
                        {issue.project || '—'}
                      </td>
                      <td>{issue.summary}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <Tag minimal intent={statusIntent(issue.status)}>
                          {issue.status}
                        </Tag>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <Tag minimal intent={priorityIntent(issue.priority)}>
                          {issue.priority}
                        </Tag>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {issue.assignee ?? 'Unassigned'}
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {issue.url ? (
                          <AnchorButton
                            size="small"
                            variant="minimal"
                            icon="share"
                            href={issue.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Open ${issue.key} in Jira`}
                          />
                        ) : (
                          <span style={{ color: 'var(--idp-fg-muted)' }}>—</span>
                        )}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td
                      colSpan={7}
                      style={{
                        textAlign: 'center',
                        padding: 20,
                        color: 'var(--idp-fg-muted)',
                      }}
                    >
                      {loading
                        ? 'Loading Jira issues...'
                        : 'No Jira issues match the active filters.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </HTMLTable>
          </div>
        </>
      ) : (
        <JiraWorklogWidget key={worklogRefreshKey} />
      )}
    </div>
  );
};
