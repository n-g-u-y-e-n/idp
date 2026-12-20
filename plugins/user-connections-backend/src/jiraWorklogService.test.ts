import {
  buildEmptyJiraWorklogStats,
  fetchUserJiraWorklogStats,
} from './jiraWorklogService';

describe('jiraWorklogService', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('returns blank zeroed stats and daily buckets when unconfigured', () => {
    const fixedNow = new Date('2026-12-20T10:00:00.000Z');
    const result = buildEmptyJiraWorklogStats(7, 'NOT_CONFIGURED', {
      now: fixedNow,
    });

    expect(result.configured).toBe(false);
    expect(result.status).toBe('NOT_CONFIGURED');
    expect(result.windowDays).toBe(7);
    expect(result.summary.totalHoursLogged).toBe(0);
    expect(result.summary.worklogCount).toBe(0);
    expect(result.summary.assignedTotal).toBe(0);
    expect(result.dailyHours).toHaveLength(7);
    expect(result.dailyHours.every(d => d.hours === 0 && d.entries === 0)).toBe(
      true,
    );
    expect(result.recentWorklogs).toEqual([]);
    expect(result.assignedIssues).toEqual([]);
  });

  it('aggregates user worklogs and assigned issues from Jira REST API', async () => {
    const fixedNow = new Date('2026-12-20T10:00:00.000Z');
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/rest/api/2/myself')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            accountId: 'acc-123',
            displayName: 'Minh Nguyen',
            emailAddress: 'minh@example.com',
          }),
        } as Response;
      }
      if (url.includes('worklogAuthor')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            issues: [
              {
                key: 'IDP-101',
                fields: {
                  summary: 'Wire Jira worklog widget',
                  status: { name: 'In Progress' },
                  worklog: {
                    worklogs: [
                      {
                        author: { accountId: 'acc-123' },
                        timeSpentSeconds: 7200,
                        started: '2026-12-19T09:00:00.000Z',
                        comment: 'Implemented widget UI',
                      },
                      {
                        author: { accountId: 'other-user' },
                        timeSpentSeconds: 3600,
                        started: '2026-12-19T11:00:00.000Z',
                      },
                    ],
                  },
                },
              },
            ],
          }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          issues: [
            {
              key: 'IDP-101',
              fields: {
                summary: 'Wire Jira worklog widget',
                status: {
                  name: 'In Progress',
                  statusCategory: { name: 'In Progress' },
                },
                priority: { name: 'High' },
                updated: '2026-12-20T08:00:00.000Z',
              },
            },
            {
              key: 'IDP-99',
              fields: {
                summary: 'Add Superadmin auth',
                status: {
                  name: 'Done',
                  statusCategory: { name: 'Done' },
                },
                priority: { name: 'Medium' },
                updated: '2026-12-18T08:00:00.000Z',
              },
            },
          ],
        }),
      } as Response;
    }) as typeof fetch;

    const result = await fetchUserJiraWorklogStats(
      {
        provider: 'jira',
        baseUrl: 'https://jira.example.com',
        username: 'minh@example.com',
        token: 'jira-secret-token',
        status: 'CONNECTED',
      },
      7,
      fixedNow,
    );

    expect(result.configured).toBe(true);
    expect(result.status).toBe('CONNECTED');
    expect(result.accountName).toBe('Minh Nguyen');
    expect(result.summary.totalHoursLogged).toBe(2);
    expect(result.summary.worklogCount).toBe(1);
    expect(result.summary.assignedTotal).toBe(2);
    expect(result.summary.inProgressCount).toBe(1);
    expect(result.summary.doneInWindowCount).toBe(1);
    expect(result.recentWorklogs).toHaveLength(1);
    expect(result.recentWorklogs[0].issueKey).toBe('IDP-101');
    expect(result.dailyHours.find(d => d.date === '2026-12-19')?.hours).toBe(2);
  });

  it('returns INVALID status with blank data when Jira responds 401', async () => {
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({}),
    })) as unknown as typeof fetch;

    const result = await fetchUserJiraWorklogStats(
      {
        provider: 'jira',
        baseUrl: 'https://jira.example.com',
        token: 'bad-token',
        status: 'CONNECTED',
      },
      7,
    );

    expect(result.configured).toBe(true);
    expect(result.status).toBe('INVALID');
    expect(result.error).toContain('401');
    expect(result.summary.totalHoursLogged).toBe(0);
    expect(result.recentWorklogs).toEqual([]);
  });
});
