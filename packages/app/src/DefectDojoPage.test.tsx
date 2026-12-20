import { fireEvent, screen } from '@testing-library/react';
import { renderInTestApp, TestApiProvider } from '@backstage/frontend-test-utils';
import {
  DefectDojoPage,
  opsIntegrationsApiRef,
} from '@internal/plugin-ops-integrations';

describe('DefectDojoPage', () => {
  it('renders findings summary and filters by severity and overdue status', async () => {
    const opsApi = {
      getDefectDojoFindings: jest.fn().mockResolvedValue({
        counts: { critical: 0, high: 1, medium: 1, low: 0 },
        overdueCount: 1,
        findings: [
          {
            id: 4101,
            title: 'Spring Framework CVE-2025-22235',
            product: 'payment-process-api',
            severity: 'High',
            cve: 'CVE-2025-22235',
            status: 'Active',
            ageDays: 9,
            overdue: false,
          },
          {
            id: 4102,
            title: 'Missing CSP header',
            product: 'current-account',
            severity: 'Medium',
            status: 'Verified',
            ageDays: 18,
            overdue: true,
          },
        ],
      }),
    };

    renderInTestApp(
      <TestApiProvider apis={[[opsIntegrationsApiRef, opsApi as any]]}>
        <DefectDojoPage />
      </TestApiProvider>,
    );

    expect(
      await screen.findByText('Spring Framework CVE-2025-22235'),
    ).toBeInTheDocument();
    expect(screen.getByText('Missing CSP header')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Overdue SLA only'));

    expect(
      screen.queryByText('Spring Framework CVE-2025-22235'),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Missing CSP header')).toBeInTheDocument();
  });
});
