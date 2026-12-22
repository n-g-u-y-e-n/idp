import {
  createMicrosoftEntraSignInResolver,
  lookupPortalRoleInDb,
} from './index';

describe('createMicrosoftEntraSignInResolver', () => {
  const makeContext = (catalogUserExists: boolean) => ({
    signInWithCatalogUser: jest.fn(async (query: any) => {
      if (!catalogUserExists) {
        throw new Error('User not found in catalog');
      }
      return { token: `catalog-token:${query.entityRef?.name ?? 'other'}` };
    }),
    issueToken: jest.fn(async ({ claims }) => ({
      token: `bootstrap-token:${claims.sub}:${claims.ent.join(',')}`,
    })),
  });

  it('rejects emails outside allowed domains', async () => {
    const resolver = createMicrosoftEntraSignInResolver({
      allowedDomains: ['example.com'],
      allowBootstrapWithoutCatalogUser: false,
      defaultBootstrapGroups: [],
    });
    const ctx = makeContext(true);

    await expect(
      resolver(
        { profile: { email: 'attacker@gmail.com' }, result: {} as never },
        ctx as never,
      ),
    ).rejects.toThrow(/not in allowed domains/);
  });

  it('resolves existing catalog user with ownership claims', async () => {
    const resolver = createMicrosoftEntraSignInResolver({
      allowedDomains: ['example.com'],
      allowBootstrapWithoutCatalogUser: false,
      defaultBootstrapGroups: [],
    });
    const ctx = makeContext(true);

    const res = await resolver(
      { profile: { email: 'Nguyen.VanA@example.com' }, result: {} as never },
      ctx as never,
    );

    expect(res).toEqual({ token: 'catalog-token:other' });
    expect(ctx.signInWithCatalogUser).toHaveBeenCalledWith({
      filter: { kind: 'User', 'spec.profile.email': 'nguyen.vana@example.com' },
    });
  });

  it('denies sign-in when catalog user is missing and bootstrap is disabled', async () => {
    const resolver = createMicrosoftEntraSignInResolver({
      allowedDomains: ['example.com'],
      allowBootstrapWithoutCatalogUser: false,
      defaultBootstrapGroups: [],
    });
    const ctx = makeContext(false);

    await expect(
      resolver(
        { profile: { email: 'newuser@example.com' }, result: {} as never },
        ctx as never,
      ),
    ).rejects.toThrow(/was not found in the software catalog/);
  });

  it('issues bootstrap token when explicitly enabled', async () => {
    const resolver = createMicrosoftEntraSignInResolver({
      allowedDomains: ['example.com'],
      allowBootstrapWithoutCatalogUser: true,
      defaultBootstrapGroups: ['group:default/idp-developers'],
    });
    const ctx = makeContext(false);

    const res = await resolver(
      { profile: { email: 'newuser@example.com' }, result: {} as never },
      ctx as never,
    );

    expect(res).toEqual({
      token:
        'bootstrap-token:user:default/newuser:user:default/newuser,group:default/idp-developers',
    });
  });

  it('falls back to microsoft user-id annotation, then entityRef', async () => {
    const resolver = createMicrosoftEntraSignInResolver({
      allowedDomains: [],
      allowBootstrapWithoutCatalogUser: false,
      defaultBootstrapGroups: [],
    });
    const ctx = {
      signInWithCatalogUser: jest.fn(async (q: any) => {
        if (q.annotations) return { token: 'by-id' };
        throw new Error('nope');
      }),
      issueToken: jest.fn(),
    };
    const res = await resolver(
      {
        profile: { email: 'a@example.com' },
        result: { fullProfile: { id: 'oid-1' } } as never,
      },
      ctx as never,
    );
    expect(res).toEqual({ token: 'by-id' });
    expect(ctx.signInWithCatalogUser).toHaveBeenLastCalledWith({
      annotations: { 'microsoft.com/user-id': 'oid-1' },
    });
  });

  it('uses fullProfile email when profile email is missing', async () => {
    const resolver = createMicrosoftEntraSignInResolver({
      allowedDomains: ['example.com'],
      allowBootstrapWithoutCatalogUser: false,
      defaultBootstrapGroups: [],
    });
    const ctx = makeContext(true);
    await resolver(
      {
        profile: {},
        result: { fullProfile: { emails: [{ value: 'B@EXAMPLE.com' }] } } as never,
      },
      ctx as never,
    );
    expect(ctx.signInWithCatalogUser).toHaveBeenCalledWith({
      filter: { kind: 'User', 'spec.profile.email': 'b@example.com' },
    });
  });

  it('inherits portal_user_roles role on bootstrap', async () => {
    const lookupPortalRole = jest.fn(async () => 'lead');
    const resolver = createMicrosoftEntraSignInResolver({
      allowedDomains: ['example.com'],
      allowBootstrapWithoutCatalogUser: true,
      defaultBootstrapGroups: ['group:default/idp-developers'],
      lookupPortalRole,
    });
    const ctx = makeContext(false);
    const res = await resolver(
      { profile: { email: 'jdoe@example.com' }, result: {} as never },
      ctx as never,
    );
    expect(lookupPortalRole).toHaveBeenCalledWith(['jdoe@example.com', 'jdoe']);
    expect(res.token).toContain('group:default/tech-leads');
    expect(res.token).not.toContain('idp-admins');
  });

  it('uses default groups when portal role lookup fails', async () => {
    const resolver = createMicrosoftEntraSignInResolver({
      allowedDomains: ['example.com'],
      allowBootstrapWithoutCatalogUser: true,
      defaultBootstrapGroups: ['group:default/idp-developers'],
      lookupPortalRole: async () => {
        throw new Error('db down');
      },
    });
    const res = await resolver(
      { profile: { email: 'x@example.com' }, result: {} as never },
      makeContext(false) as never,
    );
    expect(res.token).toBe(
      'bootstrap-token:user:default/x:user:default/x,group:default/idp-developers',
    );
  });

  it('provisions and issues transitive claims via jitSignIn when available', async () => {
    const jitSignIn = jest.fn(async () => ({
      userSlug: 'alice',
      userEntityRef: 'user:default/alice',
      email: 'alice@example.com',
      displayName: 'Alice',
      enabled: true,
      ownershipEntityRefs: [
        'user:default/alice',
        'group:default/payments-squad',
        'group:default/it-division',
      ],
      roles: ['squad-lead'],
      created: true,
    }));
    const resolver = createMicrosoftEntraSignInResolver({
      allowedDomains: ['example.com'],
      allowBootstrapWithoutCatalogUser: false,
      defaultBootstrapGroups: [],
      jitSignIn,
    });
    const ctx = makeContext(false);
    const res = await resolver(
      {
        profile: { email: 'Alice@example.com', displayName: 'Alice' },
        result: { fullProfile: { id: 'oid-alice' } } as never,
      },
      ctx as never,
    );
    expect(jitSignIn).toHaveBeenCalledWith({
      email: 'alice@example.com',
      displayName: 'Alice',
      entraOid: 'oid-alice',
      requestedSlug: 'alice',
    });
    expect(res.token).toBe(
      'bootstrap-token:user:default/alice:user:default/alice,group:default/payments-squad,group:default/it-division',
    );
  });

  it('denies sign-in when jitSignIn reports disabled user account', async () => {
    const resolver = createMicrosoftEntraSignInResolver({
      allowedDomains: ['example.com'],
      allowBootstrapWithoutCatalogUser: true,
      defaultBootstrapGroups: [],
      jitSignIn: async () => ({
        userSlug: 'suspended',
        userEntityRef: 'user:default/suspended',
        email: 'suspended@example.com',
        displayName: 'Suspended User',
        enabled: false,
        ownershipEntityRefs: ['user:default/suspended'],
        roles: [],
        created: false,
      }),
    });
    await expect(
      resolver(
        { profile: { email: 'suspended@example.com' }, result: {} as never },
        makeContext(false) as never,
      ),
    ).rejects.toThrow(/is disabled/);
  });
});

describe('lookupPortalRoleInDb', () => {
  function fakeDb(rows: Array<{ role_name: string }>, error?: unknown) {
    const chain: any = {
      withSchema: () => chain,
      from: () => chain,
      leftJoin: () => chain,
      whereRaw: () => chain,
      where: (fn: (qb: any) => void) => {
        const qb: any = {
          whereNull: () => qb,
          orWhere: () => qb,
        };
        fn(qb);
        return chain;
      },
      select: async () => {
        if (error) throw error;
        return rows;
      },
    };
    return chain;
  }

  it('returns undefined when usernames list is empty', async () => {
    expect(await lookupPortalRoleInDb(fakeDb([]), [])).toBeUndefined();
  });

  it('prioritizes admin over lead over developer', async () => {
    expect(
      await lookupPortalRoleInDb(
        fakeDb([{ role_name: 'developer' }, { role_name: 'lead' }, { role_name: 'admin' }]),
        ['alice'],
      ),
    ).toBe('admin');
    expect(
      await lookupPortalRoleInDb(
        fakeDb([{ role_name: 'developer' }, { role_name: 'lead' }]),
        ['alice'],
      ),
    ).toBe('lead');
  });

  it('returns undefined when table is missing (42P01) and rethrows other errors', async () => {
    expect(
      await lookupPortalRoleInDb(fakeDb([], { code: '42P01' }), ['alice']),
    ).toBeUndefined();
    await expect(
      lookupPortalRoleInDb(fakeDb([], new Error('conn refused')), ['alice']),
    ).rejects.toThrow('conn refused');
  });
});
