import {
  coreServices,
  createBackendModule,
} from '@backstage/backend-plugin-api';
import {
  AuthorizeResult,
  PolicyDecision,
} from '@backstage/plugin-permission-common';
import {
  PermissionPolicy,
  PolicyQuery,
  PolicyQueryUser,
} from '@backstage/plugin-permission-node';
import { policyExtensionPoint } from '@backstage/plugin-permission-node/alpha';

export interface IdpPermissionPolicyOptions {
  adminGroups: string[];
  leadGroups: string[];
}

const AUTHENTICATED_READ_PERMISSIONS = new Set<string>([
  'catalog.entity.read',
  'catalog.location.read',
  'kubernetes.clusters.read',
  'kubernetes.resources.read',
  'kubernetes.proxy',
  'argocd.view.read',
  'jenkins.read',
  'vault.read',
  'explore.tools.read',
  'scaffolder.template.parameter.read',
  'scaffolder.template.step.read',
  'scaffolder.task.read',
  'ops.integrations.read',
  'ops.logs.read',
  'ops.redis.read',
  'uat.k8s.read',
  'user.connections.read',
  'user.connections.write',
  'org.governance.read',
]);

const LEAD_OR_ADMIN_PERMISSIONS = new Set<string>([
  'catalog.entity.create',
  'catalog.entity.refresh',
  'catalog.location.create',
  'scaffolder.action.execute',
  'scaffolder.task.create',
  'scaffolder.task.cancel',
  'jenkins.execute',
  'uat.k8s.claim',
  'org.governance.ownership.write',
]);

const ADMIN_ONLY_PERMISSIONS = new Set<string>([
  'catalog.entity.delete',
  'catalog.location.delete',
  'org.governance.org.write',
  'org.governance.rbac.read',
  'org.governance.rbac.write',
  'org.governance.audit.read',
  'org.governance.migration.execute',
]);

/**
 * Default-deny Backstage PermissionPolicy aligned with IDP Backstage SRS v1.0 Section 21 & NFR-SEC-002.
 */
export class IdpDefaultDenyPermissionPolicy implements PermissionPolicy {
  private readonly adminGroups: Set<string>;
  private readonly leadGroups: Set<string>;

  constructor(options: IdpPermissionPolicyOptions) {
    this.adminGroups = new Set(options.adminGroups.map(g => g.toLowerCase()));
    this.leadGroups = new Set(options.leadGroups.map(g => g.toLowerCase()));
  }

  async handle(
    request: PolicyQuery,
    user?: PolicyQueryUser,
  ): Promise<PolicyDecision> {
    const permissionName = request.permission.name;

    // Unconditionally deny production runtime mutations or secret destruction (NFR-SEC-021, FR-VLT-018)
    if (
      /(^|\.)prod(uction)?(\.|$)/i.test(permissionName) ||
      permissionName.includes('secret.destroy')
    ) {
      return { result: AuthorizeResult.DENY };
    }

    // Default-deny for unauthenticated principals (NFR-SEC-002)
    if (!user?.info?.userEntityRef) {
      return { result: AuthorizeResult.DENY };
    }

    const ownershipRefs = (user.info.ownershipEntityRefs ?? []).map(ref =>
      ref.toLowerCase(),
    );
    const isAdmin = ownershipRefs.some(ref => this.adminGroups.has(ref));
    const isLead =
      isAdmin || ownershipRefs.some(ref => this.leadGroups.has(ref));

    if (AUTHENTICATED_READ_PERMISSIONS.has(permissionName)) {
      return { result: AuthorizeResult.ALLOW };
    }

    if (LEAD_OR_ADMIN_PERMISSIONS.has(permissionName)) {
      return {
        result: isLead ? AuthorizeResult.ALLOW : AuthorizeResult.DENY,
      };
    }

    if (ADMIN_ONLY_PERMISSIONS.has(permissionName)) {
      return {
        result: isAdmin ? AuthorizeResult.ALLOW : AuthorizeResult.DENY,
      };
    }

    // Any unrecognized permission is denied by default
    return { result: AuthorizeResult.DENY };
  }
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
      },
      async init({ policy, config, logger }) {
        const adminGroups = config.getOptionalStringArray(
          'permission.idp.adminGroups',
        ) ?? ['group:default/idp-admins', 'group:default/architecture'];
        const leadGroups = config.getOptionalStringArray(
          'permission.idp.leadGroups',
        ) ?? ['group:default/tech-leads', 'group:default/squad-leads'];

        logger.info(
          `Activating default-deny IDP permission policy (adminGroups=${adminGroups.join(',')})`,
        );

        policy.setPolicy(
          new IdpDefaultDenyPermissionPolicy({
            adminGroups,
            leadGroups,
          }),
        );
      },
    });
  },
});

export default permissionModuleIdpPolicy;
