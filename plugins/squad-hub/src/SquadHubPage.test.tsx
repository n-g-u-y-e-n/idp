import '@testing-library/jest-dom';
import { screen } from '@testing-library/react';
import {
  renderInTestApp,
  TestApiProvider,
} from '@backstage/frontend-test-utils';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import { opsIntegrationsApiRef } from '@internal/plugin-ops-integrations';
import { orgGovernanceApiRef } from '@internal/plugin-org-governance';
import { uatK8sOpsApiRef } from '@internal/plugin-uat-k8s-ops';
import { SquadHubPage } from './SquadHubPage';

describe('SquadHubPage (Phase 4 Governance Integration)', () => {
  it('displays squad hierarchy, squad_lead role, GitLab handle, and owned systems', async () => {
    const mockCatalogApi = {
      getEntities: jest.fn().mockImplementation(({ filter }: any) => {
        if (filter?.kind === 'Group') {
          return Promise.resolve({
            items: [
              {
                apiVersion: 'backstage.io/v1alpha1',
                kind: 'Group',
                metadata: {
                  name: 'payment-platform',
                  title: 'Payment Platform Squad',
                  description: 'Core payment transfers',
                },
                spec: { type: 'squad', children: [] },
              },
            ],
          });
        }
        if (filter?.kind === 'User') {
          return Promise.resolve({
            items: [
              {
                apiVersion: 'backstage.io/v1alpha1',
                kind: 'User',
                metadata: { name: 'alice' },
                spec: {
                  profile: {
                    displayName: 'Alice Nguyen',
                    email: 'alice@example.com',
                  },
                  memberOf: ['group:default/payment-platform'],
                },
              },
            ],
          });
        }
        return Promise.resolve({ items: [] });
      }),
    };

    const mockGovApi = {
      listOrgUnits: jest.fn().mockResolvedValue([
        {
          slug: 'digital-banking',
          unitType: 'division',
          parentSlug: null,
          title: 'Digital Banking',
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        {
          slug: 'payment-platform',
          unitType: 'squad',
          parentSlug: 'digital-banking',
          title: 'Payment Platform Squad',
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ]),
      listOrgUsers: jest.fn().mockResolvedValue([
        {
          userSlug: 'alice',
          displayName: 'Alice Nguyen',
          email: 'alice@example.com',
          gitlabUsername: 'alice.git',
          enabled: true,
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ]),
      listMemberships: jest.fn().mockResolvedValue([
        {
          unitSlug: 'payment-platform',
          userSlug: 'alice',
          memberRole: 'squad_lead',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ]),
      listSystems: jest.fn().mockResolvedValue([
        {
          slug: 'core-payments',
          ownerUnitSlug: 'payment-platform',
          title: 'Core Payments',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ]),
      claimWorkload: jest.fn(),
    };

    const mockUatK8sApi = {
      listWorkloads: jest.fn().mockResolvedValue([]),
      claimWorkload: jest.fn(),
    };

    const mockOpsApi = {
      getDoraMetrics: jest.fn().mockResolvedValue({
        deploymentFrequencyPerWeek: 12,
        leadTimeHours: 4,
        changeFailureRatePct: 2,
        mttrMinutes: 15,
      }),
    };

    renderInTestApp(
      <TestApiProvider
        apis={[
          [catalogApiRef, mockCatalogApi],
          [orgGovernanceApiRef, mockGovApi as any],
          [uatK8sOpsApiRef, mockUatK8sApi as any],
          [opsIntegrationsApiRef, mockOpsApi as any],
        ]}
      >
        <SquadHubPage />
      </TestApiProvider>,
    );

    expect(
      await screen.findByText('System: Core Payments'),
    ).toBeInTheDocument();
    expect(screen.getByText('Alice Nguyen')).toBeInTheDocument();
    expect(screen.getByText('@alice.git')).toBeInTheDocument();
    expect(screen.getByText('squad_lead')).toBeInTheDocument();
  });
});
