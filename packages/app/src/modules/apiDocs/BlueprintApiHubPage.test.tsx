import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BlueprintProvider } from '@blueprintjs/core';
import { Entity, RELATION_API_PROVIDED_BY } from '@backstage/catalog-model';
import {
  renderInTestApp,
  TestApiProvider,
} from '@backstage/frontend-test-utils';
import {
  catalogApiRef,
  MockStarredEntitiesApi,
  starredEntitiesApiRef,
} from '@backstage/plugin-catalog-react';
import { BlueprintApiHubPage } from './BlueprintApiHubPage';

const MOCK_APIS: Entity[] = [
  {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'API',
    metadata: {
      name: 'insights-api-http',
      title: 'insights-api http API',
      description: 'OpenAPI API for insights-api on port 8080',
      namespace: 'default',
    },
    spec: {
      type: 'openapi',
      lifecycle: 'production',
      owner: 'group:default/payment-platform',
      system: 'system:default/insights',
      definition: 'openapi: 3.0.0',
    },
    relations: [
      {
        type: RELATION_API_PROVIDED_BY,
        targetRef: 'component:default/insights-api',
      },
    ],
  },
  {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'API',
    metadata: {
      name: 'checkout-grpc-api',
      title: 'checkout grpc API',
      description: 'gRPC API for checkout on port 5050',
      namespace: 'default',
    },
    spec: {
      type: 'grpc',
      lifecycle: 'production',
      owner: 'group:default/storefront-squad',
      system: 'system:default/storefront',
      definition: 'syntax = "proto3";',
    },
    relations: [
      {
        type: RELATION_API_PROVIDED_BY,
        targetRef: 'component:default/checkout',
      },
    ],
  },
];

const MOCK_SYSTEMS: Entity[] = [
  {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'System',
    metadata: { name: 'insights' },
    spec: {
      domain: 'domain:default/boutique',
      owner: 'group:default/payment-platform',
    },
  },
  {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'System',
    metadata: { name: 'storefront' },
    spec: {
      domain: 'domain:default/boutique',
      owner: 'group:default/storefront-squad',
    },
  },
];

describe('BlueprintApiHubPage', () => {
  const mockCatalogApi = {
    getEntities: jest.fn().mockImplementation(({ filter }: any) => {
      if (filter?.kind === 'API') {
        return Promise.resolve({ items: MOCK_APIS });
      }
      return Promise.resolve({ items: MOCK_SYSTEMS });
    }),
  };

  it('renders Blueprint API Hub table, search filter, and right-hand spec preview Drawer', async () => {
    const starredApi = new MockStarredEntitiesApi();

    renderInTestApp(
      <BlueprintProvider>
        <TestApiProvider
          apis={[
            [catalogApiRef, mockCatalogApi],
            [starredEntitiesApiRef, starredApi],
          ]}
        >
          <BlueprintApiHubPage />
        </TestApiProvider>
      </BlueprintProvider>,
    );

    expect(await screen.findByText('All APIs (2)')).toBeInTheDocument();
    expect(screen.getByText('insights-api http API')).toBeInTheDocument();
    expect(screen.getByText('checkout grpc API')).toBeInTheDocument();

    // Quick-preview spec in Drawer, then close Drawer
    await userEvent.click(
      screen.getByLabelText('Inspect insights-api-http'),
    );
    expect(await screen.findByText('Open Full API Spec')).toBeInTheDocument();
    expect(screen.getByText('openapi: 3.0.0')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Close'));
    await waitFor(() => {
      expect(screen.queryByText('Open Full API Spec')).not.toBeInTheDocument();
    });

    // Filter by search input
    await userEvent.type(screen.getByPlaceholderText('Search'), 'checkout');
    expect(screen.getByText('All APIs (1)')).toBeInTheDocument();
    expect(screen.queryByText('insights-api http API')).not.toBeInTheDocument();
    expect(screen.getByText('checkout grpc API')).toBeInTheDocument();
  });
});
