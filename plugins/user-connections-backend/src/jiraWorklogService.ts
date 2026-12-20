import { ConnectionStatus } from '@internal/shared-types';
import { DecryptedUserConnection } from './store';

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

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function roundHours(seconds: number): number {
  return Math.round((seconds / 3600) * 100) / 100;
}

function buildDailyBuckets(windowDays: number, now: Date): {
  buckets: JiraDailyWorklogPoint[];
  targetHours: number;
  cutoffTime: number;
} {
  const safeDays = Math.min(Math.max(Math.trunc(windowDays) || 7, 1), 90);
  const endUtc = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const buckets: JiraDailyWorklogPoint[] = [];
  let weekdays = 0;

  for (let offset = safeDays - 1; offset >= 0; offset -= 1) {
    const day = new Date(endUtc.getTime() - offset * 86_400_000);
    const dow = day.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      weekdays += 1;
    }
    const isoDate = formatDateKey(day);
    const label =
      safeDays <= 7
        ? WEEKDAY_LABELS[dow]
        : `${day.getUTCMonth() + 1}/${day.getUTCDate()}`;
    buckets.push({
      date: isoDate,
      label,
      hours: 0,
      entries: 0,
    });
  }

  const cutoffTime = endUtc.getTime() - (safeDays - 1) * 86_400_000;
  return {
    buckets,
    targetHours: weekdays * 8,
    cutoffTime,
  };
}

export function buildEmptyJiraWorklogStats(
  windowDays: number,
  status: ConnectionStatus,
  options?: {
    configured?: boolean;
    baseUrl?: string;
    accountName?: string;
    error?: string;
    now?: Date;
  },
): JiraWorklogStatsResponse {
  const safeDays = Math.min(Math.max(Math.trunc(windowDays) || 7, 1), 90);
  const { buckets, targetHours } = buildDailyBuckets(
    safeDays,
    options?.now ?? new Date(),
  );
  return {
    configured: options?.configured ?? false,
    status,
    windowDays: safeDays,
    baseUrl: options?.baseUrl,
    accountName: options?.accountName,
    error: options?.error,
    summary: {
      totalHoursLogged: 0,
      targetHours,
      worklogCount: 0,
      assignedTotal: 0,
      inProgressCount: 0,
      toDoCount: 0,
      doneInWindowCount: 0,
    },
    dailyHours: buckets,
    recentWorklogs: [],
    assignedIssues: [],
  };
}

function buildJiraAuthHeaders(connection: DecryptedUserConnection): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (connection.username) {
    const basic = Buffer.from(
      `${connection.username}:${connection.token}`,
      'utf8',
    ).toString('base64');
    headers.Authorization = `Basic ${basic}`;
  } else {
    headers.Authorization = `Bearer ${connection.token}`;
  }
  return headers;
}

function extractPlainComment(comment: unknown): string | undefined {
  if (!comment) return undefined;
  if (typeof comment === 'string') {
    const trimmed = comment.trim();
    return trimmed || undefined;
  }
  // Atlassian Document Format (Jira Cloud v3)
  if (typeof comment === 'object' && comment !== null && 'content' in comment) {
    const parts: string[] = [];
    const walk = (node: any) => {
      if (!node || typeof node !== 'object') return;
      if (typeof node.text === 'string') parts.push(node.text);
      if (Array.isArray(node.content)) {
        for (const child of node.content) walk(child);
      }
    };
    walk(comment);
    const joined = parts.join(' ').trim();
    return joined || undefined;
  }
  return undefined;
}

interface JiraMyself {
  accountId?: string;
  name?: string;
  key?: string;
  emailAddress?: string;
  displayName?: string;
}

function matchesAuthor(author: Record<string, any> | undefined, me: JiraMyself): boolean {
  if (!author) return true;
  const meIds = [me.accountId, me.name, me.key, me.emailAddress]
    .filter((v): v is string => Boolean(v))
    .map(v => v.toLowerCase());
  if (meIds.length === 0) return true;

  const authorIds = [
    author.accountId,
    author.name,
    author.key,
    author.emailAddress,
  ]
    .filter((v): v is string => typeof v === 'string' && v.length > 0)
    .map(v => v.toLowerCase());

  if (authorIds.length === 0) return true;
  return authorIds.some(id => meIds.includes(id));
}

async function jiraSearch(
  baseUrl: string,
  headers: Record<string, string>,
  jql: string,
  fields: string[],
  maxResults: number,
  signal: AbortSignal,
): Promise<Array<Record<string, any>>> {
  const v2Url = `${baseUrl}/rest/api/2/search?jql=${encodeURIComponent(jql)}&fields=${encodeURIComponent(fields.join(','))}&maxResults=${maxResults}`;
  const res = await fetch(v2Url, { method: 'GET', headers, signal });

  if (res.status === 410) {
    // Jira Cloud removed /rest/api/2/search in favor of /rest/api/3/search/jql
    const v3Url = `${baseUrl}/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&fields=${encodeURIComponent(fields.join(','))}&maxResults=${maxResults}`;
    const v3Res = await fetch(v3Url, { method: 'GET', headers, signal });
    if (!v3Res.ok) {
      throw Object.assign(new Error(`Jira search failed (HTTP ${v3Res.status})`), {
        httpStatus: v3Res.status,
      });
    }
    const v3Body = (await v3Res.json()) as { issues?: Array<Record<string, any>> };
    return v3Body.issues ?? [];
  }

  if (!res.ok) {
    throw Object.assign(new Error(`Jira search failed (HTTP ${res.status})`), {
      httpStatus: res.status,
    });
  }
  const body = (await res.json()) as { issues?: Array<Record<string, any>> };
  return body.issues ?? [];
}

function classifyHttpStatus(httpStatus?: number): ConnectionStatus {
  if (httpStatus === 401) return 'INVALID';
  if (httpStatus === 403) return 'INSUFFICIENT_PERMISSION';
  return 'UNAVAILABLE';
}

export async function fetchUserJiraWorklogStats(
  connection: DecryptedUserConnection,
  windowDays: number,
  now = new Date(),
): Promise<JiraWorklogStatsResponse> {
  const safeDays = Math.min(Math.max(Math.trunc(windowDays) || 7, 1), 90);
  const baseUrl = connection.baseUrl.replace(/\/+$/, '');
  const headers = buildJiraAuthHeaders(connection);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);

  try {
    const myselfRes = await fetch(`${baseUrl}/rest/api/2/myself`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });

    if (!myselfRes.ok) {
      const status = classifyHttpStatus(myselfRes.status);
      const message =
        myselfRes.status === 401
          ? 'Jira rejected your API key (HTTP 401 Unauthorized). Update your token in Connections.'
          : myselfRes.status === 403
            ? 'Jira API key lacks permission to read profile/worklogs (HTTP 403 Forbidden).'
            : `Jira returned HTTP ${myselfRes.status} from ${baseUrl}.`;
      return buildEmptyJiraWorklogStats(safeDays, status, {
        configured: true,
        baseUrl,
        error: message,
        now,
      });
    }

    const me = (await myselfRes.json()) as JiraMyself;
    const accountName =
      me.displayName || me.emailAddress || me.name || connection.username;

    const worklogJql = `worklogAuthor = currentUser() AND worklogDate >= "-${safeDays}d" ORDER BY updated DESC`;
    const assignedJql = 'assignee = currentUser() ORDER BY updated DESC';

    const [worklogIssues, assignedRaw] = await Promise.all([
      jiraSearch(
        baseUrl,
        headers,
        worklogJql,
        ['summary', 'status', 'priority', 'worklog', 'updated'],
        50,
        controller.signal,
      ),
      jiraSearch(
        baseUrl,
        headers,
        assignedJql,
        ['summary', 'status', 'priority', 'updated'],
        25,
        controller.signal,
      ),
    ]);

    const { buckets, targetHours, cutoffTime } = buildDailyBuckets(safeDays, now);
    const bucketByDate = new Map(buckets.map(b => [b.date, b]));
    const recentWorklogs: JiraWorklogEntry[] = [];
    let totalSeconds = 0;

    for (const issue of worklogIssues) {
      const issueKey = String(issue.key ?? '');
      const issueSummary = String(issue.fields?.summary ?? '');
      const issueStatus = String(issue.fields?.status?.name ?? 'Unknown');
      const issueUrl = `${baseUrl}/browse/${issueKey}`;
      const worklogs: Array<Record<string, any>> =
        issue.fields?.worklog?.worklogs ?? [];

      for (const wl of worklogs) {
        if (!matchesAuthor(wl.author, me)) continue;
        const startedRaw = typeof wl.started === 'string' ? wl.started : '';
        const startedDate = startedRaw ? new Date(startedRaw) : null;
        if (!startedDate || Number.isNaN(startedDate.getTime())) continue;
        if (startedDate.getTime() < cutoffTime) continue;

        const seconds = Number(wl.timeSpentSeconds ?? 0);
        if (seconds <= 0) continue;

        totalSeconds += seconds;
        const dateKey = formatDateKey(startedDate);
        const bucket = bucketByDate.get(dateKey);
        if (bucket) {
          bucket.hours = roundHours(bucket.hours * 3600 + seconds);
          bucket.entries += 1;
        }

        recentWorklogs.push({
          issueKey,
          issueSummary,
          issueStatus,
          issueUrl,
          timeSpentSeconds: seconds,
          timeSpentHours: roundHours(seconds),
          started: startedDate.toISOString(),
          comment: extractPlainComment(wl.comment),
        });
      }
    }

    recentWorklogs.sort((a, b) => b.started.localeCompare(a.started));

    let inProgressCount = 0;
    let toDoCount = 0;
    let doneInWindowCount = 0;

    const assignedIssues: JiraAssignedIssueSummary[] = assignedRaw.map(issue => {
      const key = String(issue.key ?? '');
      const status = String(issue.fields?.status?.name ?? 'Unknown');
      const rawCategory = String(
        issue.fields?.status?.statusCategory?.name ?? '',
      );
      const updated =
        typeof issue.fields?.updated === 'string'
          ? issue.fields.updated
          : undefined;
      const lowerStatus = `${rawCategory} ${status}`.toLowerCase();

      let statusCategory = 'To Do';
      if (
        lowerStatus.includes('done') ||
        lowerStatus.includes('closed') ||
        lowerStatus.includes('resolved')
      ) {
        statusCategory = 'Done';
        if (updated) {
          const updatedTs = new Date(updated).getTime();
          if (!Number.isNaN(updatedTs) && updatedTs >= cutoffTime) {
            doneInWindowCount += 1;
          }
        }
      } else if (
        lowerStatus.includes('progress') ||
        lowerStatus.includes('review') ||
        lowerStatus.includes('testing')
      ) {
        statusCategory = 'In Progress';
        inProgressCount += 1;
      } else {
        toDoCount += 1;
      }

      return {
        key,
        summary: String(issue.fields?.summary ?? ''),
        status,
        statusCategory,
        priority: String(issue.fields?.priority?.name ?? 'Medium'),
        url: `${baseUrl}/browse/${key}`,
        updated,
      };
    });

    return {
      configured: true,
      status: 'CONNECTED',
      windowDays: safeDays,
      baseUrl,
      accountName,
      summary: {
        totalHoursLogged: roundHours(totalSeconds),
        targetHours,
        worklogCount: recentWorklogs.length,
        assignedTotal: assignedIssues.length,
        inProgressCount,
        toDoCount,
        doneInWindowCount,
      },
      dailyHours: buckets,
      recentWorklogs: recentWorklogs.slice(0, 15),
      assignedIssues: assignedIssues.slice(0, 10),
    };
  } catch (err) {
    const httpStatus = (err as { httpStatus?: number })?.httpStatus;
    const status = classifyHttpStatus(httpStatus);
    const reason = err instanceof Error ? err.message : String(err);
    return buildEmptyJiraWorklogStats(safeDays, status, {
      configured: true,
      baseUrl,
      error: `Unable to reach Jira at ${baseUrl} (${reason}). Check your Jira URL and API key in Connections.`,
      now,
    });
  } finally {
    clearTimeout(timer);
  }
}
