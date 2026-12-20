import { fireEvent, screen, waitFor } from '@testing-library/react';
import {
  mockApis,
  renderInTestApp,
  TestApiProvider,
} from '@backstage/frontend-test-utils';
import { configApiRef } from '@backstage/frontend-plugin-api';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import {
  VAULT_SECRET_PATH_ANNOTATION,
  vaultApiRef,
} from '@backstage-community/plugin-vault';
import { VaultPage } from './VaultPage';

describe('VaultPage', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });

  it('embeds the Vault UI micro-frontend and deep-links from catalog entities and secrets', async () => {
    const listSecrets = jest.fn().mockResolvedValue({
      vaultUrl:
        'https://vault.example.com/ui/vault/secrets/secrets/list/uat/payment/payment-process-api',
      createUrl: 'https://vault.example.com/ui/vault/secrets/secrets/create',
      secrets: [
        {
          name: 'db-credentials',
          path: 'uat/payment/payment-process-api',
          showUrl:
            'https://vault.example.com/ui/vault/secrets/secrets/show/uat/payment/payment-process-api/db-credentials',
          editUrl:
            'https://vault.example.com/ui/vault/secrets/secrets/edit/uat/payment/payment-process-api/db-credentials',
        },
      ],
    });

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
                [VAULT_SECRET_PATH_ANNOTATION]:
                  'uat/payment/payment-process-api',
              },
            },
            spec: {
              owner: 'group:default/payment-platform',
            },
          },
        ],
      }),
    };

    const vaultApi = {
      listSecrets,
      getCreateUrl: jest.fn(),
    };

    const configApi = mockApis.config({
      data: {
        vault: {
          publicUrl: 'https://vault.example.com',
        },
      },
    });

    renderInTestApp(
      <TestApiProvider
        apis={[
          [configApiRef, configApi],
          [catalogApiRef, catalogApi as any],
          [vaultApiRef, vaultApi],
        ]}
      >
        <VaultPage />
      </TestApiProvider>,
    );

    // Default tab embeds the Vault UI micro-frontend
    const iframe = screen.getByTitle('HashiCorp Vault UI') as HTMLIFrameElement;
    expect(iframe).toBeInTheDocument();
    expect(iframe.src).toBe('https://vault.example.com/ui/vault');

    // Switch to Catalog & Secret Browser tab
    const browserTab = await screen.findByRole('tab', {
      name: /Catalog & Secret Browser \(1\)/i,
    });
    fireEvent.click(browserTab);

    expect(await screen.findByText('Payment Process API')).toBeInTheDocument();
    expect(
      screen.getByText('uat/payment/payment-process-api'),
    ).toBeInTheDocument();

    // Inspect metadata secrets
    fireEvent.click(screen.getByRole('button', { name: 'Inspect Secrets' }));

    await waitFor(() => {
      expect(listSecrets).toHaveBeenCalledWith(
        'uat/payment/payment-process-api',
        undefined,
      );
    });

    expect(await screen.findByText('db-credentials')).toBeInTheDocument();

    // Deep-link a secret directly into the embedded Vault UI micro-frontend
    fireEvent.click(screen.getByRole('button', { name: 'View in Portal' }));

    await waitFor(() => {
      expect(
        (screen.getByTitle('HashiCorp Vault UI') as HTMLIFrameElement).src,
      ).toBe(
        'https://vault.example.com/ui/vault/secrets/secrets/show/uat/payment/payment-process-api/db-credentials',
      );
    });
  });
});
