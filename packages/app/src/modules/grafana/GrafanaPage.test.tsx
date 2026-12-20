import { fireEvent, screen, waitFor } from '@testing-library/react';
import {
  mockApis,
  renderInTestApp,
  TestApiProvider,
} from '@backstage/frontend-test-utils';
import { configApiRef } from '@backstage/frontend-plugin-api';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import {
  GRAFANA_ANNOTATION_DASHBOARD_SELECTOR,
  grafanaApiRef,
} from '@backstage-community/plugin-grafana';
import { GrafanaPage } from './GrafanaPage';

describe('GrafanaPage', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });

  it('embeds the Grafana UI micro-frontend and deep-links dashboards into the portal', async () => {
    const listDashboards = jest.fn().mockResolvedValue([
      {
        title: 'Payment Process API — UAT Overview',
        url: 'https://grafana.example.com/d/payment-process-api-overview/payment-process-api',
        folderTitle: 'Payment Hub',
        folderUrl: 'https://grafana.example.com/dashboards/f/payment-hub',
        tags: ['payment-process-api', 'uat'],
      },
    ]);

    const catalogApi = {
      getEntities: jest.fn().mockResolvedValue({
        items: [
          {
            apiVersion: 'backstage.io/v1alpha1',
            kind: 'Component',
            metadata: {
              name: 'payment-process-api',
              title: 'Payment Process API',
              namespace: 'default',
              annotations: {
                [GRAFANA_ANNOTATION_DASHBOARD_SELECTOR]:
                  "tags @> 'payment-process-api'",
              },
            },
            spec: {
              owner: 'group:default/payment-platform',
            },
          },
        ],
      }),
    };

    const grafanaApi = {
      listDashboards,
      alertsForSelector: jest.fn().mockResolvedValue([]),
      isUnifiedAlerting: jest.fn().mockReturnValue(true),
    };

    const configApi = mockApis.config({
      data: {
        grafana: {
          domain: 'https://grafana.example.com',
        },
      },
    });

    renderInTestApp(
      <TestApiProvider
        apis={[
          [configApiRef, configApi],
          [catalogApiRef, catalogApi as any],
          [grafanaApiRef, grafanaApi],
        ]}
      >
        <GrafanaPage />
      </TestApiProvider>,
    );

    // Default tab embeds the Grafana UI micro-frontend
    const iframe = screen.getByTitle('Grafana UI') as HTMLIFrameElement;
    expect(iframe).toBeInTheDocument();
    expect(iframe.src).toBe('https://grafana.example.com/dashboards');

    // Kiosk mode toggle appends ?kiosk=tv
    fireEvent.click(
      screen.getByRole('button', { name: 'Toggle Grafana kiosk mode' }),
    );
    expect(
      (screen.getByTitle('Grafana UI') as HTMLIFrameElement).src,
    ).toBe('https://grafana.example.com/dashboards?kiosk=tv');

    // Switch to Dashboards & Entities tab
    const browserTab = await screen.findByRole('tab', {
      name: /Dashboards & Entities \(1\)/i,
    });
    fireEvent.click(browserTab);

    expect(await screen.findByText('Payment Process API')).toBeInTheDocument();
    expect(
      screen.getByText("tags @> 'payment-process-api'"),
    ).toBeInTheDocument();

    // Browse dashboards via Grafana API
    fireEvent.click(
      screen.getByRole('button', { name: 'Browse Dashboards' }),
    );

    await waitFor(() => {
      expect(listDashboards).toHaveBeenCalledWith(
        "tags @> 'payment-process-api'",
        undefined,
      );
    });

    expect(
      await screen.findByText('Payment Process API — UAT Overview'),
    ).toBeInTheDocument();

    // Deep-link a dashboard directly into the embedded Grafana iframe in kiosk mode
    fireEvent.click(screen.getByRole('button', { name: 'Kiosk View' }));

    await waitFor(() => {
      expect(
        (screen.getByTitle('Grafana UI') as HTMLIFrameElement).src,
      ).toBe(
        'https://grafana.example.com/d/payment-process-api-overview/payment-process-api?kiosk=tv',
      );
    });
  });
});
