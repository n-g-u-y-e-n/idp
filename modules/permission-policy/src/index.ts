import {
  AuthService,
  coreServices,
  createBackendModule,
  DiscoveryService,
  LoggerService,
} from '@backstage/backend-plugin-api';
import {
  catalogConditions,
  createCatalogConditionalDecision,
} from '@backstage/plugin-catalog-backend/alpha';
import { RESOURCE_TYPE_CATALOG_ENTITY } from '@backstage/plugin-catalog-common/alpha';
import { eventsServiceRef } from '@backstage/plugin-events-node';
import {
  AuthorizeResult,
  isResourcePermission,
  PolicyDecision,
} from '@backstage/plugin-permission-common';
import {
  PermissionPolicy,
  PolicyQuery,
  PolicyQueryUser,
} from '@backstage/plugin-permission-node';
import { policyExtensionPoint } from '@backstage/plugin-permission-node/alpha';
import { isEntityContributorCondition } from '@internal/module-catalog-backend-module-org-governance';
import {
  BUILT_IN_ROLES,
  ORG_GOVERNANCE_RBAC_UPDATED_TOPIC,
} from '@internal/plugin-org-governance-backend';
import {
  RbacPolicyEffect,
  RbacRolePolicyRecord,
  RbacRoleRecord,
  RbacRoleSubjectRecord,
} from '@internal/shared-types';

export interface RbacPolicySnapshot {
  roles: RbacRoleRecord[];
  subjects: RbacRoleSubjectRecord[];
  policies: RbacRolePolicyRecord[];
}

export interface IdpPermissionPolicyOptions {
  adminGroups: string[];
  leadGroups: string[];
  snapshotProvider?: () => Promise<RbacPolicySnapshot | undefined>;
  cacheTtlMs?: number;
}

export function buildDefaultSeedSnapshot(options: {
  adminGroups: string[];
  leadGroups: string[];
}): RbacPolicySnapshot {
  const now = new Date().toISOString();
  const roles: RbacRoleRecord[] = [];
  const subjects: RbacRoleSubjectRecord[] = [];
  const policies: RbacRolePolicyRecord[] = [];

  for (const seed of BUILT_IN_ROLES) {
    roles.push({
      roleSlug: seed.roleSlug,
      title: seed.title,
      description: seed.description,
      isSystem: true,
      updatedAt: now,
    });

    const subjectSet = new Set<string>(
      (seed.defaultSubjects ?? []).map(s => s.toLowerCase()),
    );
    if (seed.roleSlug === 'platform-admin') {
      for (const g of options.adminGroups) {
        subjectSet.add(g.toLowerCase());
      }
    } else if (seed.roleSlug === 'squad-lead') {
      for (const g of options.leadGroups) {
        subjectSet.add(g.toLowerCase());
      }
    }

    for (const subjectRef of subjectSet) {
      subjects.push({
        roleSlug: seed.roleSlug,
        subjectRef,
        createdAt: now,
      });
    }

    for (const pol of seed.policies) {
      policies.push({
        roleSlug: seed.roleSlug,
        permissionName: pol.permissionName,
        effect: pol.effect,
        updatedAt: now,
      });
    }
  }

  return { roles, subjects, policies };
}

/**
 * Dynamic 2D RBAC PermissionPolicy (Role x Squad Ownership) aligned with
 * IDP Backstage SRS v1.0 Section 21, NFR-SEC-002 & NFR-SEC-021.
 *
 * Evaluation order:
 * - Layer 0: Non-overridable SRS safety invariants (default-deny unauthenticated,
 *            unconditionally deny prod/production runtime mutations & secret.destroy)
 * - Layer 1: Explicit `deny` in any assigned RBAC role
 * - Layer 2: Global `allow` in any assigned RBAC role
 * - Layer 3: Scoped `conditional_owner` (`isEntityOwner` OR `isEntityContributor`)
 * - Layer 4: Default `deny`
 */
export class IdpDefaultDenyPermissionPolicy implements PermissionPolicy {
  private readonly adminGroups: Set<string>;
  private readonly leadGroups: Set<string>;
  private readonly fallbackSnapshot: RbacPolicySnapshot;
  private readonly cacheTtlMs: number;
  private cachedSnapshot?: RbacPolicySnapshot;
  private cacheExpiresAt = 0;
  private inFlight?: Promise<RbacPolicySnapshot>;

  constructor(private readonly options: IdpPermissionPolicyOptions) {
    this.adminGroups = new Set(options.adminGroups.map(g => g.toLowerCase()));
    this.leadGroups = new Set(options.leadGroups.map(g => g.toLowerCase()));
    this.cacheTtlMs = options.cacheTtlMs ?? 10_000;
    this.fallbackSnapshot = buildDefaultSeedSnapshot({
      adminGroups: options.adminGroups,
      leadGroups: options.leadGroups,
    });
  }

  invalidateCache(): void {
    this.cacheExpiresAt = 0;
  }

  private async getSnapshot(): Promise<RbacPolicySnapshot> {
    if (!this.options.snapshotProvider) {
      return this.fallbackSnapshot;
    }
    const now = Date.now();
    if (this.cachedSnapshot && now < this.cacheExpiresAt) {
      return this.cachedSnapshot;
    }
    if (!this.inFlight) {
      this.inFlight = (async () => {
        try {
          const snap = await this.options.snapshotProvider!();
          if (snap && snap.roles.length > 0) {
            this.cachedSnapshot = snap;
            this.cacheExpiresAt = Date.now() + this.cacheTtlMs;
            return snap;
          }
        } catch {
          // Use last cached or seeded fallback snapshot
        } finally {
          this.inFlight = undefined;
        }
        return this.cachedSnapshot ?? this.fallbackSnapshot;
      })();
    }
    return this.inFlight;
  }

  private resolveUserRoles(
    ownershipRefs: string[],
    snapshot: RbacPolicySnapshot,
  ): Set<string> {
    const claimSet = new Set(ownershipRefs.map(r => r.toLowerCase()));
    const knownRoles = new Set(snapshot.roles.map(r => r.roleSlug));
    const matchedRoles = new Set<string>();

    // Match explicit DB subject bindings (user:default/x or group:default/y)
    for (const subj of snapshot.subjects) {
      if (claimSet.has(subj.subjectRef.toLowerCase())) {
        matchedRoles.add(subj.roleSlug);
      }
    }

    // Match role group claims minted into JWTs (group:default/role-<slug>)
    for (const claim of claimSet) {
      if (claim.startsWith('group:default/role-')) {
        const slug = claim.slice('group:default/role-'.length);
        if (knownRoles.has(slug)) {
          matchedRoles.add(slug);
        }
      }
    }

    // Honor configured adminGroups / leadGroups from app-config.yaml
    if (Array.from(claimSet).some(c => this.adminGroups.has(c))) {
      matchedRoles.add('platform-admin');
    }
    if (Array.from(claimSet).some(c => this.leadGroups.has(c))) {
      matchedRoles.add('squad-lead');
    }

    // Every authenticated IDP user inherits baseline 'developer' role unless assigned viewer-only without developer
    if (matchedRoles.size === 0 && knownRoles.has('developer')) {
      matchedRoles.add('developer');
    }

    return matchedRoles;
  }

  async handle(
    request: PolicyQuery,
    user?: PolicyQueryUser,
  ): Promise<PolicyDecision> {
    const permissionName = request.permission.name;

    // Layer 0a: Unconditionally deny production runtime mutations or secret destruction (NFR-SEC-021, FR-VLT-018)
    if (
      /(^|\.)prod(uction)?(\.|$)/i.test(permissionName) ||
      permissionName.includes('secret.destroy')
    ) {
      return { result: AuthorizeResult.DENY };
    }

    // Layer 0b: Default-deny for unauthenticated principals (NFR-SEC-002)
    if (!user?.info?.userEntityRef) {
      return { result: AuthorizeResult.DENY };
    }

    const rawClaims = Array.from(
      new Set([
        user.info.userEntityRef,
        ...(user.info.ownershipEntityRefs ?? []),
      ]),
    );
    const lowerClaims = rawClaims.map(ref => ref.toLowerCase());

    const snapshot = await this.getSnapshot();
    const userRoles = this.resolveUserRoles(lowerClaims, snapshot);

    const effects = new Set<RbacPolicyEffect>();
    for (const pol of snapshot.policies) {
      if (
        userRoles.has(pol.roleSlug) &&
        pol.permissionName === permissionName
      ) {
        effects.add(pol.effect);
      }
    }

    // Layer 1: Explicit deny always wins
    if (effects.has('deny')) {
      return { result: AuthorizeResult.DENY };
    }

    // Layer 2: Global allow
    if (effects.has('allow')) {
      return { result: AuthorizeResult.ALLOW };
    }

    // Layer 3: Scoped conditional_owner (Owner Squad + Cross-Squad Contributors)
    if (effects.has('conditional_owner')) {
      if (
        isResourcePermission(request.permission, RESOURCE_TYPE_CATALOG_ENTITY)
      ) {
        return createCatalogConditionalDecision(request.permission, {
          anyOf: [
            catalogConditions.isEntityOwner({ claims: rawClaims }),
            isEntityContributorCondition({ claims: rawClaims }),
          ],
        });
      }
      return { result: AuthorizeResult.DENY };
    }

    // Layer 4: Default deny
    return { result: AuthorizeResult.DENY };
  }
}

export function createGovernanceRbacSnapshotFetcher(deps: {
  discovery: DiscoveryService;
  auth: AuthService;
  logger: LoggerService;
}) {
  return async (): Promise<RbacPolicySnapshot | undefined> => {
    try {
      const baseUrl = await deps.discovery.getBaseUrl('org-governance');
      const own = await deps.auth.getOwnServiceCredentials();
      const { token } = await deps.auth.getPluginRequestToken({
        onBehalfOf: own,
        targetPluginId: 'org-governance',
      });
      const res = await fetch(`${baseUrl}/internal/rbac-snapshot`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return undefined;
      return (await res.json()) as RbacPolicySnapshot;
    } catch (err) {
      deps.logger.debug?.(
        `RBAC snapshot fetch skipped: ${err instanceof Error ? err.message : String(err)}`,
      );
      return undefined;
    }
  };
}

export const permissionModuleIdpPolicy = createBackendModule({
  pluginId: 'permission',
  moduleId: 'idp-default-deny-policy',
  register(reg) {
    reg.registerInit({
      deps: {
        policy: policyExtensionPoint,
        config: coreServices.rootConfig,
        logger: coreServices.logger,
        discovery: coreServices.discovery,
        auth: coreServices.auth,
        events: eventsServiceRef,
      },
      async init({ policy, config, logger, discovery, auth, events }) {
        const adminGroups = config.getOptionalStringArray(
          'permission.idp.adminGroups',
        ) ?? ['group:default/idp-admins'];
        const leadGroups = config.getOptionalStringArray(
          'permission.idp.leadGroups',
        ) ?? ['group:default/tech-leads', 'group:default/squad-leads'];

        const idpPolicy = new IdpDefaultDenyPermissionPolicy({
          adminGroups,
          leadGroups,
          snapshotProvider: createGovernanceRbacSnapshotFetcher({
            discovery,
            auth,
            logger,
          }),
        });

        await events.subscribe({
          id: 'permission-policy-rbac-cache-invalidator',
          topics: [ORG_GOVERNANCE_RBAC_UPDATED_TOPIC],
          async onEvent() {
            idpPolicy.invalidateCache();
          },
        });

        logger.info(
          `Activated dynamic 2D RBAC IDP permission policy (adminGroups=${adminGroups.join(',')})`,
        );

        policy.setPolicy(idpPolicy);
      },
    });
  },
});

export default permissionModuleIdpPolicy;
