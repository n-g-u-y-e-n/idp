import { fireEvent, screen, waitFor } from '@testing-library/react';
import {
  renderInTestApp,
  TestApiProvider,
} from '@backstage/frontend-test-utils';
import { opsIntegrationsApiRef } from '@internal/plugin-ops-integrations';
import { userConnectionsApiRef } from '@internal/plugin-user-connections';
import { JiraPage } from './JiraPage';

describe('JiraPage', () => {
  it('renders Jira sprint issues with filters and switches to My Worklogs tab', async () => {
    const opsApi = {
      getJiraIssues: jest.fn().mockResolvedValue([
        {
          key: 'IDP-104',
          summary: 'Migrate UAT payment-process-api',
          status: 'In Progress',
          priority: 'High',
          project: 'IDP',
          assignee: 'Platform Superadmin',
          url: 'http://localhost:8089/browse/IDP-104',
        },
        {
          key: 'PAY-219',
          summary: 'Add readiness probe',
          status: 'In Review',
          priority: 'Medium',
          project: 'PAY',
          assignee: 'An Nguyen',
          url: 'http://localhost:8089/browse/PAY-219',
        },
      ]),
    };

    const connectionsApi = {
      getJiraWorklogStats: jest.fn().mockResolvedValue({
        configured: true,
        status: 'CONNECTED',
        windowDays: 7,
        baseUrl: 'http://localhost:8089',
        accountName: 'Platform Superadmin',
        summary: {
          totalHoursLogged: 14,
          targetHours: 40,
          worklogCount: 4,
          assignedTotal: 3,
          inProgressCount: 2,
          toDoCount: 0,
          doneInWindowCount: 1,
        },
        dailyHours: [],
        recentWorklogs: [],
        assignedIssues: [],
      }),
      saveConnection: jest.fn().mockResolvedValue({}),
    };

    renderInTestApp(
      <TestApiProvider
        apis={[
          [opsIntegrationsApiRef, opsApi as any],
          [userConnectionsApiRef, connectionsApi as any],
        ]}
      >
        <JiraPage />
      </TestApiProvider>,
    );

    expect(await screen.findByText('IDP-104')).toBeInTheDocument();
    expect(screen.getByText('PAY-219')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter by project'), {
      target: { value: 'PAY' },
    });

    await waitFor(() => {
      expect(screen.queryByText('IDP-104')).not.toBeInTheDocument();
      expect(screen.getByText('PAY-219')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: /My Worklogs/i }));
    expect(await screen.findByText('14h')).toBeInTheDocument();
  });
});
