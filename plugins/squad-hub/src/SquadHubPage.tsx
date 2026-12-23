import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import {
  Button,
  ButtonGroup,
  Callout,
  Card,
  Collapse,
  Dialog,
  DialogBody,
  DialogFooter,
  Divider,
  Drawer,
  FormGroup,
  HTMLSelect,
  HTMLTable,
  InputGroup,
  Intent,
  Pre,
  ProgressBar,
  Section,
  SectionCard,
  Switch,
  Tag,
} from '@blueprintjs/core';
import { Entity } from '@backstage/catalog-model';
import { useApi, useApiHolder } from '@backstage/frontend-plugin-api';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import { createPermission } from '@backstage/plugin-permission-common';
import { usePermission } from '@backstage/plugin-permission-react';
import {
  DoraMetricsSnapshot,
  opsIntegrationsApiRef,
} from '@internal/plugin-ops-integrations';
import { orgGovernanceApiRef } from '@internal/plugin-org-governance';
import {
  uatK8sOpsApiRef,
  UatWorkloadItem,
} from '@internal/plugin-uat-k8s-ops';
import {
  ArchDomainRecord,
  ArchSystemRecord,
  formatUnknownErrorLog,
  FunctionalDivisionRecord,
  LOADING_DEADLINE_MS,
  OrgMemberRole,
  OrgMembershipRecord,
  OrgUnitRecord,
  OrgUnitType,
  OrgUserRecord,
  OwnershipMatchType,
  OwnershipRuleRecord,
  withLoadingDeadline,
} from '@internal/shared-types';
import {
  buildOrgRelationalGraph,
  OrgPerspectiveId,
  ResolvedPersonNode,
  ResolvedProjectNode,
  ResolvedSquadMember,
  ResolvedSquadNode,
  UNASSIGNED_DIVISION_SLUG,
  UNASSIGNED_SYSTEM_SLUG,
} from './orgGraph';

const orgWritePerm = createPermission({
  name: 'org.governance.org.write',
  attributes: { action: 'update' },
});

const ownershipWritePerm = createPermission({
  name: 'org.governance.ownership.write',
  attributes: { action: 'update' },
});

const PERSPECTIVE_IDS: readonly OrgPerspectiveId[] = [
  'matrix',
  'delivery',
  'divisions',
  'triage',
];

type InspectorTarget =
  | { kind: 'squad'; slug: string }
  | { kind: 'person'; userSlug: string }
  | { kind: 'project'; slug: string }
  | null;

function divisionIntent(code: string): Intent {
  const upper = code.toUpperCase();
  if (upper === 'SA') return 'primary';
  if (upper === 'BA') return 'warning';
  if (upper === 'QC' || upper === 'QA') return 'success';
  if (upper === 'DEVOPS' || upper === 'SRE') return 'danger';
  return 'none';
}

function roleBadgeIntent(role: OrgMemberRole): Intent {
  if (role === 'squad_lead') return 'primary';
  if (role === 'tech_lead') return 'success';
  if (role === 'contributor') return 'warning';
  return 'none';
}

export const SquadHubPage = () => {
  const apiHolder = useApiHolder();
  const governanceApi = apiHolder.get(orgGovernanceApiRef);
  const catalogApi = useApi(catalogApiRef);
  const uatK8sApi = apiHolder.get(uatK8sOpsApiRef);
  const opsApi = apiHolder.get(opsIntegrationsApiRef);
  const permissionResultOrg = usePermission({ permission: orgWritePerm });
  const permissionResultOwnership = usePermission({
    permission: ownershipWritePerm,
  });
  const canWriteOrg = permissionResultOrg.allowed;
  const canWriteOwnership = permissionResultOwnership.allowed;

  const [searchParams, setSearchParams] = useSearchParams();
  const initialPerspective = useMemo<OrgPerspectiveId>(() => {
    const raw = searchParams.get('perspective');
    if (raw && (PERSPECTIVE_IDS as readonly string[]).includes(raw)) {
      return raw as OrgPerspectiveId;
    }
    return 'matrix';
  }, [searchParams]);

  const [perspective, setPerspective] =
    useState<OrgPerspectiveId>(initialPerspective);

  useEffect(() => {
    const raw = searchParams.get('perspective');
    if (
      raw &&
      (PERSPECTIVE_IDS as readonly string[]).includes(raw) &&
      raw !== perspective
    ) {
      setPerspective(raw as OrgPerspectiveId);
    }
  }, [searchParams, perspective]);

  const switchPerspective = (next: OrgPerspectiveId) => {
    setPerspective(next);
    const params = new URLSearchParams(searchParams);
    if (next === 'matrix') {
      params.delete('perspective');
    } else {
      params.set('perspective', next);
    }
    setSearchParams(params, { replace: true });
  };

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorLog, setErrorLog] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Raw data state
  const [functionalDivisions, setFunctionalDivisions] = useState<
    FunctionalDivisionRecord[]
  >([]);
  const [govUnits, setGovUnits] = useState<OrgUnitRecord[]>([]);
  const [govUsers, setGovUsers] = useState<OrgUserRecord[]>([]);
  const [govMemberships, setGovMemberships] = useState<OrgMembershipRecord[]>(
    [],
  );
  const [govDomains, setGovDomains] = useState<ArchDomainRecord[]>([]);
  const [govSystems, setGovSystems] = useState<ArchSystemRecord[]>([]);
  const [ownershipRules, setOwnershipRules] = useState<OwnershipRuleRecord[]>(
    [],
  );
  const [catalogGroups, setCatalogGroups] = useState<Entity[]>([]);
  const [catalogUsers, setCatalogUsers] = useState<Entity[]>([]);
  const [catalogComponents, setCatalogComponents] = useState<Entity[]>([]);
  const [catalogApis, setCatalogApis] = useState<Entity[]>([]);
  const [workloads, setWorkloads] = useState<UatWorkloadItem[]>([]);

  // Shared relational filter bar state
  const [searchQuery, setSearchQuery] = useState('');
  const [divisionFilter, setDivisionFilter] = useState('all');
  const [squadFilter, setSquadFilter] = useState('all');
  const [systemFilter, setSystemFilter] = useState('all');
  const [onlyGapsOrUnmatched, setOnlyGapsOrUnmatched] = useState(false);
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());
  const [rulesPanelOpen, setRulesPanelOpen] = useState(false);

  // Inspector Drawer state
  const [inspector, setInspector] = useState<InspectorTarget>(null);
  const [inspectedSquadDora, setInspectedSquadDora] =
    useState<DoraMetricsSnapshot | null>(null);

  // Dialogs & inline edit drafts
  const [divisionsDialogOpen, setDivisionsDialogOpen] = useState(false);
  const [divDraft, setDivDraft] = useState({
    slug: '',
    code: '',
    title: '',
    description: '',
    displayOrder: 60,
  });

  const [unitDialogOpen, setUnitDialogOpen] = useState(false);
  const [unitDraft, setUnitDraft] = useState<{
    slug: string;
    title: string;
    unitType: OrgUnitType;
    parentSlug: string;
    defaultDomainSlug: string;
    gitlabGroupPath: string;
    jiraProjectKey: string;
  }>({
    slug: '',
    title: '',
    unitType: 'squad',
    parentSlug: '',
    defaultDomainSlug: '',
    gitlabGroupPath: '',
    jiraProjectKey: '',
  });

  const [systemDialogOpen, setSystemDialogOpen] = useState(false);
  const [systemDraft, setSystemDraft] = useState({
    slug: '',
    title: '',
    domainSlug: '',
    ownerUnitSlug: '',
    description: '',
  });

  const [ruleDialogOpen, setRuleDialogOpen] = useState(false);
  const [ruleDraft, setRuleDraft] = useState<{
    matchType: OwnershipMatchType;
    pattern: string;
    ownerUnitSlug: string;
    systemSlug: string;
    contributorRefsText: string;
    priority: number;
  }>({
    matchType: 'gitlab_path_glob',
    pattern: '',
    ownerUnitSlug: '',
    systemSlug: '',
    contributorRefsText: '',
    priority: 100,
  });

  const [claimModalProject, setClaimModalProject] =
    useState<ResolvedProjectNode | null>(null);
  const [claimOwnerSquad, setClaimOwnerSquad] = useState('');
  const [claimSystemSlug, setClaimSystemSlug] = useState('');

  // Drawer form drafts
  const [addMemberUserSlug, setAddMemberUserSlug] = useState('');
  const [addMemberRole, setAddMemberRole] = useState<OrgMemberRole>('member');
  const [personSquadToAdd, setPersonSquadToAdd] = useState('');
  const [personRoleToAdd, setPersonRoleToAdd] =
    useState<OrgMemberRole>('member');
  const [personGitlabDraft, setPersonGitlabDraft] = useState('');
  const [personDivisionDraft, setPersonDivisionDraft] = useState('');
  const [personEnabledDraft, setPersonEnabledDraft] = useState(true);

  const loadAll = useCallback(async () => {
    const startedAt = Date.now();
    setLoading(true);
    setError(null);
    setErrorLog(null);
    try {
      const [
        gRes,
        uRes,
        cRes,
        aRes,
        wRes,
        divsRes,
        unitsRes,
        orgUsersRes,
        memRes,
        domRes,
        sysRes,
        rulesRes,
      ] = await withLoadingDeadline(
        Promise.all([
          catalogApi.getEntities({ filter: { kind: 'Group' } }),
          catalogApi.getEntities({ filter: { kind: 'User' } }),
          catalogApi.getEntities({ filter: { kind: 'Component' } }),
          catalogApi.getEntities({ filter: { kind: 'API' } }),
          uatK8sApi
            ? uatK8sApi.listWorkloads().catch(() => [] as UatWorkloadItem[])
            : Promise.resolve([] as UatWorkloadItem[]),
          governanceApi?.listFunctionalDivisions
            ? governanceApi
                .listFunctionalDivisions()
                .catch(() => [] as FunctionalDivisionRecord[])
            : Promise.resolve([] as FunctionalDivisionRecord[]),
          governanceApi?.listOrgUnits
            ? governanceApi.listOrgUnits().catch(() => [] as OrgUnitRecord[])
            : Promise.resolve([] as OrgUnitRecord[]),
          governanceApi?.listOrgUsers
            ? governanceApi.listOrgUsers().catch(() => [] as OrgUserRecord[])
            : Promise.resolve([] as OrgUserRecord[]),
          governanceApi?.listMemberships
            ? governanceApi
                .listMemberships()
                .catch(() => [] as OrgMembershipRecord[])
            : Promise.resolve([] as OrgMembershipRecord[]),
          governanceApi?.listDomains
            ? governanceApi.listDomains().catch(() => [] as ArchDomainRecord[])
            : Promise.resolve([] as ArchDomainRecord[]),
          governanceApi?.listSystems
            ? governanceApi.listSystems().catch(() => [] as ArchSystemRecord[])
            : Promise.resolve([] as ArchSystemRecord[]),
          governanceApi?.listOwnershipRules
            ? governanceApi
                .listOwnershipRules()
                .catch(() => [] as OwnershipRuleRecord[])
            : Promise.resolve([] as OwnershipRuleRecord[]),
        ]),
        {
          label: 'Org & Squads · Load Relational Graph',
          deadlineMs: LOADING_DEADLINE_MS,
        },
      );

      setCatalogGroups(gRes.items);
      setCatalogUsers(uRes.items);
      setCatalogComponents(cRes.items);
      setCatalogApis(aRes.items);
      setWorkloads(wRes);
      setFunctionalDivisions(divsRes);
      setGovUnits(unitsRes);
      setGovUsers(orgUsersRes);
      setGovMemberships(memRes);
      setGovDomains(domRes);
      setGovSystems(sysRes);
      setOwnershipRules(rulesRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Org & Squads · Load Relational Graph',
          elapsedMs: Date.now() - startedAt,
          deadlineMs: LOADING_DEADLINE_MS,
        }),
      );
    } finally {
      setLoading(false);
    }
  }, [catalogApi, governanceApi, uatK8sApi]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const graph = useMemo(
    () =>
      buildOrgRelationalGraph({
        functionalDivisions,
        govUnits,
        govUsers,
        govMemberships,
        govDomains,
        govSystems,
        ownershipRules,
        catalogGroups,
        catalogUsers,
        catalogComponents,
        catalogApis,
        workloads,
      }),
    [
      functionalDivisions,
      govUnits,
      govUsers,
      govMemberships,
      govDomains,
      govSystems,
      ownershipRules,
      catalogGroups,
      catalogUsers,
      catalogComponents,
      catalogApis,
      workloads,
    ],
  );

  // Sync inspector DORA & person edit drafts
  useEffect(() => {
    if (inspector?.kind === 'squad' && opsApi) {
      setInspectedSquadDora(null);
      opsApi
        .getDoraMetrics(inspector.slug, 30)
        .then(setInspectedSquadDora)
        .catch(() => setInspectedSquadDora(null));
    }
    if (inspector?.kind === 'person') {
      const p = graph.people.find(
        item => item.userSlug.toLowerCase() === inspector.userSlug.toLowerCase(),
      );
      if (p) {
        setPersonDivisionDraft(p.functionalDivisionSlug ?? '');
        setPersonGitlabDraft(p.gitlabUsername ?? '');
        setPersonEnabledDraft(p.enabled);
      }
    }
  }, [inspector, opsApi, graph.people]);

  const toggleExpandKey = (key: string) => {
    setExpandedKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const qLower = searchQuery.trim().toLowerCase();

  // Filtered projections for each perspective
  const filteredSquads = useMemo(() => {
    return graph.squads.filter(sq => {
      if (squadFilter !== 'all' && sq.slug !== squadFilter) return false;
      if (
        divisionFilter !== 'all' &&
        (sq.membersByDivision[divisionFilter]?.length ?? 0) === 0
      ) {
        return false;
      }
      if (
        systemFilter !== 'all' &&
        !sq.systems.some(s => s.slug === systemFilter)
      ) {
        return false;
      }
      if (onlyGapsOrUnmatched) {
        const hasStaffingGap =
          sq.members.length === 0 || sq.missingDivisionCodes.length > 0;
        const hasUnownedOrNoProjects = sq.projects.length === 0;
        if (!hasStaffingGap && !hasUnownedOrNoProjects) return false;
      }
      if (qLower) {
        const hay = [
          sq.slug,
          sq.title,
          sq.streamTitle ?? '',
          sq.jiraProjectKey ?? '',
          sq.gitlabGroupPath ?? '',
          ...sq.members.map(
            m => `${m.displayName} ${m.userSlug} ${m.gitlabUsername ?? ''}`,
          ),
          ...sq.systems.map(s => `${s.slug} ${s.title}`),
          ...sq.projects.map(p => `${p.slug} ${p.title} ${p.projectPath ?? ''}`),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
  }, [
    graph.squads,
    squadFilter,
    divisionFilter,
    systemFilter,
    onlyGapsOrUnmatched,
    qLower,
  ]);

  const filteredDivisionGroups = useMemo(() => {
    return graph.divisionGroups
      .filter(dg => divisionFilter === 'all' || dg.slug === divisionFilter)
      .map(dg => {
        const matchingPeople = dg.people.filter(p => {
          if (
            squadFilter !== 'all' &&
            !p.allocations.some(a => a.squadSlug === squadFilter)
          ) {
            return false;
          }
          if (onlyGapsOrUnmatched) {
            if (
              p.allocations.length !== 0 &&
              p.allocations.length <= 1 &&
              p.functionalDivisionSlug
            ) {
              return false;
            }
          }
          if (qLower) {
            const hay = [
              dg.code,
              dg.title,
              p.userSlug,
              p.displayName,
              p.email ?? '',
              p.gitlabUsername ?? '',
              ...p.allocations.map(a => a.squadTitle),
              ...p.projectSlugs,
            ]
              .join(' ')
              .toLowerCase();
            if (!hay.includes(qLower)) return false;
          }
          return true;
        });
        return { ...dg, people: matchingPeople };
      })
      .filter(dg => dg.people.length > 0 || (!qLower && squadFilter === 'all'));
  }, [
    graph.divisionGroups,
    divisionFilter,
    squadFilter,
    onlyGapsOrUnmatched,
    qLower,
  ]);

  const filteredSystems = useMemo(() => {
    return graph.systems
      .filter(sys => {
        if (systemFilter !== 'all' && sys.slug !== systemFilter) return false;
        if (
          squadFilter !== 'all' &&
          sys.ownerSquadSlug !== squadFilter &&
          !sys.projects.some(p => p.ownerSquadSlug === squadFilter)
        ) {
          return false;
        }
        return true;
      })
      .map(sys => {
        const projects = sys.projects.filter(p => {
          if (
            squadFilter !== 'all' &&
            p.ownerSquadSlug !== squadFilter &&
            sys.ownerSquadSlug !== squadFilter
          ) {
            return false;
          }
          if (onlyGapsOrUnmatched && !p.isUnmatched) return false;
          if (qLower) {
            const hay = `${sys.slug} ${sys.title} ${p.slug} ${p.title} ${
              p.projectPath ?? ''
            } ${p.ownerSquadTitle}`.toLowerCase();
            if (!hay.includes(qLower)) return false;
          }
          return true;
        });
        return { ...sys, projects };
      })
      .filter(
        sys =>
          sys.projects.length > 0 ||
          (!onlyGapsOrUnmatched &&
            (!qLower ||
              `${sys.slug} ${sys.title}`.toLowerCase().includes(qLower))),
      );
  }, [graph.systems, systemFilter, squadFilter, onlyGapsOrUnmatched, qLower]);

  // Matrix columns: DB functional divisions + optional Unassigned column if any squad member has no division
  const showUnassignedDivisionCol = useMemo(
    () =>
      graph.divisions.length === 0 ||
      filteredSquads.some(
        sq => (sq.membersByDivision[UNASSIGNED_DIVISION_SLUG]?.length ?? 0) > 0,
      ),
    [graph.divisions.length, filteredSquads],
  );

  // --- Mutations ---
  const runMutation = async (label: string, fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setErrorLog(null);
    try {
      await fn();
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(formatUnknownErrorLog(err, { label }));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveFunctionalDivision = async () => {
    if (!governanceApi || !divDraft.title.trim()) return;
    const slug = (divDraft.slug || divDraft.code || divDraft.title)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-');
    await runMutation('Save Functional Division', async () => {
      await governanceApi.upsertFunctionalDivision(slug, {
        code: (divDraft.code || slug).trim().toUpperCase(),
        title: divDraft.title.trim(),
        description: divDraft.description.trim() || null,
        displayOrder: Number(divDraft.displayOrder) || 100,
      });
      setDivDraft({
        slug: '',
        code: '',
        title: '',
        description: '',
        displayOrder: (functionalDivisions.length + 1) * 10,
      });
      setNotice(`Saved functional division '${slug}'.`);
    });
  };

  const handleDeleteFunctionalDivision = async (slug: string) => {
    if (!governanceApi) return;
    await runMutation('Delete Functional Division', async () => {
      await governanceApi.deleteFunctionalDivision(slug);
      setNotice(`Removed functional division '${slug}'.`);
    });
  };

  const handleSaveOrgUnit = async () => {
    if (!governanceApi || !unitDraft.title.trim()) return;
    const slug = (unitDraft.slug || unitDraft.title)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-');
    await runMutation('Save Squad / Stream', async () => {
      await governanceApi.upsertOrgUnit(slug, {
        unitType: unitDraft.unitType,
        parentSlug: unitDraft.parentSlug || null,
        title: unitDraft.title.trim(),
        defaultDomainSlug: unitDraft.defaultDomainSlug || null,
        gitlabGroupPath: unitDraft.gitlabGroupPath.trim() || null,
        jiraProjectKey: unitDraft.jiraProjectKey.trim() || null,
      });
      setUnitDialogOpen(false);
      setNotice(`Saved ${unitDraft.unitType} '${unitDraft.title.trim()}'.`);
    });
  };

  const handleDeleteSquad = async (slug: string) => {
    if (!governanceApi) return;
    await runMutation('Delete Squad', async () => {
      await governanceApi.deleteOrgUnit(slug);
      setInspector(null);
      setNotice(`Deleted '${slug}'.`);
    });
  };

  const handleQuickAssignPersonDivision = async (
    person: ResolvedPersonNode,
    nextDivisionSlug: string,
  ) => {
    if (!governanceApi) return;
    await runMutation('Assign Functional Division', async () => {
      await governanceApi.upsertOrgUser(person.userSlug, {
        displayName: person.displayName,
        email: person.email ?? null,
        functionalDivisionSlug: nextDivisionSlug || null,
        gitlabUsername: person.gitlabUsername ?? null,
        enabled: person.enabled,
      });
      setNotice(
        `Updated ${person.displayName}'s primary division to ${
          nextDivisionSlug || 'Unassigned'
        }.`,
      );
    });
  };

  const handleSavePersonDrawer = async (person: ResolvedPersonNode) => {
    if (!governanceApi) return;
    await runMutation('Update Person Profile', async () => {
      await governanceApi.upsertOrgUser(person.userSlug, {
        displayName: person.displayName,
        email: person.email ?? null,
        functionalDivisionSlug: personDivisionDraft || null,
        gitlabUsername: personGitlabDraft.trim() || null,
        enabled: personEnabledDraft,
      });
      setNotice(`Saved profile for ${person.displayName}.`);
    });
  };

  const handleUpsertSquadMember = async (
    unitSlug: string,
    userSlug: string,
    memberRole: OrgMemberRole,
  ) => {
    if (!governanceApi || !unitSlug || !userSlug) return;
    await runMutation('Assign Squad Member', async () => {
      await governanceApi.upsertMembership({
        unitSlug,
        userSlug,
        memberRole,
      });
      setAddMemberUserSlug('');
      setPersonSquadToAdd('');
      setNotice(`Assigned ${userSlug} to ${unitSlug} (${memberRole}).`);
    });
  };

  const handleRemoveSquadMember = async (
    unitSlug: string,
    userSlug: string,
  ) => {
    if (!governanceApi) return;
    await runMutation('Remove Squad Member', async () => {
      await governanceApi.deleteMembership(unitSlug, userSlug);
      setNotice(`Removed ${userSlug} from ${unitSlug}.`);
    });
  };

  const handleSaveSystem = async () => {
    if (!governanceApi || !systemDraft.title.trim()) return;
    const slug = (systemDraft.slug || systemDraft.title)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-');
    await runMutation('Save System', async () => {
      await governanceApi.upsertSystem(slug, {
        title: systemDraft.title.trim(),
        domainSlug: systemDraft.domainSlug || null,
        ownerUnitSlug: systemDraft.ownerUnitSlug || null,
        description: systemDraft.description.trim() || null,
      });
      setSystemDialogOpen(false);
      setNotice(`Saved system '${systemDraft.title.trim()}'.`);
    });
  };

  const handleCreateRule = async () => {
    if (!governanceApi || !ruleDraft.pattern.trim()) return;
    await runMutation('Create Ownership Rule', async () => {
      await governanceApi.createOwnershipRule({
        matchType: ruleDraft.matchType,
        pattern: ruleDraft.pattern.trim(),
        ownerUnitSlug: ruleDraft.ownerUnitSlug || null,
        systemSlug: ruleDraft.systemSlug || null,
        contributorRefs: ruleDraft.contributorRefsText
          .split(',')
          .map(s => s.trim())
          .filter(Boolean),
        priority: Number(ruleDraft.priority) || 100,
      });
      setRuleDialogOpen(false);
      setNotice(`Created ownership rule for '${ruleDraft.pattern.trim()}'.`);
    });
  };

  const handleDeleteRule = async (id: number) => {
    if (!governanceApi) return;
    await runMutation('Delete Ownership Rule', async () => {
      await governanceApi.deleteOwnershipRule(id);
      setNotice(`Deleted ownership rule #${id}.`);
    });
  };

  const handleClaimProject = async () => {
    if (!governanceApi || !claimModalProject || !claimOwnerSquad) return;
    await runMutation('Assign Project Owner Squad', async () => {
      await governanceApi.claimWorkload(claimModalProject.slug, {
        owner: `group:default/${claimOwnerSquad}`,
        system: claimSystemSlug
          ? `system:default/${claimSystemSlug}`
          : undefined,
      });
      setClaimModalProject(null);
      setNotice(
        `Assigned '${claimModalProject.slug}' to squad '${claimOwnerSquad}'.`,
      );
    });
  };

  const openClaimModal = (project: ResolvedProjectNode) => {
    setClaimModalProject(project);
    setClaimOwnerSquad(
      project.ownerSquadSlug || graph.squads[0]?.slug || '',
    );
    setClaimSystemSlug(
      project.systemSlug && project.systemSlug !== UNASSIGNED_SYSTEM_SLUG
        ? project.systemSlug
        : '',
    );
  };

  const renderPersonChip = (m: ResolvedSquadMember, showDivBadge = false) => {
    const isLead =
      m.memberRole === 'squad_lead' || m.memberRole === 'tech_lead';
    return (
      <button
        key={m.userSlug}
        type="button"
        className={`idp-person-chip ${isLead ? 'idp-person-chip--lead' : ''}`}
        onClick={() => setInspector({ kind: 'person', userSlug: m.userSlug })}
        title={`${m.displayName} (${m.functionalDivisionCode} · ${m.memberRole})`}
      >
        {showDivBadge && (
          <Tag
            minimal
            intent={divisionIntent(m.functionalDivisionCode)}
            style={{ fontSize: 9.5, padding: '0 4px', minHeight: 15 }}
          >
            {m.functionalDivisionCode}
          </Tag>
        )}
        <span>{m.displayName}</span>
        {m.gitlabUsername && (
          <span
            className="idp-mono"
            style={{ color: 'var(--idp-fg-muted)', fontSize: 10.5 }}
          >
            @{m.gitlabUsername}
          </span>
        )}
        {m.memberRole !== 'member' && (
          <Tag
            minimal
            intent={roleBadgeIntent(m.memberRole)}
            style={{ fontSize: 9.5, padding: '0 4px', minHeight: 15 }}
          >
            {m.memberRole}
          </Tag>
        )}
        {m.totalSquadCount > 1 && (
          <Tag
            minimal
            intent="warning"
            style={{ fontSize: 9.5, padding: '0 4px', minHeight: 15 }}
          >
            {m.totalSquadCount}×
          </Tag>
        )}
      </button>
    );
  };

  const inspectedSquad: ResolvedSquadNode | undefined =
    inspector?.kind === 'squad'
      ? graph.squads.find(s => s.slug === inspector.slug)
      : undefined;
  const inspectedPerson: ResolvedPersonNode | undefined =
    inspector?.kind === 'person'
      ? graph.people.find(
          p => p.userSlug.toLowerCase() === inspector.userSlug.toLowerCase(),
        )
      : undefined;
  const inspectedProject: ResolvedProjectNode | undefined =
    inspector?.kind === 'project'
      ? graph.projects.find(p => p.slug === inspector.slug)
      : undefined;

  let gapsSwitchLabel = 'Gaps only';
  if (perspective === 'triage') {
    gapsSwitchLabel = 'Unmatched only';
  } else if (perspective === 'divisions') {
    gapsSwitchLabel = 'Bench / Multi-squad';
  }

  let inspectorTitle = 'Relational Inspector';
  let inspectorIcon: 'people' | 'person' | 'cube' = 'cube';
  if (inspectedSquad) {
    inspectorTitle = `Squad · ${inspectedSquad.title}`;
    inspectorIcon = 'people';
  } else if (inspectedPerson) {
    inspectorTitle = `Person · ${inspectedPerson.displayName}`;
    inspectorIcon = 'person';
  } else if (inspectedProject) {
    inspectorTitle = `Project · ${inspectedProject.title}`;
  }

  return (
    <div className="idp-page">
      {/* Top Toolbar */}
      <div className="idp-toolbar">
        <div className="idp-toolbar-left">
          <h1 className="idp-page-title">Org &amp; Squads</h1>
          <Tag minimal intent="primary">
            Squads: {graph.squads.length}
          </Tag>
          <Tag minimal>Divisions: {graph.divisions.length}</Tag>
          <Tag minimal>People: {graph.people.length}</Tag>
          <Tag minimal>Systems: {graph.systems.length}</Tag>
          <Tag
            minimal
            intent={graph.unmatchedProjects.length > 0 ? 'warning' : 'success'}
          >
            Projects: {graph.projects.length} ({graph.unmatchedProjects.length}{' '}
            unmatched)
          </Tag>
        </div>

        <div className="idp-toolbar-right">
          {canWriteOrg && governanceApi && (
            <>
              <Button
                size="small"
                variant="outlined"
                icon="layers"
                onClick={() => setDivisionsDialogOpen(true)}
              >
                Divisions (DB)
              </Button>
              <Button
                size="small"
                variant="outlined"
                icon="diagram-tree"
                onClick={() => {
                  setSystemDraft({
                    slug: '',
                    title: '',
                    domainSlug: graph.domains[0]?.slug ?? '',
                    ownerUnitSlug: graph.squads[0]?.slug ?? '',
                    description: '',
                  });
                  setSystemDialogOpen(true);
                }}
              >
                New System
              </Button>
              <Button
                size="small"
                intent="primary"
                icon="plus"
                onClick={() => {
                  setUnitDraft({
                    slug: '',
                    title: '',
                    unitType: 'squad',
                    parentSlug: '',
                    defaultDomainSlug: graph.domains[0]?.slug ?? '',
                    gitlabGroupPath: '',
                    jiraProjectKey: '',
                  });
                  setUnitDialogOpen(true);
                }}
              >
                New Squad
              </Button>
            </>
          )}
          {canWriteOwnership && governanceApi && (
            <Button
              size="small"
              variant="outlined"
              icon="endorsed"
              onClick={() => {
                setRuleDraft({
                  matchType: 'gitlab_path_glob',
                  pattern: '',
                  ownerUnitSlug: graph.squads[0]?.slug ?? '',
                  systemSlug: graph.systems[0]?.slug ?? '',
                  contributorRefsText: '',
                  priority: 100,
                });
                setRuleDialogOpen(true);
              }}
            >
              New Rule
            </Button>
          )}
          <Button
            size="small"
            variant="outlined"
            icon="refresh"
            disabled={loading || busy}
            onClick={loadAll}
          >
            Refresh
          </Button>
        </div>
      </div>

      {(loading || busy) && <ProgressBar intent="primary" />}

      {error && (
        <Callout
          intent="danger"
          icon="error"
          title={error}
          style={{ marginBottom: 10 }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {errorLog && (
              <Pre
                style={{
                  margin: 0,
                  maxHeight: 180,
                  overflow: 'auto',
                  fontSize: 11.5,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {errorLog}
              </Pre>
            )}
            <div>
              <Button
                size="small"
                variant="outlined"
                icon="refresh"
                onClick={() => loadAll()}
              >
                Retry
              </Button>
            </div>
          </div>
        </Callout>
      )}

      {notice && (
        <Callout
          intent="success"
          icon="tick-circle"
          style={{ marginBottom: 10 }}
        >
          {notice}
        </Callout>
      )}

      {/* Ultorg Perspective Switcher + Shared Relational Filter Bar */}
      <div className="idp-perspective-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.05em',
              color: 'var(--idp-fg-secondary)',
            }}
          >
            Perspective
          </span>
          <ButtonGroup>
            <Button
              size="small"
              icon="th"
              intent={perspective === 'matrix' ? 'primary' : 'none'}
              variant={perspective === 'matrix' ? 'solid' : 'outlined'}
              onClick={() => switchPerspective('matrix')}
            >
              Squad × Division Matrix
            </Button>
            <Button
              size="small"
              icon="diagram-tree"
              intent={perspective === 'delivery' ? 'primary' : 'none'}
              variant={perspective === 'delivery' ? 'solid' : 'outlined'}
              onClick={() => switchPerspective('delivery')}
            >
              Squad → Delivery &amp; Roster
            </Button>
            <Button
              size="small"
              icon="people"
              intent={perspective === 'divisions' ? 'primary' : 'none'}
              variant={perspective === 'divisions' ? 'solid' : 'outlined'}
              onClick={() => switchPerspective('divisions')}
            >
              Division → Person → Squads
            </Button>
            <Button
              size="small"
              icon="endorsed"
              intent={perspective === 'triage' ? 'primary' : 'none'}
              variant={perspective === 'triage' ? 'solid' : 'outlined'}
              onClick={() => switchPerspective('triage')}
            >
              System → Project Triage ({graph.unmatchedProjects.length})
            </Button>
          </ButtonGroup>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <InputGroup
            size="small"
            leftIcon="filter"
            placeholder="Filter squad, person, system, repo..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            rightElement={
              searchQuery ? (
                <Button
                  size="small"
                  variant="minimal"
                  icon="cross"
                  onClick={() => setSearchQuery('')}
                />
              ) : undefined
            }
            style={{ width: 220 }}
          />
          <HTMLSelect
            aria-label="Filter by Functional Division"
            value={divisionFilter}
            onChange={e => setDivisionFilter(e.target.value)}
          >
            <option value="all">All Divisions</option>
            {graph.divisions.map(d => (
              <option key={d.slug} value={d.slug}>
                {d.code} · {d.title}
              </option>
            ))}
            <option value={UNASSIGNED_DIVISION_SLUG}>Unassigned Division</option>
          </HTMLSelect>
          <HTMLSelect
            aria-label="Filter by Squad"
            value={squadFilter}
            onChange={e => setSquadFilter(e.target.value)}
          >
            <option value="all">All Vertical Squads</option>
            {graph.squads.map(sq => (
              <option key={sq.slug} value={sq.slug}>
                {sq.title}
              </option>
            ))}
          </HTMLSelect>
          <HTMLSelect
            aria-label="Filter by System"
            value={systemFilter}
            onChange={e => setSystemFilter(e.target.value)}
          >
            <option value="all">All Systems</option>
            {graph.systems.map(sys => (
              <option key={sys.slug} value={sys.slug}>
                {sys.title}
              </option>
            ))}
          </HTMLSelect>
          <Switch
            style={{ marginBottom: 0 }}
            checked={onlyGapsOrUnmatched}
            onChange={e => setOnlyGapsOrUnmatched(e.currentTarget.checked)}
            label={gapsSwitchLabel}
          />
          {(searchQuery ||
            divisionFilter !== 'all' ||
            squadFilter !== 'all' ||
            systemFilter !== 'all' ||
            onlyGapsOrUnmatched) && (
            <Button
              size="small"
              variant="minimal"
              icon="reset"
              onClick={() => {
                setSearchQuery('');
                setDivisionFilter('all');
                setSquadFilter('all');
                setSystemFilter('all');
                setOnlyGapsOrUnmatched(false);
              }}
            >
              Clear
            </Button>
          )}
        </div>
      </div>

      {/* PERSPECTIVE 1: 2D SQUAD × FUNCTIONAL DIVISION MATRIX */}
      {perspective === 'matrix' && (
        <div className="idp-ultorg-wrap">
          <table
            className="idp-ultorg-table"
            aria-label="Squad by Functional Division Matrix"
          >
            <thead>
              <tr>
                <th style={{ minWidth: 210 }}>Vertical Squad</th>
                {graph.divisions.map(div => (
                  <th key={div.slug} style={{ minWidth: 155 }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                      }}
                    >
                      <Tag minimal intent={divisionIntent(div.code)}>
                        {div.code}
                      </Tag>
                      <span>{div.title}</span>
                    </span>
                  </th>
                ))}
                {showUnassignedDivisionCol && (
                  <th style={{ minWidth: 155 }}>
                    {graph.divisions.length === 0
                      ? 'Squad Members'
                      : 'Division Unset'}
                  </th>
                )}
                <th style={{ minWidth: 240 }}>Owned Systems &amp; Projects</th>
              </tr>
            </thead>
            <tbody>
              {filteredSquads.map(sq => (
                <tr key={sq.slug} className="idp-ultorg-row--group-end">
                  <td className="idp-ultorg-cell--root">
                    <div className="idp-ultorg-sticky">
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                        }}
                      >
                        <button
                          type="button"
                          className="idp-entity-btn"
                          onClick={() =>
                            setInspector({ kind: 'squad', slug: sq.slug })
                          }
                        >
                          {sq.title}
                        </button>
                        <Tag minimal intent="primary">
                          {sq.members.length} ppl
                        </Tag>
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          gap: 4,
                          marginTop: 5,
                        }}
                      >
                        {sq.streamTitle && (
                          <Tag minimal>Stream: {sq.streamTitle}</Tag>
                        )}
                        {sq.jiraProjectKey && (
                          <Tag minimal intent="primary">
                            Jira: {sq.jiraProjectKey}
                          </Tag>
                        )}
                        {sq.gitlabGroupPath && (
                          <Tag minimal className="idp-mono">
                            {sq.gitlabGroupPath}
                          </Tag>
                        )}
                      </div>
                    </div>
                  </td>

                  {graph.divisions.map(div => {
                    const cellMembers = sq.membersByDivision[div.slug] ?? [];
                    const empty = cellMembers.length === 0;
                    return (
                      <td
                        key={div.slug}
                        className={`idp-matrix-cell idp-ultorg-cell--leaf ${
                          empty ? 'idp-matrix-cell--empty' : ''
                        }`}
                      >
                        {empty ? (
                          <span style={{ fontSize: 11.5 }}>—</span>
                        ) : (
                          <div>
                            {cellMembers.map(m => renderPersonChip(m, false))}
                          </div>
                        )}
                      </td>
                    );
                  })}

                  {showUnassignedDivisionCol && (
                    <td
                      className={`idp-matrix-cell idp-ultorg-cell--leaf ${
                        (sq.membersByDivision[UNASSIGNED_DIVISION_SLUG]
                          ?.length ?? 0) === 0
                          ? 'idp-matrix-cell--empty'
                          : ''
                      }`}
                    >
                      {(sq.membersByDivision[UNASSIGNED_DIVISION_SLUG] ?? [])
                        .length === 0 ? (
                        <span style={{ fontSize: 11.5 }}>—</span>
                      ) : (
                        <div>
                          {(
                            sq.membersByDivision[UNASSIGNED_DIVISION_SLUG] ?? []
                          ).map(m => renderPersonChip(m, false))}
                        </div>
                      )}
                    </td>
                  )}

                  <td className="idp-ultorg-cell--leaf">
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div
                        style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}
                      >
                        {sq.systems.map(sys => (
                          <Tag
                            key={sys.slug}
                            minimal
                            intent="primary"
                            interactive
                            onClick={() => {
                              setSquadFilter(sq.slug);
                              switchPerspective('delivery');
                            }}
                          >
                            System: {sys.title}
                          </Tag>
                        ))}
                        {sq.systems.length === 0 && (
                          <span
                            style={{
                              fontSize: 11.5,
                              color: 'var(--idp-fg-muted)',
                            }}
                          >
                            No systems mapped
                          </span>
                        )}
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          fontSize: 11.5,
                          color: 'var(--idp-fg-secondary)',
                        }}
                      >
                        <span>
                          <strong>{sq.projects.length}</strong> projects ·{' '}
                          <strong>{sq.apiCount}</strong> APIs
                        </span>
                        <Button
                          size="small"
                          variant="minimal"
                          endIcon="arrow-right"
                          onClick={() => {
                            setSquadFilter(sq.slug);
                            switchPerspective('delivery');
                          }}
                        >
                          Nested Delivery
                        </Button>
                      </div>
                    </div>
                  </td>
                </tr>
              ))}
              {filteredSquads.length === 0 && (
                <tr>
                  <td
                    colSpan={
                      2 +
                      graph.divisions.length +
                      (showUnassignedDivisionCol ? 1 : 0)
                    }
                    style={{
                      textAlign: 'center',
                      padding: 20,
                      color: 'var(--idp-fg-muted)',
                    }}
                  >
                    No vertical squads match the current relational filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* PERSPECTIVE 2: ULTORG PARALLEL NESTED TABLE (SQUAD → [ROSTER | SYSTEM → PROJECTS]) */}
      {perspective === 'delivery' && (
        <div className="idp-ultorg-wrap">
          <table
            className="idp-ultorg-table"
            aria-label="Squad Delivery and Cross-Functional Roster Nested Table"
          >
            <thead>
              <tr>
                <th style={{ width: '18%' }}>Vertical Squad</th>
                <th style={{ width: '26%' }}>
                  Cross-Functional Roster (by Division)
                </th>
                <th style={{ width: '18%' }}>System</th>
                <th style={{ width: '38%' }}>
                  Nested Projects (Components, APIs &amp; UAT Runtime)
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredSquads.map(sq => {
                const systemRows =
                  sq.systems.length > 0
                    ? sq.systems
                    : [
                        {
                          slug: '__none__',
                          title: 'No Owned Systems',
                          domainSlug: null,
                          domainTitle: '—',
                          ownerSquadSlug: sq.slug,
                          ownerSquadTitle: sq.title,
                          projects: sq.projects,
                          unmatchedCount: 0,
                          apiCount: sq.apiCount,
                        },
                      ];
                const rosterExpandKey = `roster:${sq.slug}`;
                const rosterExpanded = expandedKeys.has(rosterExpandKey);
                const visibleMembers = rosterExpanded
                  ? sq.members
                  : sq.members.slice(0, 8);

                return systemRows.map((sys, sysIdx) => {
                  const isFirst = sysIdx === 0;
                  const isLast = sysIdx === systemRows.length - 1;
                  const sqProjectsInSys =
                    sys.slug === '__none__'
                      ? sq.projects
                      : sys.projects.filter(
                          p =>
                            !p.ownerSquadSlug ||
                            p.ownerSquadSlug.toLowerCase() ===
                              sq.slug.toLowerCase(),
                        );
                  const projExpandKey = `deliv-proj:${sq.slug}:${sys.slug}`;
                  const projExpanded = expandedKeys.has(projExpandKey);
                  const visibleProjects = projExpanded
                    ? sqProjectsInSys
                    : sqProjectsInSys.slice(0, 6);

                  return (
                    <tr
                      key={`${sq.slug}:${sys.slug}`}
                      className={isLast ? 'idp-ultorg-row--group-end' : undefined}
                    >
                      {isFirst && (
                        <>
                          <td
                            rowSpan={systemRows.length}
                            className="idp-ultorg-cell--root"
                          >
                            <div className="idp-ultorg-sticky">
                              <button
                                type="button"
                                className="idp-entity-btn"
                                onClick={() =>
                                  setInspector({ kind: 'squad', slug: sq.slug })
                                }
                              >
                                {sq.title}
                              </button>
                              <div
                                style={{
                                  display: 'flex',
                                  flexWrap: 'wrap',
                                  gap: 4,
                                  marginTop: 6,
                                }}
                              >
                                {sq.streamTitle && (
                                  <Tag minimal>Stream: {sq.streamTitle}</Tag>
                                )}
                                {sq.defaultDomainSlug && (
                                  <Tag minimal>
                                    Domain: {sq.defaultDomainSlug}
                                  </Tag>
                                )}
                                <Tag minimal intent="primary">
                                  {sq.projects.length} projects
                                </Tag>
                                <Tag minimal>{sq.apiCount} APIs</Tag>
                              </div>
                            </div>
                          </td>
                          <td
                            rowSpan={systemRows.length}
                            className="idp-ultorg-cell--group"
                          >
                            <div className="idp-ultorg-sticky">
                              {visibleMembers.length === 0 ? (
                                <span
                                  style={{
                                    fontSize: 11.5,
                                    color: 'var(--idp-fg-muted)',
                                  }}
                                >
                                  No members assigned
                                </span>
                              ) : (
                                <div>
                                  {visibleMembers.map(m =>
                                    renderPersonChip(m, true),
                                  )}
                                </div>
                              )}
                              {sq.members.length > 8 && (
                                <Button
                                  size="small"
                                  variant="minimal"
                                  onClick={() =>
                                    toggleExpandKey(rosterExpandKey)
                                  }
                                >
                                  {rosterExpanded
                                    ? 'Show fewer'
                                    : `+${sq.members.length - 8} more members`}
                                </Button>
                              )}
                            </div>
                          </td>
                        </>
                      )}

                      <td className="idp-ultorg-cell--group">
                        {sys.slug === '__none__' ? (
                          <span
                            style={{
                              fontSize: 11.5,
                              color: 'var(--idp-fg-muted)',
                            }}
                          >
                            Direct / No System
                          </span>
                        ) : (
                          <div>
                            <RouterLink
                              className="idp-link"
                              to={`/catalog/default/system/${sys.slug}`}
                            >
                              {sys.title}
                            </RouterLink>
                            <div style={{ marginTop: 4 }}>
                              <Tag minimal>{sys.domainTitle}</Tag>
                            </div>
                          </div>
                        )}
                      </td>

                      <td className="idp-ultorg-cell--leaf">
                        {visibleProjects.length === 0 ? (
                          <span
                            style={{
                              fontSize: 11.5,
                              color: 'var(--idp-fg-muted)',
                            }}
                          >
                            0 projects mapped in this system
                          </span>
                        ) : (
                          <div className="idp-ultorg-sublist">
                            {visibleProjects.map(proj => (
                              <div
                                key={proj.slug}
                                className="idp-ultorg-subrow"
                              >
                                <div style={{ minWidth: 0 }}>
                                  <button
                                    type="button"
                                    className="idp-entity-btn"
                                    onClick={() =>
                                      setInspector({
                                        kind: 'project',
                                        slug: proj.slug,
                                      })
                                    }
                                  >
                                    {proj.title}
                                  </button>
                                  {proj.projectPath && (
                                    <div
                                      className="idp-mono"
                                      style={{
                                        color: 'var(--idp-fg-muted)',
                                        fontSize: 11,
                                      }}
                                    >
                                      {proj.projectPath}
                                    </div>
                                  )}
                                </div>
                                <div
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    flexShrink: 0,
                                  }}
                                >
                                  <Tag minimal>{proj.componentType}</Tag>
                                  <Tag minimal intent="primary">
                                    {proj.apiNames.length} APIs
                                  </Tag>
                                  {proj.workload?.argoCd?.syncStatus && (
                                    <Tag
                                      minimal
                                      intent={
                                        proj.workload.argoCd.syncStatus ===
                                        'Synced'
                                          ? 'success'
                                          : 'warning'
                                      }
                                    >
                                      Argo: {proj.workload.argoCd.syncStatus}
                                    </Tag>
                                  )}
                                </div>
                              </div>
                            ))}
                            {sqProjectsInSys.length > 6 && (
                              <div style={{ paddingTop: 4 }}>
                                <Button
                                  size="small"
                                  variant="minimal"
                                  onClick={() => toggleExpandKey(projExpandKey)}
                                >
                                  {projExpanded
                                    ? 'Collapse projects'
                                    : `+${
                                        sqProjectsInSys.length - 6
                                      } more projects`}
                                </Button>
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                });
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* PERSPECTIVE 3: FUNCTIONAL ALLOCATION (DIVISION → PERSON → SQUADS → PROJECTS) */}
      {perspective === 'divisions' && (
        <div className="idp-ultorg-wrap">
          <table
            className="idp-ultorg-table"
            aria-label="Functional Division to Person and Squad Allocation Table"
          >
            <thead>
              <tr>
                <th style={{ width: '20%' }}>
                  Functional Division (DB Primary Home)
                </th>
                <th style={{ width: '26%' }}>Person &amp; Identity</th>
                <th style={{ width: '28%' }}>
                  Vertical Squad Allocations &amp; Role
                </th>
                <th style={{ width: '26%' }}>Owned / Contributed Projects</th>
              </tr>
            </thead>
            <tbody>
              {filteredDivisionGroups.map(dg => {
                const divExpandKey = `div-people:${dg.slug}`;
                const isExpanded = expandedKeys.has(divExpandKey);
                const visiblePeople = isExpanded
                  ? dg.people
                  : dg.people.slice(0, 12);
                const rowCount = Math.max(visiblePeople.length, 1);
                const hasHiddenPeople = dg.people.length > 12;

                if (visiblePeople.length === 0) {
                  return (
                    <tr key={dg.slug} className="idp-ultorg-row--group-end">
                      <td className="idp-ultorg-cell--root">
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <Tag minimal intent={divisionIntent(dg.code)}>
                            {dg.code}
                          </Tag>
                          <strong>{dg.title}</strong>
                        </div>
                      </td>
                      <td
                        colSpan={3}
                        style={{
                          color: 'var(--idp-fg-muted)',
                          fontSize: 12,
                        }}
                      >
                        0 people currently assigned to this primary functional
                        division.
                      </td>
                    </tr>
                  );
                }

                return visiblePeople.map((person, idx) => {
                  const isFirst = idx === 0;
                  const isLast = idx === rowCount - 1;
                  return (
                    <tr
                      key={`${dg.slug}:${person.userSlug}`}
                      className={isLast ? 'idp-ultorg-row--group-end' : undefined}
                    >
                      {isFirst && (
                        <td
                          rowSpan={rowCount}
                          className="idp-ultorg-cell--root"
                        >
                          <div className="idp-ultorg-sticky">
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6,
                              }}
                            >
                              <Tag minimal intent={divisionIntent(dg.code)}>
                                {dg.code}
                              </Tag>
                              <strong>{dg.title}</strong>
                            </div>
                            {dg.description && (
                              <div
                                style={{
                                  fontSize: 11.5,
                                  color: 'var(--idp-fg-secondary)',
                                  marginTop: 4,
                                }}
                              >
                                {dg.description}
                              </div>
                            )}
                            <div
                              style={{
                                display: 'flex',
                                flexWrap: 'wrap',
                                gap: 4,
                                marginTop: 6,
                              }}
                            >
                              <Tag minimal intent="primary">
                                {dg.people.length} people
                              </Tag>
                              {dg.benchCount > 0 && (
                                <Tag minimal intent="warning">
                                  {dg.benchCount} unassigned to squad
                                </Tag>
                              )}
                              {dg.multiSquadCount > 0 && (
                                <Tag minimal>
                                  {dg.multiSquadCount} multi-squad
                                </Tag>
                              )}
                            </div>
                            {hasHiddenPeople && (
                              <div style={{ marginTop: 6 }}>
                                <Button
                                  size="small"
                                  variant="minimal"
                                  onClick={() => toggleExpandKey(divExpandKey)}
                                >
                                  {isExpanded
                                    ? 'Show top 12'
                                    : `Show all ${dg.people.length} people`}
                                </Button>
                              </div>
                            )}
                          </div>
                        </td>
                      )}

                      <td className="idp-ultorg-cell--leaf">
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 6,
                          }}
                        >
                          <div>
                            <button
                              type="button"
                              className="idp-entity-btn"
                              onClick={() =>
                                setInspector({
                                  kind: 'person',
                                  userSlug: person.userSlug,
                                })
                              }
                            >
                              {person.displayName}
                            </button>
                            <div
                              className="idp-mono"
                              style={{
                                fontSize: 11,
                                color: 'var(--idp-fg-muted)',
                              }}
                            >
                              {person.email || person.userSlug}
                              {person.gitlabUsername
                                ? ` · @${person.gitlabUsername}`
                                : ''}
                            </div>
                          </div>
                          {canWriteOrg && governanceApi && (
                            <HTMLSelect
                              aria-label={`Primary division for ${person.displayName}`}
                              value={person.functionalDivisionSlug ?? ''}
                              onChange={e =>
                                handleQuickAssignPersonDivision(
                                  person,
                                  e.target.value,
                                )
                              }
                            >
                              <option value="">Unset</option>
                              {graph.divisions.map(d => (
                                <option key={d.slug} value={d.slug}>
                                  {d.code}
                                </option>
                              ))}
                            </HTMLSelect>
                          )}
                        </div>
                      </td>

                      <td className="idp-ultorg-cell--leaf">
                        {person.allocations.length === 0 ? (
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                            }}
                          >
                            <Tag minimal intent="warning">
                              0 squads (Bench)
                            </Tag>
                            <Button
                              size="small"
                              variant="minimal"
                              icon="plus"
                              onClick={() =>
                                setInspector({
                                  kind: 'person',
                                  userSlug: person.userSlug,
                                })
                              }
                            >
                              Assign
                            </Button>
                          </div>
                        ) : (
                          <div className="idp-ultorg-sublist">
                            {person.allocations.map(alloc => (
                              <div
                                key={alloc.squadSlug}
                                className="idp-ultorg-subrow"
                              >
                                <button
                                  type="button"
                                  className="idp-entity-btn"
                                  style={{ fontWeight: 500 }}
                                  onClick={() =>
                                    setInspector({
                                      kind: 'squad',
                                      slug: alloc.squadSlug,
                                    })
                                  }
                                >
                                  {alloc.squadTitle}
                                </button>
                                <Tag
                                  minimal
                                  intent={roleBadgeIntent(alloc.memberRole)}
                                >
                                  {alloc.memberRole}
                                </Tag>
                              </div>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="idp-ultorg-cell--leaf">
                        {person.projectSlugs.length === 0 ? (
                          <span
                            style={{
                              fontSize: 11.5,
                              color: 'var(--idp-fg-muted)',
                            }}
                          >
                            —
                          </span>
                        ) : (
                          <div
                            style={{
                              display: 'flex',
                              flexWrap: 'wrap',
                              gap: 4,
                            }}
                          >
                            {person.projectSlugs.slice(0, 4).map(ps => (
                              <Tag
                                key={ps}
                                minimal
                                interactive
                                onClick={() =>
                                  setInspector({ kind: 'project', slug: ps })
                                }
                              >
                                {ps}
                              </Tag>
                            ))}
                            {person.projectSlugs.length > 4 && (
                              <Tag minimal intent="primary">
                                +{person.projectSlugs.length - 4} more
                              </Tag>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                });
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* PERSPECTIVE 4: SYSTEM → PROJECT → OWNER SQUAD TRIAGE & OWNERSHIP RULES */}
      {perspective === 'triage' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Section
            compact
            title={`Ownership Mapping Rules (${ownershipRules.length})`}
            rightElement={
              <div style={{ display: 'flex', gap: 6 }}>
                {canWriteOwnership && governanceApi && (
                  <Button
                    size="small"
                    intent="primary"
                    icon="plus"
                    onClick={() => setRuleDialogOpen(true)}
                  >
                    Add Rule
                  </Button>
                )}
                <Button
                  size="small"
                  variant="minimal"
                  icon={rulesPanelOpen ? 'chevron-up' : 'chevron-down'}
                  onClick={() => setRulesPanelOpen(o => !o)}
                >
                  {rulesPanelOpen ? 'Hide Rules' : 'Show Rules'}
                </Button>
              </div>
            }
          >
            <Collapse isOpen={rulesPanelOpen}>
              <SectionCard padded={false}>
                <div className="idp-table-wrap" style={{ border: 'none' }}>
                  <HTMLTable compact striped>
                    <thead>
                      <tr>
                        <th>Priority</th>
                        <th>Match Type</th>
                        <th>Pattern</th>
                        <th>Owner Squad</th>
                        <th>System</th>
                        <th>Contributors</th>
                        {canWriteOwnership && <th />}
                      </tr>
                    </thead>
                    <tbody>
                      {ownershipRules.map(rule => (
                        <tr key={rule.id}>
                          <td>
                            <Tag minimal>{rule.priority}</Tag>
                          </td>
                          <td>
                            <Tag minimal intent="primary">
                              {rule.matchType}
                            </Tag>
                          </td>
                          <td className="idp-mono">{rule.pattern}</td>
                          <td>{rule.ownerUnitSlug ?? '—'}</td>
                          <td>{rule.systemSlug ?? '—'}</td>
                          <td>
                            {rule.contributorRefs.length > 0
                              ? rule.contributorRefs.join(', ')
                              : '—'}
                          </td>
                          {canWriteOwnership && (
                            <td style={{ textAlign: 'right' }}>
                              <Button
                                size="small"
                                variant="minimal"
                                intent="danger"
                                icon="trash"
                                aria-label={`Delete rule ${rule.id}`}
                                onClick={() => handleDeleteRule(rule.id)}
                              />
                            </td>
                          )}
                        </tr>
                      ))}
                      {ownershipRules.length === 0 && (
                        <tr>
                          <td
                            colSpan={7}
                            style={{
                              textAlign: 'center',
                              color: 'var(--idp-fg-muted)',
                            }}
                          >
                            No ownership mapping rules configured yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </HTMLTable>
                </div>
              </SectionCard>
            </Collapse>
          </Section>

          <div className="idp-ultorg-wrap">
            <table
              className="idp-ultorg-table"
              aria-label="System to Project Ownership Triage Table"
            >
              <thead>
                <tr>
                  <th style={{ width: '22%' }}>Domain → System</th>
                  <th style={{ width: '34%' }}>Project (Component &amp; GitLab Path)</th>
                  <th style={{ width: '20%' }}>Provenance &amp; APIs</th>
                  <th style={{ width: '24%' }}>Owner Squad</th>
                </tr>
              </thead>
              <tbody>
                {filteredSystems.map(sys => {
                  const sysExpandKey = `triage-sys:${sys.slug}`;
                  const isExpanded = expandedKeys.has(sysExpandKey);
                  const visibleProjects = isExpanded
                    ? sys.projects
                    : sys.projects.slice(0, 8);
                  const rowCount = Math.max(visibleProjects.length, 1);

                  if (visibleProjects.length === 0) {
                    return (
                      <tr key={sys.slug} className="idp-ultorg-row--group-end">
                        <td className="idp-ultorg-cell--root">
                          <strong>{sys.title}</strong>
                          <div style={{ marginTop: 4 }}>
                            <Tag minimal>{sys.domainTitle}</Tag>
                          </div>
                        </td>
                        <td
                          colSpan={2}
                          style={{
                            color: 'var(--idp-fg-muted)',
                            fontSize: 12,
                          }}
                        >
                          0 projects currently mapped to this system.
                        </td>
                        <td className="idp-ultorg-cell--leaf">
                          {sys.ownerSquadSlug ? (
                            <Tag minimal intent="primary">
                              {sys.ownerSquadTitle}
                            </Tag>
                          ) : (
                            <Tag minimal intent="warning">
                              Unassigned
                            </Tag>
                          )}
                        </td>
                      </tr>
                    );
                  }

                  return visibleProjects.map((proj, idx) => {
                    const isFirst = idx === 0;
                    const isLast = idx === rowCount - 1;
                    return (
                      <tr
                        key={`${sys.slug}:${proj.slug}`}
                        className={
                          isLast ? 'idp-ultorg-row--group-end' : undefined
                        }
                      >
                        {isFirst && (
                          <td
                            rowSpan={rowCount}
                            className="idp-ultorg-cell--root"
                          >
                            <div className="idp-ultorg-sticky">
                              <div style={{ fontWeight: 600 }}>{sys.title}</div>
                              <div
                                style={{
                                  display: 'flex',
                                  flexWrap: 'wrap',
                                  gap: 4,
                                  marginTop: 5,
                                }}
                              >
                                <Tag minimal>{sys.domainTitle}</Tag>
                                <Tag minimal intent="primary">
                                  {sys.projects.length} projects
                                </Tag>
                                {sys.unmatchedCount > 0 && (
                                  <Tag minimal intent="warning">
                                    {sys.unmatchedCount} unmatched
                                  </Tag>
                                )}
                              </div>
                              {sys.projects.length > 8 && (
                                <div style={{ marginTop: 6 }}>
                                  <Button
                                    size="small"
                                    variant="minimal"
                                    onClick={() =>
                                      toggleExpandKey(sysExpandKey)
                                    }
                                  >
                                    {isExpanded
                                      ? 'Show top 8'
                                      : `+${sys.projects.length - 8} more`}
                                  </Button>
                                </div>
                              )}
                            </div>
                          </td>
                        )}

                        <td className="idp-ultorg-cell--leaf">
                          <button
                            type="button"
                            className="idp-entity-btn"
                            onClick={() =>
                              setInspector({
                                kind: 'project',
                                slug: proj.slug,
                              })
                            }
                          >
                            {proj.title}
                          </button>
                          {proj.projectPath && (
                            <div
                              className="idp-mono"
                              style={{
                                fontSize: 11,
                                color: 'var(--idp-fg-muted)',
                              }}
                            >
                              {proj.projectPath}
                            </div>
                          )}
                        </td>

                        <td className="idp-ultorg-cell--leaf">
                          <div
                            style={{
                              display: 'flex',
                              flexWrap: 'wrap',
                              gap: 4,
                            }}
                          >
                            <Tag
                              minimal
                              intent={proj.isUnmatched ? 'warning' : 'success'}
                            >
                              {proj.isUnmatched ? 'unmatched' : proj.provenance}
                            </Tag>
                            <Tag minimal>{proj.apiNames.length} APIs</Tag>
                          </div>
                        </td>

                        <td className="idp-ultorg-cell--leaf">
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 6,
                            }}
                          >
                            {proj.ownerSquadSlug && !proj.isUnmatched ? (
                              <button
                                type="button"
                                className="idp-entity-btn"
                                onClick={() =>
                                  setInspector({
                                    kind: 'squad',
                                    slug: proj.ownerSquadSlug!,
                                  })
                                }
                              >
                                <Tag minimal intent="primary">
                                  {proj.ownerSquadTitle}
                                </Tag>
                              </button>
                            ) : (
                              <Tag minimal intent="warning">
                                Unassigned
                              </Tag>
                            )}
                            {canWriteOwnership && governanceApi && (
                              <Button
                                size="small"
                                variant="outlined"
                                intent={proj.isUnmatched ? 'primary' : 'none'}
                                onClick={() => openClaimModal(proj)}
                              >
                                {proj.isUnmatched ? 'Claim' : 'Reassign'}
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  });
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* RIGHT-HAND RELATIONAL INSPECTOR DRAWER (SQUAD / PERSON / PROJECT) */}
      <Drawer
        isOpen={Boolean(inspector)}
        onClose={() => setInspector(null)}
        size="460px"
        title={inspectorTitle}
        icon={inspectorIcon}
      >
        <div className="idp-drawer-body">
          {inspectedSquad && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="idp-kv-grid">
                <div className="idp-kv-key">Slug</div>
                <div className="idp-kv-val idp-mono">{inspectedSquad.slug}</div>
                <div className="idp-kv-key">Value Stream</div>
                <div className="idp-kv-val">
                  {inspectedSquad.streamTitle || '—'}
                </div>
                <div className="idp-kv-key">Jira / GitLab</div>
                <div className="idp-kv-val idp-mono">
                  {inspectedSquad.jiraProjectKey || '—'} ·{' '}
                  {inspectedSquad.gitlabGroupPath || '—'}
                </div>
                <div className="idp-kv-key">Footprint</div>
                <div className="idp-kv-val">
                  {inspectedSquad.systems.length} systems ·{' '}
                  {inspectedSquad.projects.length} projects ·{' '}
                  {inspectedSquad.apiCount} APIs
                </div>
              </div>

              {inspectedSquadDora && (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 6,
                  }}
                >
                  <Card className="idp-kpi-card">
                    <div className="idp-kpi-label">Deploys / Wk</div>
                    <div className="idp-kpi-value" style={{ fontSize: 16 }}>
                      {inspectedSquadDora.deploymentFrequencyPerWeek}
                    </div>
                  </Card>
                  <Card className="idp-kpi-card">
                    <div className="idp-kpi-label">Lead Time</div>
                    <div className="idp-kpi-value" style={{ fontSize: 16 }}>
                      {inspectedSquadDora.leadTimeHours}h
                    </div>
                  </Card>
                  <Card className="idp-kpi-card">
                    <div className="idp-kpi-label">Change Failure</div>
                    <div className="idp-kpi-value" style={{ fontSize: 16 }}>
                      {inspectedSquadDora.changeFailureRatePct}%
                    </div>
                  </Card>
                  <Card className="idp-kpi-card">
                    <div className="idp-kpi-label">MTTR</div>
                    <div className="idp-kpi-value" style={{ fontSize: 16 }}>
                      {inspectedSquadDora.mttrMinutes}m
                    </div>
                  </Card>
                </div>
              )}

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <Button
                  size="small"
                  variant="outlined"
                  icon="filter"
                  onClick={() => {
                    setSquadFilter(inspectedSquad.slug);
                    setInspector(null);
                  }}
                >
                  Filter Grid to Squad
                </Button>
                <RouterLink
                  to={`/catalog/default/group/${inspectedSquad.slug}`}
                  style={{ textDecoration: 'none' }}
                >
                  <Button size="small" variant="outlined" endIcon="share">
                    Catalog Group
                  </Button>
                </RouterLink>
                {canWriteOrg && governanceApi && (
                  <Button
                    size="small"
                    variant="outlined"
                    intent="danger"
                    icon="trash"
                    onClick={() => handleDeleteSquad(inspectedSquad.slug)}
                  >
                    Delete
                  </Button>
                )}
              </div>

              <Divider />

              <div>
                <div style={{ fontWeight: 600, marginBottom: 6 }}>
                  Cross-Functional Members ({inspectedSquad.members.length})
                </div>
                {canWriteOrg && governanceApi && (
                  <div
                    style={{
                      display: 'flex',
                      gap: 6,
                      marginBottom: 8,
                    }}
                  >
                    <HTMLSelect
                      fill
                      value={addMemberUserSlug}
                      onChange={e => setAddMemberUserSlug(e.target.value)}
                    >
                      <option value="">Add person to squad...</option>
                      {graph.people.map(p => (
                        <option key={p.userSlug} value={p.userSlug}>
                          [{p.functionalDivisionCode}] {p.displayName}
                        </option>
                      ))}
                    </HTMLSelect>
                    <HTMLSelect
                      value={addMemberRole}
                      onChange={e =>
                        setAddMemberRole(e.target.value as OrgMemberRole)
                      }
                    >
                      <option value="member">member</option>
                      <option value="squad_lead">squad_lead</option>
                      <option value="tech_lead">tech_lead</option>
                      <option value="contributor">contributor</option>
                    </HTMLSelect>
                    <Button
                      size="small"
                      intent="primary"
                      icon="plus"
                      disabled={!addMemberUserSlug || busy}
                      onClick={() =>
                        handleUpsertSquadMember(
                          inspectedSquad.slug,
                          addMemberUserSlug,
                          addMemberRole,
                        )
                      }
                    />
                  </div>
                )}

                <div className="idp-ultorg-sublist">
                  {inspectedSquad.members.map(m => (
                    <div key={m.userSlug} className="idp-ultorg-subrow">
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <Tag
                          minimal
                          intent={divisionIntent(m.functionalDivisionCode)}
                        >
                          {m.functionalDivisionCode}
                        </Tag>
                        <button
                          type="button"
                          className="idp-entity-btn"
                          onClick={() =>
                            setInspector({
                              kind: 'person',
                              userSlug: m.userSlug,
                            })
                          }
                        >
                          {m.displayName}
                        </button>
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        <Tag minimal intent={roleBadgeIntent(m.memberRole)}>
                          {m.memberRole}
                        </Tag>
                        {canWriteOrg && governanceApi && (
                          <Button
                            size="small"
                            variant="minimal"
                            intent="danger"
                            icon="cross"
                            onClick={() =>
                              handleRemoveSquadMember(
                                inspectedSquad.slug,
                                m.userSlug,
                              )
                            }
                          />
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {inspectedPerson && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="idp-kv-grid">
                <div className="idp-kv-key">User Slug</div>
                <div className="idp-kv-val idp-mono">
                  {inspectedPerson.userSlug}
                </div>
                <div className="idp-kv-key">Email</div>
                <div className="idp-kv-val">{inspectedPerson.email || '—'}</div>
                <div className="idp-kv-key">Primary Division</div>
                <div className="idp-kv-val">
                  <Tag
                    minimal
                    intent={divisionIntent(
                      inspectedPerson.functionalDivisionCode,
                    )}
                  >
                    {inspectedPerson.functionalDivisionCode} ·{' '}
                    {inspectedPerson.functionalDivisionTitle}
                  </Tag>
                </div>
                <div className="idp-kv-key">Entra SSO</div>
                <div className="idp-kv-val">
                  {inspectedPerson.entraOid ? 'Linked' : 'Pending JIT'}
                </div>
              </div>

              {canWriteOrg && governanceApi && (
                <>
                  <Divider />
                  <FormGroup label="Primary Functional Division (Stored in DB)">
                    <HTMLSelect
                      fill
                      value={personDivisionDraft}
                      onChange={e => setPersonDivisionDraft(e.target.value)}
                    >
                      <option value="">— Unassigned Division —</option>
                      {graph.divisions.map(d => (
                        <option key={d.slug} value={d.slug}>
                          {d.code} · {d.title}
                        </option>
                      ))}
                    </HTMLSelect>
                  </FormGroup>
                  <FormGroup label="GitLab Username">
                    <InputGroup
                      value={personGitlabDraft}
                      onChange={e => setPersonGitlabDraft(e.target.value)}
                      placeholder="e.g. alice.nguyen"
                    />
                  </FormGroup>
                  <Switch
                    checked={personEnabledDraft}
                    onChange={e =>
                      setPersonEnabledDraft(e.currentTarget.checked)
                    }
                    label="Account Enabled"
                  />
                  <Button
                    size="small"
                    intent="primary"
                    icon="floppy-disk"
                    disabled={busy}
                    onClick={() => handleSavePersonDrawer(inspectedPerson)}
                  >
                    Save Person Profile
                  </Button>
                </>
              )}

              <Divider />

              <div>
                <div style={{ fontWeight: 600, marginBottom: 6 }}>
                  Vertical Squad Allocations ({inspectedPerson.allocations.length})
                </div>
                {canWriteOrg && governanceApi && (
                  <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                    <HTMLSelect
                      fill
                      value={personSquadToAdd}
                      onChange={e => setPersonSquadToAdd(e.target.value)}
                    >
                      <option value="">Assign to squad...</option>
                      {graph.squads.map(sq => (
                        <option key={sq.slug} value={sq.slug}>
                          {sq.title}
                        </option>
                      ))}
                    </HTMLSelect>
                    <HTMLSelect
                      value={personRoleToAdd}
                      onChange={e =>
                        setPersonRoleToAdd(e.target.value as OrgMemberRole)
                      }
                    >
                      <option value="member">member</option>
                      <option value="squad_lead">squad_lead</option>
                      <option value="tech_lead">tech_lead</option>
                      <option value="contributor">contributor</option>
                    </HTMLSelect>
                    <Button
                      size="small"
                      intent="primary"
                      icon="plus"
                      disabled={!personSquadToAdd || busy}
                      onClick={() =>
                        handleUpsertSquadMember(
                          personSquadToAdd,
                          inspectedPerson.userSlug,
                          personRoleToAdd,
                        )
                      }
                    />
                  </div>
                )}

                <div className="idp-ultorg-sublist">
                  {inspectedPerson.allocations.map(a => (
                    <div key={a.squadSlug} className="idp-ultorg-subrow">
                      <button
                        type="button"
                        className="idp-entity-btn"
                        onClick={() =>
                          setInspector({ kind: 'squad', slug: a.squadSlug })
                        }
                      >
                        {a.squadTitle}
                      </button>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <Tag minimal intent={roleBadgeIntent(a.memberRole)}>
                          {a.memberRole}
                        </Tag>
                        {canWriteOrg && governanceApi && (
                          <Button
                            size="small"
                            variant="minimal"
                            intent="danger"
                            icon="cross"
                            onClick={() =>
                              handleRemoveSquadMember(
                                a.squadSlug,
                                inspectedPerson.userSlug,
                              )
                            }
                          />
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {inspectedProject && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="idp-kv-grid">
                <div className="idp-kv-key">Component</div>
                <div className="idp-kv-val idp-mono">
                  {inspectedProject.slug}
                </div>
                <div className="idp-kv-key">System</div>
                <div className="idp-kv-val">{inspectedProject.systemTitle}</div>
                <div className="idp-kv-key">Owner Squad</div>
                <div className="idp-kv-val">
                  {inspectedProject.ownerSquadSlug ? (
                    <button
                      type="button"
                      className="idp-entity-btn"
                      onClick={() =>
                        setInspector({
                          kind: 'squad',
                          slug: inspectedProject.ownerSquadSlug!,
                        })
                      }
                    >
                      {inspectedProject.ownerSquadTitle}
                    </button>
                  ) : (
                    <Tag minimal intent="warning">
                      Unassigned
                    </Tag>
                  )}
                </div>
                <div className="idp-kv-key">GitLab Path</div>
                <div className="idp-kv-val idp-mono">
                  {inspectedProject.projectPath || '—'}
                </div>
                <div className="idp-kv-key">Provenance</div>
                <div className="idp-kv-val">
                  <Tag minimal>{inspectedProject.provenance}</Tag>
                </div>
                <div className="idp-kv-key">Provided APIs</div>
                <div className="idp-kv-val">
                  {inspectedProject.apiNames.length > 0
                    ? inspectedProject.apiNames.join(', ')
                    : '0'}
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8 }}>
                <RouterLink
                  to={`/catalog/default/component/${inspectedProject.slug}`}
                  style={{ textDecoration: 'none' }}
                >
                  <Button size="small" intent="primary" endIcon="share">
                    Open Catalog Entity
                  </Button>
                </RouterLink>
                {canWriteOwnership && governanceApi && (
                  <Button
                    size="small"
                    variant="outlined"
                    icon="endorsed"
                    onClick={() => openClaimModal(inspectedProject)}
                  >
                    {inspectedProject.isUnmatched
                      ? 'Claim Squad Ownership'
                      : 'Reassign Squad'}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </Drawer>

      {/* DIALOG 1: DB FUNCTIONAL DIVISIONS MANAGER */}
      <Dialog
        isOpen={divisionsDialogOpen}
        onClose={() => setDivisionsDialogOpen(false)}
        title="Manage Functional Divisions (Stored in DB)"
        style={{ width: 620 }}
      >
        <DialogBody>
          <p
            style={{
              marginTop: 0,
              fontSize: 12,
              color: 'var(--idp-fg-secondary)',
            }}
          >
            Each person belongs to one primary functional division (horizontal
            craft home), while collaborating across vertical squads.
          </p>
          <div className="idp-table-wrap" style={{ marginBottom: 12 }}>
            <HTMLTable compact striped>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Code</th>
                  <th>Title</th>
                  <th>Slug</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {graph.divisions.map(d => (
                  <tr key={d.slug}>
                    <td>{d.displayOrder}</td>
                    <td>
                      <Tag minimal intent={divisionIntent(d.code)}>
                        {d.code}
                      </Tag>
                    </td>
                    <td>{d.title}</td>
                    <td className="idp-mono">{d.slug}</td>
                    <td style={{ textAlign: 'right' }}>
                      <Button
                        size="small"
                        variant="minimal"
                        icon="edit"
                        onClick={() =>
                          setDivDraft({
                            slug: d.slug,
                            code: d.code,
                            title: d.title,
                            description: d.description ?? '',
                            displayOrder: d.displayOrder,
                          })
                        }
                      />
                      <Button
                        size="small"
                        variant="minimal"
                        intent="danger"
                        icon="trash"
                        aria-label={`Delete division ${d.code}`}
                        onClick={() => handleDeleteFunctionalDivision(d.slug)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </HTMLTable>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '90px 1fr 80px',
              gap: 8,
            }}
          >
            <FormGroup label="Code">
              <InputGroup
                placeholder="e.g. SEC"
                value={divDraft.code}
                onChange={e =>
                  setDivDraft(d => ({ ...d, code: e.target.value }))
                }
              />
            </FormGroup>
            <FormGroup label="Division Title">
              <InputGroup
                placeholder="e.g. Cyber Security & AppSec"
                value={divDraft.title}
                onChange={e =>
                  setDivDraft(d => ({ ...d, title: e.target.value }))
                }
              />
            </FormGroup>
            <FormGroup label="Order">
              <InputGroup
                type="number"
                value={String(divDraft.displayOrder)}
                onChange={e =>
                  setDivDraft(d => ({
                    ...d,
                    displayOrder: Number(e.target.value) || 100,
                  }))
                }
              />
            </FormGroup>
          </div>
          <FormGroup label="Description (optional)">
            <InputGroup
              value={divDraft.description}
              onChange={e =>
                setDivDraft(d => ({ ...d, description: e.target.value }))
              }
            />
          </FormGroup>
        </DialogBody>
        <DialogFooter
          actions={
            <Fragment>
              <Button
                variant="outlined"
                onClick={() => setDivisionsDialogOpen(false)}
              >
                Close
              </Button>
              <Button
                intent="primary"
                disabled={!divDraft.title.trim() || busy}
                onClick={handleSaveFunctionalDivision}
              >
                Save Division to DB
              </Button>
            </Fragment>
          }
        />
      </Dialog>

      {/* DIALOG 2: CREATE / EDIT VERTICAL SQUAD OR VALUE STREAM */}
      <Dialog
        isOpen={unitDialogOpen}
        onClose={() => setUnitDialogOpen(false)}
        title="New Vertical Squad / Value Stream"
      >
        <DialogBody>
          <FormGroup label="Unit Type">
            <HTMLSelect
              fill
              value={unitDraft.unitType}
              onChange={e =>
                setUnitDraft(d => ({
                  ...d,
                  unitType: e.target.value as OrgUnitType,
                }))
              }
            >
              <option value="squad">Vertical Squad (Cross-Functional)</option>
              <option value="stream">Value Stream / Tribe Grouping</option>
            </HTMLSelect>
          </FormGroup>
          <FormGroup label="Title">
            <InputGroup
              placeholder="e.g. Payments & Transfers"
              value={unitDraft.title}
              onChange={e =>
                setUnitDraft(d => ({ ...d, title: e.target.value }))
              }
            />
          </FormGroup>
          <FormGroup label="Parent Value Stream (optional)">
            <HTMLSelect
              fill
              value={unitDraft.parentSlug}
              onChange={e =>
                setUnitDraft(d => ({ ...d, parentSlug: e.target.value }))
              }
            >
              <option value="">— None —</option>
              {graph.streams.map(st => (
                <option key={st.slug} value={st.slug}>
                  {st.title}
                </option>
              ))}
            </HTMLSelect>
          </FormGroup>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <FormGroup label="GitLab Group Path">
              <InputGroup
                placeholder="banking/payments"
                value={unitDraft.gitlabGroupPath}
                onChange={e =>
                  setUnitDraft(d => ({
                    ...d,
                    gitlabGroupPath: e.target.value,
                  }))
                }
              />
            </FormGroup>
            <FormGroup label="Jira Project Key">
              <InputGroup
                placeholder="PAY"
                value={unitDraft.jiraProjectKey}
                onChange={e =>
                  setUnitDraft(d => ({
                    ...d,
                    jiraProjectKey: e.target.value,
                  }))
                }
              />
            </FormGroup>
          </div>
        </DialogBody>
        <DialogFooter
          actions={
            <Fragment>
              <Button
                variant="outlined"
                onClick={() => setUnitDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                intent="primary"
                disabled={!unitDraft.title.trim() || busy}
                onClick={handleSaveOrgUnit}
              >
                Save
              </Button>
            </Fragment>
          }
        />
      </Dialog>

      {/* DIALOG 3: NEW SYSTEM */}
      <Dialog
        isOpen={systemDialogOpen}
        onClose={() => setSystemDialogOpen(false)}
        title="Register / Update Architecture System"
      >
        <DialogBody>
          <FormGroup label="System Title">
            <InputGroup
              placeholder="e.g. Multi-Channel System (MCS)"
              value={systemDraft.title}
              onChange={e =>
                setSystemDraft(d => ({ ...d, title: e.target.value }))
              }
            />
          </FormGroup>
          <FormGroup label="Owner Vertical Squad">
            <HTMLSelect
              fill
              value={systemDraft.ownerUnitSlug}
              onChange={e =>
                setSystemDraft(d => ({ ...d, ownerUnitSlug: e.target.value }))
              }
            >
              <option value="">— Unassigned —</option>
              {graph.squads.map(sq => (
                <option key={sq.slug} value={sq.slug}>
                  {sq.title}
                </option>
              ))}
            </HTMLSelect>
          </FormGroup>
          <FormGroup label="Domain">
            <HTMLSelect
              fill
              value={systemDraft.domainSlug}
              onChange={e =>
                setSystemDraft(d => ({ ...d, domainSlug: e.target.value }))
              }
            >
              <option value="">— None —</option>
              {graph.domains.map(dom => (
                <option key={dom.slug} value={dom.slug}>
                  {dom.title}
                </option>
              ))}
            </HTMLSelect>
          </FormGroup>
        </DialogBody>
        <DialogFooter
          actions={
            <Fragment>
              <Button
                variant="outlined"
                onClick={() => setSystemDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                intent="primary"
                disabled={!systemDraft.title.trim() || busy}
                onClick={handleSaveSystem}
              >
                Save System
              </Button>
            </Fragment>
          }
        />
      </Dialog>

      {/* DIALOG 4: NEW OWNERSHIP MAPPING RULE */}
      <Dialog
        isOpen={ruleDialogOpen}
        onClose={() => setRuleDialogOpen(false)}
        title="New Ownership Mapping Rule"
      >
        <DialogBody>
          <FormGroup label="Match Type">
            <HTMLSelect
              fill
              value={ruleDraft.matchType}
              onChange={e =>
                setRuleDraft(d => ({
                  ...d,
                  matchType: e.target.value as OwnershipMatchType,
                }))
              }
            >
              <option value="gitlab_path_glob">gitlab_path_glob</option>
              <option value="exact_component">exact_component</option>
              <option value="k8s_namespace">k8s_namespace</option>
            </HTMLSelect>
          </FormGroup>
          <FormGroup label="Pattern">
            <InputGroup
              placeholder="e.g. banking/payments/**"
              value={ruleDraft.pattern}
              onChange={e =>
                setRuleDraft(d => ({ ...d, pattern: e.target.value }))
              }
            />
          </FormGroup>
          <FormGroup label="Owner Vertical Squad">
            <HTMLSelect
              fill
              value={ruleDraft.ownerUnitSlug}
              onChange={e =>
                setRuleDraft(d => ({ ...d, ownerUnitSlug: e.target.value }))
              }
            >
              <option value="">— Select Squad —</option>
              {graph.squads.map(sq => (
                <option key={sq.slug} value={sq.slug}>
                  {sq.title}
                </option>
              ))}
            </HTMLSelect>
          </FormGroup>
          <FormGroup label="Target System (optional)">
            <HTMLSelect
              fill
              value={ruleDraft.systemSlug}
              onChange={e =>
                setRuleDraft(d => ({ ...d, systemSlug: e.target.value }))
              }
            >
              <option value="">— Optional —</option>
              {graph.systems
                .filter(s => s.slug !== UNASSIGNED_SYSTEM_SLUG)
                .map(s => (
                  <option key={s.slug} value={s.slug}>
                    {s.title}
                  </option>
                ))}
            </HTMLSelect>
          </FormGroup>
        </DialogBody>
        <DialogFooter
          actions={
            <Fragment>
              <Button
                variant="outlined"
                onClick={() => setRuleDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                intent="primary"
                disabled={!ruleDraft.pattern.trim() || busy}
                onClick={handleCreateRule}
              >
                Create Rule
              </Button>
            </Fragment>
          }
        />
      </Dialog>

      {/* DIALOG 5: CLAIM / REASSIGN PROJECT OWNER SQUAD */}
      <Dialog
        isOpen={Boolean(claimModalProject)}
        onClose={() => setClaimModalProject(null)}
        title={`Assign Squad Ownership · ${claimModalProject?.title ?? ''}`}
      >
        <DialogBody>
          <FormGroup label="Owner Vertical Squad">
            <HTMLSelect
              fill
              value={claimOwnerSquad}
              onChange={e => setClaimOwnerSquad(e.target.value)}
            >
              <option value="">— Select Squad —</option>
              {graph.squads.map(sq => (
                <option key={sq.slug} value={sq.slug}>
                  {sq.title}
                </option>
              ))}
            </HTMLSelect>
          </FormGroup>
          <FormGroup label="Architecture System (optional)">
            <HTMLSelect
              fill
              value={claimSystemSlug}
              onChange={e => setClaimSystemSlug(e.target.value)}
            >
              <option value="">— Keep / Unset —</option>
              {graph.systems
                .filter(s => s.slug !== UNASSIGNED_SYSTEM_SLUG)
                .map(s => (
                  <option key={s.slug} value={s.slug}>
                    {s.title}
                  </option>
                ))}
            </HTMLSelect>
          </FormGroup>
        </DialogBody>
        <DialogFooter
          actions={
            <Fragment>
              <Button
                variant="outlined"
                onClick={() => setClaimModalProject(null)}
              >
                Cancel
              </Button>
              <Button
                intent="primary"
                disabled={!claimOwnerSquad || busy}
                onClick={handleClaimProject}
              >
                Save Ownership
              </Button>
            </Fragment>
          }
        />
      </Dialog>
    </div>
  );
};
