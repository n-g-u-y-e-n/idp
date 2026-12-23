import crypto from 'node:crypto';
import type { Knex } from 'knex';
import {
  ArchDomainRecord,
  ArchSystemRecord,
  AuditEventRecord,
  BrownfieldApiRecord,
  BrownfieldComponentLinkRecord,
  BrownfieldComponentRecord,
  BrownfieldResourceRecord,
  DecryptedGovernedK8sCluster,
  FunctionalDivisionRecord,
  GovernanceCatalogSnapshot,
  GovernanceSummaryStats,
  GovernedK8sClusterRecord,
  GovernedK8sContextItem,
  JitSignInRequest,
  JitSignInResponse,
  LegacyMigrationSummary,
  OrgMemberRole,
  OrgMembershipRecord,
  OrgUnitRecord,
  OrgUnitType,
  OrgUserRecord,
  OwnershipMatchType,
  OwnershipRuleRecord,
  PlatformSettingRecord,
  PlatformSettingVersionRecord,
  RbacPolicyEffect,
  RbacRolePolicyRecord,
  RbacRoleRecord,
  RbacRoleSubjectRecord,
  sanitizeEntityName,
} from '@internal/shared-types';
import {
  GovernanceCipher,
  GOVERNANCE_CIPHER_PREFIX,
  isSensitiveKeyName,
  verifyScryptOrPlainPassword,
} from './crypto';

export interface WorkloadClaimDto {
  workloadName: string;
  owner: string;
  system?: string;
  domain?: string;
  architectureLayer?: string;
  criticality?: string;
  dataClassification?: string;
  claimedBy: string;
  claimedAt: string;
}

export interface BuiltInRoleSeed {
  roleSlug: string;
  title: string;
  description: string;
  defaultSubjects?: string[];
  policies: Array<{ permissionName: string; effect: RbacPolicyEffect }>;
}

/**
 * Initial seed rows inserted once when the `functional_divisions` table is
 * first created. After creation, the database table is the sole source of
 * truth — divisions can be renamed, recolored, added, or deleted freely.
 */
export const DEFAULT_FUNCTIONAL_DIVISIONS: ReadonlyArray<
  Omit<FunctionalDivisionRecord, 'updatedAt'>
> = [
  {
    slug: 'sa',
    code: 'SA',
    title: 'Solution Architecture',
    description: 'Solution & enterprise architects aligned across delivery squads',
    color: 'primary',
    displayOrder: 10,
  },
  {
    slug: 'ba',
    code: 'BA',
    title: 'Business Analysis',
    description: 'Product & business analysts defining domain specifications',
    color: 'warning',
    displayOrder: 20,
  },
  {
    slug: 'it',
    code: 'IT',
    title: 'Software Engineering (IT)',
    description: 'Backend, frontend, mobile, and integration software engineers',
    color: 'none',
    displayOrder: 30,
  },
  {
    slug: 'qc',
    code: 'QC',
    title: 'Quality Control & Assurance',
    description: 'Test automation, functional QA, and release verification',
    color: 'success',
    displayOrder: 40,
  },
  {
    slug: 'devops',
    code: 'DEVOPS',
    title: 'Platform & DevOps',
    description: 'Platform engineering, CI/CD, Kubernetes, and SRE specialists',
    color: 'danger',
    displayOrder: 50,
  },
];

export const BUILT_IN_ROLES: readonly BuiltInRoleSeed[] = [
  {
    roleSlug: 'platform-admin',
    title: 'Platform Admin',
    description:
      'Full administrative control over organization structure, RBAC roles, catalog entities, and non-prod governance.',
    defaultSubjects: [
      'group:default/idp-admins',
      'user:default/superadmin',
      'user:default/admin',
    ],
    policies: [
      { permissionName: 'catalog.entity.read', effect: 'allow' },
      { permissionName: 'catalog.entity.create', effect: 'allow' },
      { permissionName: 'catalog.entity.refresh', effect: 'allow' },
      { permissionName: 'catalog.entity.delete', effect: 'allow' },
      { permissionName: 'catalog.location.read', effect: 'allow' },
      { permissionName: 'catalog.location.create', effect: 'allow' },
      { permissionName: 'catalog.location.delete', effect: 'allow' },
      { permissionName: 'kubernetes.clusters.read', effect: 'allow' },
      { permissionName: 'kubernetes.resources.read', effect: 'allow' },
      { permissionName: 'kubernetes.proxy', effect: 'allow' },
      { permissionName: 'argocd.view.read', effect: 'allow' },
      { permissionName: 'jenkins.read', effect: 'allow' },
      { permissionName: 'jenkins.execute', effect: 'allow' },
      { permissionName: 'vault.read', effect: 'allow' },
      { permissionName: 'explore.tools.read', effect: 'allow' },
      { permissionName: 'scaffolder.template.parameter.read', effect: 'allow' },
      { permissionName: 'scaffolder.template.step.read', effect: 'allow' },
      { permissionName: 'scaffolder.task.read', effect: 'allow' },
      { permissionName: 'scaffolder.task.create', effect: 'allow' },
      { permissionName: 'scaffolder.task.cancel', effect: 'allow' },
      { permissionName: 'scaffolder.action.execute', effect: 'allow' },
      { permissionName: 'ops.integrations.read', effect: 'allow' },
      { permissionName: 'ops.logs.read', effect: 'allow' },
      { permissionName: 'ops.redis.read', effect: 'allow' },
      { permissionName: 'uat.k8s.read', effect: 'allow' },
      { permissionName: 'uat.k8s.claim', effect: 'allow' },
      { permissionName: 'user.connections.read', effect: 'allow' },
      { permissionName: 'user.connections.write', effect: 'allow' },
      { permissionName: 'org.governance.read', effect: 'allow' },
      { permissionName: 'org.governance.org.write', effect: 'allow' },
      { permissionName: 'org.governance.ownership.write', effect: 'allow' },
      { permissionName: 'org.governance.rbac.read', effect: 'allow' },
      { permissionName: 'org.governance.rbac.write', effect: 'allow' },
      { permissionName: 'org.governance.audit.read', effect: 'allow' },
      { permissionName: 'org.governance.migration.execute', effect: 'allow' },
    ],
  },
  {
    roleSlug: 'architect',
    title: 'Enterprise Architect',
    description:
      'Manages domains, systems, ownership mapping rules, and reviews platform governance & audit trails.',
    defaultSubjects: ['group:default/architecture'],
    policies: [
      { permissionName: 'catalog.entity.read', effect: 'allow' },
      { permissionName: 'catalog.entity.create', effect: 'allow' },
      { permissionName: 'catalog.entity.refresh', effect: 'allow' },
      { permissionName: 'catalog.location.read', effect: 'allow' },
      { permissionName: 'catalog.location.create', effect: 'allow' },
      { permissionName: 'kubernetes.clusters.read', effect: 'allow' },
      { permissionName: 'kubernetes.resources.read', effect: 'allow' },
      { permissionName: 'kubernetes.proxy', effect: 'allow' },
      { permissionName: 'argocd.view.read', effect: 'allow' },
      { permissionName: 'jenkins.read', effect: 'allow' },
      { permissionName: 'vault.read', effect: 'allow' },
      { permissionName: 'explore.tools.read', effect: 'allow' },
      { permissionName: 'scaffolder.template.parameter.read', effect: 'allow' },
      { permissionName: 'scaffolder.template.step.read', effect: 'allow' },
      { permissionName: 'scaffolder.task.read', effect: 'allow' },
      { permissionName: 'scaffolder.task.create', effect: 'allow' },
      { permissionName: 'scaffolder.action.execute', effect: 'allow' },
      { permissionName: 'ops.integrations.read', effect: 'allow' },
      { permissionName: 'ops.logs.read', effect: 'allow' },
      { permissionName: 'ops.redis.read', effect: 'allow' },
      { permissionName: 'uat.k8s.read', effect: 'allow' },
      { permissionName: 'uat.k8s.claim', effect: 'allow' },
      { permissionName: 'user.connections.read', effect: 'allow' },
      { permissionName: 'user.connections.write', effect: 'allow' },
      { permissionName: 'org.governance.read', effect: 'allow' },
      { permissionName: 'org.governance.org.write', effect: 'allow' },
      { permissionName: 'org.governance.ownership.write', effect: 'allow' },
      { permissionName: 'org.governance.rbac.read', effect: 'allow' },
      { permissionName: 'org.governance.audit.read', effect: 'allow' },
    ],
  },
  {
    roleSlug: 'squad-lead',
    title: 'Squad / Tech Lead',
    description:
      'Claims workloads, executes templates and CI jobs, and manages entities owned by their squad.',
    defaultSubjects: [
      'group:default/squad-leads',
      'group:default/tech-leads',
    ],
    policies: [
      { permissionName: 'catalog.entity.read', effect: 'allow' },
      { permissionName: 'catalog.entity.create', effect: 'allow' },
      { permissionName: 'catalog.entity.refresh', effect: 'conditional_owner' },
      { permissionName: 'catalog.entity.delete', effect: 'conditional_owner' },
      { permissionName: 'catalog.location.read', effect: 'allow' },
      { permissionName: 'catalog.location.create', effect: 'allow' },
      { permissionName: 'kubernetes.clusters.read', effect: 'allow' },
      { permissionName: 'kubernetes.resources.read', effect: 'allow' },
      { permissionName: 'kubernetes.proxy', effect: 'allow' },
      { permissionName: 'argocd.view.read', effect: 'allow' },
      { permissionName: 'jenkins.read', effect: 'allow' },
      { permissionName: 'jenkins.execute', effect: 'conditional_owner' },
      { permissionName: 'vault.read', effect: 'allow' },
      { permissionName: 'explore.tools.read', effect: 'allow' },
      { permissionName: 'scaffolder.template.parameter.read', effect: 'allow' },
      { permissionName: 'scaffolder.template.step.read', effect: 'allow' },
      { permissionName: 'scaffolder.task.read', effect: 'allow' },
      { permissionName: 'scaffolder.task.create', effect: 'allow' },
      { permissionName: 'scaffolder.task.cancel', effect: 'allow' },
      { permissionName: 'scaffolder.action.execute', effect: 'allow' },
      { permissionName: 'ops.integrations.read', effect: 'allow' },
      { permissionName: 'ops.logs.read', effect: 'allow' },
      { permissionName: 'ops.redis.read', effect: 'allow' },
      { permissionName: 'uat.k8s.read', effect: 'allow' },
      { permissionName: 'uat.k8s.claim', effect: 'allow' },
      { permissionName: 'user.connections.read', effect: 'allow' },
      { permissionName: 'user.connections.write', effect: 'allow' },
      { permissionName: 'org.governance.read', effect: 'allow' },
      { permissionName: 'org.governance.ownership.write', effect: 'allow' },
    ],
  },
  {
    roleSlug: 'developer',
    title: 'Developer',
    description:
      'Standard engineering access to catalog, APIs, docs, non-prod observability, personal connections, and squad-owned refreshes.',
    defaultSubjects: ['group:default/idp-developers'],
    policies: [
      { permissionName: 'catalog.entity.read', effect: 'allow' },
      { permissionName: 'catalog.entity.refresh', effect: 'conditional_owner' },
      { permissionName: 'catalog.location.read', effect: 'allow' },
      { permissionName: 'kubernetes.clusters.read', effect: 'allow' },
      { permissionName: 'kubernetes.resources.read', effect: 'allow' },
      { permissionName: 'kubernetes.proxy', effect: 'allow' },
      { permissionName: 'argocd.view.read', effect: 'allow' },
      { permissionName: 'jenkins.read', effect: 'allow' },
      { permissionName: 'vault.read', effect: 'allow' },
      { permissionName: 'explore.tools.read', effect: 'allow' },
      { permissionName: 'scaffolder.template.parameter.read', effect: 'allow' },
      { permissionName: 'scaffolder.template.step.read', effect: 'allow' },
      { permissionName: 'scaffolder.task.read', effect: 'allow' },
      { permissionName: 'ops.integrations.read', effect: 'allow' },
      { permissionName: 'ops.logs.read', effect: 'allow' },
      { permissionName: 'ops.redis.read', effect: 'allow' },
      { permissionName: 'uat.k8s.read', effect: 'allow' },
      { permissionName: 'user.connections.read', effect: 'allow' },
      { permissionName: 'user.connections.write', effect: 'allow' },
      { permissionName: 'org.governance.read', effect: 'allow' },
    ],
  },
  {
    roleSlug: 'viewer',
    title: 'Read-Only Viewer',
    description: 'Read-only access to software catalog, APIs, and documentation.',
    defaultSubjects: [],
    policies: [
      { permissionName: 'catalog.entity.read', effect: 'allow' },
      { permissionName: 'catalog.location.read', effect: 'allow' },
      { permissionName: 'explore.tools.read', effect: 'allow' },
    ],
  },
];

function toIsoString(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Date) return val.toISOString();
  const str = String(val);
  const parsed = Date.parse(str);
  return Number.isNaN(parsed) ? new Date().toISOString() : new Date(parsed).toISOString();
}

function toNullableIsoString(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  const str = String(val);
  const parsed = Date.parse(str);
  return Number.isNaN(parsed) ? str : new Date(parsed).toISOString();
}

function parseJsonArray<T = unknown>(val: unknown): T[] {
  if (Array.isArray(val)) return val as T[];
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function parseJsonRecord(val: unknown): Record<string, unknown> {
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function parseJsonAny(val: unknown): unknown {
  if (typeof val === 'string' && val.trim()) {
    try {
      return JSON.parse(val);
    } catch {
      return val;
    }
  }
  return val ?? null;
}

export function normalizeSlug(raw: string): string {
  return sanitizeEntityName(raw);
}

export function normalizeGroupRef(ownerOrSlug: string): string {
  const trimmed = ownerOrSlug.trim().toLowerCase();
  if (trimmed.includes(':')) return trimmed;
  return `group:default/${normalizeSlug(trimmed)}`;
}

export function extractSlugFromGroupRef(ownerOrSlug: string): string {
  const trimmed = ownerOrSlug.trim().toLowerCase();
  if (trimmed.includes('/')) {
    return normalizeSlug(trimmed.split('/').pop() ?? trimmed);
  }
  if (trimmed.includes(':')) {
    return normalizeSlug(trimmed.split(':').pop() ?? trimmed);
  }
  return normalizeSlug(trimmed);
}

export class OrgGovernanceStore {
  private initialized = false;

  constructor(
    private readonly db: Knex,
    private readonly cipher: GovernanceCipher,
  ) {}

  get knex(): Knex {
    return this.db;
  }

  async ensureSchema(): Promise<void> {
    if (this.initialized) {
      return;
    }

    if (!(await this.db.schema.hasTable('org_units'))) {
      await this.db.schema.createTable('org_units', table => {
        table.string('slug', 128).primary();
        table.string('unit_type', 32).notNullable();
        table.string('parent_slug', 128).nullable();
        table.string('title', 256).notNullable();
        table.text('description').nullable();
        table.string('default_domain_slug', 128).nullable();
        table.string('gitlab_group_path', 512).nullable();
        table.string('jira_project_key', 64).nullable();
        table.timestamp('created_at').notNullable();
        table.timestamp('updated_at').notNullable();
      });
    }

    if (!(await this.db.schema.hasTable('functional_divisions'))) {
      await this.db.schema.createTable('functional_divisions', table => {
        table.string('slug', 128).primary();
        table.string('code', 32).notNullable();
        table.string('title', 256).notNullable();
        table.text('description').nullable();
        table.string('color', 32).nullable();
        table.integer('display_order').notNullable().defaultTo(100);
        table.timestamp('updated_at').notNullable();
      });
      const seedNow = new Date();
      for (const div of DEFAULT_FUNCTIONAL_DIVISIONS) {
        await this.db('functional_divisions').insert({
          slug: div.slug,
          code: div.code,
          title: div.title,
          description: div.description ?? null,
          color: div.color ?? null,
          display_order: div.displayOrder,
          updated_at: seedNow,
        });
      }
    }

    if (!(await this.db.schema.hasTable('org_users'))) {
      await this.db.schema.createTable('org_users', table => {
        table.string('user_slug', 128).primary();
        table.string('email', 256).nullable().unique();
        table.string('display_name', 256).notNullable();
        table.string('functional_division_slug', 128).nullable().index();
        table.text('password_hash').nullable();
        table.string('entra_oid', 128).nullable().unique();
        table.bigInteger('gitlab_user_id').nullable();
        table.string('gitlab_username', 128).nullable();
        table.text('gitlab_web_url').nullable();
        table.text('notes').nullable();
        table.boolean('enabled').notNullable().defaultTo(true);
        table.timestamp('first_login_at').nullable();
        table.timestamp('last_login_at').nullable();
        table.timestamp('updated_at').notNullable();
      });
    } else if (
      !(await this.db.schema.hasColumn('org_users', 'functional_division_slug'))
    ) {
      await this.db.schema.alterTable('org_users', table => {
        table.string('functional_division_slug', 128).nullable().index();
      });
    }

    if (!(await this.db.schema.hasTable('org_memberships'))) {
      await this.db.schema.createTable('org_memberships', table => {
        table
          .string('unit_slug', 128)
          .notNullable()
          .references('slug')
          .inTable('org_units')
          .onDelete('CASCADE');
        table
          .string('user_slug', 128)
          .notNullable()
          .references('user_slug')
          .inTable('org_users')
          .onDelete('CASCADE');
        table.string('member_role', 32).notNullable().defaultTo('member');
        table.timestamp('created_at').notNullable();
        table.primary(['unit_slug', 'user_slug']);
      });
    }

    if (!(await this.db.schema.hasTable('arch_domains'))) {
      await this.db.schema.createTable('arch_domains', table => {
        table.string('slug', 128).primary();
        table.string('title', 256).notNullable();
        table.text('description').nullable();
        table.string('owner_unit_slug', 128).nullable();
        table.timestamp('updated_at').notNullable();
      });
    }

    if (!(await this.db.schema.hasTable('arch_systems'))) {
      await this.db.schema.createTable('arch_systems', table => {
        table.string('slug', 128).primary();
        table.string('domain_slug', 128).nullable();
        table.string('owner_unit_slug', 128).nullable();
        table.string('title', 256).notNullable();
        table.text('description').nullable();
        table.timestamp('updated_at').notNullable();
      });
    }

    if (!(await this.db.schema.hasTable('ownership_rules'))) {
      await this.db.schema.createTable('ownership_rules', table => {
        table.increments('id').primary();
        table.string('match_type', 64).notNullable();
        table.string('pattern', 512).notNullable();
        table.string('owner_unit_slug', 128).nullable();
        table.string('system_slug', 128).nullable();
        table.string('domain_slug', 128).nullable();
        table.string('architecture_layer', 64).nullable();
        table.string('criticality', 32).nullable();
        table.string('data_classification', 64).nullable();
        table.text('contributor_refs').notNullable().defaultTo('[]');
        table.integer('priority').notNullable().defaultTo(50);
        table.string('created_by', 256).notNullable();
        table.timestamp('updated_at').notNullable();
        table.unique(['match_type', 'pattern']);
      });
    }

    if (!(await this.db.schema.hasTable('brownfield_components'))) {
      await this.db.schema.createTable('brownfield_components', table => {
        table.string('slug', 128).primary();
        table.string('raw_name', 256).notNullable();
        table.string('title', 256).notNullable();
        table.string('component_type', 64).notNullable().defaultTo('service');
        table.text('description').nullable();
        table.string('legacy_owner', 256).nullable();
        table.string('legacy_system', 256).nullable();
        table.text('project_path').nullable();
        table.string('catalog_branch', 128).nullable();
        table.string('latest_push_by', 256).nullable();
        table.string('latest_push_email', 256).nullable();
        table.timestamp('latest_push_at').nullable();
        table.string('latest_push_branch', 128).nullable();
        table.string('version_tag', 128).nullable();
        table.text('imported_projects').notNullable().defaultTo('[]');
        table.text('dependency_graph').notNullable().defaultTo('{}');
        table.timestamp('updated_at').notNullable();
      });
    }

    if (!(await this.db.schema.hasTable('brownfield_component_links'))) {
      await this.db.schema.createTable('brownfield_component_links', table => {
        table.increments('id').primary();
        table
          .string('component_slug', 128)
          .notNullable()
          .references('slug')
          .inTable('brownfield_components')
          .onDelete('CASCADE');
        table.text('title').notNullable();
        table.string('url', 1024).notNullable();
        table.string('icon', 64).nullable();
        table.unique(['component_slug', 'url']);
      });
    }

    if (!(await this.db.schema.hasTable('brownfield_apis'))) {
      await this.db.schema.createTable('brownfield_apis', table => {
        table.string('slug', 128).primary();
        table.string('raw_name', 256).notNullable();
        table.string('title', 256).notNullable();
        table.string('api_type', 64).notNullable().defaultTo('openapi');
        table.string('source_component_slug', 128).nullable();
        table.string('legacy_system', 256).nullable();
        table.text('project_path').nullable();
        table.text('url_list').notNullable().defaultTo('[]');
        table.text('url_details').notNullable().defaultTo('{}');
        table.timestamp('updated_at').notNullable();
      });
    }

    if (!(await this.db.schema.hasTable('brownfield_resources'))) {
      await this.db.schema.createTable('brownfield_resources', table => {
        table.increments('id').primary();
        table.string('slug', 128).notNullable().unique();
        table.string('system_slug', 128).nullable();
        table.string('environment', 64).notNullable().defaultTo('uat');
        table.text('endpoint_url').nullable();
        table.string('port', 32).nullable();
        table.text('description').nullable();
        table
          .boolean('has_legacy_secret_flagged')
          .notNullable()
          .defaultTo(false);
        table.string('created_by', 256).nullable();
        table.timestamp('updated_at').notNullable();
      });
    }

    if (!(await this.db.schema.hasTable('governed_k8s_clusters'))) {
      await this.db.schema.createTable('governed_k8s_clusters', table => {
        table.string('cluster_key', 128).primary();
        table.string('display_name', 256).notNullable();
        table.text('api_server').notNullable();
        table.string('auth_type', 64).notNullable().defaultTo('service_account');
        table.string('default_namespace', 128).nullable();
        table.text('encrypted_credentials').notNullable();
        table.text('ca_cert').nullable();
        table.text('mesh_namespaces').notNullable().defaultTo('[]');
        table.text('contexts').notNullable().defaultTo('[]');
        table.text('metadata').notNullable().defaultTo('{}');
        table.boolean('skip_tls_verify').notNullable().defaultTo(false);
        table.boolean('enabled').notNullable().defaultTo(true);
        table.timestamp('updated_at').notNullable();
      });
    }

    if (!(await this.db.schema.hasTable('platform_settings'))) {
      await this.db.schema.createTable('platform_settings', table => {
        table.string('setting_key', 256).primary();
        table.text('encrypted_or_plain_value').notNullable();
        table.boolean('is_secret').notNullable().defaultTo(false);
        table.timestamp('updated_at').notNullable();
      });
    }

    if (!(await this.db.schema.hasTable('platform_setting_versions'))) {
      await this.db.schema.createTable('platform_setting_versions', table => {
        table.increments('id').primary();
        table.string('environment', 64).notNullable();
        table.text('redacted_settings').notNullable().defaultTo('{}');
        table.string('updated_by', 256).nullable();
        table.timestamp('created_at').notNullable();
      });
    }

    if (!(await this.db.schema.hasTable('audit_events'))) {
      await this.db.schema.createTable('audit_events', table => {
        table.string('event_id', 64).primary();
        table.timestamp('occurred_at').notNullable().index();
        table.string('actor', 256).notNullable().index();
        table.string('actor_role', 128).nullable();
        table.string('action', 128).notNullable().index();
        table.string('resource_type', 128).notNullable();
        table.string('resource_id', 256).notNullable();
        table.string('environment', 64).notNullable();
        table.string('result', 32).notNullable();
        table.string('correlation_id', 128).notNullable();
        table.text('message').nullable();
        table.text('metadata').nullable();
      });
    }

    if (!(await this.db.schema.hasTable('rbac_roles'))) {
      await this.db.schema.createTable('rbac_roles', table => {
        table.string('role_slug', 128).primary();
        table.string('title', 256).notNullable();
        table.text('description').nullable();
        table.boolean('is_system').notNullable().defaultTo(false);
        table.timestamp('updated_at').notNullable();
      });
    }

    if (!(await this.db.schema.hasTable('rbac_role_subjects'))) {
      await this.db.schema.createTable('rbac_role_subjects', table => {
        table
          .string('role_slug', 128)
          .notNullable()
          .references('role_slug')
          .inTable('rbac_roles')
          .onDelete('CASCADE');
        table.string('subject_ref', 256).notNullable().index();
        table.timestamp('created_at').notNullable();
        table.primary(['role_slug', 'subject_ref']);
      });
    }

    if (!(await this.db.schema.hasTable('rbac_role_policies'))) {
      await this.db.schema.createTable('rbac_role_policies', table => {
        table
          .string('role_slug', 128)
          .notNullable()
          .references('role_slug')
          .inTable('rbac_roles')
          .onDelete('CASCADE');
        table.string('permission_name', 256).notNullable().index();
        table.string('effect', 32).notNullable();
        table.timestamp('updated_at').notNullable();
        table.primary(['role_slug', 'permission_name']);
      });
    }

    if (!(await this.db.schema.hasTable('legacy_migration_runs'))) {
      await this.db.schema.createTable('legacy_migration_runs', table => {
        table.string('run_id', 64).primary();
        table.string('checksum', 128).notNullable();
        table.string('status', 32).notNullable();
        table.text('table_counts').notNullable().defaultTo('{}');
        table.text('gitlab_catalog_archive').nullable();
        table.timestamp('started_at').notNullable();
        table.timestamp('finished_at').notNullable();
        table.text('error_message').nullable();
      });
    }

    this.initialized = true;
    await this.seedBuiltInRolesIfMissing();
  }

  async seedBuiltInRolesIfMissing(): Promise<void> {
    const now = new Date();
    for (const seed of BUILT_IN_ROLES) {
      const existing = await this.db('rbac_roles')
        .where({ role_slug: seed.roleSlug })
        .first();
      if (!existing) {
        await this.db('rbac_roles').insert({
          role_slug: seed.roleSlug,
          title: seed.title,
          description: seed.description,
          is_system: true,
          updated_at: now,
        });
        for (const subject of seed.defaultSubjects ?? []) {
          const subjectKey = subject.trim().toLowerCase();
          const subjExisting = await this.db('rbac_role_subjects')
            .where({ role_slug: seed.roleSlug, subject_ref: subjectKey })
            .first();
          if (!subjExisting) {
            await this.db('rbac_role_subjects').insert({
              role_slug: seed.roleSlug,
              subject_ref: subjectKey,
              created_at: now,
            });
          }
        }
        for (const pol of seed.policies) {
          const polExisting = await this.db('rbac_role_policies')
            .where({
              role_slug: seed.roleSlug,
              permission_name: pol.permissionName,
            })
            .first();
          if (!polExisting) {
            await this.db('rbac_role_policies').insert({
              role_slug: seed.roleSlug,
              permission_name: pol.permissionName,
              effect: pol.effect,
              updated_at: now,
            });
          }
        }
      }
    }
  }

  // --- Functional Divisions (Horizontal Craft Axis) ---

  async listFunctionalDivisions(): Promise<FunctionalDivisionRecord[]> {
    await this.ensureSchema();
    const rows = await this.db('functional_divisions')
      .select('*')
      .orderBy(['display_order', 'slug']);
    return rows.map(r => ({
      slug: r.slug,
      code: r.code,
      title: r.title,
      description: r.description ?? null,
      color: r.color ?? null,
      displayOrder: Number(r.display_order ?? 100),
      updatedAt: toIsoString(r.updated_at),
    }));
  }

  async upsertFunctionalDivision(input: {
    slug: string;
    code?: string | null;
    title: string;
    description?: string | null;
    color?: string | null;
    displayOrder?: number;
  }): Promise<FunctionalDivisionRecord> {
    await this.ensureSchema();
    const slug = normalizeSlug(input.slug || input.code || input.title);
    const existing = await this.db('functional_divisions')
      .where({ slug })
      .first();
    const now = new Date();
    const code = (
      input.code?.trim() ||
      existing?.code ||
      slug.toUpperCase()
    )
      .toUpperCase()
      .slice(0, 32);
    let resolvedDisplayOrder = 100;
    if (input.displayOrder !== undefined) {
      resolvedDisplayOrder = Number(input.displayOrder);
    } else if (existing?.display_order !== undefined) {
      resolvedDisplayOrder = Number(existing.display_order);
    }

    const payload = {
      code,
      title: input.title.trim() || existing?.title || code,
      description:
        input.description !== undefined
          ? input.description
          : existing?.description ?? null,
      color: input.color !== undefined ? input.color : existing?.color ?? null,
      display_order: resolvedDisplayOrder,
      updated_at: now,
    };

    if (existing) {
      await this.db('functional_divisions').where({ slug }).update(payload);
    } else {
      await this.db('functional_divisions').insert({ slug, ...payload });
    }
    return {
      slug,
      code: payload.code,
      title: payload.title,
      description: payload.description,
      color: payload.color,
      displayOrder: payload.display_order,
      updatedAt: now.toISOString(),
    };
  }

  async deleteFunctionalDivision(slug: string): Promise<void> {
    await this.ensureSchema();
    const norm = normalizeSlug(slug);
    await this.db('org_users')
      .where({ functional_division_slug: norm })
      .update({ functional_division_slug: null, updated_at: new Date() });
    await this.db('functional_divisions').where({ slug: norm }).delete();
  }

  // --- Org Units ---

  async listOrgUnits(): Promise<OrgUnitRecord[]> {
    await this.ensureSchema();
    const rows = await this.db('org_units').select('*').orderBy('slug');
    return rows.map(r => ({
      slug: r.slug,
      unitType: r.unit_type as OrgUnitType,
      parentSlug: r.parent_slug ?? null,
      title: r.title,
      description: r.description ?? null,
      defaultDomainSlug: r.default_domain_slug ?? null,
      gitlabGroupPath: r.gitlab_group_path ?? null,
      jiraProjectKey: r.jira_project_key ?? null,
      createdAt: toIsoString(r.created_at),
      updatedAt: toIsoString(r.updated_at),
    }));
  }

  async upsertOrgUnit(input: {
    slug: string;
    unitType: OrgUnitType;
    parentSlug?: string | null;
    title: string;
    description?: string | null;
    defaultDomainSlug?: string | null;
    gitlabGroupPath?: string | null;
    jiraProjectKey?: string | null;
  }): Promise<OrgUnitRecord> {
    await this.ensureSchema();
    const slug = normalizeSlug(input.slug);
    const existing = await this.db('org_units').where({ slug }).first();
    const parentSlug =
      input.parentSlug !== undefined
        ? input.parentSlug
          ? normalizeSlug(input.parentSlug)
          : null
        : existing?.parent_slug ?? null;
    const now = new Date();
    const payload = {
      unit_type: input.unitType,
      parent_slug: parentSlug === slug ? null : parentSlug,
      title: input.title.trim() || slug,
      description: input.description ?? existing?.description ?? null,
      default_domain_slug: input.defaultDomainSlug
        ? normalizeSlug(input.defaultDomainSlug)
        : existing?.default_domain_slug ?? null,
      gitlab_group_path:
        input.gitlabGroupPath ?? existing?.gitlab_group_path ?? null,
      jira_project_key:
        input.jiraProjectKey ?? existing?.jira_project_key ?? null,
      updated_at: now,
    };
    if (existing) {
      await this.db('org_units').where({ slug }).update(payload);
    } else {
      await this.db('org_units').insert({
        slug,
        ...payload,
        created_at: now,
      });
    }
    const saved = await this.db('org_units').where({ slug }).first();
    return {
      slug: saved.slug,
      unitType: saved.unit_type as OrgUnitType,
      parentSlug: saved.parent_slug ?? null,
      title: saved.title,
      description: saved.description ?? null,
      defaultDomainSlug: saved.default_domain_slug ?? null,
      gitlabGroupPath: saved.gitlab_group_path ?? null,
      jiraProjectKey: saved.jira_project_key ?? null,
      createdAt: toIsoString(saved.created_at),
      updatedAt: toIsoString(saved.updated_at),
    };
  }

  async deleteOrgUnit(slug: string): Promise<void> {
    await this.ensureSchema();
    const norm = normalizeSlug(slug);
    await this.db('org_units')
      .where({ parent_slug: norm })
      .update({ parent_slug: null, updated_at: new Date() });
    await this.db('org_units').where({ slug: norm }).delete();
  }

  // --- Org Users & Memberships ---

  private mapUserRow(r: any): OrgUserRecord {
    return {
      userSlug: r.user_slug,
      email: r.email ?? null,
      displayName: r.display_name,
      functionalDivisionSlug: r.functional_division_slug ?? null,
      hasPassword: Boolean(r.password_hash),
      entraOid: r.entra_oid ?? null,
      gitlabUserId:
        r.gitlab_user_id !== null && r.gitlab_user_id !== undefined
          ? Number(r.gitlab_user_id)
          : null,
      gitlabUsername: r.gitlab_username ?? null,
      gitlabWebUrl: r.gitlab_web_url ?? null,
      notes: r.notes ?? null,
      enabled: Boolean(r.enabled),
      firstLoginAt: toNullableIsoString(r.first_login_at),
      lastLoginAt: toNullableIsoString(r.last_login_at),
      updatedAt: toIsoString(r.updated_at),
    };
  }

  async listOrgUsers(): Promise<OrgUserRecord[]> {
    await this.ensureSchema();
    const rows = await this.db('org_users').select('*').orderBy('user_slug');
    return rows.map(r => this.mapUserRow(r));
  }

  async upsertOrgUser(input: {
    userSlug: string;
    email?: string | null;
    displayName?: string | null;
    functionalDivisionSlug?: string | null;
    passwordHash?: string | null;
    entraOid?: string | null;
    gitlabUserId?: number | null;
    gitlabUsername?: string | null;
    gitlabWebUrl?: string | null;
    notes?: string | null;
    enabled?: boolean;
    firstLoginAt?: Date | string | null;
    lastLoginAt?: Date | string | null;
  }): Promise<OrgUserRecord> {
    await this.ensureSchema();
    const userSlug = normalizeSlug(input.userSlug);
    const normalizedEmail = input.email?.trim().toLowerCase() || null;
    const now = new Date();

    let existing = await this.db('org_users')
      .where({ user_slug: userSlug })
      .first();
    if (!existing && normalizedEmail) {
      existing = await this.db('org_users')
        .where({ email: normalizedEmail })
        .first();
    }
    if (!existing && input.entraOid) {
      existing = await this.db('org_users')
        .where({ entra_oid: input.entraOid })
        .first();
    }

    const targetSlug = existing ? (existing.user_slug as string) : userSlug;
    // Avoid unique email conflict if another row already owns normalizedEmail
    let safeEmail = normalizedEmail ?? existing?.email ?? null;
    if (safeEmail) {
      const emailOwner = await this.db('org_users')
        .where({ email: safeEmail })
        .first();
      if (emailOwner && emailOwner.user_slug !== targetSlug) {
        safeEmail = existing?.email ?? null;
      }
    }

    let safeEntraOid = input.entraOid ?? existing?.entra_oid ?? null;
    if (safeEntraOid) {
      const oidOwner = await this.db('org_users')
        .where({ entra_oid: safeEntraOid })
        .first();
      if (oidOwner && oidOwner.user_slug !== targetSlug) {
        safeEntraOid = existing?.entra_oid ?? null;
      }
    }

    const normalizedFunctionalDivision =
      input.functionalDivisionSlug !== undefined
        ? input.functionalDivisionSlug && input.functionalDivisionSlug.trim()
          ? normalizeSlug(input.functionalDivisionSlug)
          : null
        : existing?.functional_division_slug ?? null;

    const payload = {
      email: safeEmail,
      display_name:
        input.displayName?.trim() || existing?.display_name || targetSlug,
      functional_division_slug: normalizedFunctionalDivision,
      password_hash:
        input.passwordHash !== undefined
          ? input.passwordHash
          : existing?.password_hash ?? null,
      entra_oid: safeEntraOid,
      gitlab_user_id:
        input.gitlabUserId !== undefined
          ? input.gitlabUserId
          : existing?.gitlab_user_id ?? null,
      gitlab_username:
        input.gitlabUsername?.trim() || existing?.gitlab_username || null,
      gitlab_web_url:
        input.gitlabWebUrl?.trim() || existing?.gitlab_web_url || null,
      notes: input.notes !== undefined ? input.notes : existing?.notes ?? null,
      enabled:
        input.enabled !== undefined
          ? input.enabled
          : existing
            ? Boolean(existing.enabled)
            : true,
      first_login_at: input.firstLoginAt
        ? new Date(input.firstLoginAt)
        : existing?.first_login_at ?? null,
      last_login_at: input.lastLoginAt
        ? new Date(input.lastLoginAt)
        : existing?.last_login_at ?? null,
      updated_at: now,
    };

    if (existing) {
      await this.db('org_users')
        .where({ user_slug: targetSlug })
        .update(payload);
    } else {
      await this.db('org_users').insert({
        user_slug: targetSlug,
        ...payload,
      });
    }

    const saved = await this.db('org_users')
      .where({ user_slug: targetSlug })
      .first();
    return this.mapUserRow(saved);
  }

  async listMemberships(): Promise<OrgMembershipRecord[]> {
    await this.ensureSchema();
    const rows = await this.db('org_memberships')
      .select('*')
      .orderBy(['unit_slug', 'user_slug']);
    return rows.map(r => ({
      unitSlug: r.unit_slug,
      userSlug: r.user_slug,
      memberRole: (r.member_role || 'member') as OrgMemberRole,
      createdAt: toIsoString(r.created_at),
    }));
  }

  async upsertMembership(input: {
    unitSlug: string;
    userSlug: string;
    memberRole?: OrgMemberRole;
  }): Promise<OrgMembershipRecord> {
    await this.ensureSchema();
    const unitSlug = normalizeSlug(input.unitSlug);
    const userSlug = normalizeSlug(input.userSlug);
    const role: OrgMemberRole = input.memberRole ?? 'member';
    const now = new Date();

    const existing = await this.db('org_memberships')
      .where({ unit_slug: unitSlug, user_slug: userSlug })
      .first();
    if (existing) {
      await this.db('org_memberships')
        .where({ unit_slug: unitSlug, user_slug: userSlug })
        .update({ member_role: role });
    } else {
      await this.db('org_memberships').insert({
        unit_slug: unitSlug,
        user_slug: userSlug,
        member_role: role,
        created_at: now,
      });
    }
    return {
      unitSlug,
      userSlug,
      memberRole: role,
      createdAt: existing ? toIsoString(existing.created_at) : now.toISOString(),
    };
  }

  async deleteMembership(unitSlug: string, userSlug: string): Promise<void> {
    await this.ensureSchema();
    await this.db('org_memberships')
      .where({
        unit_slug: normalizeSlug(unitSlug),
        user_slug: normalizeSlug(userSlug),
      })
      .delete();
  }

  /**
   * Resolves transitive ownershipEntityRefs and RBAC role slugs for a user:
   * - user:default/<userSlug>
   * - Direct squad/unit memberships + ancestor parent units (department -> division)
   * - Member-role groups (squad-leads, tech-leads)
   * - Direct or group-inherited RBAC roles -> role groups + legacy compatibility groups
   */
  async resolveUserIdentityClaims(userSlug: string): Promise<{
    userEntityRef: string;
    ownershipEntityRefs: string[];
    roles: string[];
  }> {
    await this.ensureSchema();
    const slug = normalizeSlug(userSlug);
    const userRef = `user:default/${slug}`;
    const refs = new Set<string>([userRef, 'group:default/idp-developers']);

    const [units, userRow, memberships, roleSubjects] = await Promise.all([
      this.db('org_units').select('slug', 'parent_slug'),
      this.db('org_users')
        .where({ user_slug: slug })
        .select('functional_division_slug')
        .first(),
      this.db('org_memberships')
        .where({ user_slug: slug })
        .select('unit_slug', 'member_role'),
      this.db('rbac_role_subjects').select('role_slug', 'subject_ref'),
    ]);

    if (userRow?.functional_division_slug) {
      refs.add(
        `group:default/fn-${normalizeSlug(userRow.functional_division_slug)}`,
      );
    }

    const parentBySlug = new Map<string, string | null>();
    for (const u of units) {
      parentBySlug.set(u.slug, u.parent_slug ?? null);
    }

    let hasLeadMembership = false;
    for (const m of memberships) {
      let cur: string | null | undefined = m.unit_slug;
      const visited = new Set<string>();
      while (cur && !visited.has(cur)) {
        visited.add(cur);
        refs.add(`group:default/${cur}`);
        cur = parentBySlug.get(cur);
      }
      if (m.member_role === 'squad_lead') {
        refs.add('group:default/squad-leads');
        hasLeadMembership = true;
      } else if (m.member_role === 'tech_lead') {
        refs.add('group:default/tech-leads');
        hasLeadMembership = true;
      }
    }

    const roles = new Set<string>(['developer']);
    if (hasLeadMembership) {
      roles.add('squad-lead');
    }

    for (const rs of roleSubjects) {
      const subject = String(rs.subject_ref).toLowerCase();
      if (refs.has(subject)) {
        roles.add(rs.role_slug);
      }
    }

    for (const roleSlug of roles) {
      refs.add(`group:default/role-${roleSlug}`);
      if (roleSlug === 'platform-admin') {
        refs.add('group:default/idp-admins');
        refs.add('group:default/architecture');
        refs.add('group:default/tech-leads');
        refs.add('group:default/squad-leads');
      } else if (roleSlug === 'architect') {
        refs.add('group:default/architecture');
      } else if (roleSlug === 'squad-lead') {
        refs.add('group:default/squad-leads');
        refs.add('group:default/tech-leads');
      }
    }

    return {
      userEntityRef: userRef,
      ownershipEntityRefs: Array.from(refs),
      roles: Array.from(roles),
    };
  }

  /**
   * Entra SSO Just-In-Time (JIT) user provisioning & OID linking.
   */
  async jitSignIn(input: JitSignInRequest): Promise<JitSignInResponse> {
    await this.ensureSchema();
    const email = input.email.trim().toLowerCase();
    const localPart = email.split('@')[0] || 'unknown';
    const requestedSlug = normalizeSlug(input.requestedSlug || localPart);
    const now = new Date();

    let existing = input.entraOid
      ? await this.db('org_users')
          .where({ entra_oid: input.entraOid.trim() })
          .first()
      : undefined;
    if (!existing) {
      existing = await this.db('org_users').where({ email }).first();
    }
    if (!existing) {
      existing = await this.db('org_users')
        .where({ user_slug: requestedSlug })
        .first();
    }

    const created = !existing;
    const saved = await this.upsertOrgUser({
      userSlug: existing ? existing.user_slug : requestedSlug,
      email,
      displayName:
        input.displayName?.trim() || existing?.display_name || requestedSlug,
      entraOid: input.entraOid?.trim() || existing?.entra_oid || null,
      firstLoginAt: existing?.first_login_at ?? now,
      lastLoginAt: now,
    });

    if (created) {
      await this.upsertRoleSubject('developer', `user:default/${saved.userSlug}`);
    }

    const claims = await this.resolveUserIdentityClaims(saved.userSlug);

    return {
      userSlug: saved.userSlug,
      userEntityRef: claims.userEntityRef,
      email: saved.email ?? email,
      displayName: saved.displayName,
      enabled: saved.enabled,
      ownershipEntityRefs: claims.ownershipEntityRefs,
      roles: claims.roles,
      created,
    };
  }

  /**
   * Credential lookup & password verification for auth-superadmin (migrated portal_users).
   */
  async findUserForCredentialAuth(usernameOrEmail: string): Promise<
    | {
        userSlug: string;
        userEntityRef: string;
        email?: string;
        displayName: string;
        passwordHash: string | null;
        enabled: boolean;
        ownershipEntityRefs: string[];
      }
    | undefined
  > {
    await this.ensureSchema();
    const cleaned = usernameOrEmail.trim().toLowerCase();
    if (!cleaned) return undefined;
    const slug = normalizeSlug(cleaned.split('@')[0] || cleaned);

    const row = await this.db('org_users')
      .where({ user_slug: slug })
      .orWhere({ email: cleaned })
      .first();
    if (!row || !row.enabled) {
      return undefined;
    }

    const claims = await this.resolveUserIdentityClaims(row.user_slug);
    return {
      userSlug: row.user_slug,
      userEntityRef: claims.userEntityRef,
      email: row.email ?? undefined,
      displayName: row.display_name,
      passwordHash: row.password_hash ?? null,
      enabled: Boolean(row.enabled),
      ownershipEntityRefs: claims.ownershipEntityRefs,
    };
  }

  async verifyUserCredentials(
    usernameOrEmail: string,
    password: string,
  ): Promise<
    | {
        userSlug: string;
        userEntityRef: string;
        email?: string;
        displayName: string;
        ownershipEntityRefs: string[];
      }
    | undefined
  > {
    const found = await this.findUserForCredentialAuth(usernameOrEmail);
    if (!found || !found.passwordHash) {
      return undefined;
    }
    const ok = await verifyScryptOrPlainPassword(password, found.passwordHash);
    if (!ok) {
      return undefined;
    }
    await this.db('org_users')
      .where({ user_slug: found.userSlug })
      .update({ last_login_at: new Date(), updated_at: new Date() });
    return {
      userSlug: found.userSlug,
      userEntityRef: found.userEntityRef,
      email: found.email,
      displayName: found.displayName,
      ownershipEntityRefs: found.ownershipEntityRefs,
    };
  }

  // --- Architecture Domains & Systems ---

  async listDomains(): Promise<ArchDomainRecord[]> {
    await this.ensureSchema();
    const rows = await this.db('arch_domains').select('*').orderBy('slug');
    return rows.map(r => ({
      slug: r.slug,
      title: r.title,
      description: r.description ?? null,
      ownerUnitSlug: r.owner_unit_slug ?? null,
      updatedAt: toIsoString(r.updated_at),
    }));
  }

  async upsertDomain(input: {
    slug: string;
    title?: string | null;
    description?: string | null;
    ownerUnitSlug?: string | null;
  }): Promise<ArchDomainRecord> {
    await this.ensureSchema();
    const slug = normalizeSlug(input.slug);
    const now = new Date();
    const existing = await this.db('arch_domains').where({ slug }).first();
    const payload = {
      title: input.title?.trim() || existing?.title || slug,
      description:
        input.description !== undefined
          ? input.description
          : existing?.description ?? null,
      owner_unit_slug: input.ownerUnitSlug
        ? normalizeSlug(input.ownerUnitSlug)
        : existing?.owner_unit_slug ?? null,
      updated_at: now,
    };
    if (existing) {
      await this.db('arch_domains').where({ slug }).update(payload);
    } else {
      await this.db('arch_domains').insert({ slug, ...payload });
    }
    return {
      slug,
      title: payload.title,
      description: payload.description,
      ownerUnitSlug: payload.owner_unit_slug,
      updatedAt: now.toISOString(),
    };
  }

  async listSystems(): Promise<ArchSystemRecord[]> {
    await this.ensureSchema();
    const rows = await this.db('arch_systems').select('*').orderBy('slug');
    return rows.map(r => ({
      slug: r.slug,
      domainSlug: r.domain_slug ?? null,
      ownerUnitSlug: r.owner_unit_slug ?? null,
      title: r.title,
      description: r.description ?? null,
      updatedAt: toIsoString(r.updated_at),
    }));
  }

  async upsertSystem(input: {
    slug: string;
    domainSlug?: string | null;
    ownerUnitSlug?: string | null;
    title?: string | null;
    description?: string | null;
  }): Promise<ArchSystemRecord> {
    await this.ensureSchema();
    const slug = normalizeSlug(input.slug);
    const now = new Date();
    const existing = await this.db('arch_systems').where({ slug }).first();
    const payload = {
      domain_slug: input.domainSlug
        ? normalizeSlug(input.domainSlug)
        : existing?.domain_slug ?? null,
      owner_unit_slug: input.ownerUnitSlug
        ? normalizeSlug(input.ownerUnitSlug)
        : existing?.owner_unit_slug ?? null,
      title: input.title?.trim() || existing?.title || slug,
      description:
        input.description !== undefined
          ? input.description
          : existing?.description ?? null,
      updated_at: now,
    };
    if (existing) {
      await this.db('arch_systems').where({ slug }).update(payload);
    } else {
      await this.db('arch_systems').insert({ slug, ...payload });
    }
    return {
      slug,
      domainSlug: payload.domain_slug,
      ownerUnitSlug: payload.owner_unit_slug,
      title: payload.title,
      description: payload.description,
      updatedAt: now.toISOString(),
    };
  }

  // --- Ownership Rules & Claims ---

  private mapOwnershipRuleRow(r: any): OwnershipRuleRecord {
    return {
      id: Number(r.id),
      matchType: r.match_type as OwnershipMatchType,
      pattern: r.pattern,
      ownerUnitSlug: r.owner_unit_slug ?? null,
      systemSlug: r.system_slug ?? null,
      domainSlug: r.domain_slug ?? null,
      architectureLayer: r.architecture_layer ?? null,
      criticality: r.criticality ?? null,
      dataClassification: r.data_classification ?? null,
      contributorRefs: parseJsonArray<string>(r.contributor_refs),
      priority: Number(r.priority ?? 50),
      createdBy: r.created_by,
      updatedAt: toIsoString(r.updated_at),
    };
  }

  async listOwnershipRules(): Promise<OwnershipRuleRecord[]> {
    await this.ensureSchema();
    const rows = await this.db('ownership_rules')
      .select('*')
      .orderBy([
        { column: 'priority', order: 'desc' },
        { column: 'id', order: 'asc' },
      ]);
    return rows.map(r => this.mapOwnershipRuleRow(r));
  }

  async upsertOwnershipRule(input: {
    id?: number;
    matchType: OwnershipMatchType;
    pattern: string;
    ownerUnitSlug?: string | null;
    systemSlug?: string | null;
    domainSlug?: string | null;
    architectureLayer?: string | null;
    criticality?: string | null;
    dataClassification?: string | null;
    contributorRefs?: string[];
    priority?: number;
    createdBy: string;
  }): Promise<OwnershipRuleRecord> {
    await this.ensureSchema();
    const pattern =
      input.matchType === 'exact_component'
        ? normalizeSlug(input.pattern)
        : input.pattern.trim();
    const now = new Date();
    const defaultPriority =
      input.matchType === 'exact_component'
        ? 100
        : input.matchType === 'gitlab_path_glob'
          ? 50
          : 10;

    const existing = input.id
      ? await this.db('ownership_rules').where({ id: input.id }).first()
      : await this.db('ownership_rules')
          .where({ match_type: input.matchType, pattern })
          .first();

    const mergedContributors = Array.from(
      new Set([
        ...(input.contributorRefs ??
          (existing
            ? parseJsonArray<string>(existing.contributor_refs)
            : [])),
      ].map(c => c.trim().toLowerCase()).filter(Boolean)),
    );

    const payload = {
      match_type: input.matchType,
      pattern,
      owner_unit_slug:
        input.ownerUnitSlug !== undefined
          ? input.ownerUnitSlug
            ? extractSlugFromGroupRef(input.ownerUnitSlug)
            : null
          : existing?.owner_unit_slug ?? null,
      system_slug:
        input.systemSlug !== undefined
          ? input.systemSlug
            ? normalizeSlug(input.systemSlug)
            : null
          : existing?.system_slug ?? null,
      domain_slug:
        input.domainSlug !== undefined
          ? input.domainSlug
            ? normalizeSlug(input.domainSlug)
            : null
          : existing?.domain_slug ?? null,
      architecture_layer:
        input.architectureLayer !== undefined
          ? input.architectureLayer
          : existing?.architecture_layer ?? null,
      criticality:
        input.criticality !== undefined
          ? input.criticality
          : existing?.criticality ?? null,
      data_classification:
        input.dataClassification !== undefined
          ? input.dataClassification
          : existing?.data_classification ?? null,
      contributor_refs: JSON.stringify(mergedContributors),
      priority: input.priority ?? existing?.priority ?? defaultPriority,
      created_by: input.createdBy || existing?.created_by || 'system',
      updated_at: now,
    };

    if (existing) {
      await this.db('ownership_rules').where({ id: existing.id }).update(payload);
      const saved = await this.db('ownership_rules')
        .where({ id: existing.id })
        .first();
      return this.mapOwnershipRuleRow(saved);
    }

    await this.db('ownership_rules').insert(payload);
    const saved = await this.db('ownership_rules')
      .where({ match_type: input.matchType, pattern })
      .first();
    return this.mapOwnershipRuleRow(saved);
  }

  async deleteOwnershipRule(id: number): Promise<void> {
    await this.ensureSchema();
    await this.db('ownership_rules').where({ id }).delete();
  }

  async listClaims(): Promise<WorkloadClaimDto[]> {
    const rules = await this.listOwnershipRules();
    return rules
      .filter(r => r.matchType === 'exact_component' && r.ownerUnitSlug)
      .map(r => ({
        workloadName: r.pattern,
        owner: normalizeGroupRef(r.ownerUnitSlug!),
        system: r.systemSlug ?? undefined,
        domain: r.domainSlug ?? undefined,
        architectureLayer: r.architectureLayer ?? undefined,
        criticality: r.criticality ?? undefined,
        dataClassification: r.dataClassification ?? undefined,
        claimedBy: r.createdBy,
        claimedAt: r.updatedAt,
      }));
  }

  async upsertClaim(claim: WorkloadClaimDto): Promise<WorkloadClaimDto> {
    const unitSlug = extractSlugFromGroupRef(claim.owner);
    const rule = await this.upsertOwnershipRule({
      matchType: 'exact_component',
      pattern: claim.workloadName,
      ownerUnitSlug: unitSlug,
      systemSlug: claim.system ?? null,
      domainSlug: claim.domain ?? null,
      architectureLayer: claim.architectureLayer ?? null,
      criticality: claim.criticality ?? null,
      dataClassification: claim.dataClassification ?? null,
      priority: 110,
      createdBy: claim.claimedBy,
    });
    return {
      workloadName: rule.pattern,
      owner: normalizeGroupRef(rule.ownerUnitSlug ?? unitSlug),
      system: rule.systemSlug ?? undefined,
      domain: rule.domainSlug ?? undefined,
      architectureLayer: rule.architectureLayer ?? undefined,
      criticality: rule.criticality ?? undefined,
      dataClassification: rule.dataClassification ?? undefined,
      claimedBy: rule.createdBy,
      claimedAt: rule.updatedAt,
    };
  }

  async deleteClaim(workloadName: string): Promise<void> {
    await this.ensureSchema();
    await this.db('ownership_rules')
      .where({
        match_type: 'exact_component',
        pattern: normalizeSlug(workloadName),
      })
      .delete();
  }

  // --- Brownfield Inventory ---

  async upsertBrownfieldComponent(input: {
    rawName: string;
    slug?: string;
    title?: string | null;
    componentType?: string | null;
    description?: string | null;
    legacyOwner?: string | null;
    legacySystem?: string | null;
    projectPath?: string | null;
    catalogBranch?: string | null;
    latestPushBy?: string | null;
    latestPushEmail?: string | null;
    latestPushAt?: Date | string | null;
    latestPushBranch?: string | null;
    versionTag?: string | null;
    importedProjects?: unknown;
    dependencyGraph?: unknown;
  }): Promise<string> {
    await this.ensureSchema();
    const slug = normalizeSlug(input.slug || input.rawName);
    const now = new Date();
    const payload = {
      raw_name: input.rawName,
      title: input.title?.trim() || input.rawName,
      component_type: input.componentType?.trim() || 'service',
      description: input.description ?? null,
      legacy_owner: input.legacyOwner ?? null,
      legacy_system: input.legacySystem ?? null,
      project_path: input.projectPath ?? null,
      catalog_branch: input.catalogBranch ?? null,
      latest_push_by: input.latestPushBy ?? null,
      latest_push_email: input.latestPushEmail ?? null,
      latest_push_at: input.latestPushAt ? new Date(input.latestPushAt) : null,
      latest_push_branch: input.latestPushBranch ?? null,
      version_tag: input.versionTag ?? null,
      imported_projects: JSON.stringify(
        Array.isArray(input.importedProjects)
          ? input.importedProjects
          : parseJsonArray(input.importedProjects),
      ),
      dependency_graph: JSON.stringify(parseJsonRecord(input.dependencyGraph)),
      updated_at: now,
    };

    const existing = await this.db('brownfield_components')
      .where({ slug })
      .first();
    if (existing) {
      await this.db('brownfield_components').where({ slug }).update(payload);
    } else {
      await this.db('brownfield_components').insert({ slug, ...payload });
    }
    return slug;
  }

  async upsertBrownfieldComponentLink(input: {
    componentSlug: string;
    title: string;
    url: string;
    icon?: string | null;
  }): Promise<void> {
    await this.ensureSchema();
    const componentSlug = normalizeSlug(input.componentSlug);
    const comp = await this.db('brownfield_components')
      .where({ slug: componentSlug })
      .first();
    if (!comp) return;
    const url = input.url.trim();
    if (!url) return;
    const existing = await this.db('brownfield_component_links')
      .where({ component_slug: componentSlug, url })
      .first();
    if (existing) {
      await this.db('brownfield_component_links')
        .where({ id: existing.id })
        .update({ title: input.title || url, icon: input.icon ?? null });
    } else {
      await this.db('brownfield_component_links').insert({
        component_slug: componentSlug,
        title: input.title || url,
        url,
        icon: input.icon ?? null,
      });
    }
  }

  async listBrownfieldComponents(): Promise<BrownfieldComponentRecord[]> {
    await this.ensureSchema();
    const [rows, linkRows] = await Promise.all([
      this.db('brownfield_components').select('*').orderBy('slug'),
      this.db('brownfield_component_links').select('*').orderBy('id'),
    ]);
    const linksByComp = new Map<string, BrownfieldComponentLinkRecord[]>();
    for (const l of linkRows) {
      const list = linksByComp.get(l.component_slug) ?? [];
      list.push({
        id: Number(l.id),
        componentSlug: l.component_slug,
        title: l.title,
        url: l.url,
        icon: l.icon ?? null,
      });
      linksByComp.set(l.component_slug, list);
    }

    return rows.map(r => ({
      slug: r.slug,
      rawName: r.raw_name,
      title: r.title,
      componentType: r.component_type,
      description: r.description ?? null,
      legacyOwner: r.legacy_owner ?? null,
      legacySystem: r.legacy_system ?? null,
      projectPath: r.project_path ?? null,
      catalogBranch: r.catalog_branch ?? null,
      latestPushBy: r.latest_push_by ?? null,
      latestPushEmail: r.latest_push_email ?? null,
      latestPushAt: toNullableIsoString(r.latest_push_at),
      latestPushBranch: r.latest_push_branch ?? null,
      versionTag: r.version_tag ?? null,
      importedProjects: parseJsonArray<string>(r.imported_projects),
      dependencyGraph: parseJsonRecord(r.dependency_graph),
      links: linksByComp.get(r.slug) ?? [],
      updatedAt: toIsoString(r.updated_at),
    }));
  }

  async upsertBrownfieldApi(input: {
    rawName: string;
    slug?: string;
    title?: string | null;
    apiType?: string | null;
    sourceComponentSlug?: string | null;
    legacySystem?: string | null;
    projectPath?: string | null;
    urlList?: unknown;
    urlDetails?: unknown;
  }): Promise<string> {
    await this.ensureSchema();
    const slug = normalizeSlug(input.slug || input.rawName);
    const now = new Date();
    const payload = {
      raw_name: input.rawName,
      title: input.title?.trim() || input.rawName,
      api_type: input.apiType?.trim().toLowerCase() || 'openapi',
      source_component_slug: input.sourceComponentSlug
        ? normalizeSlug(input.sourceComponentSlug)
        : null,
      legacy_system: input.legacySystem ?? null,
      project_path: input.projectPath ?? null,
      url_list: JSON.stringify(
        Array.isArray(input.urlList)
          ? input.urlList
          : parseJsonArray(input.urlList),
      ),
      url_details: JSON.stringify(parseJsonAny(input.urlDetails) ?? {}),
      updated_at: now,
    };

    const existing = await this.db('brownfield_apis').where({ slug }).first();
    if (existing) {
      await this.db('brownfield_apis').where({ slug }).update(payload);
    } else {
      await this.db('brownfield_apis').insert({ slug, ...payload });
    }
    return slug;
  }

  async listBrownfieldApis(): Promise<BrownfieldApiRecord[]> {
    await this.ensureSchema();
    const rows = await this.db('brownfield_apis').select('*').orderBy('slug');
    return rows.map(r => ({
      slug: r.slug,
      rawName: r.raw_name,
      title: r.title,
      apiType: r.api_type,
      sourceComponentSlug: r.source_component_slug ?? null,
      legacySystem: r.legacy_system ?? null,
      projectPath: r.project_path ?? null,
      urlList: parseJsonArray(r.url_list),
      urlDetails: parseJsonAny(r.url_details),
      updatedAt: toIsoString(r.updated_at),
    }));
  }

  async upsertBrownfieldResource(input: {
    slug: string;
    systemSlug?: string | null;
    environment?: string | null;
    endpointUrl?: string | null;
    port?: string | null;
    description?: string | null;
    hasLegacySecretFlagged: boolean;
    createdBy?: string | null;
  }): Promise<string> {
    await this.ensureSchema();
    const slug = normalizeSlug(input.slug);
    const now = new Date();
    const payload = {
      system_slug: input.systemSlug ? normalizeSlug(input.systemSlug) : null,
      environment: input.environment?.trim().toLowerCase() || 'uat',
      endpoint_url: input.endpointUrl ?? null,
      port: input.port ?? null,
      description: input.description ?? null,
      has_legacy_secret_flagged: Boolean(input.hasLegacySecretFlagged),
      created_by: input.createdBy ?? null,
      updated_at: now,
    };

    const existing = await this.db('brownfield_resources')
      .where({ slug })
      .first();
    if (existing) {
      await this.db('brownfield_resources').where({ slug }).update(payload);
    } else {
      await this.db('brownfield_resources').insert({ slug, ...payload });
    }
    return slug;
  }

  async listBrownfieldResources(): Promise<BrownfieldResourceRecord[]> {
    await this.ensureSchema();
    const rows = await this.db('brownfield_resources')
      .select('*')
      .orderBy('slug');
    return rows.map(r => ({
      id: Number(r.id),
      slug: r.slug,
      systemSlug: r.system_slug ?? null,
      environment: r.environment,
      endpointUrl: r.endpoint_url ?? null,
      port: r.port ?? null,
      description: r.description ?? null,
      hasLegacySecretFlagged: Boolean(r.has_legacy_secret_flagged),
      createdBy: r.created_by ?? null,
      updatedAt: toIsoString(r.updated_at),
    }));
  }

  // --- Governed K8s Clusters ---

  async upsertGovernedK8sCluster(input: {
    clusterKey: string;
    displayName?: string | null;
    apiServer: string;
    authType?: string | null;
    defaultNamespace?: string | null;
    caCert?: string | null;
    credentials?: {
      token?: string;
      clientCert?: string;
      clientKey?: string;
      kubeconfig?: string;
    };
    meshNamespaces?: string[];
    contexts?: GovernedK8sContextItem[];
    metadata?: Record<string, unknown>;
    skipTlsVerify?: boolean;
    enabled?: boolean;
  }): Promise<GovernedK8sClusterRecord> {
    await this.ensureSchema();
    const clusterKey = input.clusterKey.trim();
    const now = new Date();
    const existing = await this.db('governed_k8s_clusters')
      .where({ cluster_key: clusterKey })
      .first();
    const encryptedCredentials =
      input.credentials !== undefined
        ? this.cipher.encrypt(JSON.stringify(input.credentials))
        : existing?.encrypted_credentials ??
          this.cipher.encrypt(JSON.stringify({}));
    const nextMeshNamespaces =
      input.meshNamespaces !== undefined
        ? input.meshNamespaces
        : existing
          ? parseJsonArray<string>(existing.mesh_namespaces)
          : [];
    const nextContexts =
      input.contexts !== undefined
        ? input.contexts
        : existing
          ? parseJsonArray<GovernedK8sContextItem>(existing.contexts)
          : [];
    const nextMetadata =
      input.metadata !== undefined
        ? input.metadata
        : existing
          ? parseJsonRecord(existing.metadata)
          : {};
    let resolvedClusterEnabled = true;
    if (input.enabled !== undefined) {
      resolvedClusterEnabled = input.enabled;
    } else if (existing) {
      resolvedClusterEnabled = Boolean(existing.enabled);
    }

    const payload = {
      display_name:
        input.displayName?.trim() || existing?.display_name || clusterKey,
      api_server: input.apiServer.trim(),
      auth_type:
        input.authType?.trim() || existing?.auth_type || 'service_account',
      default_namespace:
        input.defaultNamespace !== undefined
          ? input.defaultNamespace?.trim() || null
          : existing?.default_namespace ?? null,
      encrypted_credentials: encryptedCredentials,
      ca_cert:
        input.caCert !== undefined ? input.caCert : existing?.ca_cert ?? null,
      mesh_namespaces: JSON.stringify(nextMeshNamespaces),
      contexts: JSON.stringify(nextContexts),
      metadata: JSON.stringify(nextMetadata),
      skip_tls_verify:
        input.skipTlsVerify !== undefined
          ? Boolean(input.skipTlsVerify)
          : Boolean(existing?.skip_tls_verify),
      enabled: resolvedClusterEnabled,
      updated_at: now,
    };

    if (existing) {
      await this.db('governed_k8s_clusters')
        .where({ cluster_key: clusterKey })
        .update(payload);
    } else {
      await this.db('governed_k8s_clusters').insert({
        cluster_key: clusterKey,
        ...payload,
      });
    }

    return {
      clusterKey,
      displayName: payload.display_name,
      apiServer: payload.api_server,
      authType: payload.auth_type,
      defaultNamespace: payload.default_namespace,
      caCert: payload.ca_cert,
      meshNamespaces: nextMeshNamespaces,
      contexts: nextContexts,
      metadata: nextMetadata,
      skipTlsVerify: payload.skip_tls_verify,
      enabled: payload.enabled,
      updatedAt: now.toISOString(),
    };
  }

  async listGovernedK8sClustersRedacted(): Promise<GovernedK8sClusterRecord[]> {
    await this.ensureSchema();
    const rows = await this.db('governed_k8s_clusters')
      .select('*')
      .orderBy('display_name');
    return rows.map(r => ({
      clusterKey: r.cluster_key,
      displayName: r.display_name,
      apiServer: r.api_server,
      authType: r.auth_type,
      defaultNamespace: r.default_namespace ?? null,
      caCert: r.ca_cert ?? null,
      meshNamespaces: parseJsonArray<string>(r.mesh_namespaces),
      contexts: parseJsonArray<GovernedK8sContextItem>(r.contexts),
      metadata: parseJsonRecord(r.metadata),
      skipTlsVerify: Boolean(r.skip_tls_verify),
      enabled: Boolean(r.enabled),
      updatedAt: toIsoString(r.updated_at),
    }));
  }

  async deleteGovernedK8sCluster(clusterKey: string): Promise<void> {
    await this.ensureSchema();
    await this.db('governed_k8s_clusters')
      .where({ cluster_key: clusterKey.trim() })
      .delete();
  }

  async listGovernedK8sClustersDecrypted(): Promise<
    DecryptedGovernedK8sCluster[]
  > {
    await this.ensureSchema();
    const rows = await this.db('governed_k8s_clusters')
      .select('*')
      .orderBy('display_name');
    return rows.map(r => {
      let creds: {
        token?: string;
        clientCert?: string;
        clientKey?: string;
        kubeconfig?: string;
      } = {};
      try {
        creds = JSON.parse(this.cipher.decrypt(r.encrypted_credentials));
      } catch {
        creds = {};
      }
      return {
        clusterKey: r.cluster_key,
        displayName: r.display_name,
        apiServer: r.api_server,
        authType: r.auth_type,
        defaultNamespace: r.default_namespace ?? null,
        caCert: r.ca_cert ?? null,
        meshNamespaces: parseJsonArray<string>(r.mesh_namespaces),
        contexts: parseJsonArray<GovernedK8sContextItem>(r.contexts),
        metadata: parseJsonRecord(r.metadata),
        skipTlsVerify: Boolean(r.skip_tls_verify),
        enabled: Boolean(r.enabled),
        updatedAt: toIsoString(r.updated_at),
        ...creds,
      };
    });
  }

  // --- Platform Settings ---

  async upsertPlatformSetting(input: {
    settingKey: string;
    value: string;
    isSecret?: boolean;
  }): Promise<void> {
    await this.ensureSchema();
    const settingKey = input.settingKey.trim();
    const isSecret = input.isSecret ?? isSensitiveKeyName(settingKey);
    const storedValue =
      isSecret && !input.value.startsWith(GOVERNANCE_CIPHER_PREFIX)
        ? this.cipher.encrypt(input.value)
        : input.value;
    const now = new Date();
    const existing = await this.db('platform_settings')
      .where({ setting_key: settingKey })
      .first();
    if (existing) {
      await this.db('platform_settings')
        .where({ setting_key: settingKey })
        .update({
          encrypted_or_plain_value: storedValue,
          is_secret: isSecret,
          updated_at: now,
        });
    } else {
      await this.db('platform_settings').insert({
        setting_key: settingKey,
        encrypted_or_plain_value: storedValue,
        is_secret: isSecret,
        updated_at: now,
      });
    }
  }

  async deletePlatformSetting(settingKey: string): Promise<void> {
    await this.ensureSchema();
    await this.db('platform_settings')
      .where({ setting_key: settingKey.trim() })
      .delete();
  }

  async listPlatformSettingsRedacted(): Promise<PlatformSettingRecord[]> {
    await this.ensureSchema();
    const rows = await this.db('platform_settings')
      .select('*')
      .orderBy('setting_key');
    return rows.map(r => ({
      settingKey: r.setting_key,
      value: r.is_secret ? '[REDACTED]' : r.encrypted_or_plain_value,
      isSecret: Boolean(r.is_secret),
      updatedAt: toIsoString(r.updated_at),
    }));
  }

  async insertPlatformSettingVersion(input: {
    id?: number;
    environment: string;
    redactedSettings: Record<string, unknown>;
    updatedBy?: string | null;
    createdAt?: Date | string;
  }): Promise<void> {
    await this.ensureSchema();
    if (input.id !== undefined) {
      const existing = await this.db('platform_setting_versions')
        .where({ id: input.id })
        .first();
      if (existing) return;
    }
    await this.db('platform_setting_versions').insert({
      ...(input.id !== undefined ? { id: input.id } : {}),
      environment: input.environment || 'default',
      redacted_settings: JSON.stringify(input.redactedSettings),
      updated_by: input.updatedBy ?? null,
      created_at: input.createdAt ? new Date(input.createdAt) : new Date(),
    });
  }

  async listPlatformSettingVersions(): Promise<PlatformSettingVersionRecord[]> {
    await this.ensureSchema();
    const rows = await this.db('platform_setting_versions')
      .select('*')
      .orderBy('created_at', 'desc')
      .limit(100);
    return rows.map(r => ({
      id: Number(r.id),
      environment: r.environment,
      redactedSettings: parseJsonRecord(r.redacted_settings),
      updatedBy: r.updated_by ?? null,
      createdAt: toIsoString(r.created_at),
    }));
  }

  // --- Audit Events ---

  async insertAuditEvent(input: {
    eventId?: string;
    occurredAt?: string | Date;
    actor: string;
    actorRole?: string | null;
    action: string;
    resourceType: string;
    resourceId: string;
    environment?: string;
    result: 'SUCCESS' | 'DENIED' | 'FAILURE';
    correlationId?: string;
    message?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<AuditEventRecord> {
    await this.ensureSchema();
    const eventId = input.eventId || crypto.randomUUID();
    const occurredAt = input.occurredAt
      ? new Date(input.occurredAt)
      : new Date();
    const correlationId = input.correlationId || eventId;
    const existing = await this.db('audit_events')
      .where({ event_id: eventId })
      .first();
    if (!existing) {
      await this.db('audit_events').insert({
        event_id: eventId,
        occurred_at: occurredAt,
        actor: input.actor,
        actor_role: input.actorRole ?? null,
        action: input.action,
        resource_type: input.resourceType,
        resource_id: input.resourceId,
        environment: input.environment || 'uat',
        result: input.result,
        correlation_id: correlationId,
        message: input.message ?? null,
        metadata: input.metadata ? JSON.stringify(input.metadata) : null,
      });
    }
    return {
      eventId,
      occurredAt: occurredAt.toISOString(),
      actor: input.actor,
      actorRole: input.actorRole ?? null,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      environment: input.environment || 'uat',
      result: input.result,
      correlationId,
      message: input.message ?? null,
      metadata: input.metadata,
    };
  }

  async listAuditEvents(filter?: {
    actor?: string;
    action?: string;
    result?: string;
    limit?: number;
  }): Promise<AuditEventRecord[]> {
    await this.ensureSchema();
    const limit = Math.min(Math.max(filter?.limit ?? 100, 1), 500);
    let qb = this.db('audit_events').select('*');
    if (filter?.actor) {
      qb = qb.where('actor', 'like', `%${filter.actor}%`);
    }
    if (filter?.action) {
      qb = qb.where('action', 'like', `%${filter.action}%`);
    }
    if (filter?.result) {
      qb = qb.where('result', filter.result.toUpperCase());
    }
    const rows = await qb.orderBy('occurred_at', 'desc').limit(limit);
    return rows.map(r => ({
      eventId: r.event_id,
      occurredAt: toIsoString(r.occurred_at),
      actor: r.actor,
      actorRole: r.actor_role ?? null,
      action: r.action,
      resourceType: r.resource_type,
      resourceId: r.resource_id,
      environment: r.environment,
      result: r.result as 'SUCCESS' | 'DENIED' | 'FAILURE',
      correlationId: r.correlation_id,
      message: r.message ?? null,
      metadata: r.metadata ? parseJsonRecord(r.metadata) : undefined,
    }));
  }

  // --- RBAC Roles, Subjects & Policies ---

  async listRoles(): Promise<RbacRoleRecord[]> {
    await this.ensureSchema();
    const rows = await this.db('rbac_roles').select('*').orderBy('role_slug');
    return rows.map(r => ({
      roleSlug: r.role_slug,
      title: r.title,
      description: r.description ?? null,
      isSystem: Boolean(r.is_system),
      updatedAt: toIsoString(r.updated_at),
    }));
  }

  async upsertRole(input: {
    roleSlug: string;
    title: string;
    description?: string | null;
    isSystem?: boolean;
  }): Promise<RbacRoleRecord> {
    await this.ensureSchema();
    const roleSlug = normalizeSlug(input.roleSlug);
    const now = new Date();
    const existing = await this.db('rbac_roles')
      .where({ role_slug: roleSlug })
      .first();
    const payload = {
      title: input.title.trim() || roleSlug,
      description:
        input.description !== undefined
          ? input.description
          : existing?.description ?? null,
      is_system:
        existing?.is_system !== undefined
          ? Boolean(existing.is_system)
          : Boolean(input.isSystem),
      updated_at: now,
    };
    if (existing) {
      await this.db('rbac_roles').where({ role_slug: roleSlug }).update(payload);
    } else {
      await this.db('rbac_roles').insert({ role_slug: roleSlug, ...payload });
    }
    return {
      roleSlug,
      title: payload.title,
      description: payload.description,
      isSystem: payload.is_system,
      updatedAt: now.toISOString(),
    };
  }

  async deleteRole(roleSlug: string): Promise<void> {
    await this.ensureSchema();
    const slug = normalizeSlug(roleSlug);
    const existing = await this.db('rbac_roles')
      .where({ role_slug: slug })
      .first();
    if (existing?.is_system) {
      throw new Error(`Cannot delete built-in system role "${slug}"`);
    }
    await this.db('rbac_roles').where({ role_slug: slug }).delete();
  }

  async listRoleSubjects(roleSlug?: string): Promise<RbacRoleSubjectRecord[]> {
    await this.ensureSchema();
    let qb = this.db('rbac_role_subjects').select('*');
    if (roleSlug) {
      qb = qb.where({ role_slug: normalizeSlug(roleSlug) });
    }
    const rows = await qb.orderBy(['role_slug', 'subject_ref']);
    return rows.map(r => ({
      roleSlug: r.role_slug,
      subjectRef: r.subject_ref,
      createdAt: toIsoString(r.created_at),
    }));
  }

  async upsertRoleSubject(
    roleSlug: string,
    subjectRef: string,
  ): Promise<RbacRoleSubjectRecord> {
    await this.ensureSchema();
    const slug = normalizeSlug(roleSlug);
    const subj = subjectRef.trim().toLowerCase();
    const now = new Date();
    const existing = await this.db('rbac_role_subjects')
      .where({ role_slug: slug, subject_ref: subj })
      .first();
    if (!existing) {
      await this.db('rbac_role_subjects').insert({
        role_slug: slug,
        subject_ref: subj,
        created_at: now,
      });
    }
    return {
      roleSlug: slug,
      subjectRef: subj,
      createdAt: existing ? toIsoString(existing.created_at) : now.toISOString(),
    };
  }

  async deleteRoleSubject(roleSlug: string, subjectRef: string): Promise<void> {
    await this.ensureSchema();
    await this.db('rbac_role_subjects')
      .where({
        role_slug: normalizeSlug(roleSlug),
        subject_ref: subjectRef.trim().toLowerCase(),
      })
      .delete();
  }

  async listRolePolicies(roleSlug?: string): Promise<RbacRolePolicyRecord[]> {
    await this.ensureSchema();
    let qb = this.db('rbac_role_policies').select('*');
    if (roleSlug) {
      qb = qb.where({ role_slug: normalizeSlug(roleSlug) });
    }
    const rows = await qb.orderBy(['role_slug', 'permission_name']);
    return rows.map(r => ({
      roleSlug: r.role_slug,
      permissionName: r.permission_name,
      effect: r.effect as RbacPolicyEffect,
      updatedAt: toIsoString(r.updated_at),
    }));
  }

  async setRolePolicies(
    roleSlug: string,
    policies: Array<{ permissionName: string; effect: RbacPolicyEffect }>,
  ): Promise<RbacRolePolicyRecord[]> {
    await this.ensureSchema();
    const slug = normalizeSlug(roleSlug);
    const now = new Date();
    await this.db('rbac_role_policies').where({ role_slug: slug }).delete();
    for (const p of policies) {
      await this.db('rbac_role_policies').insert({
        role_slug: slug,
        permission_name: p.permissionName.trim(),
        effect: p.effect,
        updated_at: now,
      });
    }
    return this.listRolePolicies(slug);
  }

  async upsertRolePolicy(
    roleSlug: string,
    permissionName: string,
    effect: RbacPolicyEffect,
  ): Promise<RbacRolePolicyRecord> {
    await this.ensureSchema();
    const slug = normalizeSlug(roleSlug);
    const perm = permissionName.trim();
    const now = new Date();
    const existing = await this.db('rbac_role_policies')
      .where({ role_slug: slug, permission_name: perm })
      .first();
    if (existing) {
      await this.db('rbac_role_policies')
        .where({ role_slug: slug, permission_name: perm })
        .update({ effect, updated_at: now });
    } else {
      await this.db('rbac_role_policies').insert({
        role_slug: slug,
        permission_name: perm,
        effect,
        updated_at: now,
      });
    }
    return {
      roleSlug: slug,
      permissionName: perm,
      effect,
      updatedAt: now.toISOString(),
    };
  }

  // --- Migration Runs & Snapshots ---

  async recordMigrationRun(run: LegacyMigrationSummary): Promise<void> {
    await this.ensureSchema();
    await this.db('legacy_migration_runs').insert({
      run_id: run.runId,
      checksum: run.checksum,
      status: run.status,
      table_counts: JSON.stringify(run.tableCounts),
      gitlab_catalog_archive: run.gitlabCatalogArchive
        ? JSON.stringify(run.gitlabCatalogArchive)
        : null,
      started_at: new Date(run.startedAt),
      finished_at: new Date(run.finishedAt),
      error_message: run.errorMessage ?? null,
    });
  }

  async listMigrationRuns(): Promise<LegacyMigrationSummary[]> {
    await this.ensureSchema();
    const rows = await this.db('legacy_migration_runs')
      .select('*')
      .orderBy('finished_at', 'desc')
      .limit(25);
    return rows.map(r => ({
      runId: r.run_id,
      checksum: r.checksum,
      status: r.status as LegacyMigrationSummary['status'],
      tableCounts: parseJsonRecord(r.table_counts) as Record<string, number>,
      gitlabCatalogArchive: r.gitlab_catalog_archive
        ? parseJsonRecord(r.gitlab_catalog_archive)
        : null,
      startedAt: toIsoString(r.started_at),
      finishedAt: toIsoString(r.finished_at),
      errorMessage: r.error_message ?? null,
    }));
  }

  async getCatalogSnapshot(): Promise<GovernanceCatalogSnapshot> {
    const [
      functionalDivisions,
      units,
      users,
      memberships,
      domains,
      systems,
      roles,
      roleSubjects,
      components,
      apis,
      resources,
    ] = await Promise.all([
      this.listFunctionalDivisions(),
      this.listOrgUnits(),
      this.listOrgUsers(),
      this.listMemberships(),
      this.listDomains(),
      this.listSystems(),
      this.listRoles(),
      this.listRoleSubjects(),
      this.listBrownfieldComponents(),
      this.listBrownfieldApis(),
      this.listBrownfieldResources(),
    ]);
    return {
      functionalDivisions,
      units,
      users,
      memberships,
      domains,
      systems,
      roles,
      roleSubjects,
      components,
      apis,
      resources,
    };
  }

  async getSummaryStats(): Promise<GovernanceSummaryStats> {
    await this.ensureSchema();
    const countOf = async (table: string, where?: Record<string, unknown>) => {
      const qb = where ? this.db(table).where(where) : this.db(table);
      const row = await qb.count<{ cnt: string | number }[]>('* as cnt').first();
      return Number(row?.cnt ?? 0);
    };

    const [
      functionalDivisionCount,
      unitCount,
      squadCount,
      userCount,
      domainCount,
      systemCount,
      ownershipRuleCount,
      brownfieldComponentCount,
      brownfieldApiCount,
      brownfieldResourceCount,
      roleCount,
      auditEventCount,
      runs,
    ] = await Promise.all([
      countOf('functional_divisions'),
      countOf('org_units'),
      countOf('org_units', { unit_type: 'squad' }),
      countOf('org_users'),
      countOf('arch_domains'),
      countOf('arch_systems'),
      countOf('ownership_rules'),
      countOf('brownfield_components'),
      countOf('brownfield_apis'),
      countOf('brownfield_resources'),
      countOf('rbac_roles'),
      countOf('audit_events'),
      this.listMigrationRuns(),
    ]);

    return {
      functionalDivisionCount,
      unitCount,
      squadCount,
      userCount,
      domainCount,
      systemCount,
      ownershipRuleCount,
      brownfieldComponentCount,
      brownfieldApiCount,
      brownfieldResourceCount,
      roleCount,
      auditEventCount,
      lastMigrationRun: runs[0] ?? null,
    };
  }
}
