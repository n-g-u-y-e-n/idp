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
    expect(
      screen.queryByRole('tab', { name: /Enterprise Layer Matrix/i }),
    ).not.toBeInTheDocument();

    const presetSelect = await screen.findByLabelText(
      /Jump to Kiali layer topology or workload/i,
    );
    await waitFor(() => {
      expect(
        screen.getByRole('option', {
          name: /Workload: Core Ledger Atomic \(atomic-layer\)/i,
        }),
      ).toBeInTheDocument();
    });

    fireEvent.change(presetSelect, {
      target: { value: 'Component:default/core-ledger-atomic' },
    });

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

  it('renders live Namespace Map, Rankings, and Impact Analysis tabs from Kiali graph JSON', async () => {
    const catalogApi = {
      getEntities: jest.fn().mockResolvedValue({ items: [] }),
    };
    const discoveryApi = {
      getBaseUrl: jest.fn().mockResolvedValue('http://localhost:7007/api/proxy'),
    };
    const fetchApi = {
      fetch: jest.fn().mockImplementation(async (url: string) => {
        if (url.includes('/kiali/api/namespaces/graph')) {
          return {
            ok: true,
            json: async () => ({
              timestamp: 1_766_700_000,
              duration: 3600,
              elements: {
                nodes: [
                  {
                    data: {
                      id: 'n-ch',
                      nodeType: 'app',
                      namespace: 'open-banking-hub',
                      app: 'ob-gateway',
                    },
                  },
                  {
                    data: {
                      id: 'n-comp',
                      nodeType: 'app',
                      namespace: 'composite-domain',
                      app: 'fund-transfer',
                    },
                  },
                  {
                    data: {
                      id: 'n-atom',
                      nodeType: 'app',
                      namespace: 'atomic-layer',
                      app: 't24-adapter',
                    },
                  },
                  {
                    data: {
                      id: 'n-ext',
                      nodeType: 'service',
                      namespace: 'atomic-layer',
                      service: 'cpd-cp4i.internal.org.vn',
                      isServiceEntry: {
                        hosts: ['cpd-cp4i.internal.org.vn'],
                        location: 'MESH_EXTERNAL',
                      },
                    },
                  },
                ],
                edges: [
                  {
                    data: {
                      source: 'n-ch',
                      target: 'n-comp',
                      isMTLS: '100',
                      traffic: { protocol: 'http', rates: { http: '25.0', httpPercentErr: '0.0' } },
                    },
                  },
                  {
                    data: {
                      source: 'n-comp',
                      target: 'n-atom',
                      isMTLS: '100',
                      traffic: { protocol: 'http', rates: { http: '22.0', httpPercentErr: '0.5' } },
                    },
                  },
                  {
                    data: {
                      source: 'n-atom',
                      target: 'n-ext',
                      isMTLS: '0',
                      traffic: { protocol: 'http', rates: { http: '20.0', httpPercentErr: '0.0' } },
                    },
                  },
                ],
              },
            }),
          };
        }
        return { ok: false };
      }),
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

    // 1. Switch to Flow Map tab (Sankey — View 1)
    fireEvent.click(screen.getByRole('tab', { name: /Flow Map/i }));
    expect(
      await screen.findByLabelText(/Service mesh Sankey flow/i),
    ).toBeInTheDocument();
    expect(await screen.findByText('Live')).toBeInTheDocument();

    // 2. Switch to Rankings tab (Paired Bars + Treemap — Views 3 & 4)
    fireEvent.click(screen.getByRole('tab', { name: /Rankings/i }));
    expect(await screen.findByText(/Services \(2\)/i)).toBeInTheDocument();
    expect(screen.getByText(/External Systems \(1\)/i)).toBeInTheDocument();

    // 3. Click ranked external system tile -> jumps to Impact Explorer tab (View 2)
    fireEvent.click(
      screen.getAllByRole('button', { name: 'cpd-cp4i.internal.org.vn' })[0],
    );
    expect(
      await screen.findByLabelText(/Dependency flow for cpd-cp4i.internal.org.vn/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/1 direct/i)).toBeInTheDocument();
  });
});
