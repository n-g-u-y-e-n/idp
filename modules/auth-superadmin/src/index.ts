import crypto from 'node:crypto';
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

interface SuperadminConfig {
  username: string;
  password: string;
  displayName: string;
  email: string;
  groups: string[];
  sessionSecret: string;
}

interface SessionPayload {
  sub: string;
  username: string;
  exp: number;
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
      result[key] = decodeURIComponent(val);
    }
  }
  return result;
}

class SuperadminAuthProvider implements AuthProviderRouteHandlers {
  constructor(
    private readonly options: SuperadminConfig,
    private readonly resolverContext: AuthResolverContext,
    private readonly isSecureCookie: boolean,
  ) {}

  private async issueSuperadminIdentity() {
    const userEntityRef = stringifyEntityRef({
      kind: 'User',
      namespace: DEFAULT_NAMESPACE,
      name: 'superadmin',
    });

    const ownershipEntityRefs = Array.from(
      new Set([userEntityRef, ...this.options.groups]),
    );

    const { token } = await this.resolverContext.issueToken({
      claims: {
        sub: userEntityRef,
        ent: ownershipEntityRefs,
      },
    });

    return {
      profile: {
        email: this.options.email,
        displayName: this.options.displayName,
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

  async start(_req: Request, res: Response): Promise<void> {
    res.status(200).json({
      provider: 'superadmin',
      mode: 'credentials',
      message: 'POST credentials to /api/auth/superadmin/handler/frame',
    });
  }

  async frameHandler(req: Request, res: Response): Promise<void> {
    const body = (req.body ?? {}) as {
      username?: unknown;
      password?: unknown;
    };
    const username =
      typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!username || !password) {
      throw new InputError('Username and password are required');
    }

    const usernameMatch = safeEqual(username, this.options.username);
    const passwordMatch = safeEqual(password, this.options.password);

    if (!usernameMatch || !passwordMatch) {
      throw new AuthenticationError('Invalid superadmin username or password');
    }

    const result = await this.issueSuperadminIdentity();

    const sessionToken = signSession(
      {
        sub: result.backstageIdentity.identity.userEntityRef,
        username: this.options.username,
        exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
      },
      this.options.sessionSecret,
    );

    res.cookie(SESSION_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.isSecureCookie,
      path: '/api/auth/superadmin',
      maxAge: SESSION_TTL_SECONDS * 1000,
    });

    res.status(200).json(result);
  }

  async refresh(req: Request, res: Response): Promise<void> {
    const cookies = parseCookies(req);
    const session = verifySession(
      cookies[SESSION_COOKIE_NAME],
      this.options.sessionSecret,
    );

    if (!session) {
      res.status(401).json({
        error: {
          name: 'AuthenticationError',
          message: 'No active superadmin session',
        },
      });
      return;
    }

    const result = await this.issueSuperadminIdentity();
    res.status(200).json(result);
  }

  async logout(_req: Request, res: Response): Promise<void> {
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.isSecureCookie,
      path: '/api/auth/superadmin',
    });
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
      },
      async init({ providers, config, logger }) {
        const defaultGroups = [
          'group:default/idp-admins',
          'group:default/architecture',
          'group:default/tech-leads',
          'group:default/squad-leads',
          'group:default/idp-developers',
          'group:default/payment-platform',
        ];

        const fallbackSecret =
          config.getOptionalConfigArray('backend.auth.keys')?.[0]?.getOptionalString('secret') ??
          config.getOptionalString('auth.session.secret') ??
          crypto.randomBytes(32).toString('hex');

        const appBaseUrl = config.getOptionalString('app.baseUrl') ?? 'http://localhost:3000';
        const isSecureCookie = appBaseUrl.startsWith('https://');

        providers.registerProvider({
          providerId: 'superadmin',
          factory: ({ config: providerConfig, resolverContext }) => {
            const username =
              providerConfig.getOptionalString('username') ?? 'superadmin';
            const password =
              providerConfig.getOptionalString('password') ?? 'idp-admin';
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

            logger.info(
              `Registered Superadmin credential auth provider (username=${username})`,
            );

            return new SuperadminAuthProvider(
              {
                username,
                password,
                displayName,
                email,
                groups,
                sessionSecret,
              },
              resolverContext,
              isSecureCookie,
            );
          },
        });
      },
    });
  },
});

export default authModuleSuperadmin;
