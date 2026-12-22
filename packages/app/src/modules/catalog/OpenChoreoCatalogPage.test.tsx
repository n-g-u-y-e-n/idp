import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
import { OpenChoreoCatalogPage } from './OpenChoreoCatalogPage';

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

describe('OpenChoreoCatalogPage', () => {
  const mockCatalogApi = {
    getEntities: jest.fn().mockResolvedValue({ items: MOCK_ENTITIES }),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders OpenChoreo horizontal filter toolbar, card-rows, and 84-system drill-down toggle', async () => {
    const starredApi = new MockStarredEntitiesApi();

    renderInTestApp(
      <TestApiProvider
        apis={[
          [catalogApiRef, mockCatalogApi],
          [starredEntitiesApiRef, starredApi],
        ]}
      >
        <OpenChoreoCatalogPage />
      </TestApiProvider>,
    );

    expect(await screen.findByText('All Components (2)')).toBeInTheDocument();
    expect(screen.getByText('ccwebapp-bff')).toBeInTheDocument();
    expect(screen.getByText('payment-transfer-api')).toBeInTheDocument();

    // Switch to Systems card view and drill into aws-ccwebapp
    await userEvent.click(
      screen.getByRole('button', { name: /Systems \(2\)/i }),
    );
    expect(await screen.findByText('AWS CCWebApp')).toBeInTheDocument();
    expect(screen.getAllByText('1 components')).toHaveLength(2);

    await userEvent.click(screen.getByText('AWS CCWebApp'));

    // Drilled back into list view filtered to aws-ccwebapp
    expect(await screen.findByText('All Components (1)')).toBeInTheDocument();
    expect(screen.getByText('ccwebapp-bff')).toBeInTheDocument();
    expect(screen.queryByText('payment-transfer-api')).not.toBeInTheDocument();
  });
});
