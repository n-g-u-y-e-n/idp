import { ANNOTATION_ORIGIN_LOCATION, Entity } from '@backstage/catalog-model';
import { IDP_ANNOTATIONS, OwnershipRuleRecord } from '@internal/shared-types';
import {
  applyOwnershipResolutionToEntity,
  BROWNFIELD_INVENTORY_PROVIDER_ID,
  buildBrownfieldInventoryEntities,
  buildOrgCatalogEntities,
  globMatchesPath,
  isEntityContributorRule,
  synthesizeApiDefinition,
} from './index';

describe('catalogModuleOrgGovernance (Phase 1 Gate)', () => {
  it('projects Group hierarchy, User Entra/GitLab annotations, Domains, and Systems', () => {
    const entities = buildOrgCatalogEntities({
      functionalDivisions: [
        {
          slug: 'sa',
          code: 'SA',
          title: 'Solution Architecture',
          displayOrder: 10,
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
      units: [
        {
          slug: 'it-division',
          unitType: 'division',
          parentSlug: null,
          title: 'IT Division',
          createdAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
        },
        {
          slug: 'payments-squad',
          unitType: 'squad',
          parentSlug: 'it-division',
          title: 'Payments Squad',
          gitlabGroupPath: 'banking/payments',
          jiraProjectKey: 'PAY',
          createdAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
      users: [
        {
          userSlug: 'alice',
          email: 'alice@example.com',
          displayName: 'Alice',
          functionalDivisionSlug: 'sa',
          entraOid: 'oid-123',
          gitlabUserId: 42,
          gitlabUsername: 'alice_gl',
          enabled: true,
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
      memberships: [
        {
          unitSlug: 'payments-squad',
          userSlug: 'alice',
          memberRole: 'squad_lead',
          createdAt: '2026-12-01T00:00:00Z',
        },
      ],
      domains: [
        {
          slug: 'payments',
          title: 'Payments Domain',
          ownerUnitSlug: 'payments-squad',
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
      systems: [
        {
          slug: 'mcs',
          domainSlug: 'payments',
          ownerUnitSlug: 'payments-squad',
          title: 'MCS',
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
      roles: [
        {
          roleSlug: 'squad-lead',
          title: 'Squad Lead',
          isSystem: true,
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
      roleSubjects: [
        {
          roleSlug: 'squad-lead',
          subjectRef: 'user:default/alice',
          createdAt: '2026-12-01T00:00:00Z',
        },
      ],
    });

    const user = entities.find(
      e => e.kind === 'User' && e.metadata.name === 'alice',
    );
    expect(user?.metadata.annotations).toMatchObject({
      'microsoft.com/user-id': 'oid-123',
      'gitlab.com/user-login': 'alice_gl',
      'gitlab.com/user-id': '42',
      [IDP_ANNOTATIONS.FUNCTIONAL_DIVISION]: 'sa',
    });
    expect((user?.spec as any).memberOf).toEqual(
      expect.arrayContaining(['payments-squad', 'fn-sa']),
    );

    const fnGroup = entities.find(
      e => e.kind === 'Group' && e.metadata.name === 'fn-sa',
    );
    expect((fnGroup?.spec as any).type).toBe('functional-division');
    expect((fnGroup?.spec as any).members).toEqual(['alice']);

    const div = entities.find(
      e => e.kind === 'Group' && e.metadata.name === 'it-division',
    );
    expect((div?.spec as any).children).toEqual(['payments-squad']);

    const sys = entities.find(
      e => e.kind === 'System' && e.metadata.name === 'mcs',
    );
    expect(sys?.spec).toMatchObject({
      owner: 'group:default/payments-squad',
      domain: 'payments',
    });
  });

  it('projects brownfield Components, APIs with synthesized OpenAPI specs, Resources, and yields to governed entities', () => {
    const openapi = synthesizeApiDefinition({
      slug: 'orders-api',
      rawName: 'orders-api',
      title: 'Orders API',
      apiType: 'openapi',
      urlList: ['GET /v1/orders', 'POST /v1/orders'],
      urlDetails: {},
      updatedAt: '2026-12-01T00:00:00Z',
    });
    expect(openapi).toContain('openapi: 3.0.3');
    expect(openapi).toContain('/v1/orders:');

    const projected = buildBrownfieldInventoryEntities({
      components: [
        {
          slug: 'governed-svc',
          rawName: 'governed-svc',
          title: 'Governed Service',
          componentType: 'service',
          importedProjects: [],
          dependencyGraph: {},
          updatedAt: '2026-12-01T00:00:00Z',
        },
        {
          slug: 'brownfield-orders',
          rawName: 'brownfield-orders',
          title: 'Brownfield Orders',
          componentType: 'service',
          projectPath: 'commerce/orders/brownfield-orders',
          importedProjects: ['commerce/shared/auth-core'],
          dependencyGraph: {},
          links: [
            {
              id: 1,
              componentSlug: 'brownfield-orders',
              title: 'Wiki',
              url: 'https://wiki.example.com/orders',
            },
          ],
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
      apis: [
        {
          slug: 'orders-api',
          rawName: 'orders-api',
          title: 'Orders API',
          apiType: 'rest',
          sourceComponentSlug: 'brownfield-orders',
          urlList: ['GET /v1/orders'],
          urlDetails: {},
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
      resources: [
        {
          id: 1,
          slug: 'mcs-uat-1',
          systemSlug: 'mcs',
          environment: 'uat',
          endpointUrl: 'https://mcs-uat.example.com',
          hasLegacySecretFlagged: true,
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
      governedNamesByKind: {
        Component: new Set(['governed-svc']),
      },
    });

    // Yielded to governed-svc
    expect(
      projected.find(e => e.metadata.name === 'governed-svc'),
    ).toBeUndefined();

    const comp = projected.find(
      e => e.kind === 'Component' && e.metadata.name === 'brownfield-orders',
    );
    expect(comp?.metadata.links).toHaveLength(1);
    expect((comp?.spec as any).providesApis).toEqual(['orders-api']);
    expect((comp?.spec as any).dependsOn).toContain(
      'component:default/auth-core',
    );

    const res = projected.find(
      e => e.kind === 'Resource' && e.metadata.name === 'mcs-uat-1',
    );
    expect(
      res?.metadata.annotations?.[IDP_ANNOTATIONS.LEGACY_SECRET_FLAGGED],
    ).toBe('true');
  });

  it('resolves all 4 ownership precedence tiers and attaches cross-squad contributors', () => {
    expect(
      globMatchesPath('banking/payments/**', 'banking/payments/transfer-api'),
    ).toBe(true);
    expect(
      globMatchesPath('banking/payments/**', 'banking/cards/card-api'),
    ).toBe(false);

    const rules: OwnershipRuleRecord[] = [
      {
        id: 1,
        matchType: 'exact_component',
        pattern: 'claimed-svc',
        ownerUnitSlug: 'squad-alpha',
        systemSlug: 'sys-alpha',
        contributorRefs: ['user:default/bob'],
        priority: 110,
        createdBy: 'admin',
        updatedAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 2,
        matchType: 'gitlab_path_glob',
        pattern: 'banking/payments/**',
        ownerUnitSlug: 'payments-squad',
        systemSlug: 'mcs',
        contributorRefs: ['user:default/auditor'],
        priority: 50,
        createdBy: 'admin',
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ];

    // Tier 1: governed Git catalog-info.yaml keeps explicit owner
    const governed: Entity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'Component',
      metadata: {
        name: 'claimed-svc',
        annotations: {
          [ANNOTATION_ORIGIN_LOCATION]:
            'url:https://gitlab.example.com/repo/catalog-info.yaml',
        },
      },
      spec: { owner: 'group:default/git-declared-squad' },
    };
    const resTier1 = applyOwnershipResolutionToEntity(governed, rules);
    expect(resTier1.metadata.annotations?.[IDP_ANNOTATIONS.PROVENANCE]).toBe(
      'governed',
    );
    expect((resTier1.spec as any).owner).toBe(
      'group:default/git-declared-squad',
    );
    expect(resTier1.metadata.annotations?.[IDP_ANNOTATIONS.CONTRIBUTORS]).toBe(
      'user:default/bob',
    );

    // Tier 2: claimed exact_component overrides glob rule
    const claimed: Entity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'Component',
      metadata: {
        name: 'claimed-svc',
        annotations: {
          [ANNOTATION_ORIGIN_LOCATION]: `${BROWNFIELD_INVENTORY_PROVIDER_ID}:component/claimed-svc`,
          'gitlab.com/project-slug': 'banking/payments/claimed-svc',
        },
      },
      spec: { owner: 'group:default/unassigned' },
    };
    const resTier2 = applyOwnershipResolutionToEntity(claimed, rules);
    expect(resTier2.metadata.annotations?.[IDP_ANNOTATIONS.PROVENANCE]).toBe(
      'claimed',
    );
    expect((resTier2.spec as any).owner).toBe('group:default/squad-alpha');
    expect(
      resTier2.metadata.annotations?.[IDP_ANNOTATIONS.CONTRIBUTORS],
    ).toContain('user:default/bob');

    // Tier 3: rule-matched via gitlab_path_glob
    const globMatched: Entity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'Component',
      metadata: {
        name: 'transfer-worker',
        annotations: {
          [ANNOTATION_ORIGIN_LOCATION]: `${BROWNFIELD_INVENTORY_PROVIDER_ID}:component/transfer-worker`,
          'gitlab.com/project-slug': 'banking/payments/transfer-worker',
        },
      },
      spec: { owner: 'group:default/unassigned' },
    };
    const resTier3 = applyOwnershipResolutionToEntity(globMatched, rules);
    expect(resTier3.metadata.annotations?.[IDP_ANNOTATIONS.PROVENANCE]).toBe(
      'rule-matched',
    );
    expect((resTier3.spec as any).owner).toBe('group:default/payments-squad');
    expect((resTier3.spec as any).system).toBe('mcs');

    // Tier 4: unmatched brownfield component -> observed + unmatched
    const unmatched: Entity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'Component',
      metadata: {
        name: 'mystery-svc',
        annotations: {
          [ANNOTATION_ORIGIN_LOCATION]: `${BROWNFIELD_INVENTORY_PROVIDER_ID}:component/mystery-svc`,
        },
      },
      spec: { owner: 'group:default/unassigned' },
    };
    const resTier4 = applyOwnershipResolutionToEntity(unmatched, rules);
    expect(resTier4.metadata.annotations?.[IDP_ANNOTATIONS.PROVENANCE]).toBe(
      'observed',
    );
    expect(
      resTier4.metadata.annotations?.[IDP_ANNOTATIONS.RECONCILIATION_STATUS],
    ).toBe('unmatched');
  });

  it('evaluates isEntityContributorRule against annotations, spec.contributors, and catalog search queries', () => {
    const entity: Entity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'Component',
      metadata: {
        name: 'casa-ledger-svc',
        annotations: {
          [IDP_ANNOTATIONS.CONTRIBUTORS]:
            'user:default/bob,group:default/security-team',
        },
      },
      spec: {
        owner: 'group:default/accounts-casa-td',
        contributors: ['user:default/bob', 'group:default/security-team'],
      },
    };

    expect(
      isEntityContributorRule.apply(entity, {
        claims: ['user:default/Bob', 'group:default/payments-squad'],
      }),
    ).toBe(true);
    expect(
      isEntityContributorRule.apply(entity, {
        claims: ['user:default/stranger'],
      }),
    ).toBe(false);
    expect(
      isEntityContributorRule.toQuery({
        claims: ['user:default/Bob'],
      }),
    ).toEqual({
      key: 'spec.contributors',
      values: ['user:default/bob'],
    });
  });
});
