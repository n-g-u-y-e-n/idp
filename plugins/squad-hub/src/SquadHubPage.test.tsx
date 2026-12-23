import '@testing-library/jest-dom';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  renderInTestApp,
  TestApiProvider,
} from '@backstage/frontend-test-utils';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import { AuthorizeResult } from '@backstage/plugin-permission-common';
import { permissionApiRef } from '@backstage/plugin-permission-react';
import { opsIntegrationsApiRef } from '@internal/plugin-ops-integrations';
import { orgGovernanceApiRef } from '@internal/plugin-org-governance';
import { uatK8sOpsApiRef } from '@internal/plugin-uat-k8s-ops';
import { SquadHubPage } from './SquadHubPage';

describe('SquadHubPage (Collapsible Relational Bands & Inline FK Editing)', () => {
  function setupMocks() {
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
              {
                apiVersion: 'backstage.io/v1alpha1',
                kind: 'Group',
                metadata: {
                  name: 'retail-cards',
                  title: 'Retail Cards Squad',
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
        if (filter?.kind === 'Component') {
          return Promise.resolve({
            items: [
              {
                apiVersion: 'backstage.io/v1alpha1',
                kind: 'Component',
                metadata: {
                  name: 'payment-gateway-svc',
                  title: 'Payment Gateway Service',
                  annotations: {
                    'gitlab.com/project-slug':
                      'banking/payments/payment-gateway-svc',
                    'idp.internal/provenance': 'governed',
                  },
                },
                spec: {
                  type: 'service',
                  owner: 'group:default/payment-platform',
                  system: 'core-payments',
                  providesApis: ['payments-rest-api'],
                },
              },
              {
                apiVersion: 'backstage.io/v1alpha1',
                kind: 'Component',
                metadata: {
                  name: 'legacy-orphan-worker',
                  title: 'Legacy Orphan Worker',
                  annotations: {
                    'gitlab.com/project-slug': 'legacy/batch/orphan-worker',
                    'idp.internal/reconciliation-status': 'unmatched',
                  },
                },
                spec: {
                  type: 'worker',
                  owner: 'group:default/unassigned',
                  system: 'core-payments',
                },
              },
            ],
          });
        }
        return Promise.resolve({ items: [] });
      }),
    };

    const mockGovApi = {
      listFunctionalDivisions: jest.fn().mockResolvedValue([
        {
          slug: 'sa',
          code: 'SA',
          title: 'Solution Architecture',
          displayOrder: 10,
          updatedAt: '2026-01-01T00:00:00Z',
        },
        {
          slug: 'it',
          code: 'IT',
          title: 'Software Engineering',
          displayOrder: 20,
          updatedAt: '2026-01-01T00:00:00Z',
        },
        {
          slug: 'qc',
          code: 'QC',
          title: 'Quality Control',
          displayOrder: 30,
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ]),
      upsertFunctionalDivision: jest.fn(),
      deleteFunctionalDivision: jest.fn(),
      listOrgUnits: jest.fn().mockResolvedValue([
        {
          slug: 'retail-stream',
          unitType: 'stream',
          parentSlug: null,
          title: 'Retail Banking Stream',
          description: 'Customer-facing retail payments and cards.',
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        {
          slug: 'payment-platform',
          unitType: 'squad',
          parentSlug: 'retail-stream',
          title: 'Payment Platform Squad',
          description: 'Core payment gateways and settlement pipelines.',
          jiraProjectKey: 'PAY',
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        {
          slug: 'retail-cards',
          unitType: 'squad',
          parentSlug: 'retail-stream',
          title: 'Retail Cards Squad',
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ]),
      listOrgUsers: jest.fn().mockResolvedValue([
        {
          userSlug: 'alice',
          displayName: 'Alice Nguyen',
          email: 'alice@example.com',
          functionalDivisionSlug: 'sa',
          gitlabUsername: 'alice.git',
          enabled: true,
          updatedAt: '2026-01-01T00:00:00Z',
        },
        {
          userSlug: 'bob',
          displayName: 'Bob Tran',
          email: 'bob@example.com',
          functionalDivisionSlug: 'qc',
          gitlabUsername: 'bob.qc',
          enabled: true,
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ]),
      upsertOrgUser: jest.fn().mockResolvedValue({}),
      listMemberships: jest.fn().mockResolvedValue([
        {
          unitSlug: 'payment-platform',
          userSlug: 'alice',
          memberRole: 'squad_lead',
          createdAt: '2026-01-01T00:00:00Z',
        },
        {
          unitSlug: 'payment-platform',
          userSlug: 'bob',
          memberRole: 'member',
          createdAt: '2026-01-01T00:00:00Z',
        },
        {
          unitSlug: 'retail-cards',
          userSlug: 'bob',
          memberRole: 'member',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ]),
      upsertMembership: jest.fn().mockResolvedValue({}),
      deleteMembership: jest.fn().mockResolvedValue(undefined),
      listDomains: jest.fn().mockResolvedValue([
        {
          slug: 'payments',
          title: 'Payments Domain',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ]),
      listSystems: jest.fn().mockResolvedValue([
        {
          slug: 'core-payments',
          domainSlug: 'payments',
          ownerUnitSlug: 'payment-platform',
          title: 'Core Payments',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ]),
      upsertSystem: jest.fn().mockResolvedValue({}),
      listOwnershipRules: jest.fn().mockResolvedValue([
        {
          id: 1,
          matchType: 'gitlab_path_glob',
          pattern: 'banking/payments/**',
          ownerUnitSlug: 'payment-platform',
          systemSlug: 'core-payments',
          contributorRefs: [],
          priority: 80,
          createdBy: 'admin',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ]),
      claimWorkload: jest.fn().mockResolvedValue({}),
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

    const mockPermissionApi = {
      authorize: jest
        .fn()
        .mockResolvedValue({ result: AuthorizeResult.ALLOW }),
    };

    return {
      mockCatalogApi,
      mockGovApi,
      mockUatK8sApi,
      mockOpsApi,
      mockPermissionApi,
    };
  }

  it('expands squad bands into side-by-side inline-FK child tables and switches across all 4 perspectives', async () => {
    const {
      mockCatalogApi,
      mockGovApi,
      mockUatK8sApi,
      mockOpsApi,
      mockPermissionApi,
    } = setupMocks();

    renderInTestApp(
      <TestApiProvider
        apis={[
          [catalogApiRef, mockCatalogApi],
          [orgGovernanceApiRef, mockGovApi as any],
          [uatK8sOpsApiRef, mockUatK8sApi as any],
          [opsIntegrationsApiRef, mockOpsApi as any],
          [permissionApiRef, mockPermissionApi as any],
        ]}
      >
        <SquadHubPage />
      </TestApiProvider>,
    );

    // Perspective 2 (default): Squad Matrix collapsible bands
    expect(
      await screen.findByLabelText('Lead for Payment Platform Squad'),
    ).toHaveValue('alice');
    expect(screen.getByText(/ROOT: ORG_SQUADS/i)).toBeInTheDocument();

    // Expand Payment Platform Squad band -> reveals 3 joined child sub-tables
    await userEvent.click(
      screen.getByLabelText('Toggle Payment Platform Squad'),
    );
    expect(screen.getByText('ORG_MEMBERSHIPS.UNIT_SLUG → FK')).toBeInTheDocument();
    expect(screen.getByText('ARCH_SYSTEMS.OWNER → FK')).toBeInTheDocument();
    expect(screen.getByText('CATALOG_ENTITIES.OWNER → FK')).toBeInTheDocument();

    // Inline FK edit: transfer Alice from payment-platform to retail-cards
    await userEvent.selectOptions(
      screen.getByLabelText('Squad for Alice Nguyen in Payment Platform Squad'),
      'retail-cards',
    );
    expect(mockGovApi.upsertMembership).toHaveBeenCalledWith({
      unitSlug: 'retail-cards',
      userSlug: 'alice',
      memberRole: 'squad_lead',
    });
    expect(mockGovApi.deleteMembership).toHaveBeenCalledWith(
      'payment-platform',
      'alice',
    );

    // Inline FK edit: reassign Core Payments system to retail-cards
    await userEvent.selectOptions(
      screen.getByLabelText('Owner squad for system Core Payments'),
      'retail-cards',
    );
    expect(mockGovApi.upsertSystem).toHaveBeenCalledWith(
      'core-payments',
      expect.objectContaining({ ownerUnitSlug: 'retail-cards' }),
    );

    // Pivot to Perspective 1: Stream -> Squad -> Project
    await userEvent.click(
      screen.getByRole('button', { name: /Stream → Squad → Project/i }),
    );
    expect(
      await screen.findByText(/ROOT: ORG_STREAMS → ORG_SQUADS/i),
    ).toBeInTheDocument();
    expect(screen.getByText('Retail Banking Stream')).toBeInTheDocument();

    // Pivot to Perspective 3: Systems -> Projects
    await userEvent.click(
      screen.getByRole('button', { name: /Systems → Projects/i }),
    );
    expect(
      await screen.findByText('Legacy Orphan Worker'),
    ).toBeInTheDocument();

    // Inline FK edit: claim unmatched project directly in table
    await userEvent.selectOptions(
      screen.getByLabelText('Owner squad for project legacy-orphan-worker'),
      'payment-platform',
    );
    expect(mockGovApi.claimWorkload).toHaveBeenCalledWith(
      'legacy-orphan-worker',
      expect.objectContaining({ owner: 'group:default/payment-platform' }),
    );

    // Pivot to Perspective 4: Divisions -> People
    await userEvent.click(
      screen.getByRole('button', { name: /Divisions → People/i }),
    );
    expect(
      await screen.findByLabelText('Primary division for Alice Nguyen'),
    ).toHaveValue('sa');

    // Inline FK edit: reassign Alice's primary DB division
    await userEvent.selectOptions(
      screen.getByLabelText('Primary division for Alice Nguyen'),
      'it',
    );
    expect(mockGovApi.upsertOrgUser).toHaveBeenCalledWith(
      'alice',
      expect.objectContaining({ functionalDivisionSlug: 'it' }),
    );
  });
});
