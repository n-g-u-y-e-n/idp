import { fireEvent, screen, waitFor } from '@testing-library/react';
import {
  mockApis,
  renderInTestApp,
  TestApiProvider,
} from '@backstage/frontend-test-utils';
import {
  configApiRef,
  discoveryApiRef,
  fetchApiRef,
} from '@backstage/frontend-plugin-api';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import { KialiPage } from './KialiPage';

describe('KialiPage', () => {
  it('embeds Kiali without ztunnel PodMonitor and deep-links across the 6 enterprise layers and workloads', async () => {
    const catalogApi = {
      getEntities: jest.fn().mockResolvedValue({
        items: [
          {
            apiVersion: 'backstage.io/v1alpha1',
            kind: 'Component',
            metadata: {
              name: 'core-ledger-atomic',
              title: 'Core Ledger Atomic',
              namespace: 'default',
              annotations: {
                'backstage.io/kubernetes-id': 'core-ledger-atomic',
                'backstage.io/kubernetes-namespace': 'atomic-layer',
                'idp.internal/architecture-layer': 'system-api',
              },
            },
            spec: {
              owner: 'group:default/core-banking',
            },
          },
        ],
      }),
    };

    const discoveryApi = {
      getBaseUrl: jest.fn().mockResolvedValue('http://localhost:7007/api/proxy'),
    };

    const fetchApi = {
      fetch: jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          status: { 'Kiali version': 'v2.30.0' },
          externalServices: [
            { name: 'Istio', version: '1.28.10' },
            { name: 'Prometheus', version: '2.55.1' },
          ],
        }),
      }),
    };

    const configApi = mockApis.config({
      data: {
        kiali: {
          url: 'http://localhost:20001/kiali',
        },
      },
    });

    await renderInTestApp(
      <TestApiProvider
        apis={[
          [configApiRef, configApi],
          [catalogApiRef, catalogApi as any],
          [discoveryApiRef, discoveryApi as any],
          [fetchApiRef, fetchApi as any],
        ]}
      >
        <KialiPage />
      </TestApiProvider>,
    );

    const iframe = screen.getByTitle('Kiali Service Mesh') as HTMLIFrameElement;
    expect(iframe).toBeInTheDocument();
    expect(iframe.src).toContain(
      'http://localhost:20001/kiali/console/graph/namespaces',
    );
    expect(iframe.src).toContain('kiosk=true');

    expect(
      screen.getByText(/L7 Envoy Telemetry · No ztunnel PodMonitor/i),
    ).toBeInTheDocument();

    const layersTab = await screen.findByRole('tab', {
      name: /Enterprise Layer Matrix/i,
    });
    fireEvent.click(layersTab);

    expect(
      await screen.findByText(/L4 · Core \/ Atomic Layer/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText('cpd-cp4i.internal.org.vn:8080'),
    ).toBeInTheDocument();
    expect(await screen.findByText('Core Ledger Atomic')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Inspect in Kiali' }));

    await waitFor(() => {
      expect(
        (screen.getByTitle('Kiali Service Mesh') as HTMLIFrameElement).src,
      ).toContain(
        'http://localhost:20001/kiali/console/namespaces/atomic-layer/workloads/core-ledger-atomic',
      );
    });
  });

  it('derives the reverse-proxied /kiali URL from backend.baseUrl when kiali.url is not exposed to frontend config', async () => {
    const catalogApi = {
      getEntities: jest.fn().mockResolvedValue({ items: [] }),
    };
    const discoveryApi = {
      getBaseUrl: jest.fn().mockResolvedValue('http://localhost:7007/api/proxy'),
    };
    const fetchApi = {
      fetch: jest.fn().mockResolvedValue({ ok: false }),
    };
    const configApi = mockApis.config({
      data: {
        backend: {
          baseUrl: 'http://localhost:7007',
        },
      },
    });

    await renderInTestApp(
      <TestApiProvider
        apis={[
          [configApiRef, configApi],
          [catalogApiRef, catalogApi as any],
          [discoveryApiRef, discoveryApi as any],
          [fetchApiRef, fetchApi as any],
        ]}
      >
        <KialiPage />
      </TestApiProvider>,
    );

    const iframe = screen.getByTitle('Kiali Service Mesh') as HTMLIFrameElement;
    expect(iframe.src).toContain(
      'http://localhost:7007/kiali/console/graph/namespaces',
    );
    expect(iframe.src).toContain('kiosk=true');
  });
});
