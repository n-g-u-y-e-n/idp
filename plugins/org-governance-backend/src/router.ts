import express from 'express';
import Router from 'express-promise-router';
import type { Knex } from 'knex';
import { z } from 'zod';
import {
  AuthService,
  DiscoveryService,
  HttpAuthService,
  LoggerService,
  PermissionsService,
  RootConfigService,
} from '@backstage/backend-plugin-api';
import { InputError, NotAllowedError, NotFoundError } from '@backstage/errors';
import { EventsService } from '@backstage/plugin-events-node';
import {
  AuthorizeResult,
  BasicPermission,
  createPermission,
} from '@backstage/plugin-permission-common';
import { AuditClient } from '@internal/audit-client';
import {
  DiscoveredPermissionDescriptor,
  sanitizeEntityName,
} from '@internal/shared-types';
import {
  LegacyPortalMigrator,
  LegacyUserConnectionImportItem,
} from './legacyMigration';
import { OrgGovernanceStore, WorkloadClaimDto } from './store';

export const ORG_GOVERNANCE_CATALOG_DELTA_TOPIC =
  'org-governance.catalog-delta';
export const ORG_GOVERNANCE_RBAC_UPDATED_TOPIC = 'org-governance.rbac-updated';

export const orgGovernanceReadPermission = createPermission({
  name: 'org.governance.read',
  attributes: { action: 'read' },
});

export const orgGovernanceOrgWritePermission = createPermission({
  name: 'org.governance.org.write',
  attributes: { action: 'update' },
});

export const orgGovernanceOwnershipWritePermission = createPermission({
  name: 'org.governance.ownership.write',
  attributes: { action: 'update' },
});

export const orgGovernanceRbacReadPermission = createPermission({
  name: 'org.governance.rbac.read',
  attributes: { action: 'read' },
});

export const orgGovernanceRbacWritePermission = createPermission({
  name: 'org.governance.rbac.write',
  attributes: { action: 'update' },
});

export const orgGovernanceAuditReadPermission = createPermission({
  name: 'org.governance.audit.read',
  attributes: { action: 'read' },
});

export const orgGovernanceMigrationExecutePermission = createPermission({
  name: 'org.governance.migration.execute',
  attributes: { action: 'create' },
});

export const ORG_GOVERNANCE_PERMISSIONS: BasicPermission[] = [
  orgGovernanceReadPermission,
  orgGovernanceOrgWritePermission,
  orgGovernanceOwnershipWritePermission,
  orgGovernanceRbacReadPermission,
  orgGovernanceRbacWritePermission,
  orgGovernanceAuditReadPermission,
  orgGovernanceMigrationExecutePermission,
];

const jitSignInSchema = z.object({
  email: z.string().email(),
  displayName: z.string().max(256).optional(),
  entraOid: z.string().max(128).optional(),
  requestedSlug: z.string().max(128).optional(),
});

const verifyCredentialsSchema = z.object({
  username: z.string().min(1).max(256),
  password: z.string().min(1).max(512),
});

const upsertFunctionalDivisionSchema = z.object({
  code: z.string().min(1).max(32).nullable().optional(),
  title: z.string().min(1).max(256),
  description: z.string().max(2000).nullable().optional(),
  color: z.string().max(32).nullable().optional(),
  displayOrder: z.number().int().min(0).max(10000).optional(),
});

const upsertUnitSchema = z.object({
  unitType: z.enum(['division', 'department', 'stream', 'squad']),
  parentSlug: z.string().max(128).nullable().optional(),
  title: z.string().min(1).max(256),
  description: z.string().max(2000).nullable().optional(),
  defaultDomainSlug: z.string().max(128).nullable().optional(),
  gitlabGroupPath: z.string().max(512).nullable().optional(),
  jiraProjectKey: z.string().max(64).nullable().optional(),
});

const upsertUserSchema = z.object({
  email: z.string().email().nullable().optional(),
  displayName: z.string().min(1).max(256).optional(),
  functionalDivisionSlug: z.string().max(128).nullable().optional(),
  entraOid: z.string().max(128).nullable().optional(),
  gitlabUserId: z.number().int().nullable().optional(),
  gitlabUsername: z.string().max(128).nullable().optional(),
  gitlabWebUrl: z.string().max(512).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  enabled: z.boolean().optional(),
});

const upsertMembershipSchema = z.object({
  unitSlug: z.string().min(1).max(128),
  userSlug: z.string().min(1).max(128),
  memberRole: z
    .enum(['member', 'squad_lead', 'tech_lead', 'contributor'])
    .optional(),
});

const upsertDomainSchema = z.object({
  title: z.string().min(1).max(256),
  description: z.string().max(2000).nullable().optional(),
  ownerUnitSlug: z.string().max(128).nullable().optional(),
});

const upsertSystemSchema = z.object({
  title: z.string().min(1).max(256),
  description: z.string().max(2000).nullable().optional(),
  domainSlug: z.string().max(128).nullable().optional(),
  ownerUnitSlug: z.string().max(128).nullable().optional(),
});

const upsertOwnershipRuleSchema = z.object({
  matchType: z.enum(['exact_component', 'gitlab_path_glob', 'k8s_namespace']),
  pattern: z.string().min(1).max(512),
  ownerUnitSlug: z.string().max(128).nullable().optional(),
  systemSlug: z.string().max(128).nullable().optional(),
  domainSlug: z.string().max(128).nullable().optional(),
  architectureLayer: z.string().max(64).nullable().optional(),
  criticality: z.string().max(32).nullable().optional(),
  dataClassification: z.string().max(64).nullable().optional(),
  contributorRefs: z.array(z.string().max(256)).optional(),
  priority: z.number().int().min(1).max(1000).optional(),
});

const claimInputSchema = z.object({
  owner: z.string().min(1).max(256),
  system: z.string().max(256).optional(),
  domain: z.string().max(256).optional(),
  architectureLayer: z
    .enum([
      'channel',
      'bff',
      'process-api',
      'system-api',
      'adapter',
      'worker',
      'service',
    ])
    .optional(),
  criticality: z.enum(['tier-1', 'tier-2', 'tier-3', 'tier-4']).optional(),
  dataClassification: z
    .enum(['public', 'internal', 'confidential', 'restricted'])
    .optional(),
});

const internalAuditSchema = z.object({
  eventId: z.string().max(64).optional(),
  occurredAt: z.string().optional(),
  actor: z.string().min(1).max(256),
  actorRole: z.string().max(128).nullable().optional(),
  action: z.string().min(1).max(128),
  resourceType: z.string().min(1).max(128),
  resourceId: z.string().min(1).max(256),
  environment: z.string().max(64).optional(),
  result: z.enum(['SUCCESS', 'DENIED', 'FAILURE']),
  correlationId: z.string().max(128).optional(),
  message: z.string().max(2000).nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const upsertRoleSchema = z.object({
  roleSlug: z.string().min(1).max(128).optional(),
  title: z.string().min(1).max(256),
  description: z.string().max(2000).nullable().optional(),
});

const upsertRoleSubjectSchema = z.object({
  subjectRef: z.string().min(3).max(256),
});

const setRolePoliciesSchema = z.object({
  policies: z.array(
    z.object({
      permissionName: z.string().min(1).max(256),
      effect: z.enum(['allow', 'conditional_owner', 'deny']),
    }),
  ),
});

const singleRolePolicySchema = z.object({
  permissionName: z.string().min(1).max(256),
  effect: z.enum(['allow', 'conditional_owner', 'deny']),
});

const upsertK8sClusterSchema = z.object({
  displayName: z.string().min(1).max(256).nullable().optional(),
  apiServer: z.string().min(1).max(1024),
  authType: z.string().max(64).nullable().optional(),
  defaultNamespace: z.string().max(128).nullable().optional(),
  caCert: z.string().max(16384).nullable().optional(),
  credentials: z
    .object({
      token: z.string().max(16384).optional(),
      clientCert: z.string().max(16384).optional(),
      clientKey: z.string().max(16384).optional(),
      kubeconfig: z.string().max(65536).optional(),
    })
    .optional(),
  meshNamespaces: z.array(z.string().max(128)).optional(),
  contexts: z
    .array(
      z.object({
        contextName: z.string().min(1).max(128),
        namespace: z.string().max(128).nullable().optional(),
        kubeUser: z.string().max(128).nullable().optional(),
        isDefault: z.boolean(),
        enabled: z.boolean(),
      }),
    )
    .optional(),
  skipTlsVerify: z.boolean().optional(),
  enabled: z.boolean().optional(),
});

const upsertPlatformSettingSchema = z.object({
  value: z.string().max(32768),
  isSecret: z.boolean().optional(),
});

const BASELINE_PERMISSIONS: readonly DiscoveredPermissionDescriptor[] = [
  {
    name: 'catalog.entity.read',
    pluginId: 'catalog',
    action: 'read',
    resourceType: 'catalog-entity',
    supportsConditionalOwner: true,
    description: 'Read entities in the Software Catalog and API Hub',
  },
  {
    name: 'catalog.entity.create',
    pluginId: 'catalog',
    action: 'create',
    supportsConditionalOwner: false,
    description: 'Register new entities in the Software Catalog',
  },
  {
    name: 'catalog.entity.refresh',
    pluginId: 'catalog',
    action: 'update',
    resourceType: 'catalog-entity',
    supportsConditionalOwner: true,
    description: 'Trigger catalog entity refresh',
  },
  {
    name: 'catalog.entity.delete',
    pluginId: 'catalog',
    action: 'delete',
    resourceType: 'catalog-entity',
    supportsConditionalOwner: true,
    description: 'Unregister or delete catalog entities',
  },
  {
    name: 'catalog.location.read',
    pluginId: 'catalog',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'Read registered catalog locations',
  },
  {
    name: 'catalog.location.create',
    pluginId: 'catalog',
    action: 'create',
    supportsConditionalOwner: false,
    description: 'Register new repository catalog locations',
  },
  {
    name: 'catalog.location.delete',
    pluginId: 'catalog',
    action: 'delete',
    supportsConditionalOwner: false,
    description: 'Remove registered catalog locations',
  },
  {
    name: 'scaffolder.template.parameter.read',
    pluginId: 'scaffolder',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'Read software template parameters',
  },
  {
    name: 'scaffolder.template.step.read',
    pluginId: 'scaffolder',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'Read software template steps',
  },
  {
    name: 'scaffolder.task.read',
    pluginId: 'scaffolder',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'Read scaffolder task runs and logs',
  },
  {
    name: 'scaffolder.task.create',
    pluginId: 'scaffolder',
    action: 'create',
    supportsConditionalOwner: false,
    description: 'Execute Golden Path software templates',
  },
  {
    name: 'scaffolder.task.cancel',
    pluginId: 'scaffolder',
    action: 'update',
    supportsConditionalOwner: false,
    description: 'Cancel running scaffolder tasks',
  },
  {
    name: 'scaffolder.action.execute',
    pluginId: 'scaffolder',
    action: 'create',
    supportsConditionalOwner: false,
    description: 'Execute template scaffolder actions',
  },
  {
    name: 'kubernetes.clusters.read',
    pluginId: 'kubernetes',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'List configured non-prod Kubernetes clusters',
  },
  {
    name: 'kubernetes.resources.read',
    pluginId: 'kubernetes',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'Inspect non-prod Kubernetes workload resources',
  },
  {
    name: 'kubernetes.proxy',
    pluginId: 'kubernetes',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'Proxy read-only requests to non-prod Kubernetes API',
  },
  {
    name: 'argocd.view.read',
    pluginId: 'argocd',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'View Argo CD GitOps application sync status',
  },
  {
    name: 'jenkins.read',
    pluginId: 'jenkins',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'View Jenkins CI job builds and logs',
  },
  {
    name: 'jenkins.execute',
    pluginId: 'jenkins',
    action: 'update',
    resourceType: 'catalog-entity',
    supportsConditionalOwner: true,
    description: 'Trigger or rebuild Jenkins CI pipelines',
  },
  {
    name: 'vault.read',
    pluginId: 'vault',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'View HashiCorp Vault KV v2 secret paths (metadata only)',
  },
  {
    name: 'explore.tools.read',
    pluginId: 'explore',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'Browse the platform developer tools directory',
  },
  {
    name: 'ops.integrations.read',
    pluginId: 'ops-integrations',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'View DefectDojo findings, Jira issues, and DORA metrics',
  },
  {
    name: 'ops.logs.read',
    pluginId: 'ops-integrations',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'Search non-production application logs (Loki/Kibana/Splunk)',
  },
  {
    name: 'ops.redis.read',
    pluginId: 'ops-integrations',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'View non-production Redis instance health metrics',
  },
  {
    name: 'uat.k8s.read',
    pluginId: 'uat-k8s-ops',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'Explore UAT Kubernetes clusters, workloads, and Istio routes',
  },
  {
    name: 'uat.k8s.claim',
    pluginId: 'uat-k8s-ops',
    action: 'update',
    supportsConditionalOwner: false,
    description: 'Claim brownfield UAT workloads for squad ownership',
  },
  {
    name: 'user.connections.read',
    pluginId: 'user-connections',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'Read personal upstream integration connection status',
  },
  {
    name: 'user.connections.write',
    pluginId: 'user-connections',
    action: 'update',
    supportsConditionalOwner: false,
    description: 'Manage personal upstream integration tokens (AES-256-GCM)',
  },
  {
    name: 'org.governance.read',
    pluginId: 'org-governance',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'Read organization tree, squads, domains, systems, and rules',
  },
  {
    name: 'org.governance.org.write',
    pluginId: 'org-governance',
    action: 'update',
    supportsConditionalOwner: false,
    description: 'Manage divisions, departments, squads, users, and memberships',
  },
  {
    name: 'org.governance.ownership.write',
    pluginId: 'org-governance',
    action: 'update',
    supportsConditionalOwner: false,
    description: 'Manage ownership mapping rules, claims, and contributors',
  },
  {
    name: 'org.governance.rbac.read',
    pluginId: 'org-governance',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'View RBAC roles, subject assignments, and permission matrix',
  },
  {
    name: 'org.governance.rbac.write',
    pluginId: 'org-governance',
    action: 'update',
    supportsConditionalOwner: false,
    description: 'Create/edit RBAC roles, subject bindings, and permission policies',
  },
  {
    name: 'org.governance.audit.read',
    pluginId: 'org-governance',
    action: 'read',
    supportsConditionalOwner: false,
    description: 'Query platform governance and operational audit logs',
  },
  {
    name: 'org.governance.migration.execute',
    pluginId: 'org-governance',
    action: 'create',
    supportsConditionalOwner: false,
    description: 'Trigger idempotent legacy portal database migration',
  },
];

const DISCOVERABLE_PLUGIN_IDS = [
  'catalog',
  'scaffolder',
  'kubernetes',
  'argocd',
  'jenkins',
  'vault',
  'explore',
  'ops-integrations',
  'uat-k8s-ops',
  'user-connections',
  'org-governance',
] as const;

export interface OrgGovernanceRouterOptions {
  store: OrgGovernanceStore;
  sourceDb: Knex;
  config: RootConfigService;
  logger: LoggerService;
  httpAuth: HttpAuthService;
  auth: AuthService;
  permissions: PermissionsService;
  discovery: DiscoveryService;
  events?: EventsService;
  audit: AuditClient;
}

export async function forwardLegacyUserConnections(
  deps: {
    discovery: DiscoveryService;
    auth: AuthService;
    logger: LoggerService;
  },
  items: LegacyUserConnectionImportItem[],
): Promise<number> {
  if (items.length === 0) return 0;
  try {
    const baseUrl = await deps.discovery.getBaseUrl('user-connections');
    const own = await deps.auth.getOwnServiceCredentials();
    const { token } = await deps.auth.getPluginRequestToken({
      onBehalfOf: own,
      targetPluginId: 'user-connections',
    });
    const res = await fetch(`${baseUrl}/internal/import-legacy`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ items }),
    });
    if (!res.ok) {
      deps.logger.warn(
        `user-connections legacy import returned HTTP ${res.status}`,
      );
      return 0;
    }
    const body = (await res.json()) as { importedCount?: number };
    return Number(body.importedCount ?? 0);
  } catch (err) {
    deps.logger.warn(
      `Unable to forward legacy user connections: ${err instanceof Error ? err.message : String(err)}`,
    );
    return 0;
  }
}

export async function fetchExistingUatClaims(deps: {
  discovery: DiscoveryService;
  auth: AuthService;
}): Promise<WorkloadClaimDto[]> {
  try {
    const baseUrl = await deps.discovery.getBaseUrl('uat-k8s-ops');
    const own = await deps.auth.getOwnServiceCredentials();
    const { token } = await deps.auth.getPluginRequestToken({
      onBehalfOf: own,
      targetPluginId: 'uat-k8s-ops',
    });
    const res = await fetch(`${baseUrl}/claims?localOnly=true`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { items?: WorkloadClaimDto[] };
    return Array.isArray(data.items) ? data.items : [];
  } catch {
    return [];
  }
}

export async function createOrgGovernanceRouter(
  options: OrgGovernanceRouterOptions,
): Promise<express.Router> {
  const {
    store,
    sourceDb,
    config,
    logger,
    httpAuth,
    auth,
    permissions,
    discovery,
    events,
    audit,
  } = options;

  const router = Router();
  router.use(express.json({ limit: '4mb' }));

  async function requireService(req: express.Request): Promise<void> {
    const credentials = await httpAuth.credentials(req);
    if (!auth.isPrincipal(credentials, 'service')) {
      throw new NotAllowedError(
        'Internal org-governance endpoint requires backend service credentials',
      );
    }
  }

  async function requirePerm(
    req: express.Request,
    permission: BasicPermission,
    allowService = false,
  ): Promise<{ actor: string }> {
    const credentials = await httpAuth.credentials(req);
    if (allowService && auth.isPrincipal(credentials, 'service')) {
      return { actor: 'service' };
    }
    const [decision] = await permissions.authorize([{ permission }], {
      credentials,
    });
    if (decision.result !== AuthorizeResult.ALLOW) {
      throw new NotAllowedError(
        `Denied permission "${permission.name}" by IDP permission policy`,
      );
    }
    const actor = auth.isPrincipal(credentials, 'user')
      ? credentials.principal.userEntityRef
      : 'service';
    return { actor };
  }

  async function notifyCatalogDelta(reason: string, targetRef?: string) {
    if (!events) return;
    try {
      await events.publish({
        topic: ORG_GOVERNANCE_CATALOG_DELTA_TOPIC,
        eventPayload: {
          reason,
          targetRef,
          occurredAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      logger.debug?.(
        `Catalog delta event publish skipped: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async function notifyRbacUpdated(reason: string, roleSlug?: string) {
    if (!events) return;
    try {
      await events.publish({
        topic: ORG_GOVERNANCE_RBAC_UPDATED_TOPIC,
        eventPayload: {
          reason,
          roleSlug,
          occurredAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      logger.debug?.(
        `RBAC update event publish skipped: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async function discoverRegisteredPermissions(): Promise<
    DiscoveredPermissionDescriptor[]
  > {
    const byName = new Map<string, DiscoveredPermissionDescriptor>();
    for (const base of BASELINE_PERMISSIONS) {
      byName.set(base.name, base);
    }
    try {
      const own = await auth.getOwnServiceCredentials();
      await Promise.all(
        DISCOVERABLE_PLUGIN_IDS.map(async pluginId => {
          try {
            const baseUrl = await discovery.getBaseUrl(pluginId);
            const { token } = await auth.getPluginRequestToken({
              onBehalfOf: own,
              targetPluginId: pluginId,
            });
            const res = await fetch(
              `${baseUrl}/.well-known/backstage/permissions/metadata`,
              {
                headers: { Authorization: `Bearer ${token}` },
              },
            );
            if (!res.ok) return;
            const meta = (await res.json()) as {
              permissions?: Array<{
                name: string;
                type?: string;
                resourceType?: string;
                attributes?: { action?: 'create' | 'read' | 'update' | 'delete' };
              }>;
            };
            for (const p of meta.permissions ?? []) {
              const existing = byName.get(p.name);
              const resourceType = p.resourceType ?? existing?.resourceType;
              byName.set(p.name, {
                name: p.name,
                pluginId,
                action: p.attributes?.action ?? existing?.action,
                resourceType,
                supportsConditionalOwner: resourceType === 'catalog-entity',
                description: existing?.description,
              });
            }
          } catch {
            // Optional plugin may be disabled or not running
          }
        }),
      );
    } catch {
      // Service auth unavailable in isolated tests; baseline catalog returned
    }
    return Array.from(byName.values()).sort((a, b) =>
      a.pluginId === b.pluginId
        ? a.name.localeCompare(b.name)
        : a.pluginId.localeCompare(b.pluginId),
    );
  }

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', schema: 'org-governance' });
  });

  // --- Internal Service-Only Endpoints ---

  router.post('/internal/jit-signin', async (req, res) => {
    await requireService(req);
    const parsed = jitSignInSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(`Invalid JIT sign-in payload: ${parsed.error.message}`);
    }
    const result = await store.jitSignIn(parsed.data);
    await notifyCatalogDelta('jit-signin', result.userEntityRef);
    await store.insertAuditEvent({
      actor: result.userEntityRef,
      action: result.created ? 'auth.entra.jit_provision' : 'auth.entra.signin',
      resourceType: 'org-user',
      resourceId: result.userSlug,
      environment: 'uat',
      result: result.enabled ? 'SUCCESS' : 'DENIED',
      metadata: {
        created: result.created,
        roles: result.roles,
      },
    });
    res.json(result);
  });

  router.post('/internal/verify-credentials', async (req, res) => {
    await requireService(req);
    const parsed = verifyCredentialsSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError('Username and password are required');
    }
    const verified = await store.verifyUserCredentials(
      parsed.data.username,
      parsed.data.password,
    );
    if (!verified) {
      res.status(401).json({ authenticated: false });
      return;
    }
    res.json({ authenticated: true, user: verified });
  });

  router.get('/internal/users/:username', async (req, res) => {
    await requireService(req);
    const found = await store.findUserForCredentialAuth(req.params.username);
    if (!found) {
      res.status(404).json({ found: false });
      return;
    }
    res.json({
      found: true,
      user: {
        userSlug: found.userSlug,
        userEntityRef: found.userEntityRef,
        email: found.email,
        displayName: found.displayName,
        ownershipEntityRefs: found.ownershipEntityRefs,
      },
    });
  });

  router.get('/internal/catalog-snapshot', async (req, res) => {
    await requireService(req);
    const snapshot = await store.getCatalogSnapshot();
    res.json(snapshot);
  });

  router.get('/internal/ownership-rules', async (req, res) => {
    await requireService(req);
    const items = await store.listOwnershipRules();
    res.json({ items });
  });

  router.get('/internal/k8s-clusters', async (req, res) => {
    await requireService(req);
    const items = await store.listGovernedK8sClustersDecrypted();
    res.json({ items });
  });

  router.post('/internal/audit-events', async (req, res) => {
    await requireService(req);
    const parsed = internalAuditSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(`Invalid audit event: ${parsed.error.message}`);
    }
    const saved = await store.insertAuditEvent(parsed.data);
    res.status(201).json(saved);
  });

  router.get('/internal/rbac-snapshot', async (req, res) => {
    await requireService(req);
    const [roles, subjects, policies] = await Promise.all([
      store.listRoles(),
      store.listRoleSubjects(),
      store.listRolePolicies(),
    ]);
    res.json({ roles, subjects, policies });
  });

  // --- Summary & Org Hierarchy Endpoints ---

  router.get('/summary', async (req, res) => {
    await requirePerm(req, orgGovernanceReadPermission, true);
    res.json(await store.getSummaryStats());
  });

  router.get('/org/functional-divisions', async (req, res) => {
    await requirePerm(req, orgGovernanceReadPermission, true);
    res.json({ items: await store.listFunctionalDivisions() });
  });

  router.put('/org/functional-divisions/:slug', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceOrgWritePermission);
    const parsed = upsertFunctionalDivisionSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(
        `Invalid functional division: ${parsed.error.message}`,
      );
    }
    const saved = await store.upsertFunctionalDivision({
      slug: req.params.slug,
      ...parsed.data,
    });
    await notifyCatalogDelta(
      'functional-division-upsert',
      `group:default/fn-${saved.slug}`,
    );
    await audit.emit({
      actor,
      action: 'org.functional_division.upsert',
      resourceType: 'functional-division',
      resourceId: saved.slug,
      environment: 'uat',
      result: 'SUCCESS',
      metadata: { code: saved.code, displayOrder: saved.displayOrder },
    });
    res.json(saved);
  });

  router.delete('/org/functional-divisions/:slug', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceOrgWritePermission);
    const slug = sanitizeEntityName(req.params.slug);
    await store.deleteFunctionalDivision(slug);
    await notifyCatalogDelta(
      'functional-division-delete',
      `group:default/fn-${slug}`,
    );
    await audit.emit({
      actor,
      action: 'org.functional_division.delete',
      resourceType: 'functional-division',
      resourceId: slug,
      environment: 'uat',
      result: 'SUCCESS',
    });
    res.json({ deleted: true, slug });
  });

  router.get('/org/units', async (req, res) => {
    await requirePerm(req, orgGovernanceReadPermission, true);
    res.json({ items: await store.listOrgUnits() });
  });

  router.put('/org/units/:slug', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceOrgWritePermission);
    const parsed = upsertUnitSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(`Invalid org unit: ${parsed.error.message}`);
    }
    const saved = await store.upsertOrgUnit({
      slug: req.params.slug,
      ...parsed.data,
    });
    await notifyCatalogDelta('org-unit-upsert', `group:default/${saved.slug}`);
    await audit.emit({
      actor,
      action: 'org.unit.upsert',
      resourceType: 'org-unit',
      resourceId: saved.slug,
      environment: 'uat',
      result: 'SUCCESS',
      metadata: { unitType: saved.unitType, parentSlug: saved.parentSlug },
    });
    res.json(saved);
  });

  router.delete('/org/units/:slug', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceOrgWritePermission);
    const slug = sanitizeEntityName(req.params.slug);
    await store.deleteOrgUnit(slug);
    await notifyCatalogDelta('org-unit-delete', `group:default/${slug}`);
    await audit.emit({
      actor,
      action: 'org.unit.delete',
      resourceType: 'org-unit',
      resourceId: slug,
      environment: 'uat',
      result: 'SUCCESS',
    });
    res.json({ deleted: true, slug });
  });

  router.get('/org/users', async (req, res) => {
    await requirePerm(req, orgGovernanceReadPermission, true);
    res.json({ items: await store.listOrgUsers() });
  });

  router.put('/org/users/:userSlug', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceOrgWritePermission);
    const parsed = upsertUserSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(`Invalid user payload: ${parsed.error.message}`);
    }
    const saved = await store.upsertOrgUser({
      userSlug: req.params.userSlug,
      ...parsed.data,
    });
    await notifyCatalogDelta('org-user-upsert', `user:default/${saved.userSlug}`);
    await audit.emit({
      actor,
      action: 'org.user.upsert',
      resourceType: 'org-user',
      resourceId: saved.userSlug,
      environment: 'uat',
      result: 'SUCCESS',
      metadata: {
        enabled: saved.enabled,
        gitlabUsername: saved.gitlabUsername,
        functionalDivisionSlug: saved.functionalDivisionSlug,
      },
    });
    res.json(saved);
  });

  router.get('/org/memberships', async (req, res) => {
    await requirePerm(req, orgGovernanceReadPermission, true);
    res.json({ items: await store.listMemberships() });
  });

  router.put('/org/memberships', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceOrgWritePermission);
    const parsed = upsertMembershipSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(`Invalid membership: ${parsed.error.message}`);
    }
    const saved = await store.upsertMembership(parsed.data);
    await notifyCatalogDelta('org-membership-upsert', `group:default/${saved.unitSlug}`);
    await audit.emit({
      actor,
      action: 'org.membership.upsert',
      resourceType: 'org-membership',
      resourceId: `${saved.unitSlug}:${saved.userSlug}`,
      environment: 'uat',
      result: 'SUCCESS',
      metadata: { memberRole: saved.memberRole },
    });
    res.json(saved);
  });

  router.delete('/org/memberships/:unitSlug/:userSlug', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceOrgWritePermission);
    await store.deleteMembership(req.params.unitSlug, req.params.userSlug);
    await notifyCatalogDelta(
      'org-membership-delete',
      `group:default/${sanitizeEntityName(req.params.unitSlug)}`,
    );
    await audit.emit({
      actor,
      action: 'org.membership.delete',
      resourceType: 'org-membership',
      resourceId: `${req.params.unitSlug}:${req.params.userSlug}`,
      environment: 'uat',
      result: 'SUCCESS',
    });
    res.json({ deleted: true });
  });

  // --- Architecture Domains & Systems ---

  router.get('/architecture/domains', async (req, res) => {
    await requirePerm(req, orgGovernanceReadPermission, true);
    res.json({ items: await store.listDomains() });
  });

  router.put('/architecture/domains/:slug', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceOrgWritePermission);
    const parsed = upsertDomainSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(`Invalid domain payload: ${parsed.error.message}`);
    }
    const saved = await store.upsertDomain({
      slug: req.params.slug,
      ...parsed.data,
    });
    await notifyCatalogDelta('domain-upsert', `domain:default/${saved.slug}`);
    await audit.emit({
      actor,
      action: 'org.domain.upsert',
      resourceType: 'domain',
      resourceId: saved.slug,
      environment: 'uat',
      result: 'SUCCESS',
    });
    res.json(saved);
  });

  router.get('/architecture/systems', async (req, res) => {
    await requirePerm(req, orgGovernanceReadPermission, true);
    res.json({ items: await store.listSystems() });
  });

  router.put('/architecture/systems/:slug', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceOrgWritePermission);
    const parsed = upsertSystemSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(`Invalid system payload: ${parsed.error.message}`);
    }
    const saved = await store.upsertSystem({
      slug: req.params.slug,
      ...parsed.data,
    });
    await notifyCatalogDelta('system-upsert', `system:default/${saved.slug}`);
    await audit.emit({
      actor,
      action: 'org.system.upsert',
      resourceType: 'system',
      resourceId: saved.slug,
      environment: 'uat',
      result: 'SUCCESS',
    });
    res.json(saved);
  });

  // --- Ownership Rules & Claims ---

  router.get('/ownership/rules', async (req, res) => {
    await requirePerm(req, orgGovernanceReadPermission, true);
    res.json({ items: await store.listOwnershipRules() });
  });

  router.post('/ownership/rules', async (req, res) => {
    const { actor } = await requirePerm(
      req,
      orgGovernanceOwnershipWritePermission,
    );
    const parsed = upsertOwnershipRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(`Invalid ownership rule: ${parsed.error.message}`);
    }
    const saved = await store.upsertOwnershipRule({
      ...parsed.data,
      createdBy: actor,
    });
    await notifyCatalogDelta('ownership-rule-upsert');
    await audit.emit({
      actor,
      action: 'org.ownership_rule.upsert',
      resourceType: 'ownership-rule',
      resourceId: String(saved.id),
      environment: 'uat',
      result: 'SUCCESS',
      metadata: {
        matchType: saved.matchType,
        pattern: saved.pattern,
        ownerUnitSlug: saved.ownerUnitSlug,
      },
    });
    res.status(201).json(saved);
  });

  router.put('/ownership/rules/:id', async (req, res) => {
    const { actor } = await requirePerm(
      req,
      orgGovernanceOwnershipWritePermission,
    );
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      throw new InputError('Invalid ownership rule ID');
    }
    const parsed = upsertOwnershipRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(`Invalid ownership rule: ${parsed.error.message}`);
    }
    const saved = await store.upsertOwnershipRule({
      id,
      ...parsed.data,
      createdBy: actor,
    });
    await notifyCatalogDelta('ownership-rule-upsert');
    await audit.emit({
      actor,
      action: 'org.ownership_rule.update',
      resourceType: 'ownership-rule',
      resourceId: String(saved.id),
      environment: 'uat',
      result: 'SUCCESS',
    });
    res.json(saved);
  });

  router.delete('/ownership/rules/:id', async (req, res) => {
    const { actor } = await requirePerm(
      req,
      orgGovernanceOwnershipWritePermission,
    );
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      throw new InputError('Invalid ownership rule ID');
    }
    await store.deleteOwnershipRule(id);
    await notifyCatalogDelta('ownership-rule-delete');
    await audit.emit({
      actor,
      action: 'org.ownership_rule.delete',
      resourceType: 'ownership-rule',
      resourceId: String(id),
      environment: 'uat',
      result: 'SUCCESS',
    });
    res.json({ deleted: true, id });
  });

  router.get('/claims', async (req, res) => {
    await requirePerm(req, orgGovernanceReadPermission, true);
    res.json({ items: await store.listClaims() });
  });

  router.put('/claims/:workloadName', async (req, res) => {
    const { actor } = await requirePerm(
      req,
      orgGovernanceOwnershipWritePermission,
      true,
    );
    const parsed = claimInputSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(`Invalid claim payload: ${parsed.error.message}`);
    }
    const workloadName = sanitizeEntityName(req.params.workloadName);
    const saved = await store.upsertClaim({
      workloadName,
      owner: parsed.data.owner,
      system: parsed.data.system,
      domain: parsed.data.domain,
      architectureLayer: parsed.data.architectureLayer,
      criticality: parsed.data.criticality,
      dataClassification: parsed.data.dataClassification,
      claimedBy: actor,
      claimedAt: new Date().toISOString(),
    });
    await notifyCatalogDelta('claim-upsert', `component:default/${workloadName}`);
    await audit.emit({
      actor,
      action: 'org.workload.claim',
      resourceType: 'component',
      resourceId: workloadName,
      environment: 'uat',
      result: 'SUCCESS',
      metadata: { owner: saved.owner, system: saved.system },
    });
    res.json(saved);
  });

  router.delete('/claims/:workloadName', async (req, res) => {
    const { actor } = await requirePerm(
      req,
      orgGovernanceOwnershipWritePermission,
      true,
    );
    const workloadName = sanitizeEntityName(req.params.workloadName);
    await store.deleteClaim(workloadName);
    await notifyCatalogDelta('claim-delete', `component:default/${workloadName}`);
    await audit.emit({
      actor,
      action: 'org.workload.unclaim',
      resourceType: 'component',
      resourceId: workloadName,
      environment: 'uat',
      result: 'SUCCESS',
    });
    res.json({ deleted: true, workloadName });
  });

  // --- Brownfield Inventory & Audit Queries ---

  router.get('/inventory/components', async (req, res) => {
    await requirePerm(req, orgGovernanceReadPermission, true);
    res.json({ items: await store.listBrownfieldComponents() });
  });

  router.get('/inventory/apis', async (req, res) => {
    await requirePerm(req, orgGovernanceReadPermission, true);
    res.json({ items: await store.listBrownfieldApis() });
  });

  router.get('/inventory/resources', async (req, res) => {
    await requirePerm(req, orgGovernanceReadPermission, true);
    res.json({ items: await store.listBrownfieldResources() });
  });

  router.get('/audit-events', async (req, res) => {
    await requirePerm(req, orgGovernanceAuditReadPermission, true);
    const items = await store.listAuditEvents({
      actor: req.query.actor ? String(req.query.actor) : undefined,
      action: req.query.action ? String(req.query.action) : undefined,
      result: req.query.result ? String(req.query.result) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : 100,
    });
    res.json({ items });
  });

  // --- Migration Status & Trigger ---

  // --- RBAC Management & Permission Matrix Endpoints ---

  router.get('/rbac/permissions', async (req, res) => {
    await requirePerm(req, orgGovernanceRbacReadPermission, true);
    const items = await discoverRegisteredPermissions();
    res.json({ items });
  });

  router.get('/rbac/matrix', async (req, res) => {
    await requirePerm(req, orgGovernanceRbacReadPermission, true);
    const [roles, subjects, policies, permissionsList] = await Promise.all([
      store.listRoles(),
      store.listRoleSubjects(),
      store.listRolePolicies(),
      discoverRegisteredPermissions(),
    ]);
    res.json({
      roles,
      subjects,
      policies,
      permissions: permissionsList,
    });
  });

  router.get('/rbac/roles', async (req, res) => {
    await requirePerm(req, orgGovernanceRbacReadPermission, true);
    res.json({ items: await store.listRoles() });
  });

  router.post('/rbac/roles', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceRbacWritePermission);
    const parsed = upsertRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(`Invalid role payload: ${parsed.error.message}`);
    }
    const roleSlug = sanitizeEntityName(
      parsed.data.roleSlug || parsed.data.title,
    );
    const saved = await store.upsertRole({
      roleSlug,
      title: parsed.data.title,
      description: parsed.data.description ?? null,
      isSystem: false,
    });
    await notifyRbacUpdated('role-created', saved.roleSlug);
    await notifyCatalogDelta('role-created', `group:default/role-${saved.roleSlug}`);
    await audit.emit({
      actor,
      action: 'rbac.role.create',
      resourceType: 'rbac-role',
      resourceId: saved.roleSlug,
      environment: 'uat',
      result: 'SUCCESS',
      metadata: { title: saved.title },
    });
    res.status(201).json(saved);
  });

  router.put('/rbac/roles/:roleSlug', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceRbacWritePermission);
    const parsed = upsertRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(`Invalid role payload: ${parsed.error.message}`);
    }
    const saved = await store.upsertRole({
      roleSlug: req.params.roleSlug,
      title: parsed.data.title,
      description: parsed.data.description,
    });
    await notifyRbacUpdated('role-updated', saved.roleSlug);
    await notifyCatalogDelta('role-updated', `group:default/role-${saved.roleSlug}`);
    await audit.emit({
      actor,
      action: 'rbac.role.update',
      resourceType: 'rbac-role',
      resourceId: saved.roleSlug,
      environment: 'uat',
      result: 'SUCCESS',
    });
    res.json(saved);
  });

  router.delete('/rbac/roles/:roleSlug', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceRbacWritePermission);
    const roleSlug = sanitizeEntityName(req.params.roleSlug);
    try {
      await store.deleteRole(roleSlug);
    } catch (err) {
      throw new InputError(err instanceof Error ? err.message : String(err));
    }
    await notifyRbacUpdated('role-deleted', roleSlug);
    await notifyCatalogDelta('role-deleted', `group:default/role-${roleSlug}`);
    await audit.emit({
      actor,
      action: 'rbac.role.delete',
      resourceType: 'rbac-role',
      resourceId: roleSlug,
      environment: 'uat',
      result: 'SUCCESS',
    });
    res.json({ deleted: true, roleSlug });
  });

  router.put('/rbac/roles/:roleSlug/subjects', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceRbacWritePermission);
    const parsed = upsertRoleSubjectSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(`Invalid subject binding: ${parsed.error.message}`);
    }
    const saved = await store.upsertRoleSubject(
      req.params.roleSlug,
      parsed.data.subjectRef,
    );
    await notifyRbacUpdated('role-subject-added', saved.roleSlug);
    await notifyCatalogDelta('role-subject-added', saved.subjectRef);
    await audit.emit({
      actor,
      action: 'rbac.subject.bind',
      resourceType: 'rbac-role',
      resourceId: saved.roleSlug,
      environment: 'uat',
      result: 'SUCCESS',
      metadata: { subjectRef: saved.subjectRef },
    });
    res.json(saved);
  });

  router.delete('/rbac/roles/:roleSlug/subjects', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceRbacWritePermission);
    const subjectRef = String(
      req.query.subjectRef ?? req.body?.subjectRef ?? '',
    ).trim();
    if (!subjectRef) {
      throw new InputError('subjectRef is required');
    }
    const roleSlug = sanitizeEntityName(req.params.roleSlug);
    await store.deleteRoleSubject(roleSlug, subjectRef);
    await notifyRbacUpdated('role-subject-removed', roleSlug);
    await notifyCatalogDelta('role-subject-removed', subjectRef);
    await audit.emit({
      actor,
      action: 'rbac.subject.unbind',
      resourceType: 'rbac-role',
      resourceId: roleSlug,
      environment: 'uat',
      result: 'SUCCESS',
      metadata: { subjectRef },
    });
    res.json({ deleted: true, roleSlug, subjectRef });
  });

  router.put('/rbac/roles/:roleSlug/policies', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceRbacWritePermission);
    const roleSlug = sanitizeEntityName(req.params.roleSlug);

    if (Array.isArray(req.body?.policies)) {
      const parsed = setRolePoliciesSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new InputError(`Invalid policies payload: ${parsed.error.message}`);
      }
      const items = await store.setRolePolicies(roleSlug, parsed.data.policies);
      await notifyRbacUpdated('role-policies-replaced', roleSlug);
      await audit.emit({
        actor,
        action: 'rbac.policies.replace',
        resourceType: 'rbac-role',
        resourceId: roleSlug,
        environment: 'uat',
        result: 'SUCCESS',
        metadata: { policyCount: items.length },
      });
      res.json({ items });
      return;
    }

    const singleParsed = singleRolePolicySchema.safeParse(req.body);
    if (!singleParsed.success) {
      throw new InputError(
        `Invalid policy payload: ${singleParsed.error.message}`,
      );
    }
    const saved = await store.upsertRolePolicy(
      roleSlug,
      singleParsed.data.permissionName,
      singleParsed.data.effect,
    );
    await notifyRbacUpdated('role-policy-upserted', roleSlug);
    await audit.emit({
      actor,
      action: 'rbac.policy.upsert',
      resourceType: 'rbac-role',
      resourceId: roleSlug,
      environment: 'uat',
      result: 'SUCCESS',
      metadata: {
        permissionName: saved.permissionName,
        effect: saved.effect,
      },
    });
    res.json(saved);
  });

  router.get('/migration/runs', async (req, res) => {
    await requirePerm(req, orgGovernanceReadPermission, true);
    res.json({ items: await store.listMigrationRuns() });
  });

  // --- Governed Non-Prod K8s Clusters & Platform Settings (Secrets Redacted) ---

  router.get('/settings/k8s-clusters', async (req, res) => {
    await requirePerm(req, orgGovernanceRbacReadPermission, true);
    res.json({ items: await store.listGovernedK8sClustersRedacted() });
  });

  router.put('/settings/k8s-clusters/:clusterKey', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceRbacWritePermission);
    const parsed = upsertK8sClusterSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(`Invalid K8s cluster payload: ${parsed.error.message}`);
    }
    const clusterKey = sanitizeEntityName(req.params.clusterKey);
    const saved = await store.upsertGovernedK8sCluster({
      clusterKey,
      ...parsed.data,
    });
    await audit.emit({
      actor,
      action: 'platform.k8s_cluster.upsert',
      resourceType: 'k8s-cluster',
      resourceId: saved.clusterKey,
      environment: 'uat',
      result: 'SUCCESS',
      metadata: {
        apiServer: saved.apiServer,
        authType: saved.authType,
        enabled: saved.enabled,
        credentialsUpdated: Boolean(parsed.data.credentials),
      },
    });
    res.json(saved);
  });

  router.delete('/settings/k8s-clusters/:clusterKey', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceRbacWritePermission);
    const clusterKey = req.params.clusterKey.trim();
    await store.deleteGovernedK8sCluster(clusterKey);
    await audit.emit({
      actor,
      action: 'platform.k8s_cluster.delete',
      resourceType: 'k8s-cluster',
      resourceId: clusterKey,
      environment: 'uat',
      result: 'SUCCESS',
    });
    res.json({ deleted: true, clusterKey });
  });

  router.get('/settings/platform', async (req, res) => {
    await requirePerm(req, orgGovernanceRbacReadPermission, true);
    const [items, versions] = await Promise.all([
      store.listPlatformSettingsRedacted(),
      store.listPlatformSettingVersions(),
    ]);
    res.json({ items, versions });
  });

  router.put('/settings/platform/:settingKey', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceRbacWritePermission);
    const parsed = upsertPlatformSettingSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(
        `Invalid platform setting payload: ${parsed.error.message}`,
      );
    }
    const settingKey = req.params.settingKey.trim();
    if (!settingKey) {
      throw new InputError('settingKey is required');
    }
    await store.upsertPlatformSetting({
      settingKey,
      value: parsed.data.value,
      isSecret: parsed.data.isSecret,
    });
    const allRedacted = await store.listPlatformSettingsRedacted();
    const saved = allRedacted.find(item => item.settingKey === settingKey) ?? {
      settingKey,
      value: parsed.data.isSecret ? '[REDACTED]' : parsed.data.value,
      isSecret: Boolean(parsed.data.isSecret),
      updatedAt: new Date().toISOString(),
    };
    await audit.emit({
      actor,
      action: 'platform.setting.upsert',
      resourceType: 'platform-setting',
      resourceId: settingKey,
      environment: 'uat',
      result: 'SUCCESS',
      metadata: { isSecret: saved.isSecret },
    });
    res.json(saved);
  });

  router.delete('/settings/platform/:settingKey', async (req, res) => {
    const { actor } = await requirePerm(req, orgGovernanceRbacWritePermission);
    const settingKey = req.params.settingKey.trim();
    await store.deletePlatformSetting(settingKey);
    await audit.emit({
      actor,
      action: 'platform.setting.delete',
      resourceType: 'platform-setting',
      resourceId: settingKey,
      environment: 'uat',
      result: 'SUCCESS',
    });
    res.json({ deleted: true, settingKey });
  });

  router.post('/migration/run', async (req, res) => {
    const { actor } = await requirePerm(
      req,
      orgGovernanceMigrationExecutePermission,
      true,
    );
    const force = Boolean(req.body?.force);
    const legacyKey =
      config.getOptionalString('orgGovernance.legacyEncryptionKey') ??
      process.env.LEGACY_PORTAL_ENCRYPTION_KEY;
    const existingClaims = await fetchExistingUatClaims({ discovery, auth });

    const migrator = new LegacyPortalMigrator({
      sourceDb,
      store,
      legacyEncryptionKey: legacyKey,
      force,
      existingClaims,
      onImportUserConnections: items =>
        forwardLegacyUserConnections({ discovery, auth, logger }, items),
      logger,
    });

    const summary = await migrator.run();
    await notifyCatalogDelta('legacy-migration-completed');
    await audit.emit({
      actor,
      action: 'org.migration.run',
      resourceType: 'legacy-portal',
      resourceId: summary.runId,
      environment: 'uat',
      result: summary.status === 'failed' ? 'FAILURE' : 'SUCCESS',
      metadata: {
        status: summary.status,
        checksum: summary.checksum,
      },
    });
    res.json(summary);
  });

  router.use((_req, _res, next) => {
    next(new NotFoundError('Unknown org-governance endpoint'));
  });

  return router;
}
