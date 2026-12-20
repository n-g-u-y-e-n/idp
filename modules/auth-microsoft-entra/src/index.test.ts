import { createMicrosoftEntraSignInResolver } from './index';

describe('createMicrosoftEntraSignInResolver', () => {
  const makeContext = (catalogUserExists: boolean) => ({
    signInWithCatalogUser: jest.fn(async ({ entityRef }) => {
      if (!catalogUserExists) {
        throw new Error('User not found in catalog');
      }
      return { token: `catalog-token:${entityRef.name}` };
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

    expect(res).toEqual({ token: 'catalog-token:nguyen.vana' });
    expect(ctx.signInWithCatalogUser).toHaveBeenCalledWith({
      entityRef: { kind: 'User', namespace: 'default', name: 'nguyen.vana' },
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
});
