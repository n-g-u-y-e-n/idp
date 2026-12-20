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

export interface MicrosoftEntraResolverOptions {
  allowedDomains: string[];
  allowBootstrapWithoutCatalogUser: boolean;
  defaultBootstrapGroups: string[];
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
    const email = info.profile.email?.trim().toLowerCase();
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

    const normalizedName = localPart.replace(/[^a-z0-9._-]/g, '-');
    const userEntityRef = stringifyEntityRef({
      kind: 'User',
      namespace: DEFAULT_NAMESPACE,
      name: normalizedName,
    });

    try {
      return await ctx.signInWithCatalogUser({
        entityRef: {
          kind: 'User',
          namespace: DEFAULT_NAMESPACE,
          name: normalizedName,
        },
      });
    } catch (error) {
      if (!options.allowBootstrapWithoutCatalogUser) {
        throw new Error(
          `Entra SSO sign-in denied: user "${userEntityRef}" was not found in the software catalog (${
            error instanceof Error ? error.message : String(error)
          })`,
        );
      }

      const ownershipRefs = Array.from(
        new Set([userEntityRef, ...options.defaultBootstrapGroups]),
      );
      return ctx.issueToken({
        claims: {
          sub: userEntityRef,
          ent: ownershipRefs,
        },
      });
    }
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
      },
      async init({ providers, config, logger }) {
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

        providers.registerProvider({
          providerId: 'microsoft',
          factory: createOAuthProviderFactory({
            authenticator: microsoftAuthenticator,
            signInResolver: createMicrosoftEntraSignInResolver({
              allowedDomains,
              allowBootstrapWithoutCatalogUser,
              defaultBootstrapGroups,
            }),
          }),
        });
      },
    });
  },
});

export default authModuleMicrosoftEntra;
