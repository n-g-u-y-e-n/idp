import crypto from 'node:crypto';
import { promisify } from 'node:util';
import type { Knex } from 'knex';
import type { Request, Response } from 'express';
import {
  coreServices,
  createBackendModule,
} from '@backstage/backend-plugin-api';
import {
  DEFAULT_NAMESPACE,
  stringifyEntityRef,
} from '@backstage/catalog-model';
import { AuthenticationError, InputError } from '@backstage/errors';
import {
  AuthProviderRouteHandlers,
  AuthResolverContext,
  authProvidersExtensionPoint,
} from '@backstage/plugin-auth-node';

const SESSION_COOKIE_NAME = 'idp_superadmin_session';
const SESSION_TTL_SECONDS = 8 * 60 * 60; // 8 hours
const DEV_DEFAULT_PASSWORD = 'idp-admin';
const MAX_FAILURES = 5;
const LOCK_WINDOW_MS = 15 * 60 * 1000;

const scrypt = promisify(crypto.scrypt) as (
  password: string,
  salt: string,
  keylen: number,
) => Promise<Buffer>;

export type PortalRole = 'admin' | 'lead' | 'developer';

const ROLE_GROUPS: Record<PortalRole, string[]> = {
  admin: [
    'group:default/idp-admins',
    'group:default/architecture',
    'group:default/tech-leads',
    'group:default/squad-leads',
    'group:default/idp-developers',
  ],
  lead: [
    'group:default/tech-leads',
    'group:default/squad-leads',
    'group:default/idp-developers',
  ],
  developer: ['group:default/idp-developers'],
};

export function resolvePortalRole(
  username: string,
  role: string | null | undefined,
): PortalRole {
  if (username.trim().toLowerCase() === 'admin') return 'admin';
  const r = (role ?? '').trim().toLowerCase();
  if (r === 'admin' || r === 'lead') return r;
  return 'developer';
}

export function groupsForRole(role: PortalRole): string[] {
  return ROLE_GROUPS[role];
}

/** `alice@example.com` -> `alice`; matches developer-portal username normalization. */
export function toEntityName(username: string): string {
  const local = username.trim().toLowerCase().split('@')[0];
  return (
    local.replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'unknown'
  );
}

export function isStaticLoginAllowed(
  password: string,
  production: boolean,
): boolean {
  return Boolean(password) && !(production && password === DEV_DEFAULT_PASSWORD);
}

/** Matches developer-portal verifyPortalPassword byte-for-byte. */
export async function verifyPortalPassword(
  password: string,
  stored: string | null | undefined,
): Promise<boolean> {
  if (!stored) return false;
  if (!stored.startsWith('scrypt:v1:')) return safeEqual(password, stored);
  const [, , salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  const actual = await scrypt(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export interface PortalUserRecord {
  username: string;
  password: string | null;
  role: PortalRole;
}

/**
 * Reads public.portal_users (+ public.portal_user_roles). Returns undefined if
 * the user is missing/disabled or the table does not exist (42P01).
 */
export async function findPortalUser(
  db: Knex,
  username: string,
): Promise<PortalUserRecord | undefined> {
  try {
    const row = await db
      .withSchema('public')
      .from('portal_users as u')
      .leftJoin('portal_user_roles as r', 'r.username', 'u.username')
      .whereRaw('LOWER(TRIM(u.username)) = LOWER(?)', [username.trim()])
      .andWhere('u.enabled', true)
      .select('u.username as username', 'u.password as password', 'u.role as role', 'r.role_name as role_name')
      .first();
    if (!row) return undefined;
    return {
      username: row.username,
      password: row.password ?? null,
      role: resolvePortalRole(row.username, row.role_name || row.role),
    };
  } catch (error) {
    if ((error as { code?: string })?.code === '42P01') return undefined;
    throw error;
  }
}

type Attempt = { failures: number; firstFailureAt: number; lockedUntil: number };

export class LoginThrottle {
  private readonly attempts = new Map<string, Attempt>();

  check(key: string): { allowed: boolean; retryAfterSeconds: number } {
    const v = this.attempts.get(key);
    if (!v) return { allowed: true, retryAfterSeconds: 0 };
    const now = Date.now();
    if (v.lockedUntil > now) {
      return { allowed: false, retryAfterSeconds: Math.ceil((v.lockedUntil - now) / 1000) };
    }
    if (now - v.firstFailureAt > LOCK_WINDOW_MS) this.attempts.delete(key);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  fail(key: string): void {
    const now = Date.now();
    if (this.attempts.size > 1000) {
      for (const [k, entry] of this.attempts) {
        if (entry.lockedUntil <= now && now - entry.firstFailureAt > LOCK_WINDOW_MS) {
          this.attempts.delete(k);
        }
      }
    }
    const cur = this.attempts.get(key);
    const v: Attempt =
      !cur || now - cur.firstFailureAt > LOCK_WINDOW_MS
        ? { failures: 1, firstFailureAt: now, lockedUntil: 0 }
        : { ...cur, failures: cur.failures + 1 };
    if (v.failures >= MAX_FAILURES) v.lockedUntil = now + LOCK_WINDOW_MS;
    this.attempts.set(key, v);
  }

  clear(key: string): void {
    this.attempts.delete(key);
  }
}

export function resolveCookiePath(backendBaseUrl: string | undefined): string {
  let prefix = '';
  if (backendBaseUrl) {
    try {
      prefix = new URL(backendBaseUrl).pathname.replace(/\/+$/, '');
    } catch {
      prefix = '';
    }
  }
  return `${prefix}/api/auth/superadmin`;
}

export interface SuperadminConfig {
  username: string;
  password: string;
  displayName: string;
  email: string;
  groups: string[];
  sessionSecret: string;
  enablePortalUsersDb: boolean;
  allowStaticLogin: boolean;
  cookiePath: string;
  production: boolean;
}

interface SessionPayload {
  sub: string;
  username: string;
  source: 'portal_users' | 'superadmin';
  exp: number;
}

export interface LoggerLike {
  info(message: string, meta?: object): void;
  warn(message: string, meta?: object): void;
}

function sha256(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function safeEqual(a: string, b: string): boolean {
  return crypto.timingSafeEqual(sha256(a), sha256(b));
}

function signSession(payload: SessionPayload, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url',
  );
  const sig = crypto
    .createHmac('sha256', secret)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySession(
  token: string | undefined,
  secret: string,
): SessionPayload | null {
  if (!token) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(encoded)
    .digest('base64url');
  if (!safeEqual(sig, expectedSig)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as SessionPayload;
    if (
      typeof parsed.sub !== 'string' ||
      typeof parsed.username !== 'string' ||
      (parsed.source !== 'superadmin' && parsed.source !== 'portal_users') ||
      typeof parsed.exp !== 'number' ||
      Date.now() / 1000 > parsed.exp
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(req: Request): Record<string, string> {
  if (req.cookies && typeof req.cookies === 'object') {
    return req.cookies as Record<string, string>;
  }
  const header = req.headers.cookie;
  if (!header) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

export interface GovernanceCredentialUser {
  userSlug: string;
  userEntityRef: string;
  email?: string;
  displayName: string;
  ownershipEntityRefs: string[];
}

export interface GovernanceAuthClient {
  verifyCredentials(
    username: string,
    password: string,
  ): Promise<GovernanceCredentialUser | undefined>;
  findUser(username: string): Promise<GovernanceCredentialUser | undefined>;
}

export class SuperadminAuthProvider implements AuthProviderRouteHandlers {
  private readonly throttle = new LoginThrottle();

  constructor(
    private readonly options: SuperadminConfig,
    private readonly resolverContext: AuthResolverContext,
    private readonly isSecureCookie: boolean,
    private readonly getDb: () => Promise<Knex>,
    private readonly logger: LoggerLike,
    private readonly governanceAuth?: GovernanceAuthClient,
  ) {}

  private async issueIdentity(input: {
    entityName: string;
    groups: string[];
    email?: string;
    displayName: string;
  }) {
    const userEntityRef = stringifyEntityRef({
      kind: 'User',
      namespace: DEFAULT_NAMESPACE,
      name: input.entityName,
    });
    const ownershipEntityRefs = Array.from(
      new Set([userEntityRef, ...input.groups]),
    );
    const { token } = await this.resolverContext.issueToken({
      claims: { sub: userEntityRef, ent: ownershipEntityRefs },
    });
    return {
      profile: {
        ...(input.email ? { email: input.email } : {}),
        displayName: input.displayName,
      },
      backstageIdentity: {
        token,
        expiresInSeconds: 3600,
        identity: {
          type: 'user' as const,
          userEntityRef,
          ownershipEntityRefs,
        },
      },
    };
  }

  private issueStatic() {
    return this.issueIdentity({
      entityName: 'superadmin',
      groups: this.options.groups,
      email: this.options.email,
      displayName: this.options.displayName,
    });
  }

  private issuePortalUser(user: PortalUserRecord) {
    const name = toEntityName(user.username);
    return this.issueIdentity({
      entityName: name,
      groups: groupsForRole(user.role),
      email: user.username.includes('@') ? user.username : undefined,
      displayName: user.username,
    });
  }

  private async issueGovernanceUser(user: GovernanceCredentialUser) {
    const ownershipEntityRefs = Array.from(
      new Set([user.userEntityRef, ...user.ownershipEntityRefs]),
    );
    const { token } = await this.resolverContext.issueToken({
      claims: { sub: user.userEntityRef, ent: ownershipEntityRefs },
    });
    return {
      profile: {
        ...(user.email ? { email: user.email } : {}),
        displayName: user.displayName,
      },
      backstageIdentity: {
        token,
        expiresInSeconds: 3600,
        identity: {
          type: 'user' as const,
          userEntityRef: user.userEntityRef,
          ownershipEntityRefs,
        },
      },
    };
  }

  private cookieOptions() {
    return {
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: this.isSecureCookie,
      path: this.options.cookiePath,
    };
  }

  private staticMatches(username: string, password: string): boolean {
    if (!this.options.allowStaticLogin) return false;
    const u = safeEqual(username, this.options.username);
    const p = safeEqual(password, this.options.password);
    return u && p;
  }

  async start(_req: Request, res: Response): Promise<void> {
    res.status(200).json({
      provider: 'superadmin',
      mode: 'credentials',
      message: 'POST credentials to /api/auth/superadmin/handler/frame',
    });
  }

  async frameHandler(req: Request, res: Response): Promise<void> {
    const body = (req.body ?? {}) as { username?: unknown; password?: unknown };
    const username =
      typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!username || !password) {
      throw new InputError('Username and password are required');
    }

    const key = `${req.ip ?? req.socket?.remoteAddress ?? 'unknown'}:${username.toLowerCase()}`;
    const gate = this.throttle.check(key);
    if (!gate.allowed) {
      this.logger.warn('auth.login.locked', { username });
      res.setHeader('Retry-After', String(gate.retryAfterSeconds));
      res.status(429).json({
        error: {
          name: 'TooManyRequestsError',
          message: 'Too many failed attempts. Try again later.',
        },
      });
      return;
    }

    let source: SessionPayload['source'] | undefined;
    let result: Awaited<ReturnType<SuperadminAuthProvider['issueStatic']>> | undefined;
    let sessionUsername = username;

    if (this.staticMatches(username, password)) {
      source = 'superadmin';
      sessionUsername = this.options.username;
      result = await this.issueStatic();
    } else if (this.options.enablePortalUsersDb) {
      if (this.governanceAuth) {
        const govUser = await this.governanceAuth.verifyCredentials(
          username,
          password,
        );
        if (govUser) {
          source = 'portal_users';
          sessionUsername = govUser.userSlug;
          result = await this.issueGovernanceUser(govUser);
        }
      }
      if (!result) {
        const user = await findPortalUser(await this.getDb(), username);
        if (user && (await verifyPortalPassword(password, user.password))) {
          source = 'portal_users';
          sessionUsername = user.username;
          result = await this.issuePortalUser(user);
        }
      }
    }

    if (!source || !result) {
      this.throttle.fail(key);
      this.logger.warn('auth.login.failure', { username });
      throw new AuthenticationError('Invalid username or password');
    }

    this.throttle.clear(key);
    this.logger.info('auth.login.success', { username: sessionUsername, source });

    const sessionToken = signSession(
      {
        sub: result.backstageIdentity.identity.userEntityRef,
        username: sessionUsername,
        source,
        exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
      },
      this.options.sessionSecret,
    );
    res.cookie(SESSION_COOKIE_NAME, sessionToken, {
      ...this.cookieOptions(),
      maxAge: SESSION_TTL_SECONDS * 1000,
    });
    res.status(200).json(result);
  }

  async refresh(req: Request, res: Response): Promise<void> {
    const session = verifySession(
      parseCookies(req)[SESSION_COOKIE_NAME],
      this.options.sessionSecret,
    );
    const reject = () => {
      res.status(401).json({
        error: {
          name: 'AuthenticationError',
          message: 'No active session',
        },
      });
    };
    if (!session) return reject();

    if (session.source === 'superadmin') {
      if (!this.options.allowStaticLogin) return reject();
      res.status(200).json(await this.issueStatic());
      return;
    }

    if (session.source === 'portal_users' && this.options.enablePortalUsersDb) {
      if (this.governanceAuth) {
        const govUser = await this.governanceAuth.findUser(session.username);
        if (govUser) {
          res.status(200).json(await this.issueGovernanceUser(govUser));
          return;
        }
      }
      const user = await findPortalUser(await this.getDb(), session.username);
      if (!user) {
        this.logger.warn('auth.refresh.rejected', { username: session.username });
        res.clearCookie(SESSION_COOKIE_NAME, this.cookieOptions());
        return reject();
      }
      res.status(200).json(await this.issuePortalUser(user));
      return;
    }
    return reject();
  }

  async logout(req: Request, res: Response): Promise<void> {
    const session = verifySession(
      parseCookies(req)[SESSION_COOKIE_NAME],
      this.options.sessionSecret,
    );
    this.logger.info('auth.logout', { username: session?.username });
    res.clearCookie(SESSION_COOKIE_NAME, this.cookieOptions());
    res.status(200).json({ ok: true });
  }
}

export const authModuleSuperadmin = createBackendModule({
  pluginId: 'auth',
  moduleId: 'superadmin',
  register(reg) {
    reg.registerInit({
      deps: {
        providers: authProvidersExtensionPoint,
        config: coreServices.rootConfig,
        logger: coreServices.logger,
        database: coreServices.database,
        discovery: coreServices.discovery,
        auth: coreServices.auth,
      },
      async init({
        providers,
        config,
        logger,
        database,
        discovery,
        auth,
      }) {
        const defaultGroups = [
          'group:default/idp-admins',
          'group:default/architecture',
          'group:default/tech-leads',
          'group:default/squad-leads',
          'group:default/idp-developers',
          'group:default/payment-platform',
        ];

        const fallbackSecret =
          config
            .getOptionalConfigArray('backend.auth.keys')?.[0]
            ?.getOptionalString('secret') ??
          config.getOptionalString('auth.session.secret') ??
          crypto.randomBytes(32).toString('hex');

        const appBaseUrl =
          config.getOptionalString('app.baseUrl') ?? 'http://localhost:3000';
        const isSecureCookie = appBaseUrl.startsWith('https://');
        const cookiePath = resolveCookiePath(
          config.getOptionalString('backend.baseUrl'),
        );
        const production = process.env.NODE_ENV === 'production';

        let dbPromise: Promise<Knex> | undefined;
        const getDb = () => (dbPromise ??= database.getClient());

        const governanceAuth: GovernanceAuthClient = {
          async verifyCredentials(uname, pwd) {
            try {
              const baseUrl = await discovery.getBaseUrl('org-governance');
              const own = await auth.getOwnServiceCredentials();
              const { token } = await auth.getPluginRequestToken({
                onBehalfOf: own,
                targetPluginId: 'org-governance',
              });
              const res = await fetch(`${baseUrl}/internal/verify-credentials`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({ username: uname, password: pwd }),
              });
              if (!res.ok) return undefined;
              const body = (await res.json()) as {
                authenticated?: boolean;
                user?: GovernanceCredentialUser;
              };
              return body.authenticated ? body.user : undefined;
            } catch {
              return undefined;
            }
          },
          async findUser(uname) {
            try {
              const baseUrl = await discovery.getBaseUrl('org-governance');
              const own = await auth.getOwnServiceCredentials();
              const { token } = await auth.getPluginRequestToken({
                onBehalfOf: own,
                targetPluginId: 'org-governance',
              });
              const res = await fetch(
                `${baseUrl}/internal/users/${encodeURIComponent(uname)}`,
                {
                  headers: { Authorization: `Bearer ${token}` },
                },
              );
              if (!res.ok) return undefined;
              const body = (await res.json()) as {
                found?: boolean;
                user?: GovernanceCredentialUser;
              };
              return body.found ? body.user : undefined;
            } catch {
              return undefined;
            }
          },
        };

        providers.registerProvider({
          providerId: 'superadmin',
          factory: ({ config: providerConfig, resolverContext }) => {
            const username =
              providerConfig.getOptionalString('username') ?? 'superadmin';
            const password =
              providerConfig.getOptionalString('password') ??
              (production ? '' : DEV_DEFAULT_PASSWORD);
            const displayName =
              providerConfig.getOptionalString('displayName') ??
              'Platform Superadmin';
            const email =
              providerConfig.getOptionalString('email') ??
              'superadmin@example.com';
            const groups =
              providerConfig.getOptionalStringArray('groups') ?? defaultGroups;
            const sessionSecret =
              providerConfig.getOptionalString('sessionSecret') ??
              fallbackSecret;
            const enablePortalUsersDb =
              providerConfig.getOptionalBoolean('enablePortalUsersDb') ?? true;

            const allowStaticLogin = isStaticLoginAllowed(password, production);
            if (!allowStaticLogin) {
              logger.warn(
                'Static break-glass superadmin login is disabled (empty or default password)',
              );
            }

            logger.info(
              `Registered credential auth provider (breakGlassUser=${username}, portalUsersDb=${enablePortalUsersDb}, cookiePath=${cookiePath})`,
            );

            return new SuperadminAuthProvider(
              {
                username,
                password,
                displayName,
                email,
                groups,
                sessionSecret,
                enablePortalUsersDb,
                allowStaticLogin,
                cookiePath,
                production,
              },
              resolverContext,
              isSecureCookie,
              getDb,
              logger,
              governanceAuth,
            );
          },
        });
      },
    });
  },
});

export default authModuleSuperadmin;
