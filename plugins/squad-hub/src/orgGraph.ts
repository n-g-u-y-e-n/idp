import { Entity } from '@backstage/catalog-model';
import { UatWorkloadItem } from '@internal/plugin-uat-k8s-ops';
import {
  ArchDomainRecord,
  ArchSystemRecord,
  FunctionalDivisionRecord,
  IDP_ANNOTATIONS,
  OrgMemberRole,
  OrgMembershipRecord,
  OrgUnitRecord,
  OrgUserRecord,
  OwnershipRuleRecord,
} from '@internal/shared-types';

export const UNASSIGNED_DIVISION_SLUG = '__unassigned__';
export const UNASSIGNED_SQUAD_SLUG = '__unassigned_squad__';
export const UNASSIGNED_SYSTEM_SLUG = '__unassigned_system__';
export const UNASSIGNED_STREAM_SLUG = '__independent_stream__';

export type OrgPerspectiveId = 'tree' | 'squads' | 'systems' | 'people';

export function normalizePerspective(raw: string | null | undefined): OrgPerspectiveId {
  switch (raw) {
    case 'tree':
    case 'delivery':
      return 'tree';
    case 'systems':
    case 'triage':
      return 'systems';
    case 'people':
    case 'divisions':
      return 'people';
    case 'squads':
    case 'matrix':
    default:
      return 'squads';
  }
}

export interface ResolvedPersonAllocation {
  squadSlug: string;
  squadTitle: string;
  memberRole: OrgMemberRole;
}

export interface ResolvedPersonNode {
  userSlug: string;
  displayName: string;
  email?: string | null;
  functionalDivisionSlug: string | null;
  functionalDivisionCode: string;
  functionalDivisionTitle: string;
  functionalDivisionColor: string | null;
  gitlabUsername?: string | null;
  entraOid?: string | null;
  notes?: string | null;
  enabled: boolean;
  allocations: ResolvedPersonAllocation[];
  projectSlugs: string[];
}

export interface ResolvedSquadMember {
  userSlug: string;
  displayName: string;
  email?: string | null;
  gitlabUsername?: string | null;
  memberRole: OrgMemberRole;
  functionalDivisionSlug: string | null;
  functionalDivisionCode: string;
  functionalDivisionColor: string | null;
  totalSquadCount: number;
}

export interface ResolvedProjectNode {
  slug: string;
  title: string;
  componentType: string;
  projectPath?: string | null;
  branch?: string | null;
  systemSlug: string | null;
  systemTitle: string;
  domainSlug: string | null;
  ownerSquadSlug: string | null;
  ownerSquadTitle: string;
  provenance: string;
  isUnmatched: boolean;
  apiNames: string[];
  contributorRefs: string[];
  workload?: UatWorkloadItem;
}

export interface ResolvedSystemNode {
  slug: string;
  title: string;
  description?: string | null;
  domainSlug: string | null;
  domainTitle: string;
  ownerSquadSlug: string | null;
  ownerSquadTitle: string;
  projects: ResolvedProjectNode[];
  unmatchedCount: number;
  apiCount: number;
}

export interface ResolvedSquadNode {
  slug: string;
  title: string;
  description?: string | null;
  streamSlug: string | null;
  streamTitle: string | null;
  defaultDomainSlug: string | null;
  gitlabGroupPath?: string | null;
  jiraProjectKey?: string | null;
  leadMember: ResolvedSquadMember | null;
  members: ResolvedSquadMember[];
  membersByDivision: Record<string, ResolvedSquadMember[]>;
  systems: ResolvedSystemNode[];
  projects: ResolvedProjectNode[];
  apiCount: number;
  driftCount: number;
  missingDivisionCodes: string[];
}

export interface ResolvedStreamGroup {
  slug: string;
  title: string;
  description?: string | null;
  unitType: OrgUnitRecord['unitType'];
  isSyntheticIndependent?: boolean;
  squads: ResolvedSquadNode[];
  uniquePeopleCount: number;
  systemCount: number;
  projectCount: number;
  apiCount: number;
  driftCount: number;
}

export interface ResolvedDivisionGroup {
  slug: string;
  code: string;
  title: string;
  description?: string | null;
  color?: string | null;
  displayOrder: number;
  isSyntheticUnassigned?: boolean;
  people: ResolvedPersonNode[];
  benchCount: number;
  multiSquadCount: number;
}

export interface OrgRelationalGraph {
  divisions: FunctionalDivisionRecord[];
  divisionGroups: ResolvedDivisionGroup[];
  streams: OrgUnitRecord[];
  streamGroups: ResolvedStreamGroup[];
  squads: ResolvedSquadNode[];
  people: ResolvedPersonNode[];
  domains: ArchDomainRecord[];
  systems: ResolvedSystemNode[];
  projects: ResolvedProjectNode[];
  unmatchedProjects: ResolvedProjectNode[];
}

function cleanRefName(raw: string | undefined | null): string {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';
  const slashIdx = trimmed.lastIndexOf('/');
  if (slashIdx >= 0) return trimmed.slice(slashIdx + 1).toLowerCase();
  const colonIdx = trimmed.lastIndexOf(':');
  if (colonIdx >= 0) return trimmed.slice(colonIdx + 1).toLowerCase();
  return trimmed.toLowerCase();
}

const ROLE_WEIGHT: Record<OrgMemberRole, number> = {
  squad_lead: 0,
  tech_lead: 1,
  member: 2,
  contributor: 3,
};

export function buildOrgRelationalGraph(input: {
  functionalDivisions: FunctionalDivisionRecord[];
  govUnits: OrgUnitRecord[];
  govUsers: OrgUserRecord[];
  govMemberships: OrgMembershipRecord[];
  govDomains: ArchDomainRecord[];
  govSystems: ArchSystemRecord[];
  ownershipRules: OwnershipRuleRecord[];
  catalogGroups: Entity[];
  catalogUsers: Entity[];
  catalogComponents: Entity[];
  catalogApis: Entity[];
  workloads: UatWorkloadItem[];
}): OrgRelationalGraph {
  const divisions = [...input.functionalDivisions].sort((a, b) =>
    a.displayOrder !== b.displayOrder
      ? a.displayOrder - b.displayOrder
      : a.slug.localeCompare(b.slug),
  );
  const divisionBySlug = new Map<string, FunctionalDivisionRecord>();
  for (const d of divisions) {
    divisionBySlug.set(d.slug.toLowerCase(), d);
  }

  // 1. Units: streams/parent units vs vertical squads
  const unitBySlug = new Map<string, OrgUnitRecord>();
  for (const u of input.govUnits) {
    unitBySlug.set(u.slug.toLowerCase(), u);
  }
  for (const g of input.catalogGroups) {
    const gType = String(g.spec?.type ?? '').toLowerCase();
    if (gType === 'role' || gType === 'functional-division') continue;
    const slug = g.metadata.name.toLowerCase();
    if (!unitBySlug.has(slug)) {
      const parentRaw = g.spec?.parent ? cleanRefName(String(g.spec.parent)) : null;
      unitBySlug.set(slug, {
        slug,
        unitType:
          gType === 'stream' || gType === 'division' || gType === 'department'
            ? (gType as OrgUnitRecord['unitType'])
            : 'squad',
        parentSlug: parentRaw || null,
        title: g.metadata.title || g.metadata.name,
        description: g.metadata.description ?? null,
        gitlabGroupPath:
          g.metadata.annotations?.[IDP_ANNOTATIONS.GITLAB_GROUP] ?? null,
        jiraProjectKey: g.metadata.annotations?.['jira/project-key'] ?? null,
        createdAt: '',
        updatedAt: '',
      });
    }
  }

  const allUnits = Array.from(unitBySlug.values());
  const squadUnits = allUnits
    .filter(u => u.unitType === 'squad')
    .sort((a, b) => a.title.localeCompare(b.title));
  const streams = allUnits
    .filter(u => u.unitType !== 'squad')
    .sort((a, b) => a.title.localeCompare(b.title));
  const squadUnitBySlug = new Map(squadUnits.map(s => [s.slug.toLowerCase(), s]));

  // 2. People (merged from govUsers + catalogUsers)
  const rawUserBySlug = new Map<string, OrgUserRecord>();
  for (const u of input.govUsers) {
    rawUserBySlug.set(u.userSlug.toLowerCase(), u);
  }
  for (const cu of input.catalogUsers) {
    const slug = cu.metadata.name.toLowerCase();
    const profile = (cu.spec?.profile as { displayName?: string; email?: string } | undefined) ?? {};
    const annDiv =
      cu.metadata.annotations?.[IDP_ANNOTATIONS.FUNCTIONAL_DIVISION] ?? null;
    const existing = rawUserBySlug.get(slug);
    if (!existing) {
      rawUserBySlug.set(slug, {
        userSlug: slug,
        displayName: profile.displayName || cu.metadata.title || cu.metadata.name,
        email: profile.email ?? null,
        functionalDivisionSlug: annDiv ? annDiv.toLowerCase() : null,
        gitlabUsername: cu.metadata.annotations?.['gitlab.com/user-login'] ?? null,
        entraOid: cu.metadata.annotations?.['microsoft.com/user-id'] ?? null,
        enabled: true,
        updatedAt: '',
      });
    } else if (!existing.functionalDivisionSlug && annDiv) {
      rawUserBySlug.set(slug, {
        ...existing,
        functionalDivisionSlug: annDiv.toLowerCase(),
      });
    }
  }

  // 3. Memberships across vertical squads
  const membershipMap = new Map<
    string,
    { unitSlug: string; userSlug: string; memberRole: OrgMemberRole }
  >();
  for (const m of input.govMemberships) {
    const unitKey = m.unitSlug.toLowerCase();
    const userKey = m.userSlug.toLowerCase();
    membershipMap.set(`${unitKey}:${userKey}`, {
      unitSlug: unitKey,
      userSlug: userKey,
      memberRole: m.memberRole,
    });
  }
  for (const cu of input.catalogUsers) {
    const userKey = cu.metadata.name.toLowerCase();
    const memberOf = (cu.spec?.memberOf as string[] | undefined) ?? [];
    for (const rawGroup of memberOf) {
      const unitKey = cleanRefName(rawGroup);
      if (!squadUnitBySlug.has(unitKey)) continue;
      const key = `${unitKey}:${userKey}`;
      if (!membershipMap.has(key)) {
        membershipMap.set(key, {
          unitSlug: unitKey,
          userSlug: userKey,
          memberRole: 'member',
        });
      }
    }
  }

  const allocationsByUser = new Map<string, ResolvedPersonAllocation[]>();
  const membersBySquad = new Map<
    string,
    Array<{ userSlug: string; memberRole: OrgMemberRole }>
  >();

  for (const m of membershipMap.values()) {
    const squad = squadUnitBySlug.get(m.unitSlug);
    if (!squad) continue;
    const allocs = allocationsByUser.get(m.userSlug) ?? [];
    allocs.push({
      squadSlug: squad.slug,
      squadTitle: squad.title,
      memberRole: m.memberRole,
    });
    allocationsByUser.set(m.userSlug, allocs);

    const sList = membersBySquad.get(squad.slug.toLowerCase()) ?? [];
    sList.push({ userSlug: m.userSlug, memberRole: m.memberRole });
    membersBySquad.set(squad.slug.toLowerCase(), sList);
  }

  // 4. Domains, Systems, Projects (Components), APIs, Workloads
  const domainBySlug = new Map<string, ArchDomainRecord>();
  for (const d of input.govDomains) {
    domainBySlug.set(d.slug.toLowerCase(), d);
  }

  const systemMetaBySlug = new Map<string, ArchSystemRecord>();
  for (const s of input.govSystems) {
    systemMetaBySlug.set(s.slug.toLowerCase(), s);
  }

  const workloadByName = new Map<string, UatWorkloadItem>();
  for (const w of input.workloads) {
    workloadByName.set(w.name.toLowerCase(), w);
  }

  const apisByComponent = new Map<string, Set<string>>();
  for (const api of input.catalogApis) {
    const apiName = api.metadata.name;
    const relations = api.relations ?? [];
    for (const rel of relations) {
      if (rel.type === 'apiProvidedBy') {
        const compKey = cleanRefName(rel.targetRef);
        const set = apisByComponent.get(compKey) ?? new Set<string>();
        set.add(apiName);
        apisByComponent.set(compKey, set);
      }
    }
  }

  const exactRuleByComp = new Map<string, OwnershipRuleRecord>();
  for (const r of input.ownershipRules) {
    if (r.matchType === 'exact_component') {
      exactRuleByComp.set(r.pattern.toLowerCase(), r);
    }
  }

  const projects: ResolvedProjectNode[] = input.catalogComponents
    .map(comp => {
      const slug = comp.metadata.name;
      const ann = comp.metadata.annotations ?? {};
      const exactRule = exactRuleByComp.get(slug.toLowerCase());
      const rawOwner = cleanRefName(String(comp.spec?.owner ?? ''));
      const ruleOwner = exactRule?.ownerUnitSlug
        ? exactRule.ownerUnitSlug.toLowerCase()
        : '';
      const candidateOwner =
        rawOwner && !rawOwner.includes('unassigned') ? rawOwner : ruleOwner;
      const ownerSquad = candidateOwner
        ? squadUnitBySlug.get(candidateOwner) ?? null
        : null;

      const rawSystem = cleanRefName(
        String(comp.spec?.system ?? exactRule?.systemSlug ?? ''),
      );
      const sysMeta = rawSystem ? systemMetaBySlug.get(rawSystem) : undefined;
      if (rawSystem && !sysMeta) {
        systemMetaBySlug.set(rawSystem, {
          slug: rawSystem,
          title: rawSystem,
          domainSlug: null,
          ownerUnitSlug: ownerSquad?.slug ?? null,
          updatedAt: '',
        });
      }

      const effectiveSys = rawSystem ? systemMetaBySlug.get(rawSystem) : undefined;
      const effectiveOwnerSquad =
        ownerSquad ??
        (effectiveSys?.ownerUnitSlug
          ? squadUnitBySlug.get(effectiveSys.ownerUnitSlug.toLowerCase()) ?? null
          : null);

      let inferredProvenance = 'observed';
      if (exactRule) {
        inferredProvenance = 'claimed';
      } else if (effectiveOwnerSquad) {
        inferredProvenance = 'governed';
      }
      const provenance =
        ann[IDP_ANNOTATIONS.PROVENANCE] || inferredProvenance;
      const isUnmatched =
        !effectiveOwnerSquad ||
        ann[IDP_ANNOTATIONS.RECONCILIATION_STATUS] === 'unmatched' ||
        rawOwner.includes('unassigned');

      const providesApis = Array.isArray(comp.spec?.providesApis)
        ? (comp.spec?.providesApis as string[]).map(a => cleanRefName(a))
        : [];
      const relApis = Array.from(apisByComponent.get(slug.toLowerCase()) ?? []);
      const apiNames = Array.from(new Set([...providesApis, ...relApis])).filter(
        Boolean,
      );

      const contributorsRaw = ann[IDP_ANNOTATIONS.CONTRIBUTORS] ?? '';
      const contributorRefs = contributorsRaw
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);

      return {
        slug,
        title: comp.metadata.title || slug,
        componentType: String(comp.spec?.type ?? 'service'),
        projectPath: ann['gitlab.com/project-slug'] ?? null,
        branch: ann[IDP_ANNOTATIONS.CATALOG_BRANCH] ?? null,
        systemSlug: effectiveSys?.slug ?? (rawSystem || null),
        systemTitle: effectiveSys?.title ?? (rawSystem || 'Unassigned System'),
        domainSlug: effectiveSys?.domainSlug ?? null,
        ownerSquadSlug: effectiveOwnerSquad?.slug ?? null,
        ownerSquadTitle: effectiveOwnerSquad?.title ?? 'Unassigned',
        provenance,
        isUnmatched,
        apiNames,
        contributorRefs,
        workload: workloadByName.get(slug.toLowerCase()),
      };
    })
    .sort((a, b) => a.slug.localeCompare(b.slug));

  // Group projects by system
  const projectsBySystem = new Map<string, ResolvedProjectNode[]>();
  for (const p of projects) {
    const sysKey = (p.systemSlug ?? UNASSIGNED_SYSTEM_SLUG).toLowerCase();
    const list = projectsBySystem.get(sysKey) ?? [];
    list.push(p);
    projectsBySystem.set(sysKey, list);
  }

  const systems: ResolvedSystemNode[] = Array.from(systemMetaBySlug.values())
    .map(sys => {
      const sysProjects = projectsBySystem.get(sys.slug.toLowerCase()) ?? [];
      const dom = sys.domainSlug
        ? domainBySlug.get(sys.domainSlug.toLowerCase())
        : undefined;
      const ownerSq = sys.ownerUnitSlug
        ? squadUnitBySlug.get(sys.ownerUnitSlug.toLowerCase())
        : undefined;
      return {
        slug: sys.slug,
        title: sys.title || sys.slug,
        description: sys.description ?? null,
        domainSlug: sys.domainSlug ?? null,
        domainTitle: dom?.title ?? sys.domainSlug ?? 'Unassigned Domain',
        ownerSquadSlug: ownerSq?.slug ?? sys.ownerUnitSlug ?? null,
        ownerSquadTitle: ownerSq?.title ?? sys.ownerUnitSlug ?? 'Unassigned',
        projects: sysProjects,
        unmatchedCount: sysProjects.filter(p => p.isUnmatched).length,
        apiCount: sysProjects.reduce((acc, p) => acc + p.apiNames.length, 0),
      };
    })
    .sort((a, b) => a.title.localeCompare(b.title));

  const orphanProjects = projectsBySystem.get(UNASSIGNED_SYSTEM_SLUG) ?? [];
  if (orphanProjects.length > 0) {
    systems.push({
      slug: UNASSIGNED_SYSTEM_SLUG,
      title: 'Unassigned System',
      description: 'Components not yet linked to an architecture system',
      domainSlug: null,
      domainTitle: 'Unassigned Domain',
      ownerSquadSlug: null,
      ownerSquadTitle: 'Unassigned',
      projects: orphanProjects,
      unmatchedCount: orphanProjects.filter(p => p.isUnmatched).length,
      apiCount: orphanProjects.reduce((acc, p) => acc + p.apiNames.length, 0),
    });
  }

  // Projects per squad (either directly owned or in an owned system)
  const projectsBySquad = new Map<string, ResolvedProjectNode[]>();
  for (const p of projects) {
    if (!p.ownerSquadSlug) continue;
    const key = p.ownerSquadSlug.toLowerCase();
    const list = projectsBySquad.get(key) ?? [];
    list.push(p);
    projectsBySquad.set(key, list);
  }

  // 5. Finalize People nodes
  const people: ResolvedPersonNode[] = Array.from(rawUserBySlug.values())
    .map(u => {
      const divSlug = u.functionalDivisionSlug
        ? u.functionalDivisionSlug.toLowerCase()
        : null;
      const div = divSlug ? divisionBySlug.get(divSlug) : undefined;
      const allocs = (allocationsByUser.get(u.userSlug.toLowerCase()) ?? []).sort(
        (a, b) =>
          ROLE_WEIGHT[a.memberRole] !== ROLE_WEIGHT[b.memberRole]
            ? ROLE_WEIGHT[a.memberRole] - ROLE_WEIGHT[b.memberRole]
            : a.squadTitle.localeCompare(b.squadTitle),
      );
      const projSet = new Set<string>();
      for (const a of allocs) {
        for (const p of projectsBySquad.get(a.squadSlug.toLowerCase()) ?? []) {
          projSet.add(p.slug);
        }
      }
      const userRef = `user:default/${u.userSlug.toLowerCase()}`;
      for (const p of projects) {
        if (p.contributorRefs.some(r => r.toLowerCase() === userRef)) {
          projSet.add(p.slug);
        }
      }

      return {
        userSlug: u.userSlug,
        displayName: u.displayName || u.userSlug,
        email: u.email ?? null,
        functionalDivisionSlug: div?.slug ?? divSlug,
        functionalDivisionCode: div?.code ?? (divSlug ? divSlug.toUpperCase() : 'UNSET'),
        functionalDivisionTitle:
          div?.title ?? (divSlug ? divSlug : 'Unassigned Division'),
        functionalDivisionColor: div?.color ?? null,
        gitlabUsername: u.gitlabUsername ?? null,
        entraOid: u.entraOid ?? null,
        notes: u.notes ?? null,
        enabled: u.enabled,
        allocations: allocs,
        projectSlugs: Array.from(projSet).sort(),
      };
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

  const personBySlug = new Map(people.map(p => [p.userSlug.toLowerCase(), p]));

  // 6. Finalize Squad nodes with 2D Division buckets & nested Systems/Projects
  const squads: ResolvedSquadNode[] = squadUnits.map(sq => {
    const sqKey = sq.slug.toLowerCase();
    const parentUnit = sq.parentSlug
      ? unitBySlug.get(sq.parentSlug.toLowerCase())
      : undefined;
    const rawMembers = membersBySquad.get(sqKey) ?? [];
    const members: ResolvedSquadMember[] = rawMembers
      .map(rm => {
        const person = personBySlug.get(rm.userSlug.toLowerCase());
        return {
          userSlug: person?.userSlug ?? rm.userSlug,
          displayName: person?.displayName ?? rm.userSlug,
          email: person?.email ?? null,
          gitlabUsername: person?.gitlabUsername ?? null,
          memberRole: rm.memberRole,
          functionalDivisionSlug: person?.functionalDivisionSlug ?? null,
          functionalDivisionCode: person?.functionalDivisionCode ?? 'UNSET',
          functionalDivisionColor: person?.functionalDivisionColor ?? null,
          totalSquadCount: person?.allocations.length ?? 1,
        };
      })
      .sort((a, b) =>
        ROLE_WEIGHT[a.memberRole] !== ROLE_WEIGHT[b.memberRole]
          ? ROLE_WEIGHT[a.memberRole] - ROLE_WEIGHT[b.memberRole]
          : a.displayName.localeCompare(b.displayName),
      );

    const membersByDivision: Record<string, ResolvedSquadMember[]> = {};
    for (const d of divisions) {
      membersByDivision[d.slug] = [];
    }
    membersByDivision[UNASSIGNED_DIVISION_SLUG] = [];
    for (const m of members) {
      const bucket =
        m.functionalDivisionSlug &&
        membersByDivision[m.functionalDivisionSlug] !== undefined
          ? m.functionalDivisionSlug
          : UNASSIGNED_DIVISION_SLUG;
      membersByDivision[bucket].push(m);
    }

    const sqSystems = systems.filter(
      sys =>
        sys.ownerSquadSlug?.toLowerCase() === sqKey ||
        sys.projects.some(p => p.ownerSquadSlug?.toLowerCase() === sqKey),
    );
    const sqProjects = projectsBySquad.get(sqKey) ?? [];
    const apiCount = sqProjects.reduce((acc, p) => acc + p.apiNames.length, 0);
    const driftCount = sqProjects.filter(
      p =>
        p.isUnmatched ||
        (p.workload?.argoCd &&
          (p.workload.argoCd.syncStatus === 'OutOfSync' ||
            p.workload.argoCd.healthStatus === 'Degraded')),
    ).length;

    const leadMember =
      members.find(m => m.memberRole === 'squad_lead') ?? null;

    const missingDivisionCodes = divisions
      .filter(d => (membersByDivision[d.slug]?.length ?? 0) === 0)
      .map(d => d.code);

    return {
      slug: sq.slug,
      title: sq.title,
      description: sq.description ?? null,
      streamSlug: parentUnit?.slug ?? sq.parentSlug ?? null,
      streamTitle: parentUnit?.title ?? sq.parentSlug ?? null,
      defaultDomainSlug: sq.defaultDomainSlug ?? null,
      gitlabGroupPath: sq.gitlabGroupPath ?? null,
      jiraProjectKey: sq.jiraProjectKey ?? null,
      leadMember,
      members,
      membersByDivision,
      systems: sqSystems,
      projects: sqProjects,
      apiCount,
      driftCount,
      missingDivisionCodes,
    };
  });

  // 6b. Stream / Parent Org Groups -> Child Vertical Squads
  const streamBySlug = new Map(streams.map(st => [st.slug.toLowerCase(), st]));
  const squadsByStream = new Map<string, ResolvedSquadNode[]>();
  const independentSquads: ResolvedSquadNode[] = [];
  for (const sq of squads) {
    const parentKey = sq.streamSlug?.toLowerCase();
    if (parentKey && streamBySlug.has(parentKey)) {
      const list = squadsByStream.get(parentKey) ?? [];
      list.push(sq);
      squadsByStream.set(parentKey, list);
    } else {
      independentSquads.push(sq);
    }
  }

  const buildStreamRollup = (
    slug: string,
    title: string,
    unitType: OrgUnitRecord['unitType'],
    description: string | null | undefined,
    childSquads: ResolvedSquadNode[],
    isSyntheticIndependent = false,
  ): ResolvedStreamGroup => {
    const peopleSet = new Set<string>();
    const systemSet = new Set<string>();
    let projectCount = 0;
    let apiCount = 0;
    let driftCount = 0;
    for (const sq of childSquads) {
      for (const m of sq.members) peopleSet.add(m.userSlug);
      for (const s of sq.systems) systemSet.add(s.slug);
      projectCount += sq.projects.length;
      apiCount += sq.apiCount;
      driftCount += sq.driftCount;
    }
    return {
      slug,
      title,
      description: description ?? null,
      unitType,
      isSyntheticIndependent,
      squads: childSquads,
      uniquePeopleCount: peopleSet.size,
      systemCount: systemSet.size,
      projectCount,
      apiCount,
      driftCount,
    };
  };

  const streamGroups: ResolvedStreamGroup[] = streams.map(st =>
    buildStreamRollup(
      st.slug,
      st.title,
      st.unitType,
      st.description,
      squadsByStream.get(st.slug.toLowerCase()) ?? [],
      false,
    ),
  );
  if (independentSquads.length > 0) {
    streamGroups.push(
      buildStreamRollup(
        UNASSIGNED_STREAM_SLUG,
        'Independent & Top-Level Squads',
        'stream',
        'Vertical squads without a parent stream or department unit',
        independentSquads,
        true,
      ),
    );
  }

  // 7. Division groups (Horizontal axis -> People -> Squads -> Projects)
  const divisionGroups: ResolvedDivisionGroup[] = divisions.map(d => {
    const divPeople = people.filter(
      p => p.functionalDivisionSlug?.toLowerCase() === d.slug.toLowerCase(),
    );
    return {
      ...d,
      people: divPeople,
      benchCount: divPeople.filter(p => p.allocations.length === 0).length,
      multiSquadCount: divPeople.filter(p => p.allocations.length > 1).length,
    };
  });

  const unassignedPeople = people.filter(
    p =>
      !p.functionalDivisionSlug ||
      !divisionBySlug.has(p.functionalDivisionSlug.toLowerCase()),
  );
  if (unassignedPeople.length > 0) {
    divisionGroups.push({
      slug: UNASSIGNED_DIVISION_SLUG,
      code: 'UNSET',
      title: 'Unassigned Functional Division',
      description:
        'JIT-provisioned or migrated users without a primary functional division assigned yet',
      color: null,
      displayOrder: 9999,
      isSyntheticUnassigned: true,
      people: unassignedPeople,
      benchCount: unassignedPeople.filter(p => p.allocations.length === 0).length,
      multiSquadCount: unassignedPeople.filter(p => p.allocations.length > 1)
        .length,
    });
  }

  return {
    divisions,
    divisionGroups,
    streams,
    streamGroups,
    squads,
    people,
    domains: input.govDomains,
    systems,
    projects,
    unmatchedProjects: projects.filter(p => p.isUnmatched),
  };
}
