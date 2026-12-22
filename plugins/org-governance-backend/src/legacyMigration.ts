import crypto from 'node:crypto';
import type { Knex } from 'knex';
import {
  GovernedK8sContextItem,
  LegacyMigrationSummary,
  RbacPolicyEffect,
} from '@internal/shared-types';
import {
  decryptLegacyEncValue,
  isLegacyEncryptedString,
  isSensitiveKeyName,
  redactSensitiveObject,
} from './crypto';
import {
  normalizeSlug,
  OrgGovernanceStore,
  WorkloadClaimDto,
} from './store';

export interface LegacyUserConnectionImportItem {
  userEntityRef: string;
  provider: 'gitlab' | 'jira' | 'argocd' | 'jenkins' | 'linearb' | 'splunk';
  baseUrl?: string;
  username?: string;
  token?: string;
  configJson?: Record<string, unknown>;
  status?: 'NOT_CONFIGURED' | 'CONNECTED' | 'EXPIRED';
  lastError?: string;
}

export interface LegacyMigrationOptions {
  sourceDb: Knex;
  store: OrgGovernanceStore;
  sourceSchema?: string;
  legacyEncryptionKey?: string;
  force?: boolean;
  existingClaims?: WorkloadClaimDto[];
  onImportUserConnections?: (
    items: LegacyUserConnectionImportItem[],
  ) => Promise<number>;
  logger?: {
    info(message: string, meta?: any): void;
    warn(message: string, meta?: any): void;
  };
}

function isPostgres(db: Knex): boolean {
  const client = String(
    (db as unknown as { client?: { config?: { client?: string } } })?.client
      ?.config?.client ?? '',
  ).toLowerCase();
  return client.includes('pg') || client.includes('postgres');
}

function isMissingTable(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | undefined;
  if (e?.code === '42P01') return true;
  const msg = String(e?.message ?? '');
  return /no such table|does not exist|relation .* does not exist/i.test(msg);
}

function splitListField(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map(v => String(v ?? '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed.map(v => String(v ?? '').trim()).filter(Boolean);
        }
      } catch {
        // fall through to comma split
      }
    }
    return trimmed
      .split(/[,;\n]+/)
      .map(s => s.trim())
      .filter(Boolean);
  }
  return [];
}

function parseJsonObjectSafe(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function mapLegacyRoleSlug(roleName: string | null | undefined): string {
  const r = String(roleName ?? '').trim().toLowerCase();
  if (!r) return 'developer';
  if (r === 'admin' || r === 'superadmin' || r === 'platform-admin') {
    return 'platform-admin';
  }
  if (r === 'architect' || r === 'architecture') {
    return 'architect';
  }
  if (r === 'lead' || r === 'squad-lead' || r === 'tech-lead') {
    return 'squad-lead';
  }
  if (r === 'viewer' || r === 'readonly' || r === 'read-only') {
    return 'viewer';
  }
  if (r === 'developer' || r === 'user' || r === 'member') {
    return 'developer';
  }
  return normalizeSlug(r);
}

const LEGACY_MODULE_PERMISSION_MAP: Record<
  string,
  { view: string[]; use: string[] }
> = {
  catalog: {
    view: ['catalog.entity.read', 'catalog.location.read'],
    use: ['catalog.entity.create', 'catalog.entity.refresh'],
  },
  apis: {
    view: ['catalog.entity.read'],
    use: ['catalog.entity.refresh'],
  },
  k8s: {
    view: ['kubernetes.clusters.read', 'kubernetes.resources.read', 'uat.k8s.read'],
    use: ['kubernetes.proxy', 'uat.k8s.claim'],
  },
  kubernetes: {
    view: ['kubernetes.clusters.read', 'kubernetes.resources.read', 'uat.k8s.read'],
    use: ['kubernetes.proxy', 'uat.k8s.claim'],
  },
  argocd: {
    view: ['argocd.view.read'],
    use: ['argocd.view.read'],
  },
  jenkins: {
    view: ['jenkins.read'],
    use: ['jenkins.execute'],
  },
  vault: {
    view: ['vault.read'],
    use: ['vault.read'],
  },
  logs: {
    view: ['ops.logs.read'],
    use: ['ops.logs.read'],
  },
  dora: {
    view: ['ops.integrations.read'],
    use: ['ops.integrations.read'],
  },
  jira: {
    view: ['ops.integrations.read', 'user.connections.read'],
    use: ['user.connections.write'],
  },
  scaffolder: {
    view: ['scaffolder.template.parameter.read', 'scaffolder.task.read'],
    use: ['scaffolder.task.create', 'scaffolder.action.execute'],
  },
  governance: {
    view: ['org.governance.read', 'org.governance.audit.read'],
    use: ['org.governance.org.write', 'org.governance.ownership.write'],
  },
  rbac: {
    view: ['org.governance.rbac.read'],
    use: ['org.governance.rbac.write'],
  },
};

function looksLikeDivisionUnit(domainName: string, title?: string): boolean {
  const combined = `${domainName} ${title ?? ''}`.toLowerCase();
  return /division|department|center|centre|block|office|^it-/.test(combined);
}

export class LegacyPortalMigrator {
  private readonly useSchema: boolean;
  private readonly schemaName: string;

  constructor(private readonly options: LegacyMigrationOptions) {
    this.schemaName = options.sourceSchema ?? 'public';
    this.useSchema = isPostgres(options.sourceDb);
  }

  private tableQuery(tableName: string): Knex.QueryBuilder {
    return this.useSchema
      ? this.options.sourceDb.withSchema(this.schemaName).from(tableName)
      : this.options.sourceDb.from(tableName);
  }

  private async readRowsSafe<T = any>(tableName: string): Promise<T[]> {
    try {
      return (await this.tableQuery(tableName).select('*')) as T[];
    } catch (err) {
      if (isMissingTable(err)) {
        return [];
      }
      throw err;
    }
  }

  private decryptFieldIfNeeded(raw: unknown): {
    value?: string;
    wasEncrypted: boolean;
    keyMissingOrFailed: boolean;
  } {
    if (raw === null || raw === undefined) {
      return { value: undefined, wasEncrypted: false, keyMissingOrFailed: false };
    }
    const str = String(raw);
    if (!str.trim()) {
      return { value: undefined, wasEncrypted: false, keyMissingOrFailed: false };
    }
    if (!isLegacyEncryptedString(str)) {
      return { value: str, wasEncrypted: false, keyMissingOrFailed: false };
    }
    const res = decryptLegacyEncValue(str, this.options.legacyEncryptionKey);
    if (res.status === 'decrypted') {
      return { value: res.value, wasEncrypted: true, keyMissingOrFailed: false };
    }
    return { value: undefined, wasEncrypted: true, keyMissingOrFailed: true };
  }

  async run(): Promise<LegacyMigrationSummary> {
    const { store, logger } = this.options;
    await store.ensureSchema();
    const startedAt = new Date().toISOString();
    const runId = crypto.randomUUID();

    // Load all 28 active legacy domain tables from erd.md
    // (portal_sessions is ephemeral & skipped; backstage_backend_public_keys__* untouched)
    const [
      platformDomains,
      platformGroups,
      squads,
      platformSystems,
      platformSystemProjects,
      squadComponentAssignments,
      portalUsers,
      portalSsoUsers,
      squadGitUsers,
      infoPersonal,
      portalRoles,
      portalUserRoles,
      portalModules,
      portalUserModules,
      portalUserProjects,
      components,
      componentDocLinks,
      apis,
      gitlabCatalog,
      portalK8sClusters,
      portalK8sContexts,
      portalUserCreds,
      portalUserJiraConfigs,
      infoSystems,
      portalSettings,
      portalSettingVersions,
      portalAudit,
    ] = await Promise.all([
      this.readRowsSafe('platform_domains'),
      this.readRowsSafe('platform_groups'),
      this.readRowsSafe('squads'),
      this.readRowsSafe('platform_systems'),
      this.readRowsSafe('platform_system_projects'),
      this.readRowsSafe('squad_component_assignments'),
      this.readRowsSafe('portal_users'),
      this.readRowsSafe('portal_sso_users'),
      this.readRowsSafe('squad_git_users'),
      this.readRowsSafe('info_personal'),
      this.readRowsSafe('portal_roles'),
      this.readRowsSafe('portal_user_roles'),
      this.readRowsSafe('portal_modules'),
      this.readRowsSafe('portal_user_modules'),
      this.readRowsSafe('portal_user_projects'),
      this.readRowsSafe('components'),
      this.readRowsSafe('component_doc_links'),
      this.readRowsSafe('apis'),
      this.readRowsSafe('gitlab_catalog'),
      this.readRowsSafe('portal_k8s_clusters'),
      this.readRowsSafe('portal_k8s_contexts'),
      this.readRowsSafe('portal_user_integration_credentials'),
      this.readRowsSafe('portal_user_jira_config'),
      this.readRowsSafe('info_systems'),
      this.readRowsSafe('portal_settings'),
      this.readRowsSafe('portal_setting_versions'),
      this.readRowsSafe('portal_audit'),
    ]);

    const existingClaims = this.options.existingClaims ?? [];

    const tableCounts: Record<string, number> = {
      platform_domains: platformDomains.length,
      platform_groups: platformGroups.length,
      squads: squads.length,
      platform_systems: platformSystems.length,
      platform_system_projects: platformSystemProjects.length,
      squad_component_assignments: squadComponentAssignments.length,
      catalog_claims: existingClaims.length,
      portal_users: portalUsers.length,
      portal_sso_users: portalSsoUsers.length,
      squad_git_users: squadGitUsers.length,
      info_personal: infoPersonal.length,
      portal_sessions_skipped: 0,
      portal_roles: portalRoles.length,
      portal_user_roles: portalUserRoles.length,
      portal_modules: portalModules.length,
      portal_user_modules: portalUserModules.length,
      portal_user_projects: portalUserProjects.length,
      components: components.length,
      component_doc_links: componentDocLinks.length,
      apis: apis.length,
      gitlab_catalog: gitlabCatalog.length,
      portal_k8s_clusters: portalK8sClusters.length,
      portal_k8s_contexts: portalK8sContexts.length,
      portal_user_integration_credentials: portalUserCreds.length,
      portal_user_jira_config: portalUserJiraConfigs.length,
      info_systems: infoSystems.length,
      portal_settings: portalSettings.length,
      portal_setting_versions: portalSettingVersions.length,
      portal_audit: portalAudit.length,
    };

    const checksumPayload = JSON.stringify(tableCounts);
    const checksum = crypto
      .createHash('sha256')
      .update(checksumPayload, 'utf8')
      .digest('hex');

    const latestRuns = await store.listMigrationRuns();
    const lastCompleted = latestRuns.find(r => r.status === 'completed');
    if (!this.options.force && lastCompleted?.checksum === checksum) {
      const skipped: LegacyMigrationSummary = {
        runId,
        checksum,
        status: 'skipped_unchanged',
        tableCounts,
        gitlabCatalogArchive: lastCompleted.gitlabCatalogArchive ?? null,
        startedAt,
        finishedAt: new Date().toISOString(),
      };
      await store.recordMigrationRun(skipped);
      return skipped;
    }

    try {
      // 1. platform_domains -> arch_domains (+ division org_units when referenced by groups/HR)
      const domainSystemPairs: Array<{ domainSlug: string; systemSlug: string }> =
        [];
      const groupsByDomain = new Set(
        platformGroups
          .map(g => (g.domain_name ? normalizeSlug(g.domain_name) : ''))
          .filter(Boolean),
      );

      for (const dom of platformDomains) {
        const slug = normalizeSlug(dom.name);
        const ownerUnitSlug = dom.owner ? normalizeSlug(dom.owner) : null;
        await store.upsertDomain({
          slug,
          title: dom.title || dom.name,
          description: dom.description ?? null,
          ownerUnitSlug,
        });

        if (
          groupsByDomain.has(slug) ||
          looksLikeDivisionUnit(dom.name, dom.title)
        ) {
          await store.upsertOrgUnit({
            slug,
            unitType: 'division',
            parentSlug: null,
            title: dom.title || dom.name,
            description: dom.description ?? null,
            defaultDomainSlug: slug,
          });
        }

        for (const sysRaw of splitListField(dom.systems)) {
          domainSystemPairs.push({
            domainSlug: slug,
            systemSlug: normalizeSlug(sysRaw),
          });
        }
      }

      // 2. platform_groups -> department org_units
      for (const grp of platformGroups) {
        const slug = normalizeSlug(grp.name);
        const parentDomainSlug = grp.domain_name
          ? normalizeSlug(grp.domain_name)
          : null;
        if (parentDomainSlug) {
          // Ensure parent division unit exists
          await store.upsertOrgUnit({
            slug: parentDomainSlug,
            unitType: 'division',
            title: grp.domain_name,
            defaultDomainSlug: parentDomainSlug,
          });
        }
        await store.upsertOrgUnit({
          slug,
          unitType: 'department',
          parentSlug: parentDomainSlug,
          title: grp.title || grp.name,
          description: grp.description ?? null,
          defaultDomainSlug: parentDomainSlug,
        });
      }

      // 4. platform_systems -> arch_systems (all 84 systems)
      for (const sys of platformSystems) {
        const slug = normalizeSlug(sys.name);
        await store.upsertSystem({
          slug,
          domainSlug: sys.domain_name ? normalizeSlug(sys.domain_name) : null,
          title: sys.title || sys.name,
          description: sys.description ?? null,
        });
      }

      // Apply domain -> systems backfill from platform_domains.systems
      for (const pair of domainSystemPairs) {
        await store.upsertSystem({
          slug: pair.systemSlug,
          domainSlug: pair.domainSlug,
        });
      }

      // 3. squads -> squad org_units + arch_systems.owner_unit_slug + gitlab_path_glob ownership_rules
      const squadOwnerLeadHint = new Map<string, string>();
      for (const sq of squads) {
        const squadSlug = normalizeSlug(sq.name);
        const parentSlug = sq.group_name
          ? normalizeSlug(sq.group_name)
          : sq.domain_name
            ? normalizeSlug(sq.domain_name)
            : null;
        const defaultDomainSlug = sq.domain_name
          ? normalizeSlug(sq.domain_name)
          : null;

        if (parentSlug && !sq.group_name && sq.domain_name) {
          await store.upsertOrgUnit({
            slug: parentSlug,
            unitType: 'division',
            title: sq.domain_name,
            defaultDomainSlug,
          });
        }

        await store.upsertOrgUnit({
          slug: squadSlug,
          unitType: 'squad',
          parentSlug,
          title: sq.name,
          defaultDomainSlug,
        });

        if (sq.owner && String(sq.owner).trim()) {
          squadOwnerLeadHint.set(squadSlug, String(sq.owner).trim());
        }

        const squadSystems = splitListField(sq.system);
        for (const sysRaw of squadSystems) {
          await store.upsertSystem({
            slug: normalizeSlug(sysRaw),
            domainSlug: defaultDomainSlug,
            ownerUnitSlug: squadSlug,
          });
        }

        const primarySystem = squadSystems[0]
          ? normalizeSlug(squadSystems[0])
          : null;
        const patterns = splitListField(sq.project_patterns);
        for (const pat of patterns) {
          const glob = pat.includes('*') ? pat : `${pat.replace(/\/+$/, '')}/**`;
          await store.upsertOwnershipRule({
            matchType: 'gitlab_path_glob',
            pattern: glob,
            ownerUnitSlug: squadSlug,
            systemSlug: primarySystem,
            domainSlug: defaultDomainSlug,
            priority: 50,
            createdBy: 'migrate:legacy-portal',
          });
        }
      }

      // 5. platform_system_projects -> gitlab_path_glob rules mapping project_path -> system_slug
      for (const sp of platformSystemProjects) {
        if (!sp.project_path || !sp.system_name) continue;
        await store.upsertOwnershipRule({
          matchType: 'gitlab_path_glob',
          pattern: String(sp.project_path).trim(),
          systemSlug: normalizeSlug(sp.system_name),
          priority: 60,
          createdBy: 'migrate:legacy-portal',
        });
      }

      // 6. squad_component_assignments + catalog_claims -> exact_component ownership_rules
      const componentOwnerSquadBySlug = new Map<string, string>();
      for (const assign of squadComponentAssignments) {
        if (!assign.squad_name || !assign.component_name) continue;
        const squadSlug = normalizeSlug(assign.squad_name);
        const compSlug = normalizeSlug(assign.component_name);
        await store.upsertOrgUnit({
          slug: squadSlug,
          unitType: 'squad',
          title: assign.squad_name,
        });
        await store.upsertOwnershipRule({
          matchType: 'exact_component',
          pattern: compSlug,
          ownerUnitSlug: squadSlug,
          priority: 100,
          createdBy: 'migrate:legacy-portal',
        });
        componentOwnerSquadBySlug.set(compSlug, squadSlug);
      }

      for (const claim of existingClaims) {
        await store.upsertClaim(claim);
      }

      // 7, 8, 9, 10. Users & Memberships (portal_users, portal_sso_users, squad_git_users, info_personal)
      const legacyUsernameToUserSlug = new Map<string, string>();
      const resolveCanonicalUserSlug = (rawUsername: string, email?: string | null) => {
        const key = rawUsername.trim().toLowerCase();
        const hit = legacyUsernameToUserSlug.get(key);
        if (hit) return hit;
        if (email) {
          const emailKey = email.trim().toLowerCase();
          const emailHit = legacyUsernameToUserSlug.get(emailKey);
          if (emailHit) return emailHit;
        }
        const candidate = email && email.includes('@')
          ? normalizeSlug(email.split('@')[0])
          : normalizeSlug(rawUsername.split('@')[0] || rawUsername);
        return candidate;
      };

      for (const pu of portalUsers) {
        const rawUsername = String(pu.username ?? '').trim();
        if (!rawUsername) continue;
        const email = rawUsername.includes('@')
          ? rawUsername.toLowerCase()
          : null;
        const slug = resolveCanonicalUserSlug(rawUsername, email);
        const saved = await store.upsertOrgUser({
          userSlug: slug,
          email,
          displayName: rawUsername,
          passwordHash: pu.password ? String(pu.password) : null,
          enabled: pu.enabled !== undefined ? Boolean(pu.enabled) : true,
        });
        legacyUsernameToUserSlug.set(rawUsername.toLowerCase(), saved.userSlug);
        if (saved.email) {
          legacyUsernameToUserSlug.set(saved.email.toLowerCase(), saved.userSlug);
        }
      }

      for (const sso of portalSsoUsers) {
        const rawUsername = String(sso.username ?? sso.email ?? sso.subject ?? '').trim();
        if (!rawUsername) continue;
        const email = sso.email
          ? String(sso.email).trim().toLowerCase()
          : rawUsername.includes('@')
            ? rawUsername.toLowerCase()
            : null;
        const slug = resolveCanonicalUserSlug(rawUsername, email);
        const saved = await store.upsertOrgUser({
          userSlug: slug,
          email,
          displayName: sso.display_name || rawUsername,
          entraOid: sso.subject ? String(sso.subject).trim() : null,
          firstLoginAt: sso.first_login_at ?? null,
          lastLoginAt: sso.last_login_at ?? null,
        });
        legacyUsernameToUserSlug.set(rawUsername.toLowerCase(), saved.userSlug);
        if (email) legacyUsernameToUserSlug.set(email, saved.userSlug);
      }

      const userSquadMemberships = new Map<string, Set<string>>();
      const addMembershipMemory = (userSlug: string, unitSlug: string) => {
        const set = userSquadMemberships.get(userSlug) ?? new Set<string>();
        set.add(unitSlug);
        userSquadMemberships.set(userSlug, set);
      };

      for (const gitUser of squadGitUsers) {
        const rawGitUsername = String(gitUser.username ?? '').trim();
        const email = gitUser.email
          ? String(gitUser.email).trim().toLowerCase()
          : null;
        if (!rawGitUsername && !email) continue;
        const slug = resolveCanonicalUserSlug(rawGitUsername || email!, email);
        const saved = await store.upsertOrgUser({
          userSlug: slug,
          email,
          displayName: gitUser.name || rawGitUsername || slug,
          gitlabUserId:
            gitUser.gitlab_user_id !== null && gitUser.gitlab_user_id !== undefined
              ? Number(gitUser.gitlab_user_id)
              : null,
          gitlabUsername: rawGitUsername || null,
          gitlabWebUrl: gitUser.web_url ?? null,
        });
        if (rawGitUsername) {
          legacyUsernameToUserSlug.set(rawGitUsername.toLowerCase(), saved.userSlug);
        }
        if (email) {
          legacyUsernameToUserSlug.set(email, saved.userSlug);
        }

        if (gitUser.squad_name) {
          const squadSlug = normalizeSlug(gitUser.squad_name);
          await store.upsertOrgUnit({
            slug: squadSlug,
            unitType: 'squad',
            title: gitUser.squad_name,
          });
          const leadHint = squadOwnerLeadHint.get(squadSlug)?.toLowerCase();
          const isLead =
            Boolean(leadHint) &&
            (leadHint === saved.userSlug ||
              leadHint === rawGitUsername.toLowerCase() ||
              (email && leadHint === email));
          await store.upsertMembership({
            unitSlug: squadSlug,
            userSlug: saved.userSlug,
            memberRole: isLead ? 'squad_lead' : 'member',
          });
          addMembershipMemory(saved.userSlug, squadSlug);
        }
      }

      for (const info of infoPersonal) {
        const rawUsername = String(info.username ?? info.email ?? '').trim();
        if (!rawUsername) continue;
        const email = info.email
          ? String(info.email).trim().toLowerCase()
          : rawUsername.includes('@')
            ? rawUsername.toLowerCase()
            : null;
        const slug = resolveCanonicalUserSlug(rawUsername, email);
        const saved = await store.upsertOrgUser({
          userSlug: slug,
          email,
          displayName: info.display_name || rawUsername,
          notes: info.notes ?? null,
        });
        legacyUsernameToUserSlug.set(rawUsername.toLowerCase(), saved.userSlug);
        if (email) legacyUsernameToUserSlug.set(email, saved.userSlug);

        for (const sqName of splitListField(info.squads)) {
          const squadSlug = normalizeSlug(sqName);
          await store.upsertOrgUnit({
            slug: squadSlug,
            unitType: 'squad',
            title: sqName,
          });
          await store.upsertMembership({
            unitSlug: squadSlug,
            userSlug: saved.userSlug,
            memberRole: 'member',
          });
          addMembershipMemory(saved.userSlug, squadSlug);
        }
      }

      // Also link squad.owner leads if not yet in squad_git_users
      for (const [squadSlug, ownerRaw] of squadOwnerLeadHint.entries()) {
        const leadSlug = resolveCanonicalUserSlug(
          ownerRaw,
          ownerRaw.includes('@') ? ownerRaw : null,
        );
        const users = await store.listOrgUsers();
        if (users.some(u => u.userSlug === leadSlug)) {
          await store.upsertMembership({
            unitSlug: squadSlug,
            userSlug: leadSlug,
            memberRole: 'squad_lead',
          });
          addMembershipMemory(leadSlug, squadSlug);
        }
      }

      // 12 & 13. portal_roles + portal_user_roles (+ portal_users.role fallback)
      const builtInSlugs = new Set([
        'platform-admin',
        'architect',
        'squad-lead',
        'developer',
        'viewer',
      ]);
      for (const pr of portalRoles) {
        const mapped = mapLegacyRoleSlug(pr.role_name);
        if (!builtInSlugs.has(mapped)) {
          await store.upsertRole({
            roleSlug: mapped,
            title: pr.role_name,
            description: pr.description ?? null,
            isSystem: false,
          });
        }
      }

      const assignedRoleByUser = new Map<string, string>();
      for (const pur of portalUserRoles) {
        if (!pur.username || !pur.role_name) continue;
        const userSlug = resolveCanonicalUserSlug(String(pur.username));
        const roleSlug = mapLegacyRoleSlug(pur.role_name);
        await store.upsertRoleSubject(roleSlug, `user:default/${userSlug}`);
        assignedRoleByUser.set(userSlug, roleSlug);
      }
      for (const pu of portalUsers) {
        if (!pu.username) continue;
        const userSlug = resolveCanonicalUserSlug(String(pu.username));
        if (!assignedRoleByUser.has(userSlug) && pu.role) {
          const roleSlug = mapLegacyRoleSlug(pu.role);
          await store.upsertRoleSubject(roleSlug, `user:default/${userSlug}`);
          assignedRoleByUser.set(userSlug, roleSlug);
        }
      }

      // 14 & 15. portal_modules + portal_user_modules (+ portal_users.allowed_sections)
      const overridesByUser = new Map<
        string,
        Map<string, RbacPolicyEffect>
      >();
      for (const pum of portalUserModules) {
        if (!pum.username || !pum.module_key) continue;
        const userSlug = resolveCanonicalUserSlug(String(pum.username));
        const modKey = String(pum.module_key).trim().toLowerCase();
        const mapping = LEGACY_MODULE_PERMISSION_MAP[modKey];
        if (!mapping) continue;
        const map =
          overridesByUser.get(userSlug) ?? new Map<string, RbacPolicyEffect>();
        if (pum.can_view === false) {
          for (const p of mapping.view) map.set(p, 'deny');
        } else if (pum.can_view === true) {
          for (const p of mapping.view) map.set(p, 'allow');
        }
        if (pum.can_use === true) {
          for (const p of mapping.use) map.set(p, 'allow');
        }
        if (map.size > 0) {
          overridesByUser.set(userSlug, map);
        }
      }

      for (const [userSlug, permEffects] of overridesByUser.entries()) {
        const customRoleSlug = normalizeSlug(`legacy-mod-${userSlug}`);
        await store.upsertRole({
          roleSlug: customRoleSlug,
          title: `Legacy Module Access (${userSlug})`,
          description:
            'Automatically migrated per-user module permissions from portal_user_modules.',
          isSystem: false,
        });
        await store.upsertRoleSubject(
          customRoleSlug,
          `user:default/${userSlug}`,
        );
        await store.setRolePolicies(
          customRoleSlug,
          Array.from(permEffects.entries()).map(([permissionName, effect]) => ({
            permissionName,
            effect,
          })),
        );
      }

      // 17 & 18. components (1,686 rows) + component_doc_links
      const rawComponentNameToSlug = new Map<string, string>();
      const projectPathToComponentSlug = new Map<string, string>();

      for (const comp of components) {
        if (!comp.name) continue;
        const slug = await store.upsertBrownfieldComponent({
          rawName: String(comp.name),
          title: comp.title ?? comp.name,
          componentType: comp.type ?? 'service',
          description: comp.description ?? null,
          legacyOwner: comp.owner ?? null,
          legacySystem: comp.system ?? null,
          projectPath: comp.project_path ?? null,
          catalogBranch: comp.catalog_branch ?? null,
          latestPushBy: comp.latest_push_by ?? null,
          latestPushEmail: comp.latest_push_email ?? null,
          latestPushAt: comp.latest_push_at ?? null,
          latestPushBranch: comp.latest_push_branch ?? null,
          versionTag: comp.version_tag ?? null,
          importedProjects: comp.imported_projects,
          dependencyGraph: comp.dependency_graph,
        });
        rawComponentNameToSlug.set(String(comp.name).toLowerCase(), slug);
        if (comp.project_path) {
          projectPathToComponentSlug.set(
            String(comp.project_path).trim().toLowerCase(),
            slug,
          );
        }
      }

      for (const link of componentDocLinks) {
        if (!link.component_name || !link.url) continue;
        const compSlug =
          rawComponentNameToSlug.get(String(link.component_name).toLowerCase()) ??
          normalizeSlug(String(link.component_name));
        await store.upsertBrownfieldComponentLink({
          componentSlug: compSlug,
          title: link.title || link.url,
          url: String(link.url),
          icon: link.icon ?? null,
        });
      }

      // 19. apis (5,555 rows)
      for (const api of apis) {
        if (!api.name) continue;
        const sourceSlug = api.source_component
          ? rawComponentNameToSlug.get(
              String(api.source_component).toLowerCase(),
            ) ?? normalizeSlug(String(api.source_component))
          : null;
        await store.upsertBrownfieldApi({
          rawName: String(api.name),
          title: api.title ?? api.name,
          apiType: api.type ?? 'openapi',
          sourceComponentSlug: sourceSlug,
          legacySystem: api.system ?? null,
          projectPath: api.project_path ?? null,
          urlList: api.url_list,
          urlDetails: api.url_details,
        });
      }

      // 16. portal_user_projects -> cross-squad contributor_refs on ownership_rules
      const contributorsByTarget = new Map<
        string,
        { matchType: 'exact_component' | 'gitlab_path_glob'; pattern: string; refs: Set<string> }
      >();
      for (const pup of portalUserProjects) {
        if (!pup.username || (!pup.can_edit && !pup.can_use)) continue;
        const userSlug = resolveCanonicalUserSlug(String(pup.username));
        const rawComp = String(pup.component_name ?? '').trim();
        const rawPath = String(pup.project_path ?? '').trim();
        const compSlug = rawComp
          ? rawComponentNameToSlug.get(rawComp.toLowerCase()) ??
            normalizeSlug(rawComp)
          : rawPath
            ? projectPathToComponentSlug.get(rawPath.toLowerCase())
            : undefined;

        if (compSlug) {
          const ownerSquad = componentOwnerSquadBySlug.get(compSlug);
          const userSquads = userSquadMemberships.get(userSlug);
          if (ownerSquad && userSquads?.has(ownerSquad)) {
            // Same-squad ownership already covered by IS_ENTITY_OWNER
            continue;
          }
          const key = `exact_component:${compSlug}`;
          const entry = contributorsByTarget.get(key) ?? {
            matchType: 'exact_component' as const,
            pattern: compSlug,
            refs: new Set<string>(),
          };
          entry.refs.add(`user:default/${userSlug}`);
          contributorsByTarget.set(key, entry);
        } else if (rawPath) {
          const key = `gitlab_path_glob:${rawPath}`;
          const entry = contributorsByTarget.get(key) ?? {
            matchType: 'gitlab_path_glob' as const,
            pattern: rawPath,
            refs: new Set<string>(),
          };
          entry.refs.add(`user:default/${userSlug}`);
          contributorsByTarget.set(key, entry);
        }
      }

      for (const item of contributorsByTarget.values()) {
        await store.upsertOwnershipRule({
          matchType: item.matchType,
          pattern: item.pattern,
          contributorRefs: Array.from(item.refs),
          createdBy: 'migrate:legacy-portal',
        });
      }

      // 20. gitlab_catalog -> archive latest scan metadata
      let gitlabCatalogArchive: Record<string, unknown> | null = null;
      if (gitlabCatalog.length > 0) {
        const sorted = [...gitlabCatalog].sort(
          (a, b) => Number(b.id ?? 0) - Number(a.id ?? 0),
        );
        const latest = sorted[0];
        gitlabCatalogArchive = {
          id: latest.id,
          status: latest.status,
          componentCount: latest.component_count,
          apiCount: latest.api_count,
          addedCount: latest.added_count,
          updatedCount: latest.updated_count,
          removedCount: latest.removed_count,
          startedAt: latest.started_at,
          finishedAt: latest.finished_at,
        };
      }

      // 21 & 22. portal_k8s_clusters + portal_k8s_contexts -> governed_k8s_clusters
      const contextsByCluster = new Map<string, GovernedK8sContextItem[]>();
      for (const ctx of portalK8sContexts) {
        if (!ctx.cluster_key || !ctx.context_name) continue;
        const key = String(ctx.cluster_key).trim();
        const list = contextsByCluster.get(key) ?? [];
        list.push({
          contextName: String(ctx.context_name),
          namespace: ctx.namespace ?? null,
          kubeUser: ctx.kube_user ?? null,
          isDefault: Boolean(ctx.is_default),
          enabled: ctx.enabled !== undefined ? Boolean(ctx.enabled) : true,
        });
        contextsByCluster.set(key, list);
      }

      for (const cluster of portalK8sClusters) {
        if (!cluster.cluster_key) continue;
        const clusterKey = String(cluster.cluster_key).trim();
        const token = this.decryptFieldIfNeeded(cluster.token).value;
        const clientCert = this.decryptFieldIfNeeded(cluster.client_cert).value;
        const clientKey = this.decryptFieldIfNeeded(cluster.client_key).value;
        const kubeconfig = this.decryptFieldIfNeeded(cluster.kubeconfig).value;

        await store.upsertGovernedK8sCluster({
          clusterKey,
          displayName: cluster.display_name ?? clusterKey,
          apiServer: String(cluster.api_server ?? ''),
          authType: cluster.auth_type ?? 'service_account',
          defaultNamespace: cluster.default_namespace ?? null,
          caCert: cluster.ca_cert ?? null,
          credentials: {
            token,
            clientCert,
            clientKey,
            kubeconfig,
          },
          meshNamespaces: splitListField(cluster.mesh_namespaces),
          contexts: contextsByCluster.get(clusterKey) ?? [],
          metadata: parseJsonObjectSafe(cluster.metadata),
          skipTlsVerify: Boolean(cluster.skip_tls_verify),
          enabled: cluster.enabled !== undefined ? Boolean(cluster.enabled) : true,
        });
      }

      // 23 & 24. portal_user_integration_credentials + portal_user_jira_config -> user_connections
      const jiraConfigByUserSlug = new Map<string, Record<string, unknown>>();
      for (const jc of portalUserJiraConfigs) {
        if (!jc.username) continue;
        const userSlug = resolveCanonicalUserSlug(String(jc.username));
        jiraConfigByUserSlug.set(userSlug, parseJsonObjectSafe(jc.config));
      }

      const connectionItems: LegacyUserConnectionImportItem[] = [];
      const seenJiraUsers = new Set<string>();
      for (const cred of portalUserCreds) {
        if (!cred.username || !cred.integration) continue;
        const providerRaw = String(cred.integration).trim().toLowerCase();
        if (
          providerRaw !== 'gitlab' &&
          providerRaw !== 'jira' &&
          providerRaw !== 'argocd' &&
          providerRaw !== 'jenkins' &&
          providerRaw !== 'linearb' &&
          providerRaw !== 'splunk'
        ) {
          continue;
        }
        const userSlug = resolveCanonicalUserSlug(String(cred.username));
        const userEntityRef = `user:default/${userSlug}`;
        const parsedCreds = parseJsonObjectSafe(cred.credentials);
        const rawSecret =
          parsedCreds.token ??
          parsedCreds.apiToken ??
          parsedCreds.password ??
          parsedCreds.personalAccessToken ??
          parsedCreds.apiKey;
        const dec = this.decryptFieldIfNeeded(rawSecret);
        const baseUrl =
          typeof parsedCreds.baseUrl === 'string'
            ? parsedCreds.baseUrl
            : typeof parsedCreds.url === 'string'
              ? parsedCreds.url
              : undefined;
        const username =
          typeof parsedCreds.username === 'string'
            ? parsedCreds.username
            : typeof parsedCreds.email === 'string'
              ? parsedCreds.email
              : undefined;

        const configJson =
          providerRaw === 'jira' ? jiraConfigByUserSlug.get(userSlug) : undefined;
        if (providerRaw === 'jira') {
          seenJiraUsers.add(userSlug);
        }

        connectionItems.push({
          userEntityRef,
          provider: providerRaw,
          baseUrl,
          username,
          token: dec.value,
          configJson,
          status: dec.keyMissingOrFailed
            ? 'EXPIRED'
            : dec.value
              ? 'CONNECTED'
              : 'EXPIRED',
          lastError: dec.keyMissingOrFailed
            ? 'Legacy encrypted credential requires one-time token refresh'
            : undefined,
        });
      }

      for (const [userSlug, jiraCfg] of jiraConfigByUserSlug.entries()) {
        if (seenJiraUsers.has(userSlug)) continue;
        connectionItems.push({
          userEntityRef: `user:default/${userSlug}`,
          provider: 'jira',
          configJson: jiraCfg,
          status: 'NOT_CONFIGURED',
        });
      }

      if (connectionItems.length > 0 && this.options.onImportUserConnections) {
        await this.options.onImportUserConnections(connectionItems);
      }

      // 25. info_systems -> brownfield_resources (strictly redact secrets!)
      for (const sysInfo of infoSystems) {
        const sysName = String(sysInfo.system_name ?? 'external-endpoint').trim();
        const envName = String(sysInfo.environment ?? 'uat').trim().toLowerCase();
        const slug = normalizeSlug(
          `${sysName}-${envName}-${sysInfo.id ?? ''}`.replace(/-+$/g, ''),
        );
        const hasSecret =
          Boolean(String(sysInfo.password ?? '').trim()) ||
          Boolean(String(sysInfo.token ?? '').trim()) ||
          Boolean(
            sysInfo.key_files &&
              JSON.stringify(sysInfo.key_files) !== '{}' &&
              JSON.stringify(sysInfo.key_files) !== '[]',
          );

        const knownSystems = await store.listSystems();
        const matchedSystem = knownSystems.find(
          s => s.slug === normalizeSlug(sysName),
        );

        await store.upsertBrownfieldResource({
          slug,
          systemSlug: matchedSystem?.slug ?? null,
          environment: envName,
          endpointUrl: sysInfo.url ? String(sysInfo.url) : null,
          port: sysInfo.port ? String(sysInfo.port) : null,
          description: sysInfo.description ? String(sysInfo.description) : null,
          hasLegacySecretFlagged: hasSecret,
          createdBy: sysInfo.created_by ? String(sysInfo.created_by) : null,
        });
      }

      // 26 & 27. portal_settings + portal_setting_versions
      for (const ps of portalSettings) {
        if (!ps.setting_key) continue;
        const key = String(ps.setting_key);
        const rawVal = String(ps.value ?? '');
        const isSecret =
          isSensitiveKeyName(key) || isLegacyEncryptedString(rawVal);
        const dec = this.decryptFieldIfNeeded(rawVal);
        await store.upsertPlatformSetting({
          settingKey: key,
          value: dec.value ?? (dec.keyMissingOrFailed ? '[LEGACY_ENCRYPTED_UNREADABLE]' : rawVal),
          isSecret,
        });
      }

      for (const ver of portalSettingVersions) {
        await store.insertPlatformSettingVersion({
          id: ver.id !== undefined ? Number(ver.id) : undefined,
          environment: String(ver.environment ?? 'default'),
          redactedSettings: redactSensitiveObject(
            parseJsonObjectSafe(ver.settings),
          ),
          updatedBy: ver.updated_by ? String(ver.updated_by) : null,
          createdAt: ver.created_at ?? new Date(),
        });
      }

      // 28. portal_audit (including partitions) -> audit_events
      for (const aud of portalAudit) {
        const deterministicId = `legacy-audit-${aud.id ?? ''}-${new Date(
          aud.at ?? Date.now(),
        ).getTime()}`;
        const eventId = crypto
          .createHash('sha256')
          .update(deterministicId, 'utf8')
          .digest('hex')
          .slice(0, 36);
        await store.insertAuditEvent({
          eventId,
          occurredAt: aud.at ?? new Date(),
          actor: aud.username
            ? `user:default/${resolveCanonicalUserSlug(String(aud.username))}`
            : 'system',
          actorRole: aud.role ? String(aud.role) : null,
          action: String(aud.action ?? 'legacy.audit'),
          resourceType: 'legacy-portal',
          resourceId: String(aud.id ?? '0'),
          environment: 'uat',
          result: aud.ok === false ? 'FAILURE' : 'SUCCESS',
          correlationId: eventId,
          message: aud.message ? String(aud.message) : null,
          metadata: aud.data
            ? redactSensitiveObject(parseJsonObjectSafe(aud.data))
            : undefined,
        });
      }

      const summary: LegacyMigrationSummary = {
        runId,
        checksum,
        status: 'completed',
        tableCounts,
        gitlabCatalogArchive,
        startedAt,
        finishedAt: new Date().toISOString(),
      };
      await store.recordMigrationRun(summary);
      logger?.info('Completed one-time legacy portal migration', {
        runId,
        checksum,
        components: components.length,
        apis: apis.length,
      });
      return summary;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      const failed: LegacyMigrationSummary = {
        runId,
        checksum,
        status: 'failed',
        tableCounts,
        startedAt,
        finishedAt: new Date().toISOString(),
        errorMessage,
      };
      await store.recordMigrationRun(failed);
      logger?.warn('Legacy portal migration failed', { runId, errorMessage });
      throw err;
    }
  }
}
