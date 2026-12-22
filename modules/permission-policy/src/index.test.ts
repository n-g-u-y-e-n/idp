import { RESOURCE_TYPE_CATALOG_ENTITY } from '@backstage/plugin-catalog-common/alpha';
import {
  AuthorizeResult,
  ConditionalPolicyDecision,
} from '@backstage/plugin-permission-common';
import {
  buildDefaultSeedSnapshot,
  IdpDefaultDenyPermissionPolicy,
  RbacPolicySnapshot,
} from './index';

describe('IdpDefaultDenyPermissionPolicy — Dynamic 2D RBAC (Phase 2 Gate)', () => {
  const makeBasicQuery = (name: string) =>
    ({
      permission: { type: 'basic', name, attributes: {} },
    }) as never;

  const makeCatalogResourceQuery = (name: string) =>
    ({
      permission: {
        type: 'resource',
        name,
        resourceType: RESOURCE_TYPE_CATALOG_ENTITY,
        attributes: { action: 'update' },
      },
    }) as never;

  const makeUser = (userEntityRef: string, ownershipEntityRefs: string[]) =>
    ({
      credentials: {},
      info: { userEntityRef, ownershipEntityRefs },
    }) as never;

  it('Layer 0: denies unauthenticated requests and unconditionally blocks prod & secret.destroy even if DB policy says allow', async () => {
    const customSnap: RbacPolicySnapshot = {
      roles: [
        {
          roleSlug: 'rogue-role',
          title: 'Rogue',
          isSystem: false,
          updatedAt: '2026-12-22T00:00:00Z',
        },
      ],
      subjects: [
        {
          roleSlug: 'rogue-role',
          subjectRef: 'user:default/admin1',
          createdAt: '2026-12-22T00:00:00Z',
        },
      ],
      policies: [
        {
          roleSlug: 'rogue-role',
          permissionName: 'runtime.prod.restart',
          effect: 'allow',
          updatedAt: '2026-12-22T00:00:00Z',
        },
        {
          roleSlug: 'rogue-role',
          permissionName: 'vault.secret.destroy',
          effect: 'allow',
          updatedAt: '2026-12-22T00:00:00Z',
        },
      ],
    };

    const policy = new IdpDefaultDenyPermissionPolicy({
      adminGroups: ['group:default/idp-admins'],
      leadGroups: ['group:default/squad-leads'],
      snapshotProvider: async () => customSnap,
    });

    expect(
      (await policy.handle(makeBasicQuery('catalog.entity.read'))).result,
    ).toBe(AuthorizeResult.DENY);

    const admin = makeUser('user:default/admin1', [
      'user:default/admin1',
      'group:default/idp-admins',
    ]);
    expect(
      (await policy.handle(makeBasicQuery('runtime.prod.restart'), admin))
        .result,
    ).toBe(AuthorizeResult.DENY);
    expect(
      (await policy.handle(makeBasicQuery('vault.secret.destroy'), admin))
        .result,
    ).toBe(AuthorizeResult.DENY);
  });

  it('Layer 1: explicit deny overrides allow across multiple roles', async () => {
    const base = buildDefaultSeedSnapshot({
      adminGroups: ['group:default/idp-admins'],
      leadGroups: ['group:default/squad-leads'],
    });
    const snap: RbacPolicySnapshot = {
      roles: [
        ...base.roles,
        {
          roleSlug: 'jenkins-restricted',
          title: 'Jenkins Restricted',
          isSystem: false,
          updatedAt: '2026-12-22T00:00:00Z',
        },
      ],
      subjects: [
        ...base.subjects,
        {
          roleSlug: 'jenkins-restricted',
          subjectRef: 'user:default/dev1',
          createdAt: '2026-12-22T00:00:00Z',
        },
      ],
      policies: [
        ...base.policies,
        {
          roleSlug: 'jenkins-restricted',
          permissionName: 'jenkins.read',
          effect: 'deny',
          updatedAt: '2026-12-22T00:00:00Z',
        },
      ],
    };

    const policy = new IdpDefaultDenyPermissionPolicy({
      adminGroups: ['group:default/idp-admins'],
      leadGroups: ['group:default/squad-leads'],
      snapshotProvider: async () => snap,
    });

    const dev = makeUser('user:default/dev1', [
      'user:default/dev1',
      'group:default/idp-developers',
    ]);
    // Developer normally has allow on jenkins.read, but explicit deny wins
    expect((await policy.handle(makeBasicQuery('jenkins.read'), dev)).result).toBe(
      AuthorizeResult.DENY,
    );
    expect(
      (await policy.handle(makeBasicQuery('catalog.entity.read'), dev)).result,
    ).toBe(AuthorizeResult.ALLOW);
  });

  it('Layer 2 & Layer 3: emits CONDITIONAL decisions (IS_ENTITY_OWNER OR IS_ENTITY_CONTRIBUTOR) for squad-scoped catalog permissions and ALLOW for platform-admin', async () => {
    const policy = new IdpDefaultDenyPermissionPolicy({
      adminGroups: ['group:default/idp-admins'],
      leadGroups: ['group:default/squad-leads'],
    });

    const lead = makeUser('user:default/lead1', [
      'user:default/lead1',
      'group:default/squad-leads',
      'group:default/payments-squad',
    ]);

    const decision = (await policy.handle(
      makeCatalogResourceQuery('catalog.entity.delete'),
      lead,
    )) as ConditionalPolicyDecision;

    expect(decision.result).toBe(AuthorizeResult.CONDITIONAL);
    expect(decision.pluginId).toBe('catalog');
    expect(decision.resourceType).toBe('catalog-entity');
    const anyOf = (decision.conditions as any).anyOf;
    expect(anyOf).toHaveLength(2);
    expect(anyOf.map((c: any) => c.rule)).toEqual(
      expect.arrayContaining(['IS_ENTITY_OWNER', 'IS_ENTITY_CONTRIBUTOR']),
    );

    // Non-resource BasicPermission with conditional_owner safely defaults to DENY
    const nonResPolicy = new IdpDefaultDenyPermissionPolicy({
      adminGroups: [],
      leadGroups: [],
      snapshotProvider: async () => ({
        roles: [
          {
            roleSlug: 'developer',
            title: 'Dev',
            isSystem: true,
            updatedAt: '2026-12-22T00:00:00Z',
          },
        ],
        subjects: [],
        policies: [
          {
            roleSlug: 'developer',
            permissionName: 'ops.redis.read',
            effect: 'conditional_owner',
            updatedAt: '2026-12-22T00:00:00Z',
          },
        ],
      }),
    });
    expect(
      (
        await nonResPolicy.handle(
          makeBasicQuery('ops.redis.read'),
          makeUser('user:default/dev1', ['user:default/dev1']),
        )
      ).result,
    ).toBe(AuthorizeResult.DENY);

    // Platform admin gets global ALLOW on catalog.entity.delete and RBAC write
    const admin = makeUser('user:default/admin1', [
      'user:default/admin1',
      'group:default/idp-admins',
    ]);
    expect(
      (
        await policy.handle(
          makeCatalogResourceQuery('catalog.entity.delete'),
          admin,
        )
      ).result,
    ).toBe(AuthorizeResult.ALLOW);
    expect(
      (
        await policy.handle(
          makeBasicQuery('org.governance.rbac.write'),
          admin,
        )
      ).result,
    ).toBe(AuthorizeResult.ALLOW);
  });

  it('reflects live DB policy updates immediately after invalidateCache()', async () => {
    let allowRbacReadForDevs = false;
    const policy = new IdpDefaultDenyPermissionPolicy({
      adminGroups: ['group:default/idp-admins'],
      leadGroups: [],
      cacheTtlMs: 60_000,
      snapshotProvider: async () => ({
        roles: [
          {
            roleSlug: 'developer',
            title: 'Developer',
            isSystem: true,
            updatedAt: '2026-12-22T00:00:00Z',
          },
        ],
        subjects: [],
        policies: allowRbacReadForDevs
          ? [
              {
                roleSlug: 'developer',
                permissionName: 'org.governance.rbac.read',
                effect: 'allow',
                updatedAt: '2026-12-22T00:00:00Z',
              },
            ]
          : [],
      }),
    });

    const dev = makeUser('user:default/dev1', ['user:default/dev1']);
    expect(
      (await policy.handle(makeBasicQuery('org.governance.rbac.read'), dev))
        .result,
    ).toBe(AuthorizeResult.DENY);

    allowRbacReadForDevs = true;
    policy.invalidateCache();
    expect(
      (await policy.handle(makeBasicQuery('org.governance.rbac.read'), dev))
        .result,
    ).toBe(AuthorizeResult.ALLOW);
  });
});
