import type { Knex } from 'knex';
import {
  coreServices,
  createBackendModule,
} from '@backstage/backend-plugin-api';
import {
  DEFAULT_NAMESPACE,
  stringifyEntityRef,
} from '@backstage/catalog-model';
import { microsoftAuthenticator } from '@backstage/plugin-auth-backend-module-microsoft-provider';
import {
  authProvidersExtensionPoint,
  createOAuthProviderFactory,
  OAuthAuthenticatorResult,
  PassportProfile,
  SignInInfo,
  AuthResolverContext,
} from '@backstage/plugin-auth-node';
import type {
  JitSignInRequest,
  JitSignInResponse,
} from '@internal/shared-types';

export interface MicrosoftEntraResolverOptions {
  allowedDomains: string[];
  allowBootstrapWithoutCatalogUser: boolean;
  defaultBootstrapGroups: string[];
  /**
   * Just-In-Time (JIT) user provisioning & Entra OID linking against org-governance-backend.
   */
  jitSignIn?: (
    input: JitSignInRequest,
  ) => Promise<JitSignInResponse | undefined>;
  /**
   * Optional legacy fallback lookup of public.portal_user_roles.role_name.
   */
  lookupPortalRole?: (usernames: string[]) => Promise<string | undefined>;
  logger?: { info(msg: string): void; warn(msg: string): void };
}

const ROLE_GROUPS: Record<string, string[]> = {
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
};

export async function lookupPortalRoleInDb(
  db: Knex,
  usernames: string[],
): Promise<string | undefined> {
  const normalized = usernames
    .map(u => u.trim().toLowerCase())
    .filter(Boolean);
  if (normalized.length === 0) return undefined;
  try {
    const rows = await db
      .withSchema('public')
      .from('portal_user_roles as r')
      .leftJoin('portal_users as u', 'u.username', 'r.username')
      .whereRaw('LOWER(TRIM(r.username)) = ANY(?)', [normalized])
      .where(qb => qb.whereNull('u.enabled').orWhere('u.enabled', true))
      .select('r.role_name as role_name');
    const roles = rows.map(r => String(r.role_name ?? '').toLowerCase());
    return roles.includes('admin')
      ? 'admin'
      : roles.includes('lead')
        ? 'lead'
        : roles[0];
  } catch (error) {
    if ((error as { code?: string })?.code === '42P01') return undefined;
    throw error;
  }
}

export function createMicrosoftEntraSignInResolver(
  options: MicrosoftEntraResolverOptions,
) {
  const normalizedDomains = options.allowedDomains
    .map(d => d.trim().toLowerCase())
    .filter(Boolean);

  return async (
    info: SignInInfo<OAuthAuthenticatorResult<PassportProfile>>,
    ctx: AuthResolverContext,
  ) => {
    const fullProfile = info.result?.fullProfile as PassportProfile | undefined;
    const email = (
      info.profile.email ??
      fullProfile?.emails?.[0]?.value
    )
      ?.trim()
      .toLowerCase();
    if (!email || !email.includes('@')) {
      throw new Error(
        'Entra SSO sign-in failed: user profile does not contain a valid email address',
      );
    }

    const [localPart, domain] = email.split('@');
    if (
      !localPart ||
      !domain ||
      (normalizedDomains.length > 0 && !normalizedDomains.includes(domain))
    ) {
      throw new Error(
        `Entra SSO sign-in denied: email domain "${domain ?? 'unknown'}" is not in allowed domains [${normalizedDomains.join(', ')}]`,
      );
    }

    const normalizedName =
      localPart.replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') ||
      'unknown';
    const userEntityRef = stringifyEntityRef({
      kind: 'User',
      namespace: DEFAULT_NAMESPACE,
      name: normalizedName,
    });

    const microsoftId = fullProfile?.id;
    const displayName =
      info.profile.displayName ?? fullProfile?.displayName ?? normalizedName;

    if (options.jitSignIn) {
      let jitResult: JitSignInResponse | undefined;
      try {
        jitResult = await options.jitSignIn({
          email,
          displayName,
          entraOid: microsoftId,
          requestedSlug: normalizedName,
        });
      } catch (error) {
        options.logger?.warn(
          `Entra JIT sign-in call failed, falling back to catalog lookup (${
            error instanceof Error ? error.message : String(error)
          })`,
        );
      }

      if (jitResult) {
        if (!jitResult.enabled) {
          throw new Error(
            `Entra SSO sign-in denied: user "${jitResult.userEntityRef}" is disabled`,
          );
        }
        options.logger?.info(
          `Entra JIT sign-in resolved ${jitResult.userEntityRef} (created=${jitResult.created}, roles=${jitResult.roles.join(',')})`,
        );
        return ctx.issueToken({
          claims: {
            sub: jitResult.userEntityRef,
            ent: jitResult.ownershipEntityRefs,
          },
        });
      }
    }

    const strategies: Array<[string, Parameters<AuthResolverContext['signInWithCatalogUser']>[0]]> = [
      ['email', { filter: { kind: 'User', 'spec.profile.email': email } }],
    ];
    if (microsoftId) {
      strategies.push([
        'microsoft-user-id',
        { annotations: { 'microsoft.com/user-id': microsoftId } },
      ]);
    }
    strategies.push([
      'entity-ref',
      {
        entityRef: {
          kind: 'User',
          namespace: DEFAULT_NAMESPACE,
          name: normalizedName,
        },
      },
    ]);

    let lastError: unknown;
    for (const [name, query] of strategies) {
      try {
        const result = await ctx.signInWithCatalogUser(query);
        options.logger?.info(`Entra sign-in resolved via catalog (${name}) for ${userEntityRef}`);
        return result;
      } catch (error) {
        lastError = error;
      }
    }

    if (!options.allowBootstrapWithoutCatalogUser) {
      throw new Error(
        `Entra SSO sign-in denied: user "${userEntityRef}" was not found in the software catalog (${
          lastError instanceof Error ? lastError.message : String(lastError)
        })`,
      );
    }

    let groups = options.defaultBootstrapGroups;
    let roleName: string | undefined;
    if (options.lookupPortalRole) {
      try {
        roleName = await options.lookupPortalRole(
          Array.from(new Set([email, normalizedName])),
        );
      } catch (error) {
        options.logger?.warn(
          `Entra sign-in: portal role lookup failed, using default groups (${
            error instanceof Error ? error.message : String(error)
          })`,
        );
      }
      const inherited = roleName ? ROLE_GROUPS[roleName] : undefined;
      if (inherited) groups = inherited;
    }
    options.logger?.info(
      `Entra sign-in bootstrapped ${userEntityRef} (inheritedRole=${roleName ?? 'none'})`,
    );

    const ownershipRefs = Array.from(new Set([userEntityRef, ...groups]));
    return ctx.issueToken({
      claims: { sub: userEntityRef, ent: ownershipRefs },
    });
  };
}

export const authModuleMicrosoftEntra = createBackendModule({
  pluginId: 'auth',
  moduleId: 'microsoft-entra',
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
        const allowedDomains =
          config.getOptionalStringArray('auth.entra.allowedDomains') ?? [];
        const allowBootstrapWithoutCatalogUser =
          config.getOptionalBoolean(
            'auth.entra.allowBootstrapWithoutCatalogUser',
          ) ?? false;
        const defaultBootstrapGroups =
          config.getOptionalStringArray('auth.entra.defaultBootstrapGroups') ??
          [];

        logger.info(
          allowedDomains.length > 0
            ? `Registering Microsoft Entra SSO provider for domains: ${allowedDomains.join(', ')}`
            : 'Registering Microsoft Entra SSO provider (all tenant domains allowed)',
        );

        let dbPromise: Promise<Knex> | undefined;
        const getDb = () => (dbPromise ??= database.getClient());

        const callJitSignIn = async (
          input: JitSignInRequest,
        ): Promise<JitSignInResponse | undefined> => {
          const baseUrl = await discovery.getBaseUrl('org-governance');
          const own = await auth.getOwnServiceCredentials();
          const { token } = await auth.getPluginRequestToken({
            onBehalfOf: own,
            targetPluginId: 'org-governance',
          });
          const res = await fetch(`${baseUrl}/internal/jit-signin`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(input),
          });
          if (!res.ok) {
            return undefined;
          }
          return (await res.json()) as JitSignInResponse;
        };

        providers.registerProvider({
          providerId: 'microsoft',
          factory: createOAuthProviderFactory({
            authenticator: microsoftAuthenticator,
            signInResolver: createMicrosoftEntraSignInResolver({
              allowedDomains,
              allowBootstrapWithoutCatalogUser,
              defaultBootstrapGroups,
              logger,
              jitSignIn: callJitSignIn,
              lookupPortalRole: async names =>
                lookupPortalRoleInDb(await getDb(), names),
            }),
          }),
        });
      },
    });
  },
});

export default authModuleMicrosoftEntra;
