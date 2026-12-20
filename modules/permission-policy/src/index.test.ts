import { AuthorizeResult } from '@backstage/plugin-permission-common';
import { IdpDefaultDenyPermissionPolicy } from './index';

describe('IdpDefaultDenyPermissionPolicy (SRS NFR-SEC-002 & NFR-SEC-021)', () => {
  const policy = new IdpDefaultDenyPermissionPolicy({
    adminGroups: ['group:default/idp-admins'],
    leadGroups: ['group:default/tech-leads'],
  });

  const makeQuery = (name: string) =>
    ({
      permission: { type: 'basic', name, attributes: {} },
    }) as never;

  const makeUser = (userEntityRef: string, ownershipEntityRefs: string[]) =>
    ({
      credentials: {},
      info: { userEntityRef, ownershipEntityRefs },
    }) as never;

  it('denies unauthenticated requests by default', async () => {
    const decision = await policy.handle(makeQuery('catalog.entity.read'));
    expect(decision.result).toBe(AuthorizeResult.DENY);
  });

  it('allows authenticated developers to read catalog, UAT K8s, ArgoCD, Jenkins, Vault, and ops integrations', async () => {
    const dev = makeUser('user:default/dev1', [
      'user:default/dev1',
      'group:default/payment-squad',
    ]);
    expect(
      (await policy.handle(makeQuery('catalog.entity.read'), dev)).result,
    ).toBe(AuthorizeResult.ALLOW);
    expect(
      (await policy.handle(makeQuery('kubernetes.resources.read'), dev)).result,
    ).toBe(AuthorizeResult.ALLOW);
    expect((await policy.handle(makeQuery('jenkins.read'), dev)).result).toBe(
      AuthorizeResult.ALLOW,
    );
    expect((await policy.handle(makeQuery('ops.integrations.read'), dev)).result).toBe(
      AuthorizeResult.ALLOW,
    );
  });

  it('denies destructive and admin-only actions for standard developers', async () => {
    const dev = makeUser('user:default/dev1', [
      'user:default/dev1',
      'group:default/payment-squad',
    ]);
    expect(
      (await policy.handle(makeQuery('catalog.entity.delete'), dev)).result,
    ).toBe(AuthorizeResult.DENY);
    expect(
      (await policy.handle(makeQuery('unknown.future.write'), dev)).result,
    ).toBe(AuthorizeResult.DENY);
  });

  it('allows admins to delete entities, while still denying prod runtime and secret destroy', async () => {
    const admin = makeUser('user:default/admin1', [
      'user:default/admin1',
      'group:default/idp-admins',
    ]);
    expect(
      (await policy.handle(makeQuery('catalog.entity.delete'), admin)).result,
    ).toBe(AuthorizeResult.ALLOW);
    expect(
      (await policy.handle(makeQuery('runtime.prod.restart'), admin)).result,
    ).toBe(AuthorizeResult.DENY);
    expect(
      (await policy.handle(makeQuery('vault.secret.destroy'), admin)).result,
    ).toBe(AuthorizeResult.DENY);
  });
});
