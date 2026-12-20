import {
  createApiRef,
  DiscoveryApi,
  FetchApi,
} from '@backstage/frontend-plugin-api';
import { ConnectionStatus } from '@internal/shared-types';

export type ConnectionProviderId = 'gitlab' | 'jira' | 'argocd' | 'jenkins';

export interface UserConnectionItem {
  provider: ConnectionProviderId;
  label: string;
  description: string;
  defaultBaseUrl: string;
  requiresUsername: boolean;
  configured: boolean;
  status: ConnectionStatus;
  baseUrl: string;
  username?: string;
  maskedToken?: string;
  lastError?: string;
  lastVerifiedAt?: string;
  updatedAt?: string;
  testMessage?: string;
}

export interface UserConnectionsListResponse {
  userEntityRef: string;
  items: UserConnectionItem[];
}

export interface JiraDailyWorklogPoint {
  date: string;
  label: string;
  hours: number;
  entries: number;
}

export interface JiraWorklogEntry {
  issueKey: string;
  issueSummary: string;
  issueStatus: string;
  issueUrl: string;
  timeSpentSeconds: number;
  timeSpentHours: number;
  started: string;
  comment?: string;
}

export interface JiraAssignedIssueSummary {
  key: string;
  summary: string;
  status: string;
  statusCategory: string;
  priority: string;
  url: string;
  updated?: string;
}

export interface JiraWorklogStatsSummary {
  totalHoursLogged: number;
  targetHours: number;
  worklogCount: number;
  assignedTotal: number;
  inProgressCount: number;
  toDoCount: number;
  doneInWindowCount: number;
}

export interface JiraWorklogStatsResponse {
  configured: boolean;
  status: ConnectionStatus;
  windowDays: number;
  baseUrl?: string;
  accountName?: string;
  error?: string;
  summary: JiraWorklogStatsSummary;
  dailyHours: JiraDailyWorklogPoint[];
  recentWorklogs: JiraWorklogEntry[];
  assignedIssues: JiraAssignedIssueSummary[];
}

export interface UserConnectionsApi {
  listConnections(): Promise<UserConnectionsListResponse>;
  saveConnection(
    provider: ConnectionProviderId,
    payload: { baseUrl?: string; username?: string; token: string },
  ): Promise<UserConnectionItem>;
  testConnection(provider: ConnectionProviderId): Promise<UserConnectionItem>;
  deleteConnection(provider: ConnectionProviderId): Promise<UserConnectionItem>;
  getJiraWorklogStats(days?: number): Promise<JiraWorklogStatsResponse>;
}

export const userConnectionsApiRef = createApiRef<UserConnectionsApi>({
  id: 'plugin.user-connections.service',
});

export class UserConnectionsClient implements UserConnectionsApi {
  constructor(
    private readonly options: {
      discoveryApi: DiscoveryApi;
      fetchApi: FetchApi;
    },
  ) {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const baseUrl = await this.options.discoveryApi.getBaseUrl(
      'user-connections',
    );
    const res = await this.options.fetchApi.fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      let msg = `Connections API ${path} failed (${res.status})`;
      try {
        const json = (await res.json()) as { error?: { message?: string } };
        if (json.error?.message) msg = json.error.message;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    return (await res.json()) as T;
  }

  listConnections(): Promise<UserConnectionsListResponse> {
    return this.request<UserConnectionsListResponse>('/connections');
  }

  saveConnection(
    provider: ConnectionProviderId,
    payload: { baseUrl?: string; username?: string; token: string },
  ): Promise<UserConnectionItem> {
    return this.request<UserConnectionItem>(`/connections/${provider}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  testConnection(provider: ConnectionProviderId): Promise<UserConnectionItem> {
    return this.request<UserConnectionItem>(`/connections/${provider}/test`, {
      method: 'POST',
    });
  }

  deleteConnection(
    provider: ConnectionProviderId,
  ): Promise<UserConnectionItem> {
    return this.request<UserConnectionItem>(`/connections/${provider}`, {
      method: 'DELETE',
    });
  }

  getJiraWorklogStats(days = 7): Promise<JiraWorklogStatsResponse> {
    return this.request<JiraWorklogStatsResponse>(
      `/jira/worklog-stats?days=${encodeURIComponent(String(days))}`,
    );
  }
}
