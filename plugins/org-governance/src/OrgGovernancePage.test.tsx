import '@testing-library/jest-dom';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  renderInTestApp,
  TestApiProvider,
} from '@backstage/frontend-test-utils';
import { AuthorizeResult } from '@backstage/plugin-permission-common';
import { permissionApiRef } from '@backstage/plugin-permission-react';
import { OrgGovernanceApi, orgGovernanceApiRef } from './api';
import { OrgGovernancePage } from './OrgGovernancePage';

function buildMockGovernanceApi(): jest.Mocked<OrgGovernanceApi> {
  return {
    getSummary: jest.fn().mockResolvedValue({
      functionalDivisionCount: 5,
      unitCount: 2,
      squadCount: 1,
      userCount: 4,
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
    listFunctionalDivisions: jest.fn().mockResolvedValue([]),
    upsertFunctionalDivision: jest.fn(),
    deleteFunctionalDivision: jest.fn(),
    listOrgUnits: jest.fn().mockResolvedValue([]),
    upsertOrgUnit: jest.fn(),
    deleteOrgUnit: jest.fn(),
    listOrgUsers: jest.fn().mockResolvedValue([]),
    upsertOrgUser: jest.fn(),
    listMemberships: jest.fn().mockResolvedValue([]),
    upsertMembership: jest.fn(),
    deleteMembership: jest.fn(),
    listDomains: jest.fn().mockResolvedValue([]),
    upsertDomain: jest.fn(),
    listSystems: jest.fn().mockResolvedValue([]),
    upsertSystem: jest.fn(),
    listOwnershipRules: jest.fn().mockResolvedValue([]),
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
          subjectRef: 'group:default/fn-qc',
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
    listGovernedK8sClusters: jest.fn().mockResolvedValue([
      {
        clusterKey: 'uat-ocp-01',
        displayName: 'UAT OpenShift 01',
        apiServer: 'https://api.uat-ocp.internal:6443',
        authType: 'service_account',
        defaultNamespace: 'payments-uat',
        meshNamespaces: ['payments-uat'],
        contexts: [],
        metadata: {},
        skipTlsVerify: false,
        enabled: true,
        updatedAt: '2026-12-22T10:00:00Z',
      },
    ]),
    upsertGovernedK8sCluster: jest.fn(),
    deleteGovernedK8sCluster: jest.fn(),
    getPlatformSettings: jest.fn().mockResolvedValue({
      items: [
        {
          settingKey: 'gitlab.webhook.secret',
          value: '[REDACTED]',
          isSecret: true,
          updatedAt: '2026-12-22T10:00:00Z',
        },
      ],
      versions: [],
    }),
    upsertPlatformSetting: jest.fn(),
    deletePlatformSetting: jest.fn(),
  };
}

describe('OrgGovernancePage (Focused on RBAC, K8s/Settings, & Audit)', () => {
  it('renders 2D RBAC Matrix, saves Owner Squad Only policy, and switches to K8s & Platform Settings and Audit tabs', async () => {
    const mockGovApi = buildMockGovernanceApi();
    const mockPermissionApi = {
      authorize: jest
        .fn()
        .mockResolvedValue({ result: AuthorizeResult.ALLOW }),
    };

    renderInTestApp(
      <TestApiProvider
        apis={[
          [orgGovernanceApiRef, mockGovApi],
          [permissionApiRef, mockPermissionApi],
        ]}
      >
        <OrgGovernancePage />
      </TestApiProvider>,
    );

    expect(
      await screen.findByText('2D Permission Matrix — Developer'),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText('group:default/fn-qc').length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('1686 comps · 5555 APIs')).toBeInTheDocument();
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

    // Switch to K8s & Platform Settings tab
    await userEvent.click(
      screen.getByRole('tab', { name: /K8s & Platform Settings/i }),
    );
    expect(await screen.findByText('UAT OpenShift 01')).toBeInTheDocument();
    expect(screen.getByText('gitlab.webhook.secret')).toBeInTheDocument();
    expect(screen.getByText('[REDACTED]')).toBeInTheDocument();

    // Switch to Audit Logs tab
    await userEvent.click(screen.getByRole('tab', { name: /Audit Logs/i }));
    expect(
      await screen.findByText('rbac.policies.replace'),
    ).toBeInTheDocument();
  });
});
