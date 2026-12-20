import {
  AdapterHealthStatus,
  AdapterMode,
  IntegrationAdapter,
  ResilientExecutor,
} from '@internal/integration-core';
import { DoraMetricsSnapshot, JiraIssueItem } from '../types';

export interface JiraLinearBAdapterOptions {
  mode: AdapterMode;
  jiraBaseUrl?: string;
  jiraToken?: string;
  linearBBaseUrl?: string;
  linearBToken?: string;
}

const FIXTURE_ISSUES: JiraIssueItem[] = [
  {
    key: 'IDP-104',
    summary: 'Migrate UAT payment-process-api to clean Backstage catalog-info.yaml',
    status: 'In Progress',
    priority: 'High',
    project: 'IDP',
    assignee: 'payment-platform',
  },
  {
    key: 'PAY-219',
    summary: 'Add readiness probe and CPU/memory limits for UAT deployment',
    status: 'To Do',
    priority: 'Medium',
    project: 'PAY',
    assignee: 'payment-platform',
  },
  {
    key: 'SEC-88',
    summary: 'Upgrade Spring Boot BOM to remediate CVE-2025-22235',
    status: 'In Review',
    priority: 'High',
    project: 'SEC',
    assignee: 'core-integration',
  },
];

export class JiraLinearBAdapter implements IntegrationAdapter {
  readonly name = 'jira-linearb';
  readonly mode: AdapterMode;
  private readonly executor: ResilientExecutor;

  constructor(private readonly options: JiraLinearBAdapterOptions) {
    this.mode = options.mode;
    this.executor = new ResilientExecutor({
      upstream: 'jira-linearb',
      timeoutMs: 5_000,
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
        Boolean(this.options.jiraBaseUrl || this.options.linearBBaseUrl),
      checkedAt: new Date().toISOString(),
      latencyMs: Date.now() - start,
    };
  }

  async getTeamDoraMetrics(
    scope = 'payment-platform',
    windowDays = 30,
  ): Promise<DoraMetricsSnapshot> {
    if (
      this.mode === 'fixture' ||
      !this.options.linearBBaseUrl ||
      !this.options.linearBToken
    ) {
      return {
        scope,
        windowDays,
        deploymentFrequencyPerWeek: 12.4,
        leadTimeHours: 38.5,
        changeFailureRatePct: 3.8,
        mttrMinutes: 42,
        source: 'fixture',
      };
    }

    return this.executor.executeRead(async signal => {
      const res = await fetch(
        `${this.options.linearBBaseUrl!.replace(/\/+$/, '')}/api/v2/measurements`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': this.options.linearBToken!,
          },
          body: JSON.stringify({
            requested_metrics: [
              { name: 'branch.computed.cycle_time' },
              { name: 'commit.total_count' },
            ],
            time_ranges: [{ after: new Date(Date.now() - windowDays * 86400_000).toISOString() }],
          }),
          signal,
        },
      );
      if (!res.ok) {
        throw new Error(`LinearB API returned HTTP ${res.status}`);
      }
      const data = (await res.json()) as Record<string, any>;
      const metrics = data?.metrics?.[0] ?? {};
      return {
        scope,
        windowDays,
        deploymentFrequencyPerWeek: Number(metrics.deployment_frequency ?? 0),
        leadTimeHours: Number(metrics.cycle_time_hours ?? 0),
        changeFailureRatePct: Number(metrics.change_failure_rate ?? 0),
        mttrMinutes: Number(metrics.mttr_minutes ?? 0),
        source: 'linearb',
      };
    });
  }

  async getJiraIssues(project?: string): Promise<JiraIssueItem[]> {
    if (
      this.mode === 'fixture' ||
      !this.options.jiraBaseUrl ||
      !this.options.jiraToken
    ) {
      return project
        ? FIXTURE_ISSUES.filter(
            i => i.project.toLowerCase() === project.toLowerCase(),
          )
        : FIXTURE_ISSUES;
    }

    return this.executor.executeRead(async signal => {
      const jql = project
        ? `project = "${project.replace(/[^a-zA-Z0-9_-]/g, '')}" ORDER BY updated DESC`
        : 'ORDER BY updated DESC';
      const url = `${this.options.jiraBaseUrl!.replace(/\/+$/, '')}/rest/api/2/search?jql=${encodeURIComponent(jql)}&maxResults=25`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${this.options.jiraToken}` },
        signal,
      });
      if (!res.ok) {
        throw new Error(`Jira API returned HTTP ${res.status}`);
      }
      const body = (await res.json()) as {
        issues?: Array<Record<string, any>>;
      };
      return (body.issues ?? []).map(issue => ({
        key: String(issue.key),
        summary: String(issue.fields?.summary ?? ''),
        status: String(issue.fields?.status?.name ?? 'Unknown'),
        priority: String(issue.fields?.priority?.name ?? 'Medium'),
        project: String(issue.fields?.project?.key ?? project ?? ''),
        assignee: issue.fields?.assignee?.displayName,
        url: `${this.options.jiraBaseUrl!.replace(/\/+$/, '')}/browse/${issue.key}`,
      }));
    });
  }
}
