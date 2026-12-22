import {
  createApiRef,
  DiscoveryApi,
  FetchApi,
} from '@backstage/frontend-plugin-api';
import {
  ArchDomainRecord,
  ArchSystemRecord,
  AuditEventRecord,
  DiscoveredPermissionDescriptor,
  GovernanceSummaryStats,
  LegacyMigrationSummary,
  OrgMemberRole,
  OrgMembershipRecord,
  OrgUnitRecord,
  OrgUnitType,
  OrgUserRecord,
  OwnershipMatchType,
  OwnershipRuleRecord,
  RbacPolicyEffect,
  RbacRolePolicyRecord,
  RbacRoleRecord,
  RbacRoleSubjectRecord,
} from '@internal/shared-types';

export interface UpsertOrgUnitInput {
  unitType: OrgUnitType;
  parentSlug?: string | null;
  title: string;
  description?: string | null;
  defaultDomainSlug?: string | null;
  gitlabGroupPath?: string | null;
  jiraProjectKey?: string | null;
}

export interface UpsertOrgUserInput {
  email?: string | null;
  displayName?: string;
  entraOid?: string | null;
  gitlabUserId?: number | null;
  gitlabUsername?: string | null;
  gitlabWebUrl?: string | null;
  notes?: string | null;
  enabled?: boolean;
}

export interface UpsertOwnershipRuleInput {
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
}

export interface ClaimGovernanceWorkloadInput {
  owner: string;
  system?: string;
  domain?: string;
  architectureLayer?:
    | 'channel'
    | 'bff'
    | 'process-api'
    | 'system-api'
    | 'adapter'
    | 'worker'
    | 'service';
  criticality?: 'tier-1' | 'tier-2' | 'tier-3' | 'tier-4';
  dataClassification?: 'public' | 'internal' | 'confidential' | 'restricted';
}

export interface RbacMatrixSnapshot {
  roles: RbacRoleRecord[];
  subjects: RbacRoleSubjectRecord[];
  policies: RbacRolePolicyRecord[];
  permissions: DiscoveredPermissionDescriptor[];
}

export interface OrgGovernanceApi {
  getSummary(): Promise<GovernanceSummaryStats>;
  listOrgUnits(): Promise<OrgUnitRecord[]>;
  upsertOrgUnit(slug: string, payload: UpsertOrgUnitInput): Promise<OrgUnitRecord>;
  deleteOrgUnit(slug: string): Promise<void>;
  listOrgUsers(): Promise<OrgUserRecord[]>;
  upsertOrgUser(userSlug: string, payload: UpsertOrgUserInput): Promise<OrgUserRecord>;
  listMemberships(): Promise<OrgMembershipRecord[]>;
  upsertMembership(payload: {
    unitSlug: string;
    userSlug: string;
    memberRole?: OrgMemberRole;
  }): Promise<OrgMembershipRecord>;
  deleteMembership(unitSlug: string, userSlug: string): Promise<void>;
  listDomains(): Promise<ArchDomainRecord[]>;
  upsertDomain(
    slug: string,
    payload: {
      title: string;
      description?: string | null;
      ownerUnitSlug?: string | null;
    },
  ): Promise<ArchDomainRecord>;
  listSystems(): Promise<ArchSystemRecord[]>;
  upsertSystem(
    slug: string,
    payload: {
      title: string;
      description?: string | null;
      domainSlug?: string | null;
      ownerUnitSlug?: string | null;
    },
  ): Promise<ArchSystemRecord>;
  listOwnershipRules(): Promise<OwnershipRuleRecord[]>;
  createOwnershipRule(
    payload: UpsertOwnershipRuleInput,
  ): Promise<OwnershipRuleRecord>;
  updateOwnershipRule(
    id: number,
    payload: UpsertOwnershipRuleInput,
  ): Promise<OwnershipRuleRecord>;
  deleteOwnershipRule(id: number): Promise<void>;
  claimWorkload(
    workloadName: string,
    payload: ClaimGovernanceWorkloadInput,
  ): Promise<unknown>;
  getRbacMatrix(): Promise<RbacMatrixSnapshot>;
  createRole(payload: {
    roleSlug?: string;
    title: string;
    description?: string | null;
  }): Promise<RbacRoleRecord>;
  deleteRole(roleSlug: string): Promise<void>;
  addRoleSubject(
    roleSlug: string,
    subjectRef: string,
  ): Promise<RbacRoleSubjectRecord>;
  removeRoleSubject(roleSlug: string, subjectRef: string): Promise<void>;
  setRolePolicies(
    roleSlug: string,
    policies: Array<{ permissionName: string; effect: RbacPolicyEffect }>,
  ): Promise<RbacRolePolicyRecord[]>;
  listAuditEvents(filters?: {
    actor?: string;
    action?: string;
    result?: string;
    limit?: number;
  }): Promise<AuditEventRecord[]>;
  listMigrationRuns(): Promise<LegacyMigrationSummary[]>;
  runLegacyMigration(force?: boolean): Promise<LegacyMigrationSummary>;
}

export const orgGovernanceApiRef = createApiRef<OrgGovernanceApi>({
  id: 'plugin.org-governance.service',
});

export class OrgGovernanceClient implements OrgGovernanceApi {
  constructor(
    private readonly options: {
      discoveryApi: DiscoveryApi;
      fetchApi: FetchApi;
    },
  ) {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const baseUrl = await this.options.discoveryApi.getBaseUrl(
      'org-governance',
    );
    const res = await this.options.fetchApi.fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      let msg = `Org Governance API ${path} failed (${res.status})`;
      try {
        const json = (await res.json()) as {
          error?: { message?: string };
          message?: string;
        };
        if (json.error?.message) msg = json.error.message;
        else if (json.message) msg = json.message;
      } catch {
        // ignore JSON parse errors
      }
      throw new Error(msg);
    }
    return (await res.json()) as T;
  }

  getSummary(): Promise<GovernanceSummaryStats> {
    return this.request<GovernanceSummaryStats>('/summary');
  }

  async listOrgUnits(): Promise<OrgUnitRecord[]> {
    const res = await this.request<{ items: OrgUnitRecord[] }>('/org/units');
    return res.items;
  }

  upsertOrgUnit(
    slug: string,
    payload: UpsertOrgUnitInput,
  ): Promise<OrgUnitRecord> {
    return this.request<OrgUnitRecord>(
      `/org/units/${encodeURIComponent(slug)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    );
  }

  async deleteOrgUnit(slug: string): Promise<void> {
    await this.request(`/org/units/${encodeURIComponent(slug)}`, {
      method: 'DELETE',
    });
  }

  async listOrgUsers(): Promise<OrgUserRecord[]> {
    const res = await this.request<{ items: OrgUserRecord[] }>('/org/users');
    return res.items;
  }

  upsertOrgUser(
    userSlug: string,
    payload: UpsertOrgUserInput,
  ): Promise<OrgUserRecord> {
    return this.request<OrgUserRecord>(
      `/org/users/${encodeURIComponent(userSlug)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    );
  }

  async listMemberships(): Promise<OrgMembershipRecord[]> {
    const res = await this.request<{ items: OrgMembershipRecord[] }>(
      '/org/memberships',
    );
    return res.items;
  }

  upsertMembership(payload: {
    unitSlug: string;
    userSlug: string;
    memberRole?: OrgMemberRole;
  }): Promise<OrgMembershipRecord> {
    return this.request<OrgMembershipRecord>('/org/memberships', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  async deleteMembership(unitSlug: string, userSlug: string): Promise<void> {
    await this.request(
      `/org/memberships/${encodeURIComponent(unitSlug)}/${encodeURIComponent(userSlug)}`,
      { method: 'DELETE' },
    );
  }

  async listDomains(): Promise<ArchDomainRecord[]> {
    const res = await this.request<{ items: ArchDomainRecord[] }>(
      '/architecture/domains',
    );
    return res.items;
  }

  upsertDomain(
    slug: string,
    payload: {
      title: string;
      description?: string | null;
      ownerUnitSlug?: string | null;
    },
  ): Promise<ArchDomainRecord> {
    return this.request<ArchDomainRecord>(
      `/architecture/domains/${encodeURIComponent(slug)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    );
  }

  async listSystems(): Promise<ArchSystemRecord[]> {
    const res = await this.request<{ items: ArchSystemRecord[] }>(
      '/architecture/systems',
    );
    return res.items;
  }

  upsertSystem(
    slug: string,
    payload: {
      title: string;
      description?: string | null;
      domainSlug?: string | null;
      ownerUnitSlug?: string | null;
    },
  ): Promise<ArchSystemRecord> {
    return this.request<ArchSystemRecord>(
      `/architecture/systems/${encodeURIComponent(slug)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    );
  }

  async listOwnershipRules(): Promise<OwnershipRuleRecord[]> {
    const res = await this.request<{ items: OwnershipRuleRecord[] }>(
      '/ownership/rules',
    );
    return res.items;
  }

  createOwnershipRule(
    payload: UpsertOwnershipRuleInput,
  ): Promise<OwnershipRuleRecord> {
    return this.request<OwnershipRuleRecord>('/ownership/rules', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  updateOwnershipRule(
    id: number,
    payload: UpsertOwnershipRuleInput,
  ): Promise<OwnershipRuleRecord> {
    return this.request<OwnershipRuleRecord>(`/ownership/rules/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  async deleteOwnershipRule(id: number): Promise<void> {
    await this.request(`/ownership/rules/${id}`, { method: 'DELETE' });
  }

  claimWorkload(
    workloadName: string,
    payload: ClaimGovernanceWorkloadInput,
  ): Promise<unknown> {
    return this.request(
      `/claims/${encodeURIComponent(workloadName)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    );
  }

  getRbacMatrix(): Promise<RbacMatrixSnapshot> {
    return this.request<RbacMatrixSnapshot>('/rbac/matrix');
  }

  createRole(payload: {
    roleSlug?: string;
    title: string;
    description?: string | null;
  }): Promise<RbacRoleRecord> {
    return this.request<RbacRoleRecord>('/rbac/roles', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async deleteRole(roleSlug: string): Promise<void> {
    await this.request(`/rbac/roles/${encodeURIComponent(roleSlug)}`, {
      method: 'DELETE',
    });
  }

  addRoleSubject(
    roleSlug: string,
    subjectRef: string,
  ): Promise<RbacRoleSubjectRecord> {
    return this.request<RbacRoleSubjectRecord>(
      `/rbac/roles/${encodeURIComponent(roleSlug)}/subjects`,
      {
        method: 'PUT',
        body: JSON.stringify({ subjectRef }),
      },
    );
  }

  async removeRoleSubject(roleSlug: string, subjectRef: string): Promise<void> {
    await this.request(
      `/rbac/roles/${encodeURIComponent(roleSlug)}/subjects?subjectRef=${encodeURIComponent(subjectRef)}`,
      { method: 'DELETE' },
    );
  }

  async setRolePolicies(
    roleSlug: string,
    policies: Array<{ permissionName: string; effect: RbacPolicyEffect }>,
  ): Promise<RbacRolePolicyRecord[]> {
    const res = await this.request<{ items: RbacRolePolicyRecord[] }>(
      `/rbac/roles/${encodeURIComponent(roleSlug)}/policies`,
      {
        method: 'PUT',
        body: JSON.stringify({ policies }),
      },
    );
    return res.items;
  }

  async listAuditEvents(filters?: {
    actor?: string;
    action?: string;
    result?: string;
    limit?: number;
  }): Promise<AuditEventRecord[]> {
    const params = new URLSearchParams();
    if (filters?.actor) params.set('actor', filters.actor);
    if (filters?.action) params.set('action', filters.action);
    if (filters?.result) params.set('result', filters.result);
    if (filters?.limit) params.set('limit', String(filters.limit));
    const qs = params.toString();
    const res = await this.request<{ items: AuditEventRecord[] }>(
      `/audit-events${qs ? `?${qs}` : ''}`,
    );
    return res.items;
  }

  async listMigrationRuns(): Promise<LegacyMigrationSummary[]> {
    const res = await this.request<{ items: LegacyMigrationSummary[] }>(
      '/migration/runs',
    );
    return res.items;
  }

  runLegacyMigration(force = false): Promise<LegacyMigrationSummary> {
    return this.request<LegacyMigrationSummary>('/migration/run', {
      method: 'POST',
      body: JSON.stringify({ force }),
    });
  }
}
