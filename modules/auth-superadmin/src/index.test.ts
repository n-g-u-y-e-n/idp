import crypto from 'node:crypto';
import { promisify } from 'node:util';
import {
  LoginThrottle,
  SuperadminAuthProvider,
  findPortalUser,
  groupsForRole,
  isStaticLoginAllowed,
  resolveCookiePath,
  resolvePortalRole,
  toEntityName,
  verifyPortalPassword,
} from './index';

const scrypt = promisify(crypto.scrypt);

async function hash(password: string, salt = 'abcd1234') {
  const d = (await scrypt(password, salt, 64)) as Buffer;
  return `scrypt:v1:${salt}:${d.toString('hex')}`;
}

describe('verifyPortalPassword', () => {
  it('verifies scrypt hashes', async () => {
    const stored = await hash('s3cret');
    expect(await verifyPortalPassword('s3cret', stored)).toBe(true);
    expect(await verifyPortalPassword('wrong', stored)).toBe(false);
  });
  it('verifies legacy plaintext', async () => {
    expect(await verifyPortalPassword('pw', 'pw')).toBe(true);
    expect(await verifyPortalPassword('pw2', 'pw')).toBe(false);
  });
  it('rejects empty/null stored and malformed hashes', async () => {
    expect(await verifyPortalPassword('x', null)).toBe(false);
    expect(await verifyPortalPassword('x', '')).toBe(false);
    expect(await verifyPortalPassword('x', 'scrypt:v1:')).toBe(false);
  });
});

describe('role and name mapping', () => {
  it('maps roles to groups', () => {
    expect(resolvePortalRole('admin', 'user')).toBe('admin');
    expect(resolvePortalRole('bob', 'Lead')).toBe('lead');
    expect(resolvePortalRole('bob', null)).toBe('developer');
    expect(groupsForRole('developer')).toEqual(['group:default/idp-developers']);
    expect(groupsForRole('admin')).toContain('group:default/idp-admins');
    expect(groupsForRole('lead')).not.toContain('group:default/idp-admins');
  });
  it('normalizes entity names', () => {
    expect(toEntityName('Alice@example.com')).toBe('alice');
    expect(toEntityName('jdoe')).toBe('jdoe');
    expect(toEntityName('--foo+bar--@example.com')).toBe('foo-bar');
  });
  it('guards static break-glass password in production', () => {
    expect(isStaticLoginAllowed('idp-admin', true)).toBe(false);
    expect(isStaticLoginAllowed('', true)).toBe(false);
    expect(isStaticLoginAllowed('strong-secret', true)).toBe(true);
    expect(isStaticLoginAllowed('idp-admin', false)).toBe(true);
  });
  it('resolves cookie path', () => {
    expect(resolveCookiePath('http://localhost:7007')).toBe('/api/auth/superadmin');
    expect(resolveCookiePath('https://h/backstage/')).toBe(
      '/backstage/api/auth/superadmin',
    );
  });
});

function fakeDb(row: any, error?: any) {
  const chain: any = {
    withSchema: () => chain,
    from: () => chain,
    leftJoin: () => chain,
    whereRaw: () => chain,
    andWhere: () => chain,
    select: () => chain,
    first: async () => {
      if (error) throw error;
      return row;
    },
  };
  return chain;
}

describe('findPortalUser', () => {
  it('returns mapped user', async () => {
    const u = await findPortalUser(
      fakeDb({ username: 'bob', password: 'x', role: 'user', role_name: 'lead' }),
      'BOB',
    );
    expect(u).toMatchObject({ username: 'bob', role: 'lead' });
  });
  it('returns undefined for missing user or missing table', async () => {
    expect(await findPortalUser(fakeDb(undefined), 'x')).toBeUndefined();
    expect(
      await findPortalUser(fakeDb(null, { code: '42P01' }), 'x'),
    ).toBeUndefined();
  });
  it('rethrows other errors', async () => {
    await expect(
      findPortalUser(fakeDb(null, new Error('boom')), 'x'),
    ).rejects.toThrow('boom');
  });
});

describe('LoginThrottle', () => {
  it('locks after 5 failures', () => {
    const t = new LoginThrottle();
    for (let i = 0; i < 5; i++) t.fail('k');
    const r = t.check('k');
    expect(r.allowed).toBe(false);
    expect(r.retryAfterSeconds).toBeGreaterThan(0);
    t.clear('k');
    expect(t.check('k').allowed).toBe(true);
  });
});

describe('SuperadminAuthProvider', () => {
  const logger = { info: jest.fn(), warn: jest.fn() };
  const resolverContext = {
    issueToken: jest.fn(async ({ claims }: any) => ({
      token: `t:${claims.sub}:${claims.ent.join(',')}`,
    })),
  };
  const baseOpts = {
    username: 'superadmin',
    password: 'break-glass',
    displayName: 'SA',
    email: 'sa@x',
    groups: ['group:default/idp-admins'],
    sessionSecret: 'secret',
    enablePortalUsersDb: true,
    allowStaticLogin: true,
    cookiePath: '/backstage/api/auth/superadmin',
    production: true,
  };
  const mkRes = () => {
    const res: any = { headers: {} };
    res.status = jest.fn(() => res);
    res.json = jest.fn(() => res);
    res.cookie = jest.fn();
    res.clearCookie = jest.fn();
    res.setHeader = jest.fn();
    return res;
  };
  const mkProvider = (row: any, opts = {}) =>
    new SuperadminAuthProvider(
      { ...baseOpts, ...opts },
      resolverContext as any,
      true,
      async () => fakeDb(row) as any,
      logger,
    );
  const login = (username: string, password: string) =>
    ({ body: { username, password }, ip: '203.0.113.10', headers: {} }) as any;

  it('logs in a portal user, sets subpath cookie, maps groups', async () => {
    const row = {
      username: 'bob',
      password: await hash('pw'),
      role: 'developer',
      role_name: 'lead',
    };
    const p = mkProvider(row);
    const res = mkRes();
    await p.frameHandler(login('bob', 'pw'), res);
    expect(res.cookie).toHaveBeenCalledWith(
      'idp_superadmin_session',
      expect.any(String),
      expect.objectContaining({ path: '/backstage/api/auth/superadmin' }),
    );
    const body = res.json.mock.calls[0][0];
    expect(body.backstageIdentity.identity.ownershipEntityRefs).toEqual([
      'user:default/bob',
      'group:default/tech-leads',
      'group:default/squad-leads',
      'group:default/idp-developers',
    ]);
  });

  it('rejects bad password with a generic error', async () => {
    const p = mkProvider({ username: 'bob', password: 'pw', role: 'x' });
    await expect(p.frameHandler(login('bob', 'nope'), mkRes())).rejects.toThrow(
      'Invalid username or password',
    );
  });

  it('rejects unknown/disabled users', async () => {
    const p = mkProvider(undefined);
    await expect(p.frameHandler(login('bob', 'pw'), mkRes())).rejects.toThrow(
      'Invalid username or password',
    );
  });

  it('locks out after 5 failures with 429 and Retry-After', async () => {
    const p = mkProvider(undefined);
    for (let i = 0; i < 5; i++) {
      await p.frameHandler(login('bob', 'x'), mkRes()).catch(() => undefined);
    }
    const res = mkRes();
    await p.frameHandler(login('bob', 'x'), res);
    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', expect.any(String));
  });

  it('allows break-glass login, and rejects it when disabled', async () => {
    const ok = mkProvider(undefined);
    const res = mkRes();
    await ok.frameHandler(login('superadmin', 'break-glass'), res);
    expect(res.status).toHaveBeenCalledWith(200);

    const off = mkProvider(undefined, { allowStaticLogin: false });
    await expect(
      off.frameHandler(login('superadmin', 'break-glass'), mkRes()),
    ).rejects.toThrow('Invalid username or password');
  });

  it('refresh re-validates the portal user', async () => {
    const row = { username: 'bob', password: await hash('pw'), role: 'developer' };
    const p = mkProvider(row);
    const res = mkRes();
    await p.frameHandler(login('bob', 'pw'), res);
    const cookie = res.cookie.mock.calls[0][1];
    const req = { headers: { cookie: `idp_superadmin_session=${cookie}` } } as any;

    const ok = mkRes();
    await p.refresh(req, ok);
    expect(ok.status).toHaveBeenCalledWith(200);

    const disabled = mkProvider(undefined);
    const bad = mkRes();
    await disabled.refresh(req, bad);
    expect(bad.status).toHaveBeenCalledWith(401);
    expect(bad.clearCookie).toHaveBeenCalledWith(
      'idp_superadmin_session',
      expect.objectContaining({ path: '/backstage/api/auth/superadmin' }),
    );
  });

  it('ignores unrelated malformed cookies on refresh without throwing', async () => {
    const p = mkProvider(undefined);
    const res = mkRes();
    await p.refresh(
      { headers: { cookie: 'other=%E0%A4%A; foo=bar' } } as any,
      res,
    );
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it('authenticates and refreshes via governanceAuth before legacy public.portal_users fallback', async () => {
    const govClient = {
      verifyCredentials: jest.fn(async (u: string, p: string) =>
        u === 'alice' && p === 'gov-pw'
          ? {
              userSlug: 'alice',
              userEntityRef: 'user:default/alice',
              email: 'alice@example.com',
              displayName: 'Alice',
              ownershipEntityRefs: [
                'user:default/alice',
                'group:default/accounts-squad',
                'group:default/it-division',
              ],
            }
          : undefined,
      ),
      findUser: jest.fn(async (u: string) =>
        u === 'alice'
          ? {
              userSlug: 'alice',
              userEntityRef: 'user:default/alice',
              email: 'alice@example.com',
              displayName: 'Alice',
              ownershipEntityRefs: [
                'user:default/alice',
                'group:default/accounts-squad',
                'group:default/it-division',
              ],
            }
          : undefined,
      ),
    };
    const provider = new SuperadminAuthProvider(
      baseOpts,
      resolverContext as any,
      true,
      async () => fakeDb(undefined) as any,
      logger,
      govClient,
    );
    const res = mkRes();
    await provider.frameHandler(login('alice', 'gov-pw'), res);
    expect(res.status).toHaveBeenCalledWith(200);
    const body = res.json.mock.calls[res.json.mock.calls.length - 1][0];
    expect(body.backstageIdentity.identity.ownershipEntityRefs).toContain(
      'group:default/accounts-squad',
    );

    const cookie = res.cookie.mock.calls[res.cookie.mock.calls.length - 1][1];
    const refreshRes = mkRes();
    await provider.refresh(
      { headers: { cookie: `idp_superadmin_session=${cookie}` } } as any,
      refreshRes,
    );
    expect(refreshRes.status).toHaveBeenCalledWith(200);
    expect(govClient.findUser).toHaveBeenCalledWith('alice');
  });
});
