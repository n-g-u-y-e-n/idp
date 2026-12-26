import { fireEvent, screen } from '@testing-library/react';
import { renderInTestApp, TestApiProvider } from '@backstage/frontend-test-utils';
import {
  LokiRequestTracePanel,
  opsIntegrationsApiRef,
} from '@internal/plugin-ops-integrations';

describe('LokiRequestTracePanel', () => {
  it('traces an x-request-id across banking layers via Loki without Jaeger', async () => {
    const opsApi = {
      listRecentRequestIds: jest.fn().mockResolvedValue([
        {
          requestId: 'req-pay-1001',
          timestamp: '2026-12-26T10:00:00.000Z',
          namespace: 'istio-ingress',
          service: 'istio-ingress',
          method: 'GET',
          path: '/api/payments/v1/transfer',
          statusCode: 200,
          durationMs: 14,
        },
      ]),
      traceByRequestId: jest.fn().mockResolvedValue({
        requestId: 'req-pay-1001',
        lokiConnected: true,
        lookbackMinutes: 60,
        totalHops: 2,
        hasErrors: false,
        layersTouched: ['L1 Edge', 'L4 Atomic'],
        logQl: '{namespace=~"istio-ingress|atomic-layer"} |= "req-pay-1001"',
        grafanaExploreUrl: 'http://localhost:3001/explore',
        hops: [
          {
            timestamp: '2026-12-26T10:00:00.000Z',
            layer: 'L1 Edge',
            namespace: 'istio-ingress',
            app: 'istio-ingress',
            pod: 'istio-ingressgateway-1',
            container: 'istio-proxy',
            method: 'GET',
            path: '/api/payments/v1/transfer',
            statusCode: 200,
            durationMs: 14,
            isError: false,
            message: 'GET /api/payments/v1/transfer 200 req-pay-1001',
          },
          {
            timestamp: '2026-12-26T10:00:00.010Z',
            layer: 'L4 Atomic',
            namespace: 'atomic-layer',
            app: 'core-ledger-atomic',
            pod: 'core-ledger-atomic-1',
            container: 'app',
            method: 'GET',
            path: '/api/payments/v1/transfer',
            statusCode: 200,
            durationMs: 4,
            isError: false,
            message: 'status=200 x-request-id=req-pay-1001',
          },
        ],
      }),
    };

    renderInTestApp(
      <TestApiProvider apis={[[opsIntegrationsApiRef, opsApi as any]]}>
        <LokiRequestTracePanel />
      </TestApiProvider>,
    );

    const sampleChip = await screen.findByText('req-pay-1001');
    fireEvent.click(sampleChip);

    expect(await screen.findByText('2 hops')).toBeInTheDocument();
    expect(screen.getAllByText('L1 Edge').length).toBeGreaterThan(0);
    expect(screen.getAllByText('L4 Atomic').length).toBeGreaterThan(0);
    expect(screen.getByText('core-ledger-atomic-1 (app)')).toBeInTheDocument();
  });
});
