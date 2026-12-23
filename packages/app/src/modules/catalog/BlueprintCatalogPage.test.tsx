import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BlueprintProvider } from '@blueprintjs/core';
import { Entity } from '@backstage/catalog-model';
import {
  renderInTestApp,
  TestApiProvider,
} from '@backstage/frontend-test-utils';
import {
  catalogApiRef,
  MockStarredEntitiesApi,
  starredEntitiesApiRef,
} from '@backstage/plugin-catalog-react';
import { BlueprintCatalogPage } from './BlueprintCatalogPage';

const MOCK_ENTITIES: Entity[] = [
  {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'System',
    metadata: {
      name: 'aws-ccwebapp',
      title: 'AWS CCWebApp',
      description: 'Customer Channel Web Application suite',
    },
    spec: {
      domain: 'domain:default/channels',
      owner: 'group:default/digital-channels',
    },
  },
  {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'Component',
    metadata: {
      name: 'ccwebapp-bff',
      title: 'ccwebapp-bff',
      description: 'Channel BFF for web banking',
      annotations: {
        'idp.internal/provenance': 'claimed',
        'idp.internal/architecture-layer': 'bff',
      },
    },
    spec: {
      type: 'service',
      lifecycle: 'production',
      owner: 'group:default/digital-channels',
      system: 'system:default/aws-ccwebapp',
    },
  },
  {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'Component',
    metadata: {
      name: 'payment-transfer-api',
      title: 'payment-transfer-api',
      description: 'Core payment transfer processor',
      annotations: {
        'idp.internal/provenance': 'governed',
        'idp.internal/architecture-layer': 'process-api',
      },
    },
    spec: {
      type: 'service',
      lifecycle: 'production',
      owner: 'group:default/payment-platform',
      system: 'system:default/core-payments',
    },
  },
];

describe('BlueprintCatalogPage', () => {
  const mockCatalogApi = {
    getEntities: jest.fn().mockResolvedValue({ items: MOCK_ENTITIES }),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders Blueprint dense table, Systems drill-down, and right-hand Drawer quick-inspector', async () => {
    const starredApi = new MockStarredEntitiesApi();

    renderInTestApp(
      <BlueprintProvider>
        <TestApiProvider
          apis={[
            [catalogApiRef, mockCatalogApi],
            [starredEntitiesApiRef, starredApi],
          ]}
        >
          <BlueprintCatalogPage />
        </TestApiProvider>
      </BlueprintProvider>,
    );

    expect(await screen.findByText('All Components (2)')).toBeInTheDocument();
    expect(screen.getByText('ccwebapp-bff')).toBeInTheDocument();
    expect(screen.getByText('payment-transfer-api')).toBeInTheDocument();

    // Open right-hand quick-preview Drawer via inspect button
    await userEvent.click(screen.getByLabelText('Inspect ccwebapp-bff'));
    expect(await screen.findByText('Open Full Entity')).toBeInTheDocument();
    expect(
      screen.getByText('component:default/ccwebapp-bff'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Close'));
    await waitFor(() => {
      expect(screen.queryByText('Open Full Entity')).not.toBeInTheDocument();
    });

    // Switch to Systems view and drill into aws-ccwebapp
    await userEvent.click(
      screen.getByRole('button', { name: /Systems \(2\)/i }),
    );
    expect(await screen.findByText('AWS CCWebApp')).toBeInTheDocument();
    expect(screen.getAllByText('1 components')).toHaveLength(2);

    await userEvent.click(screen.getByText('AWS CCWebApp'));
    expect(await screen.findByText('All Components (1)')).toBeInTheDocument();
    expect(screen.getByText('ccwebapp-bff')).toBeInTheDocument();
    expect(screen.queryByText('payment-transfer-api')).not.toBeInTheDocument();
  });
});
