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
import { sanitizeEntityName } from '@internal/shared-types';
import {
  LegacyPortalMigrator,
  LegacyUserConnectionImportItem,
} from './legacyMigration';
import { OrgGovernanceStore, WorkloadClaimDto } from './store';

export const ORG_GOVERNANCE_CATALOG_DELTA_TOPIC =
  'org-governance.catalog-delta';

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

const upsertUnitSchema = z.object({
  unitType: z.enum(['division', 'department', 'squad']),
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

  // --- Summary & Org Hierarchy Endpoints ---

  router.get('/summary', async (req, res) => {
    await requirePerm(req, orgGovernanceReadPermission, true);
    res.json(await store.getSummaryStats());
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

  router.get('/migration/runs', async (req, res) => {
    await requirePerm(req, orgGovernanceReadPermission, true);
    res.json({ items: await store.listMigrationRuns() });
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
