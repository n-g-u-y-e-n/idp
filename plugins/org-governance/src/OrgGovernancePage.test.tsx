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
import { OrgGovernanceApi, orgGovernanceApiRef } from './api';
import { OrgGovernancePage } from './OrgGovernancePage';

function buildMockGovernanceApi(): jest.Mocked<OrgGovernanceApi> {
  return {
    getSummary: jest.fn().mockResolvedValue({
      unitCount: 2,
      squadCount: 1,
      userCount: 1,
      domainCount: 1,
      systemCount: 1,
      ownershipRuleCount: 1,
      brownfieldComponentCount: 1686,
      brownfieldApiCount: 5555,
      brownfieldResourceCount: 12,
      roleCount: 2,
      auditEventCount: 1,
      lastMigrationRun: null,
    }),
    listOrgUnits: jest.fn().mockResolvedValue([
      {
        slug: 'digital-banking',
        unitType: 'division',
        parentSlug: null,
        title: 'Digital Banking Division',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      {
        slug: 'payment-platform',
        unitType: 'squad',
        parentSlug: 'digital-banking',
        title: 'Payment Platform Squad',
        defaultDomainSlug: 'payments',
        jiraProjectKey: 'PAY',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ]),
    upsertOrgUnit: jest.fn(),
    deleteOrgUnit: jest.fn(),
    listOrgUsers: jest.fn().mockResolvedValue([
      {
        userSlug: 'alice',
        email: 'alice@example.com',
        displayName: 'Alice Nguyen',
        entraOid: 'oid-alice-123',
        gitlabUsername: 'alice.nguyen',
        enabled: true,
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ]),
    upsertOrgUser: jest.fn(),
    listMemberships: jest.fn().mockResolvedValue([
      {
        unitSlug: 'payment-platform',
        userSlug: 'alice',
        memberRole: 'squad_lead',
        createdAt: '2026-01-01T00:00:00Z',
      },
    ]),
    upsertMembership: jest.fn(),
    deleteMembership: jest.fn(),
    listDomains: jest.fn().mockResolvedValue([
      {
        slug: 'payments',
        title: 'Payments Domain',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ]),
    upsertDomain: jest.fn(),
    listSystems: jest.fn().mockResolvedValue([
      {
        slug: 'core-payments',
        domainSlug: 'payments',
        ownerUnitSlug: 'payment-platform',
        title: 'Core Payments',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ]),
    upsertSystem: jest.fn(),
    listOwnershipRules: jest.fn().mockResolvedValue([
      {
        id: 1,
        matchType: 'gitlab_path_glob',
        pattern: 'payments/*',
        ownerUnitSlug: 'payment-platform',
        systemSlug: 'core-payments',
        contributorRefs: ['user:default/bob'],
        priority: 80,
        createdBy: 'user:default/superadmin',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ]),
    createOwnershipRule: jest.fn(),
    updateOwnershipRule: jest.fn(),
    deleteOwnershipRule: jest.fn(),
    claimWorkload: jest.fn(),
    getRbacMatrix: jest.fn().mockResolvedValue({
      roles: [
        {
          roleSlug: 'developer',
          title: 'Developer',
          description: 'Standard developer access with squad-scoped mutations',
          isSystem: true,
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      subjects: [
        {
          roleSlug: 'developer',
          subjectRef: 'group:default/payment-platform',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
      policies: [
        {
          roleSlug: 'developer',
          permissionName: 'catalog.entity.read',
          effect: 'allow',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      permissions: [
        {
          name: 'catalog.entity.read',
          pluginId: 'catalog',
          action: 'read',
          resourceType: 'catalog-entity',
          supportsConditionalOwner: true,
          description: 'Read entities in the Software Catalog',
        },
        {
          name: 'jenkins.execute',
          pluginId: 'jenkins',
          action: 'update',
          resourceType: 'catalog-entity',
          supportsConditionalOwner: true,
          description: 'Trigger Jenkins CI pipelines',
        },
      ],
    }),
    createRole: jest.fn(),
    deleteRole: jest.fn(),
    addRoleSubject: jest.fn(),
    removeRoleSubject: jest.fn(),
    setRolePolicies: jest.fn().mockResolvedValue([]),
    listAuditEvents: jest.fn().mockResolvedValue([
      {
        eventId: 'evt-1',
        occurredAt: '2026-12-22T10:00:00Z',
        actor: 'user:default/alice',
        action: 'rbac.policies.replace',
        resourceType: 'rbac-role',
        resourceId: 'developer',
        environment: 'uat',
        result: 'SUCCESS',
        correlationId: 'corr-1',
      },
    ]),
    listMigrationRuns: jest.fn().mockResolvedValue([]),
    runLegacyMigration: jest.fn(),
  };
}

describe('OrgGovernancePage', () => {
  it('renders Org & Squads, switches to 2D RBAC Matrix, and saves Owner Squad Only policy', async () => {
    const mockGovApi = buildMockGovernanceApi();
    const mockCatalogApi = {
      getEntities: jest.fn().mockResolvedValue({ items: [] }),
    };
    const mockPermissionApi = {
      authorize: jest
        .fn()
        .mockResolvedValue({ result: AuthorizeResult.ALLOW }),
    };

    renderInTestApp(
      <TestApiProvider
        apis={[
          [orgGovernanceApiRef, mockGovApi],
          [catalogApiRef, mockCatalogApi],
          [permissionApiRef, mockPermissionApi],
        ]}
      >
        <OrgGovernancePage />
      </TestApiProvider>,
    );

    expect(
      await screen.findByText('Payment Platform Squad'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Alice Nguyen').length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText('1686 comps · 5555 APIs'),
    ).toBeInTheDocument();

    // Switch to Roles & Permissions Matrix tab
    await userEvent.click(
      screen.getByRole('tab', { name: /Roles & Permissions Matrix/i }),
    );

    expect(
      await screen.findByText('2D Permission Matrix — Developer'),
    ).toBeInTheDocument();
    expect(screen.getByText('jenkins.execute')).toBeInTheDocument();

    // Toggle jenkins.execute to Owner Squad Only (conditional_owner) and save
    await userEvent.click(
      screen.getByRole('button', { name: 'Owner Squad Only jenkins.execute' }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: /Save Policies/i }),
    );

    expect(mockGovApi.setRolePolicies).toHaveBeenCalledWith('developer', [
      { permissionName: 'catalog.entity.read', effect: 'allow' },
      { permissionName: 'jenkins.execute', effect: 'conditional_owner' },
    ]);
  });
});
