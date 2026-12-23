import { useCallback, useEffect, useMemo, useState } from 'react';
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
  Icon,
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
  normalizePerspective,
  OrgPerspectiveId,
  ResolvedPersonNode,
  ResolvedProjectNode,
  ResolvedSquadMember,
  ResolvedSquadNode,
  ResolvedSystemNode,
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

const SUBTABLE_CAP = 8;
const SYSTEM_PROJECTS_CAP = 12;

type InspectorTarget =
  | { kind: 'squad'; slug: string }
  | { kind: 'person'; userSlug: string }
  | { kind: 'project'; slug: string }
  | null;

function divisionTagIntent(color?: string | null): Intent {
  const norm = (color ?? '').trim().toLowerCase();
  if (norm === 'primary' || norm === 'blue' || norm === 'purple') {
    return 'primary';
  }
  if (norm === 'warning' || norm === 'gold' || norm === 'amber' || norm === 'orange') {
    return 'warning';
  }
  if (norm === 'success' || norm === 'green') {
    return 'success';
  }
  if (norm === 'danger' || norm === 'red') {
    return 'danger';
  }
  return 'none';
}

function projectStatusBadge(project: ResolvedProjectNode): {
  label: string;
  intent: Intent;
} {
  if (project.workload?.argoCd) {
    if (
      project.workload.argoCd.syncStatus === 'OutOfSync' ||
      project.workload.argoCd.healthStatus === 'Degraded'
    ) {
      return {
        label: `${project.workload.argoCd.syncStatus}`,
        intent: 'danger',
      };
    }
    return {
      label: `${project.workload.argoCd.syncStatus}`,
      intent: 'success',
    };
  }
  if (project.isUnmatched) {
    return { label: 'unmatched', intent: 'warning' };
  }
  if (project.provenance === 'claimed' || project.provenance === 'governed') {
    return { label: project.provenance, intent: 'success' };
  }
  return { label: project.provenance || 'observed', intent: 'none' };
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
  const [perspective, setPerspective] = useState<OrgPerspectiveId>(() =>
    normalizePerspective(searchParams.get('perspective')),
  );

  useEffect(() => {
    const raw = searchParams.get('perspective');
    if (raw) {
      const normalized = normalizePerspective(raw);
      if (normalized !== perspective) {
        setPerspective(normalized);
      }
    }
  }, [searchParams, perspective]);

  const switchPerspective = (next: OrgPerspectiveId) => {
    setPerspective(next);
    const params = new URLSearchParams(searchParams);
    if (next === 'squads') {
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
  const [onlyGapsOrUnmatched, setOnlyGapsOrUnmatched] = useState(false);
  const [rulesPanelOpen, setRulesPanelOpen] = useState(false);

  // Band expand/collapse state
  const [expandedSquads, setExpandedSquads] = useState<Set<string>>(new Set());
  const [collapsedStreams, setCollapsedStreams] = useState<Set<string>>(
    new Set(),
  );
  const [expandedSystems, setExpandedSystems] = useState<Set<string>>(
    new Set(),
  );
  const [collapsedDivisions, setCollapsedDivisions] = useState<Set<string>>(
    new Set(),
  );
  const [expandedSublists, setExpandedSublists] = useState<Set<string>>(
    new Set(),
  );

  // Quick inline add-member draft per expanded squad
  const [quickAddMemberBySquad, setQuickAddMemberBySquad] = useState<
    Record<string, { userSlug: string; role: OrgMemberRole }>
  >({});

  // Inspector Drawer state
  const [inspector, setInspector] = useState<InspectorTarget>(null);
  const [inspectedSquadDora, setInspectedSquadDora] =
    useState<DoraMetricsSnapshot | null>(null);

  // Dialogs & form drafts
  const [divisionsDialogOpen, setDivisionsDialogOpen] = useState(false);
  const [divDraft, setDivDraft] = useState({
    slug: '',
    code: '',
    title: '',
    description: '',
    color: 'none',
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

  // Lookup helpers
  const personBySlug = useMemo(
    () => new Map(graph.people.map(p => [p.userSlug.toLowerCase(), p])),
    [graph.people],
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
      const p = personBySlug.get(inspector.userSlug.toLowerCase());
      if (p) {
        setPersonDivisionDraft(p.functionalDivisionSlug ?? '');
        setPersonGitlabDraft(p.gitlabUsername ?? '');
        setPersonEnabledDraft(p.enabled);
      }
    }
  }, [inspector, opsApi, personBySlug]);

  // Toggle helpers
  const toggleSetItem = (
    setter: React.Dispatch<React.SetStateAction<Set<string>>>,
    key: string,
  ) => {
    setter(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const qLower = searchQuery.trim().toLowerCase();

  // Filtered projections across all 4 perspectives
  const filteredSquads = useMemo(() => {
    return graph.squads.filter(sq => {
      if (squadFilter !== 'all' && sq.slug !== squadFilter) return false;
      if (
        divisionFilter !== 'all' &&
        (sq.membersByDivision[divisionFilter]?.length ?? 0) === 0
      ) {
        return false;
      }
      if (onlyGapsOrUnmatched) {
        const hasGaps =
          sq.members.length === 0 ||
          sq.missingDivisionCodes.length > 0 ||
          sq.driftCount > 0;
        if (!hasGaps) return false;
      }
      if (qLower) {
        const hay = [
          sq.slug,
          sq.title,
          sq.streamTitle ?? '',
          sq.description ?? '',
          sq.jiraProjectKey ?? '',
          sq.gitlabGroupPath ?? '',
          ...sq.members.map(
            m =>
              `${m.displayName} ${m.userSlug} ${m.functionalDivisionCode} ${
                m.gitlabUsername ?? ''
              }`,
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
  }, [graph.squads, squadFilter, divisionFilter, onlyGapsOrUnmatched, qLower]);

  const filteredStreamGroups = useMemo(() => {
    const allowedSquadSlugs = new Set(filteredSquads.map(s => s.slug));
    return graph.streamGroups
      .map(sg => {
        const childSquads = sg.squads.filter(s =>
          allowedSquadSlugs.has(s.slug),
        );
        return { ...sg, squads: childSquads };
      })
      .filter(sg => sg.squads.length > 0);
  }, [graph.streamGroups, filteredSquads]);

  const filteredSystems = useMemo(() => {
    return graph.systems
      .filter(sys => {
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
            const hay = `${sys.slug} ${sys.title} ${sys.domainTitle} ${p.slug} ${
              p.title
            } ${p.projectPath ?? ''} ${p.ownerSquadTitle}`.toLowerCase();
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
              `${sys.slug} ${sys.title} ${sys.domainTitle}`
                .toLowerCase()
                .includes(qLower))),
      );
  }, [graph.systems, squadFilter, onlyGapsOrUnmatched, qLower]);

  const filteredDivisionGroups = useMemo(() => {
    return graph.divisionGroups
      .filter(dg => divisionFilter === 'all' || dg.slug === divisionFilter)
      .map(dg => {
        const people = dg.people.filter(p => {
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
        return { ...dg, people };
      })
      .filter(dg => dg.people.length > 0 || (!qLower && squadFilter === 'all'));
  }, [
    graph.divisionGroups,
    divisionFilter,
    squadFilter,
    onlyGapsOrUnmatched,
    qLower,
  ]);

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
        color: divDraft.color && divDraft.color !== 'none' ? divDraft.color : null,
        displayOrder: Number(divDraft.displayOrder) || 100,
      });
      setDivDraft({
        slug: '',
        code: '',
        title: '',
        description: '',
        color: 'none',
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

  // Inline FK: Change Squad Lead
  const handleChangeSquadLead = async (
    squad: ResolvedSquadNode,
    nextLeadUserSlug: string,
  ) => {
    if (!governanceApi) return;
    await runMutation('Update Squad Lead', async () => {
      const currentLeads = squad.members.filter(
        m => m.memberRole === 'squad_lead',
      );
      for (const prevLead of currentLeads) {
        if (prevLead.userSlug !== nextLeadUserSlug) {
          await governanceApi.upsertMembership({
            unitSlug: squad.slug,
            userSlug: prevLead.userSlug,
            memberRole: 'member',
          });
        }
      }
      if (nextLeadUserSlug) {
        await governanceApi.upsertMembership({
          unitSlug: squad.slug,
          userSlug: nextLeadUserSlug,
          memberRole: 'squad_lead',
        });
        setNotice(`Assigned '${nextLeadUserSlug}' as lead of ${squad.title}.`);
      } else {
        setNotice(`Cleared squad lead for ${squad.title}.`);
      }
    });
  };

  // Inline FK: Change Person's Primary Functional Division
  const handleInlinePersonDivision = async (
    userSlug: string,
    nextDivisionSlug: string,
  ) => {
    if (!governanceApi) return;
    const person = personBySlug.get(userSlug.toLowerCase());
    await runMutation('Assign Functional Division', async () => {
      await governanceApi.upsertOrgUser(userSlug, {
        displayName: person?.displayName ?? userSlug,
        email: person?.email ?? null,
        functionalDivisionSlug: nextDivisionSlug || null,
        gitlabUsername: person?.gitlabUsername ?? null,
        enabled: person?.enabled ?? true,
      });
      setNotice(
        `Updated ${person?.displayName ?? userSlug}'s primary division to ${
          nextDivisionSlug || 'Unassigned'
        }.`,
      );
    });
  };

  // Inline FK: Move member from current squad to target squad (or remove)
  const handleInlineMemberSquadChange = async (
    currentSquadSlug: string,
    member: ResolvedSquadMember,
    nextSquadValue: string,
  ) => {
    if (!governanceApi || nextSquadValue === currentSquadSlug) return;
    await runMutation('Reassign Member Squad', async () => {
      if (nextSquadValue === '__remove__') {
        await governanceApi.deleteMembership(currentSquadSlug, member.userSlug);
        setNotice(`Removed ${member.displayName} from ${currentSquadSlug}.`);
        return;
      }
      await governanceApi.upsertMembership({
        unitSlug: nextSquadValue,
        userSlug: member.userSlug,
        memberRole: member.memberRole,
      });
      await governanceApi.deleteMembership(currentSquadSlug, member.userSlug);
      setNotice(
        `Moved ${member.displayName} from ${currentSquadSlug} to ${nextSquadValue}.`,
      );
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
      setQuickAddMemberBySquad(prev => {
        const next = { ...prev };
        delete next[unitSlug];
        return next;
      });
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

  // Inline FK: Reassign System's Owner Squad
  const handleInlineSystemOwner = async (
    system: ResolvedSystemNode,
    nextSquadSlug: string,
  ) => {
    if (!governanceApi || system.slug === UNASSIGNED_SYSTEM_SLUG) return;
    await runMutation('Reassign System Owner', async () => {
      await governanceApi.upsertSystem(system.slug, {
        title: system.title,
        description: system.description ?? null,
        domainSlug: system.domainSlug ?? null,
        ownerUnitSlug: nextSquadSlug || null,
      });
      setNotice(
        `Assigned system '${system.title}' to ${nextSquadSlug || 'Unassigned'}.`,
      );
    });
  };

  // Inline FK: Reassign Project/Component Owner Squad or System
  const handleInlineProjectReassign = async (
    project: ResolvedProjectNode,
    nextSquadSlug: string,
    nextSystemSlug?: string | null,
  ) => {
    if (!governanceApi) return;
    const effectiveSystem =
      nextSystemSlug !== undefined ? nextSystemSlug : project.systemSlug;
    const cleanSystem =
      effectiveSystem && effectiveSystem !== UNASSIGNED_SYSTEM_SLUG
        ? `system:default/${effectiveSystem}`
        : undefined;
    const ownerRef = nextSquadSlug
      ? `group:default/${nextSquadSlug}`
      : 'group:default/unassigned';
    await runMutation('Reassign Project Ownership', async () => {
      await governanceApi.claimWorkload(project.slug, {
        owner: ownerRef,
        system: cleanSystem,
      });
      setNotice(
        `Updated '${project.slug}' → squad '${nextSquadSlug || 'unassigned'}'${
          effectiveSystem && effectiveSystem !== UNASSIGNED_SYSTEM_SLUG
            ? ` / system '${effectiveSystem}'`
            : ''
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

  // Expand / collapse all for the active perspective
  const handleExpandAll = () => {
    if (perspective === 'tree') {
      setCollapsedStreams(new Set());
      setExpandedSquads(new Set(filteredSquads.map(s => s.slug)));
    } else if (perspective === 'squads') {
      setExpandedSquads(new Set(filteredSquads.map(s => s.slug)));
    } else if (perspective === 'systems') {
      setExpandedSystems(new Set(filteredSystems.map(s => s.slug)));
    } else if (perspective === 'people') {
      setCollapsedDivisions(new Set());
    }
  };

  const handleCollapseAll = () => {
    if (perspective === 'tree') {
      setExpandedSquads(new Set());
      setCollapsedStreams(new Set(filteredStreamGroups.map(g => g.slug)));
    } else if (perspective === 'squads') {
      setExpandedSquads(new Set());
    } else if (perspective === 'systems') {
      setExpandedSystems(new Set());
    } else if (perspective === 'people') {
      setCollapsedDivisions(new Set(filteredDivisionGroups.map(d => d.slug)));
    }
  };

  // Shared Squad Band renderer (used in both Perspective 1 'tree' and Perspective 2 'squads')
  const renderSquadBand = (sq: ResolvedSquadNode, isNested: boolean) => {
    const isExpanded = expandedSquads.has(sq.slug);
    const membersKey = `sq-mem:${sq.slug}`;
    const systemsKey = `sq-sys:${sq.slug}`;
    const projectsKey = `sq-proj:${sq.slug}`;

    const showAllMembers = expandedSublists.has(membersKey);
    const showAllSystems = expandedSublists.has(systemsKey);
    const showAllProjects = expandedSublists.has(projectsKey);

    const visibleMembers = showAllMembers
      ? sq.members
      : sq.members.slice(0, SUBTABLE_CAP);
    const visibleSystems = showAllSystems
      ? sq.systems
      : sq.systems.slice(0, SUBTABLE_CAP);
    const visibleProjects = showAllProjects
      ? sq.projects
      : sq.projects.slice(0, SUBTABLE_CAP);

    const divisionMix = graph.divisions
      .map(d => ({
        code: d.code,
        color: d.color,
        count: sq.membersByDivision[d.slug]?.length ?? 0,
      }))
      .filter(item => item.count > 0);

    const quickAdd = quickAddMemberBySquad[sq.slug] ?? {
      userSlug: '',
      role: 'member' as OrgMemberRole,
    };
    const memberSlugSet = new Set(sq.members.map(m => m.userSlug.toLowerCase()));
    const availableToAdd = graph.people.filter(
      p => !memberSlugSet.has(p.userSlug.toLowerCase()),
    );

    const subtitleParts: string[] = [];
    if (!isNested && sq.streamTitle) subtitleParts.push(sq.streamTitle);
    if (sq.gitlabGroupPath) subtitleParts.push(sq.gitlabGroupPath);
    if (sq.jiraProjectKey) subtitleParts.push(`Jira: ${sq.jiraProjectKey}`);

    return (
      <div
        key={sq.slug}
        className={isNested ? 'idp-rel-band--nested' : 'idp-rel-band'}
      >
        <div
          className={`idp-rel-band-header ${
            isExpanded ? 'idp-rel-band-header--expanded' : ''
          }`}
        >
          <Button
            minimal
            small
            icon={isExpanded ? 'chevron-down' : 'chevron-right'}
            className={`idp-rel-chevron-btn ${
              isExpanded ? 'idp-rel-chevron-btn--active' : ''
            }`}
            aria-label={`Toggle ${sq.title}`}
            onClick={() => toggleSetItem(setExpandedSquads, sq.slug)}
          />

          <div className="idp-rel-identity">
            <div className="idp-rel-title-row">
              <Icon icon="people" intent="primary" size={14} />
              <button
                type="button"
                className="idp-rel-title-btn"
                onClick={() => setInspector({ kind: 'squad', slug: sq.slug })}
              >
                {sq.title}
              </button>
              {sq.jiraProjectKey && (
                <Tag minimal style={{ fontSize: 10.5 }}>
                  {sq.jiraProjectKey}
                </Tag>
              )}
              {divisionMix.map(dm => (
                <Tag
                  key={dm.code}
                  minimal
                  intent={divisionTagIntent(dm.color)}
                  style={{ fontSize: 10, padding: '0 5px', minHeight: 16 }}
                >
                  {dm.code} {dm.count}
                </Tag>
              ))}
            </div>
            <div className="idp-rel-subtitle">
              {subtitleParts.length > 0 ? (
                <span>{subtitleParts.join(' · ')}</span>
              ) : (
                <span className="idp-mono">{sq.slug}</span>
              )}
              {sq.missingDivisionCodes.length > 0 && (
                <span>
                  · Missing: {sq.missingDivisionCodes.join(', ')}
                </span>
              )}
            </div>
          </div>

          <div className="idp-rel-fk-slot">
            <span className="idp-rel-fk-label">LEAD</span>
            <HTMLSelect
              minimal
              className="idp-rel-inline-select"
              aria-label={`Lead for ${sq.title}`}
              value={sq.leadMember?.userSlug ?? ''}
              disabled={!canWriteOrg || busy}
              onChange={e => handleChangeSquadLead(sq, e.target.value)}
            >
              <option value="">Unassigned</option>
              {graph.people.map(p => (
                <option key={p.userSlug} value={p.userSlug}>
                  {p.displayName}
                </option>
              ))}
            </HTMLSelect>
          </div>

          <div className="idp-rel-metrics">
            <span className="idp-rel-pill" title="Cross-functional members">
              <Icon icon="user" size={11} /> {sq.members.length}
            </span>
            <span className="idp-rel-pill" title="Owned systems">
              <Icon icon="briefcase" size={11} /> {sq.systems.length}
            </span>
            <span className="idp-rel-pill" title="Owned projects / components">
              <Icon icon="cube" size={11} /> {sq.projects.length}
            </span>
            {sq.apiCount > 0 && (
              <span className="idp-rel-pill" title="Provided APIs">
                <Icon icon="code" size={11} /> {sq.apiCount}
              </span>
            )}
            {sq.driftCount > 0 && (
              <span
                className="idp-rel-pill idp-rel-pill--warn"
                title="Unmatched or OutOfSync/Degraded components"
              >
                <Icon icon="warning-sign" size={11} /> {sq.driftCount} drift
              </span>
            )}
            {isExpanded && (
              <Button
                minimal
                small
                icon="collapse-all"
                text="Hide"
                onClick={() => toggleSetItem(setExpandedSquads, sq.slug)}
              />
            )}
          </div>
        </div>

        <Collapse isOpen={isExpanded}>
          <div className="idp-rel-band-body">
            {sq.description && (
              <p className="idp-rel-band-desc">{sq.description}</p>
            )}

            <div className="idp-rel-children-grid">
              {/* Joined Child Table 1: MEMBERS */}
              <div className="idp-rel-subcard">
                <div className="idp-rel-subcard-header">
                  <span className="idp-rel-subcard-title">
                    <Icon icon="people" size={11} /> MEMBERS ({sq.members.length}
                    )
                  </span>
                  <span className="idp-rel-subcard-fk">
                    ORG_MEMBERSHIPS.UNIT_SLUG → FK
                  </span>
                </div>
                {sq.members.length === 0 ? (
                  <div
                    className="idp-text-muted"
                    style={{ padding: 10, fontSize: 12 }}
                  >
                    No cross-functional members assigned yet.
                  </div>
                ) : (
                  <table className="idp-rel-subtable">
                    <thead>
                      <tr>
                        <th>Name / Role</th>
                        <th>Division</th>
                        <th>Squad (Edit)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleMembers.map(m => (
                        <tr key={m.userSlug}>
                          <td>
                            <button
                              type="button"
                              className="idp-entity-btn"
                              style={{ color: 'var(--idp-fg-primary)' }}
                              onClick={() =>
                                setInspector({
                                  kind: 'person',
                                  userSlug: m.userSlug,
                                })
                              }
                            >
                              {m.displayName}
                            </button>
                            <div
                              className="idp-text-muted"
                              style={{
                                fontSize: 11,
                                display: 'flex',
                                alignItems: 'center',
                                gap: 4,
                              }}
                            >
                              <span>{m.memberRole}</span>
                              {m.totalSquadCount > 1 && (
                                <Tag
                                  minimal
                                  intent="warning"
                                  style={{
                                    fontSize: 9.5,
                                    padding: '0 4px',
                                    minHeight: 14,
                                  }}
                                >
                                  {m.totalSquadCount}×
                                </Tag>
                              )}
                            </div>
                          </td>
                          <td>
                            <HTMLSelect
                              minimal
                              className="idp-rel-inline-select"
                              aria-label={`Division for ${m.displayName} in ${sq.title}`}
                              value={m.functionalDivisionSlug ?? ''}
                              disabled={!canWriteOrg || busy}
                              onChange={e =>
                                handleInlinePersonDivision(
                                  m.userSlug,
                                  e.target.value,
                                )
                              }
                            >
                              <option value="">UNSET</option>
                              {graph.divisions.map(d => (
                                <option key={d.slug} value={d.slug}>
                                  {d.code}
                                </option>
                              ))}
                            </HTMLSelect>
                          </td>
                          <td>
                            <HTMLSelect
                              minimal
                              className="idp-rel-inline-select"
                              aria-label={`Squad for ${m.displayName} in ${sq.title}`}
                              value={sq.slug}
                              disabled={!canWriteOrg || busy}
                              onChange={e =>
                                handleInlineMemberSquadChange(
                                  sq.slug,
                                  m,
                                  e.target.value,
                                )
                              }
                            >
                              {graph.squads.map(targetSq => (
                                <option
                                  key={targetSq.slug}
                                  value={targetSq.slug}
                                >
                                  {targetSq.title}
                                </option>
                              ))}
                              <option value="__remove__">
                                Remove from squad
                              </option>
                            </HTMLSelect>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                <div className="idp-rel-subcard-footer">
                  {canWriteOrg && availableToAdd.length > 0 ? (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 4,
                        width: '100%',
                      }}
                    >
                      <HTMLSelect
                        minimal
                        className="idp-rel-inline-select"
                        style={{ flex: 1, maxWidth: 'none' }}
                        aria-label={`Add member to ${sq.title}`}
                        value={quickAdd.userSlug}
                        onChange={e =>
                          setQuickAddMemberBySquad(prev => ({
                            ...prev,
                            [sq.slug]: {
                              ...quickAdd,
                              userSlug: e.target.value,
                            },
                          }))
                        }
                      >
                        <option value="">+ Add member...</option>
                        {availableToAdd.map(p => (
                          <option key={p.userSlug} value={p.userSlug}>
                            {p.displayName} ({p.functionalDivisionCode})
                          </option>
                        ))}
                      </HTMLSelect>
                      <Button
                        small
                        minimal
                        intent="primary"
                        icon="plus"
                        disabled={!quickAdd.userSlug || busy}
                        onClick={() =>
                          handleUpsertSquadMember(
                            sq.slug,
                            quickAdd.userSlug,
                            quickAdd.role,
                          )
                        }
                      />
                    </div>
                  ) : (
                    <span>{sq.members.length} assigned</span>
                  )}
                  {sq.members.length > SUBTABLE_CAP && (
                    <Button
                      small
                      minimal
                      text={
                        showAllMembers
                          ? 'Less'
                          : `+${sq.members.length - SUBTABLE_CAP}`
                      }
                      onClick={() => toggleSetItem(setExpandedSublists, membersKey)}
                    />
                  )}
                </div>
              </div>

              {/* Joined Child Table 2: SYSTEMS */}
              <div className="idp-rel-subcard">
                <div className="idp-rel-subcard-header">
                  <span className="idp-rel-subcard-title">
                    <Icon icon="briefcase" size={11} /> SYSTEMS (
                    {sq.systems.length})
                  </span>
                  <span className="idp-rel-subcard-fk">
                    ARCH_SYSTEMS.OWNER → FK
                  </span>
                </div>
                {sq.systems.length === 0 ? (
                  <div
                    className="idp-text-muted"
                    style={{ padding: 10, fontSize: 12 }}
                  >
                    No systems owned by this squad.
                  </div>
                ) : (
                  <table className="idp-rel-subtable">
                    <thead>
                      <tr>
                        <th>System / Domain</th>
                        <th>Assets</th>
                        <th>Owner Squad (Edit)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleSystems.map(sys => (
                        <tr key={sys.slug}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{sys.title}</div>
                            <div
                              className="idp-text-muted"
                              style={{ fontSize: 11 }}
                            >
                              {sys.domainTitle}
                            </div>
                          </td>
                          <td>
                            <Tag minimal intent="primary">
                              {sys.projects.length} proj
                            </Tag>
                          </td>
                          <td>
                            {sys.slug === UNASSIGNED_SYSTEM_SLUG ? (
                              <span className="idp-text-muted">—</span>
                            ) : (
                              <HTMLSelect
                                minimal
                                className="idp-rel-inline-select"
                                aria-label={`Owner squad for system ${sys.title}`}
                                value={sys.ownerSquadSlug ?? ''}
                                disabled={!canWriteOrg || busy}
                                onChange={e =>
                                  handleInlineSystemOwner(sys, e.target.value)
                                }
                              >
                                <option value="">Unassigned</option>
                                {graph.squads.map(targetSq => (
                                  <option
                                    key={targetSq.slug}
                                    value={targetSq.slug}
                                  >
                                    {targetSq.title}
                                  </option>
                                ))}
                              </HTMLSelect>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {sq.systems.length > SUBTABLE_CAP && (
                  <div className="idp-rel-subcard-footer">
                    <span>
                      Showing {visibleSystems.length} of {sq.systems.length}
                    </span>
                    <Button
                      small
                      minimal
                      text={
                        showAllSystems
                          ? 'Show less'
                          : `+${sq.systems.length - SUBTABLE_CAP} more`
                      }
                      onClick={() => toggleSetItem(setExpandedSublists, systemsKey)}
                    />
                  </div>
                )}
              </div>

              {/* Joined Child Table 3: PROJECTS & ASSETS */}
              <div className="idp-rel-subcard">
                <div className="idp-rel-subcard-header">
                  <span className="idp-rel-subcard-title">
                    <Icon icon="cube" size={11} /> PROJECTS & ASSETS (
                    {sq.projects.length})
                  </span>
                  <span className="idp-rel-subcard-fk">
                    CATALOG_ENTITIES.OWNER → FK
                  </span>
                </div>
                {sq.projects.length === 0 ? (
                  <div
                    className="idp-text-muted"
                    style={{ padding: 10, fontSize: 12 }}
                  >
                    No projects or components owned yet.
                  </div>
                ) : (
                  <table className="idp-rel-subtable">
                    <thead>
                      <tr>
                        <th>Entity</th>
                        <th>Status</th>
                        <th>Owner (Edit)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleProjects.map(p => {
                        const badge = projectStatusBadge(p);
                        return (
                          <tr key={p.slug}>
                            <td>
                              <button
                                type="button"
                                className="idp-entity-btn"
                                onClick={() =>
                                  setInspector({ kind: 'project', slug: p.slug })
                                }
                              >
                                {p.title}
                              </button>
                              <div
                                className="idp-text-muted"
                                style={{ fontSize: 10.5 }}
                              >
                                {p.componentType}
                                {p.systemTitle ? ` · ${p.systemTitle}` : ''}
                                {p.apiNames.length > 0
                                  ? ` · ${p.apiNames.length} API`
                                  : ''}
                              </div>
                            </td>
                            <td>
                              <Tag minimal intent={badge.intent}>
                                {badge.label}
                              </Tag>
                            </td>
                            <td>
                              <HTMLSelect
                                minimal
                                className="idp-rel-inline-select"
                                aria-label={`Owner squad for project ${p.slug}`}
                                value={p.ownerSquadSlug ?? ''}
                                disabled={!canWriteOwnership || busy}
                                onChange={e =>
                                  handleInlineProjectReassign(p, e.target.value)
                                }
                              >
                                <option value="">Unassigned</option>
                                {graph.squads.map(targetSq => (
                                  <option
                                    key={targetSq.slug}
                                    value={targetSq.slug}
                                  >
                                    {targetSq.title}
                                  </option>
                                ))}
                              </HTMLSelect>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
                {sq.projects.length > SUBTABLE_CAP && (
                  <div className="idp-rel-subcard-footer">
                    <span>
                      Showing {visibleProjects.length} of {sq.projects.length}
                    </span>
                    <Button
                      small
                      minimal
                      text={
                        showAllProjects
                          ? 'Show less'
                          : `+${sq.projects.length - SUBTABLE_CAP} more`
                      }
                      onClick={() =>
                        toggleSetItem(setExpandedSublists, projectsKey)
                      }
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        </Collapse>
      </div>
    );
  };

  // Resolved inspector targets
  const inspectedSquad =
    inspector?.kind === 'squad'
      ? graph.squads.find(s => s.slug === inspector.slug) ?? null
      : null;
  const inspectedPerson =
    inspector?.kind === 'person'
      ? personBySlug.get(inspector.userSlug.toLowerCase()) ?? null
      : null;
  const inspectedProject =
    inspector?.kind === 'project'
      ? graph.projects.find(p => p.slug === inspector.slug) ?? null
      : null;

  return (
    <div className="idp-page">
      <div className="idp-page-header">
        <div>
          <h1 className="idp-page-title">Org & Squads</h1>
          <div className="idp-page-subtitle">
            Relational workbench with inline FK editing across streams, vertical
            cross-functional squads, DB functional divisions, systems, and
            projects.
          </div>
        </div>
        <div className="idp-page-actions">
          <Button
            icon="diagram-tree"
            text="Divisions"
            onClick={() => setDivisionsDialogOpen(true)}
          />
          {canWriteOrg && (
            <>
              <Button
                intent="primary"
                icon="plus"
                text="New Squad / Stream"
                onClick={() => {
                  setUnitDraft({
                    slug: '',
                    title: '',
                    unitType: 'squad',
                    parentSlug: graph.streams[0]?.slug ?? '',
                    defaultDomainSlug: '',
                    gitlabGroupPath: '',
                    jiraProjectKey: '',
                  });
                  setUnitDialogOpen(true);
                }}
              />
              <Button
                icon="briefcase"
                text="New System"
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
              />
            </>
          )}
          <Button
            icon="refresh"
            text="Refresh"
            loading={loading || busy}
            onClick={loadAll}
          />
          <RouterLink to="/governance" style={{ textDecoration: 'none' }}>
            <Button minimal icon="shield" text="RBAC & Settings" />
          </RouterLink>
        </div>
      </div>

      {loading && <ProgressBar className="idp-mb-12" />}

      {notice && (
        <Callout
          intent="success"
          icon="tick-circle"
          className="idp-mb-12"
          compact
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <span>{notice}</span>
            <Button
              minimal
              small
              icon="cross"
              onClick={() => setNotice(null)}
            />
          </div>
        </Callout>
      )}

      {error && (
        <Callout intent="danger" title="Org & Squads Error" className="idp-mb-12">
          <div>{error}</div>
          {errorLog && (
            <Pre style={{ marginTop: 8, fontSize: 11 }}>{errorLog}</Pre>
          )}
        </Callout>
      )}

      {/* Prototype Toolbar: Perspective Switcher + Cross-Depth Search & Filters */}
      <div className="idp-rel-toolbar">
        <div className="idp-rel-toolbar-row">
          <ButtonGroup>
            <Button
              icon="diagram-tree"
              intent={perspective === 'tree' ? 'primary' : 'none'}
              active={perspective === 'tree'}
              onClick={() => switchPerspective('tree')}
            >
              Stream → Squad → Project
            </Button>
            <Button
              icon="th-derived"
              intent={perspective === 'squads' ? 'primary' : 'none'}
              active={perspective === 'squads'}
              onClick={() => switchPerspective('squads')}
            >
              Squad Matrix
            </Button>
            <Button
              icon="briefcase"
              intent={perspective === 'systems' ? 'primary' : 'none'}
              active={perspective === 'systems'}
              onClick={() => switchPerspective('systems')}
            >
              Systems → Projects
            </Button>
            <Button
              icon="people"
              intent={perspective === 'people' ? 'primary' : 'none'}
              active={perspective === 'people'}
              onClick={() => switchPerspective('people')}
            >
              Divisions → People
            </Button>
          </ButtonGroup>

          <div className="idp-rel-metrics">
            <span className="idp-rel-pill">
              <Icon icon="people" size={11} /> {graph.squads.length} squads
            </span>
            <span className="idp-rel-pill">
              <Icon icon="user" size={11} /> {graph.people.length} people
            </span>
            <span className="idp-rel-pill">
              <Icon icon="briefcase" size={11} /> {graph.systems.length} systems
            </span>
            <span className="idp-rel-pill">
              <Icon icon="cube" size={11} /> {graph.projects.length} projects
            </span>
            {graph.unmatchedProjects.length > 0 && (
              <Button
                small
                minimal
                intent="warning"
                icon="warning-sign"
                text={`${graph.unmatchedProjects.length} unmatched`}
                onClick={() => {
                  setOnlyGapsOrUnmatched(true);
                  switchPerspective('systems');
                }}
              />
            )}
          </div>
        </div>

        <div className="idp-rel-toolbar-row">
          <InputGroup
            leftIcon="search"
            placeholder="Filter across all depths (member, division, squad, system, project, Jira key)..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            style={{ flex: '1 1 320px' }}
            rightElement={
              searchQuery ? (
                <Button
                  minimal
                  icon="cross"
                  onClick={() => setSearchQuery('')}
                />
              ) : undefined
            }
          />
          <HTMLSelect
            aria-label="Filter by functional division"
            value={divisionFilter}
            onChange={e => setDivisionFilter(e.target.value)}
          >
            <option value="all">All Divisions</option>
            {graph.divisions.map(d => (
              <option key={d.slug} value={d.slug}>
                {d.code} — {d.title}
              </option>
            ))}
          </HTMLSelect>
          <HTMLSelect
            aria-label="Filter by squad"
            value={squadFilter}
            onChange={e => setSquadFilter(e.target.value)}
          >
            <option value="all">All Squads</option>
            {graph.squads.map(s => (
              <option key={s.slug} value={s.slug}>
                {s.title}
              </option>
            ))}
          </HTMLSelect>
          <Switch
            label="Only gaps / unmatched"
            checked={onlyGapsOrUnmatched}
            onChange={e => setOnlyGapsOrUnmatched(e.currentTarget.checked)}
            style={{ marginBottom: 0 }}
          />
          <ButtonGroup minimal>
            <Button
              small
              icon="expand-all"
              text="Expand"
              onClick={handleExpandAll}
            />
            <Button
              small
              icon="collapse-all"
              text="Collapse"
              onClick={handleCollapseAll}
            />
          </ButtonGroup>
        </div>
      </div>

      {/* =====================================================================
          PERSPECTIVE 1: Stream -> Squad -> Joined Child Tables (Screenshot 3)
          =================================================================== */}
      {perspective === 'tree' && (
        <div className="idp-rel-sheet">
          <div className="idp-rel-sheet-header">
            <span>
              ROOT: ORG_STREAMS → ORG_SQUADS → JOINED CHILD TABLES
            </span>
            <span>
              {filteredStreamGroups.length} STREAMS · {filteredSquads.length}{' '}
              SQUADS SHOWN
            </span>
          </div>

          {filteredStreamGroups.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center' }}>
              <span className="idp-text-muted">
                No streams or squads match the current filters.
              </span>
            </div>
          ) : (
            filteredStreamGroups.map(sg => {
              const isOpen = !collapsedStreams.has(sg.slug);
              return (
                <div key={sg.slug} className="idp-rel-band">
                  <div className="idp-rel-band-header">
                    <Button
                      minimal
                      small
                      icon={isOpen ? 'chevron-down' : 'chevron-right'}
                      className="idp-rel-chevron-btn"
                      aria-label={`Toggle stream ${sg.title}`}
                      onClick={() =>
                        toggleSetItem(setCollapsedStreams, sg.slug)
                      }
                    />
                    <div className="idp-rel-identity">
                      <div className="idp-rel-title-row">
                        <Icon icon="diagram-tree" intent="primary" size={14} />
                        <span style={{ fontWeight: 700, fontSize: 13.5 }}>
                          {sg.title}
                        </span>
                        <Tag minimal>{sg.unitType}</Tag>
                      </div>
                      {sg.description && (
                        <div className="idp-rel-subtitle">{sg.description}</div>
                      )}
                    </div>
                    <div className="idp-rel-metrics">
                      <span className="idp-rel-pill">
                        {sg.squads.length} squads
                      </span>
                      <span className="idp-rel-pill">
                        {sg.uniquePeopleCount} people
                      </span>
                      <span className="idp-rel-pill">
                        {sg.systemCount} systems
                      </span>
                      <span className="idp-rel-pill">
                        {sg.projectCount} projects
                      </span>
                    </div>
                  </div>
                  <Collapse isOpen={isOpen}>
                    <div className="idp-rel-band-body">
                      {sg.squads.map(sq => renderSquadBand(sq, true))}
                    </div>
                  </Collapse>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* =====================================================================
          PERSPECTIVE 2: Squad Matrix / Root Squads (Screenshots 1 & 2)
          =================================================================== */}
      {perspective === 'squads' && (
        <div className="idp-rel-sheet">
          <div className="idp-rel-sheet-header">
            <span>
              ROOT: ORG_SQUADS (INLINE FK EDITING ENABLED — CLICK ANY DROPDOWN
              TO REASSIGN)
            </span>
            <span>{filteredSquads.length} SQUADS SHOWN</span>
          </div>

          {filteredSquads.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center' }}>
              <span className="idp-text-muted">
                No squads match the current filters.
              </span>
            </div>
          ) : (
            filteredSquads.map(sq => renderSquadBand(sq, false))
          )}
        </div>
      )}

      {/* =====================================================================
          PERSPECTIVE 3: Systems -> Projects & Ownership Triage
          =================================================================== */}
      {perspective === 'systems' && (
        <>
          <Card compact className="idp-mb-12">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <Button
                minimal
                small
                icon={rulesPanelOpen ? 'chevron-down' : 'chevron-right'}
                onClick={() => setRulesPanelOpen(v => !v)}
              >
                Ownership Mapping Rules ({ownershipRules.length}) — auto-assign
                brownfield GitLab repositories to squads & systems
              </Button>
              {canWriteOwnership && (
                <Button
                  small
                  intent="primary"
                  icon="plus"
                  text="Add Rule"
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
                />
              )}
            </div>
            <Collapse isOpen={rulesPanelOpen}>
              <div style={{ marginTop: 8 }}>
                {ownershipRules.length === 0 ? (
                  <div className="idp-text-muted" style={{ fontSize: 12 }}>
                    No ownership rules configured yet.
                  </div>
                ) : (
                  <HTMLTable compact striped bordered style={{ width: '100%' }}>
                    <thead>
                      <tr>
                        <th>Priority</th>
                        <th>Match Type</th>
                        <th>Pattern</th>
                        <th>Owner Squad</th>
                        <th>System</th>
                        <th style={{ width: 60 }}>Actions</th>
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
                            {canWriteOwnership && (
                              <Button
                                minimal
                                small
                                intent="danger"
                                icon="trash"
                                aria-label={`Delete rule ${rule.id}`}
                                onClick={() => handleDeleteRule(rule.id)}
                              />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </HTMLTable>
                )}
              </div>
            </Collapse>
          </Card>

          <div className="idp-rel-sheet">
            <div className="idp-rel-sheet-header">
              <span>
                ROOT: ARCH_SYSTEMS → CATALOG_COMPONENTS (INLINE FK EDITING
                ENABLED)
              </span>
              <span>
                {filteredSystems.length} SYSTEMS ·{' '}
                {filteredSystems.reduce((a, s) => a + s.projects.length, 0)}{' '}
                PROJECTS SHOWN
              </span>
            </div>

            {filteredSystems.length === 0 ? (
              <div style={{ padding: 24, textAlign: 'center' }}>
                <span className="idp-text-muted">
                  No systems or projects match the current filters.
                </span>
              </div>
            ) : (
              filteredSystems.map(sys => {
                const isExpanded =
                  expandedSystems.has(sys.slug) ||
                  Boolean(qLower) ||
                  onlyGapsOrUnmatched ||
                  filteredSystems.length <= 3;
                const listKey = `sys-proj:${sys.slug}`;
                const showAll = expandedSublists.has(listKey);
                const visibleProjects = showAll
                  ? sys.projects
                  : sys.projects.slice(0, SYSTEM_PROJECTS_CAP);

                return (
                  <div key={sys.slug} className="idp-rel-band">
                    <div
                      className={`idp-rel-band-header ${
                        isExpanded ? 'idp-rel-band-header--expanded' : ''
                      }`}
                    >
                      <Button
                        minimal
                        small
                        icon={isExpanded ? 'chevron-down' : 'chevron-right'}
                        className={`idp-rel-chevron-btn ${
                          isExpanded ? 'idp-rel-chevron-btn--active' : ''
                        }`}
                        aria-label={`Toggle system ${sys.title}`}
                        onClick={() =>
                          toggleSetItem(setExpandedSystems, sys.slug)
                        }
                      />

                      <div className="idp-rel-identity">
                        <div className="idp-rel-title-row">
                          <Icon icon="briefcase" intent="primary" size={14} />
                          <span style={{ fontWeight: 700, fontSize: 13.5 }}>
                            {sys.title}
                          </span>
                          <Tag minimal>{sys.domainTitle}</Tag>
                        </div>
                        <div className="idp-rel-subtitle">
                          <span className="idp-mono">{sys.slug}</span>
                          {sys.description && <span>· {sys.description}</span>}
                        </div>
                      </div>

                      <div className="idp-rel-fk-slot">
                        <span className="idp-rel-fk-label">OWNER SQUAD</span>
                        {sys.slug === UNASSIGNED_SYSTEM_SLUG ? (
                          <span
                            className="idp-text-muted"
                            style={{ paddingLeft: 8, fontSize: 12 }}
                          >
                            Virtual Bucket
                          </span>
                        ) : (
                          <HTMLSelect
                            minimal
                            className="idp-rel-inline-select"
                            aria-label={`Owner squad for system ${sys.title}`}
                            value={sys.ownerSquadSlug ?? ''}
                            disabled={!canWriteOrg || busy}
                            onChange={e =>
                              handleInlineSystemOwner(sys, e.target.value)
                            }
                          >
                            <option value="">Unassigned</option>
                            {graph.squads.map(sq => (
                              <option key={sq.slug} value={sq.slug}>
                                {sq.title}
                              </option>
                            ))}
                          </HTMLSelect>
                        )}
                      </div>

                      <div className="idp-rel-metrics">
                        <span className="idp-rel-pill">
                          <Icon icon="cube" size={11} /> {sys.projects.length}
                        </span>
                        {sys.apiCount > 0 && (
                          <span className="idp-rel-pill">
                            <Icon icon="code" size={11} /> {sys.apiCount}
                          </span>
                        )}
                        {sys.unmatchedCount > 0 && (
                          <span className="idp-rel-pill idp-rel-pill--warn">
                            <Icon icon="warning-sign" size={11} />{' '}
                            {sys.unmatchedCount} unmatched
                          </span>
                        )}
                      </div>
                    </div>

                    <Collapse isOpen={isExpanded}>
                      <div className="idp-rel-band-body">
                        <div className="idp-rel-subcard">
                          <div className="idp-rel-subcard-header">
                            <span className="idp-rel-subcard-title">
                              <Icon icon="cube" size={11} /> PROJECTS &
                              COMPONENTS ({sys.projects.length})
                            </span>
                            <span className="idp-rel-subcard-fk">
                              CATALOG_COMPONENTS.OWNER / SYSTEM → FK
                            </span>
                          </div>
                          {sys.projects.length === 0 ? (
                            <div
                              className="idp-text-muted"
                              style={{ padding: 10, fontSize: 12 }}
                            >
                              No components linked to this system yet.
                            </div>
                          ) : (
                            <table className="idp-rel-subtable">
                              <thead>
                                <tr>
                                  <th>Component / Repository</th>
                                  <th>Type & APIs</th>
                                  <th>Status</th>
                                  <th>System (Edit)</th>
                                  <th>Owner Squad (Edit)</th>
                                </tr>
                              </thead>
                              <tbody>
                                {visibleProjects.map(p => {
                                  const badge = projectStatusBadge(p);
                                  return (
                                    <tr key={p.slug}>
                                      <td>
                                        <button
                                          type="button"
                                          className="idp-entity-btn"
                                          onClick={() =>
                                            setInspector({
                                              kind: 'project',
                                              slug: p.slug,
                                            })
                                          }
                                        >
                                          {p.title}
                                        </button>
                                        {p.projectPath && (
                                          <div
                                            className="idp-mono idp-text-muted"
                                            style={{ fontSize: 10.5 }}
                                          >
                                            {p.projectPath}
                                          </div>
                                        )}
                                      </td>
                                      <td>
                                        <Tag minimal>{p.componentType}</Tag>{' '}
                                        {p.apiNames.length > 0 && (
                                          <Tag minimal intent="primary">
                                            {p.apiNames.length} API
                                          </Tag>
                                        )}
                                      </td>
                                      <td>
                                        <Tag minimal intent={badge.intent}>
                                          {badge.label}
                                        </Tag>
                                      </td>
                                      <td>
                                        <HTMLSelect
                                          minimal
                                          className="idp-rel-inline-select"
                                          aria-label={`System for project ${p.slug}`}
                                          value={
                                            p.systemSlug &&
                                            p.systemSlug !==
                                              UNASSIGNED_SYSTEM_SLUG
                                              ? p.systemSlug
                                              : ''
                                          }
                                          disabled={!canWriteOwnership || busy}
                                          onChange={e =>
                                            handleInlineProjectReassign(
                                              p,
                                              p.ownerSquadSlug ?? '',
                                              e.target.value || null,
                                            )
                                          }
                                        >
                                          <option value="">Unassigned</option>
                                          {graph.systems
                                            .filter(
                                              s =>
                                                s.slug !==
                                                UNASSIGNED_SYSTEM_SLUG,
                                            )
                                            .map(s => (
                                              <option
                                                key={s.slug}
                                                value={s.slug}
                                              >
                                                {s.title}
                                              </option>
                                            ))}
                                        </HTMLSelect>
                                      </td>
                                      <td>
                                        <HTMLSelect
                                          minimal
                                          className="idp-rel-inline-select"
                                          aria-label={`Owner squad for project ${p.slug}`}
                                          value={p.ownerSquadSlug ?? ''}
                                          disabled={!canWriteOwnership || busy}
                                          onChange={e =>
                                            handleInlineProjectReassign(
                                              p,
                                              e.target.value,
                                            )
                                          }
                                        >
                                          <option value="">Unassigned</option>
                                          {graph.squads.map(sq => (
                                            <option
                                              key={sq.slug}
                                              value={sq.slug}
                                            >
                                              {sq.title}
                                            </option>
                                          ))}
                                        </HTMLSelect>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          )}
                          {sys.projects.length > SYSTEM_PROJECTS_CAP && (
                            <div className="idp-rel-subcard-footer">
                              <span>
                                Showing {visibleProjects.length} of{' '}
                                {sys.projects.length} components
                              </span>
                              <Button
                                small
                                minimal
                                text={
                                  showAll
                                    ? 'Show less'
                                    : `Show all (+${
                                        sys.projects.length -
                                        SYSTEM_PROJECTS_CAP
                                      } more)`
                                }
                                onClick={() =>
                                  toggleSetItem(setExpandedSublists, listKey)
                                }
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    </Collapse>
                  </div>
                );
              })
            )}
          </div>
        </>
      )}

      {/* =====================================================================
          PERSPECTIVE 4: Divisions -> People -> Vertical Squad Allocations
          =================================================================== */}
      {perspective === 'people' && (
        <div className="idp-rel-sheet">
          <div className="idp-rel-sheet-header">
            <span>
              ROOT: FUNCTIONAL_DIVISIONS → ORG_USERS → SQUAD ALLOCATIONS (INLINE
              FK EDITING ENABLED)
            </span>
            <span>
              {filteredDivisionGroups.length} DIVISIONS ·{' '}
              {filteredDivisionGroups.reduce((a, d) => a + d.people.length, 0)}{' '}
              PEOPLE SHOWN
            </span>
          </div>

          {filteredDivisionGroups.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center' }}>
              <span className="idp-text-muted">
                No functional divisions or people match the current filters.
              </span>
            </div>
          ) : (
            filteredDivisionGroups.map(dg => {
              const isOpen = !collapsedDivisions.has(dg.slug);
              return (
                <div key={dg.slug} className="idp-rel-band">
                  <div className="idp-rel-band-header">
                    <Button
                      minimal
                      small
                      icon={isOpen ? 'chevron-down' : 'chevron-right'}
                      className="idp-rel-chevron-btn"
                      aria-label={`Toggle division ${dg.title}`}
                      onClick={() =>
                        toggleSetItem(setCollapsedDivisions, dg.slug)
                      }
                    />
                    <div className="idp-rel-identity">
                      <div className="idp-rel-title-row">
                        <Tag intent={divisionTagIntent(dg.color)}>{dg.code}</Tag>
                        <span style={{ fontWeight: 700, fontSize: 13.5 }}>
                          {dg.title}
                        </span>
                      </div>
                      {dg.description && (
                        <div className="idp-rel-subtitle">{dg.description}</div>
                      )}
                    </div>
                    <div className="idp-rel-metrics">
                      <span className="idp-rel-pill">
                        <Icon icon="user" size={11} /> {dg.people.length} people
                      </span>
                      {dg.benchCount > 0 && (
                        <span className="idp-rel-pill idp-rel-pill--warn">
                          {dg.benchCount} bench
                        </span>
                      )}
                      {dg.multiSquadCount > 0 && (
                        <span className="idp-rel-pill">
                          {dg.multiSquadCount} multi-squad
                        </span>
                      )}
                    </div>
                  </div>

                  <Collapse isOpen={isOpen}>
                    <div className="idp-rel-band-body">
                      <div className="idp-rel-subcard">
                        <div className="idp-rel-subcard-header">
                          <span className="idp-rel-subcard-title">
                            <Icon icon="people" size={11} /> MEMBERS IN{' '}
                            {dg.code} ({dg.people.length})
                          </span>
                          <span className="idp-rel-subcard-fk">
                            ORG_USERS.FUNCTIONAL_DIVISION_SLUG → FK
                          </span>
                        </div>
                        {dg.people.length === 0 ? (
                          <div
                            className="idp-text-muted"
                            style={{ padding: 10, fontSize: 12 }}
                          >
                            No people currently assigned to {dg.code}.
                          </div>
                        ) : (
                          <table className="idp-rel-subtable">
                            <thead>
                              <tr>
                                <th>Person</th>
                                <th>Primary Division (Edit)</th>
                                <th>Vertical Squad Allocations (Edit)</th>
                                <th>Projects</th>
                              </tr>
                            </thead>
                            <tbody>
                              {dg.people.map(person => {
                                const assignedSet = new Set(
                                  person.allocations.map(a => a.squadSlug),
                                );
                                const unassignedSquads = graph.squads.filter(
                                  sq => !assignedSet.has(sq.slug),
                                );
                                return (
                                  <tr key={person.userSlug}>
                                    <td>
                                      <button
                                        type="button"
                                        className="idp-entity-btn"
                                        style={{
                                          color: 'var(--idp-fg-primary)',
                                        }}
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
                                        className="idp-text-muted"
                                        style={{ fontSize: 11 }}
                                      >
                                        {person.email ?? person.userSlug}
                                        {person.gitlabUsername
                                          ? ` · @${person.gitlabUsername}`
                                          : ''}
                                      </div>
                                    </td>
                                    <td>
                                      <HTMLSelect
                                        minimal
                                        className="idp-rel-inline-select"
                                        aria-label={`Primary division for ${person.displayName}`}
                                        value={
                                          person.functionalDivisionSlug ?? ''
                                        }
                                        disabled={!canWriteOrg || busy}
                                        onChange={e =>
                                          handleInlinePersonDivision(
                                            person.userSlug,
                                            e.target.value,
                                          )
                                        }
                                      >
                                        <option value="">Unassigned</option>
                                        {graph.divisions.map(d => (
                                          <option key={d.slug} value={d.slug}>
                                            {d.code} — {d.title}
                                          </option>
                                        ))}
                                      </HTMLSelect>
                                    </td>
                                    <td>
                                      <div className="idp-rel-alloc-chips">
                                        {person.allocations.map(alloc => (
                                          <Tag
                                            key={alloc.squadSlug}
                                            minimal
                                            intent={
                                              alloc.memberRole === 'squad_lead'
                                                ? 'primary'
                                                : 'none'
                                            }
                                            onRemove={
                                              canWriteOrg
                                                ? () =>
                                                    handleRemoveSquadMember(
                                                      alloc.squadSlug,
                                                      person.userSlug,
                                                    )
                                                : undefined
                                            }
                                          >
                                            {alloc.squadTitle} (
                                            {alloc.memberRole})
                                          </Tag>
                                        ))}
                                        {canWriteOrg &&
                                          unassignedSquads.length > 0 && (
                                            <HTMLSelect
                                              minimal
                                              className="idp-rel-inline-select"
                                              aria-label={`Add squad for ${person.displayName}`}
                                              value=""
                                              disabled={busy}
                                              onChange={e => {
                                                if (e.target.value) {
                                                  handleUpsertSquadMember(
                                                    e.target.value,
                                                    person.userSlug,
                                                    'member',
                                                  );
                                                }
                                              }}
                                            >
                                              <option value="">
                                                + Assign squad...
                                              </option>
                                              {unassignedSquads.map(sq => (
                                                <option
                                                  key={sq.slug}
                                                  value={sq.slug}
                                                >
                                                  {sq.title}
                                                </option>
                                              ))}
                                            </HTMLSelect>
                                          )}
                                      </div>
                                    </td>
                                    <td>
                                      <span className="idp-rel-pill">
                                        <Icon icon="cube" size={11} />{' '}
                                        {person.projectSlugs.length}
                                      </span>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        )}
                      </div>
                    </div>
                  </Collapse>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* =====================================================================
          RIGHT-HAND INSPECTOR DRAWER (Squad / Person / Project)
          =================================================================== */}
      <Drawer
        isOpen={Boolean(inspector)}
        onClose={() => setInspector(null)}
        size="460px"
        title={(() => {
          if (inspectedSquad) return `Squad · ${inspectedSquad.title}`;
          if (inspectedPerson) return `Person · ${inspectedPerson.displayName}`;
          if (inspectedProject) return `Project · ${inspectedProject.title}`;
          return 'Inspector';
        })()}
      >
        <div style={{ padding: 16, overflowY: 'auto' }}>
          {inspectedSquad && (
            <>
              <div style={{ marginBottom: 12 }}>
                <div className="idp-text-muted" style={{ fontSize: 12 }}>
                  {inspectedSquad.streamTitle
                    ? `${inspectedSquad.streamTitle} · `
                    : ''}
                  <span className="idp-mono">{inspectedSquad.slug}</span>
                </div>
                {inspectedSquad.description && (
                  <p style={{ marginTop: 6, fontSize: 13 }}>
                    {inspectedSquad.description}
                  </p>
                )}
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 6,
                    marginTop: 8,
                  }}
                >
                  {inspectedSquad.jiraProjectKey && (
                    <Tag minimal icon="projects">
                      Jira: {inspectedSquad.jiraProjectKey}
                    </Tag>
                  )}
                  {inspectedSquad.gitlabGroupPath && (
                    <Tag minimal icon="git-repo">
                      {inspectedSquad.gitlabGroupPath}
                    </Tag>
                  )}
                  <RouterLink
                    to={`/catalog/default/group/${inspectedSquad.slug}`}
                    style={{ textDecoration: 'none' }}
                  >
                    <Button small minimal icon="share" text="Catalog Entity" />
                  </RouterLink>
                </div>
              </div>

              {inspectedSquadDora && (
                <Section
                  title="DORA Metrics (30d)"
                  compact
                  className="idp-mb-12"
                >
                  <SectionCard padded>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        gap: 8,
                        fontSize: 12,
                      }}
                    >
                      <div>
                        Deploy Freq:{' '}
                        <strong>
                          {inspectedSquadDora.deploymentFrequencyPerWeek}/wk
                        </strong>
                      </div>
                      <div>
                        Lead Time:{' '}
                        <strong>{inspectedSquadDora.leadTimeHours}h</strong>
                      </div>
                      <div>
                        Change Fail:{' '}
                        <strong>
                          {inspectedSquadDora.changeFailureRatePct}%
                        </strong>
                      </div>
                      <div>
                        MTTR:{' '}
                        <strong>{inspectedSquadDora.mttrMinutes}m</strong>
                      </div>
                    </div>
                  </SectionCard>
                </Section>
              )}

              <Section
                title={`Cross-Functional Roster (${inspectedSquad.members.length})`}
                compact
                className="idp-mb-12"
              >
                <SectionCard padded>
                  {canWriteOrg && (
                    <div
                      style={{
                        display: 'flex',
                        gap: 6,
                        marginBottom: 10,
                        flexWrap: 'wrap',
                      }}
                    >
                      <HTMLSelect
                        value={addMemberUserSlug}
                        onChange={e => setAddMemberUserSlug(e.target.value)}
                        style={{ flex: 1 }}
                      >
                        <option value="">Select person to add...</option>
                        {graph.people.map(p => (
                          <option key={p.userSlug} value={p.userSlug}>
                            {p.displayName} ({p.functionalDivisionCode})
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
                        intent="primary"
                        small
                        text="Add"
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
                  <HTMLTable compact striped style={{ width: '100%' }}>
                    <tbody>
                      {inspectedSquad.members.map(m => (
                        <tr key={m.userSlug}>
                          <td>
                            <Tag
                              minimal
                              intent={divisionTagIntent(m.functionalDivisionColor)}
                            >
                              {m.functionalDivisionCode}
                            </Tag>{' '}
                            <button
                              type="button"
                              className="idp-entity-btn"
                              style={{ color: 'var(--idp-fg-primary)' }}
                              onClick={() =>
                                setInspector({
                                  kind: 'person',
                                  userSlug: m.userSlug,
                                })
                              }
                            >
                              {m.displayName}
                            </button>
                          </td>
                          <td>
                            <Tag minimal>{m.memberRole}</Tag>
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            {canWriteOrg && (
                              <Button
                                minimal
                                small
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
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </HTMLTable>
                </SectionCard>
              </Section>

              {canWriteOrg && (
                <>
                  <Divider />
                  <div style={{ marginTop: 12, textAlign: 'right' }}>
                    <Button
                      intent="danger"
                      minimal
                      icon="trash"
                      text="Delete Squad"
                      disabled={busy}
                      onClick={() => handleDeleteSquad(inspectedSquad.slug)}
                    />
                  </div>
                </>
              )}
            </>
          )}

          {inspectedPerson && (
            <>
              <div style={{ marginBottom: 12 }}>
                <div className="idp-text-muted" style={{ fontSize: 12 }}>
                  {inspectedPerson.email ?? inspectedPerson.userSlug}
                </div>
                <div style={{ marginTop: 6 }}>
                  <Tag
                    intent={divisionTagIntent(
                      inspectedPerson.functionalDivisionColor,
                    )}
                  >
                    {inspectedPerson.functionalDivisionCode} —{' '}
                    {inspectedPerson.functionalDivisionTitle}
                  </Tag>
                </div>
              </div>

              <Section title="Profile & Functional Division" compact className="idp-mb-12">
                <SectionCard padded>
                  <FormGroup label="Primary Functional Division (DB)">
                    <HTMLSelect
                      fill
                      value={personDivisionDraft}
                      disabled={!canWriteOrg}
                      onChange={e => setPersonDivisionDraft(e.target.value)}
                    >
                      <option value="">Unassigned</option>
                      {graph.divisions.map(d => (
                        <option key={d.slug} value={d.slug}>
                          {d.code} — {d.title}
                        </option>
                      ))}
                    </HTMLSelect>
                  </FormGroup>
                  <FormGroup label="GitLab Username">
                    <InputGroup
                      value={personGitlabDraft}
                      disabled={!canWriteOrg}
                      onChange={e => setPersonGitlabDraft(e.target.value)}
                      placeholder="e.g. alice.nguyen"
                    />
                  </FormGroup>
                  <Switch
                    label="Account enabled"
                    checked={personEnabledDraft}
                    disabled={!canWriteOrg}
                    onChange={e =>
                      setPersonEnabledDraft(e.currentTarget.checked)
                    }
                  />
                  {canWriteOrg && (
                    <Button
                      intent="primary"
                      text="Save Profile"
                      loading={busy}
                      onClick={() => handleSavePersonDrawer(inspectedPerson)}
                    />
                  )}
                </SectionCard>
              </Section>

              <Section
                title={`Vertical Squad Memberships (${inspectedPerson.allocations.length})`}
                compact
              >
                <SectionCard padded>
                  {canWriteOrg && (
                    <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
                      <HTMLSelect
                        value={personSquadToAdd}
                        onChange={e => setPersonSquadToAdd(e.target.value)}
                        style={{ flex: 1 }}
                      >
                        <option value="">Assign to squad...</option>
                        {graph.squads.map(s => (
                          <option key={s.slug} value={s.slug}>
                            {s.title}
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
                        intent="primary"
                        small
                        text="Assign"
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
                  {inspectedPerson.allocations.length === 0 ? (
                    <div className="idp-text-muted" style={{ fontSize: 12 }}>
                      Not assigned to any vertical squad (bench).
                    </div>
                  ) : (
                    <HTMLTable compact striped style={{ width: '100%' }}>
                      <tbody>
                        {inspectedPerson.allocations.map(a => (
                          <tr key={a.squadSlug}>
                            <td>{a.squadTitle}</td>
                            <td>
                              <Tag minimal>{a.memberRole}</Tag>
                            </td>
                            <td style={{ textAlign: 'right' }}>
                              {canWriteOrg && (
                                <Button
                                  minimal
                                  small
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
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </HTMLTable>
                  )}
                </SectionCard>
              </Section>
            </>
          )}

          {inspectedProject && (
            <>
              <div style={{ marginBottom: 12 }}>
                <div className="idp-mono idp-text-muted" style={{ fontSize: 12 }}>
                  {inspectedProject.slug}
                </div>
                {inspectedProject.projectPath && (
                  <div className="idp-mono" style={{ fontSize: 12, marginTop: 4 }}>
                    {inspectedProject.projectPath}
                  </div>
                )}
                <div style={{ marginTop: 10 }}>
                  <RouterLink
                    to={`/catalog/default/component/${inspectedProject.slug}`}
                    style={{ textDecoration: 'none' }}
                  >
                    <Button intent="primary" small icon="share" text="Open in Catalog" />
                  </RouterLink>
                </div>
              </div>

              <Section title="Ownership & System (Inline FK)" compact className="idp-mb-12">
                <SectionCard padded>
                  <FormGroup label="Owner Squad">
                    <HTMLSelect
                      fill
                      value={inspectedProject.ownerSquadSlug ?? ''}
                      disabled={!canWriteOwnership || busy}
                      onChange={e =>
                        handleInlineProjectReassign(
                          inspectedProject,
                          e.target.value,
                        )
                      }
                    >
                      <option value="">Unassigned</option>
                      {graph.squads.map(sq => (
                        <option key={sq.slug} value={sq.slug}>
                          {sq.title}
                        </option>
                      ))}
                    </HTMLSelect>
                  </FormGroup>
                  <FormGroup label="Architecture System">
                    <HTMLSelect
                      fill
                      value={
                        inspectedProject.systemSlug &&
                        inspectedProject.systemSlug !== UNASSIGNED_SYSTEM_SLUG
                          ? inspectedProject.systemSlug
                          : ''
                      }
                      disabled={!canWriteOwnership || busy}
                      onChange={e =>
                        handleInlineProjectReassign(
                          inspectedProject,
                          inspectedProject.ownerSquadSlug ?? '',
                          e.target.value || null,
                        )
                      }
                    >
                      <option value="">Unassigned</option>
                      {graph.systems
                        .filter(s => s.slug !== UNASSIGNED_SYSTEM_SLUG)
                        .map(s => (
                          <option key={s.slug} value={s.slug}>
                            {s.title}
                          </option>
                        ))}
                    </HTMLSelect>
                  </FormGroup>
                </SectionCard>
              </Section>

              <Section
                title={`Provided APIs (${inspectedProject.apiNames.length})`}
                compact
              >
                <SectionCard padded>
                  {inspectedProject.apiNames.length === 0 ? (
                    <span className="idp-text-muted" style={{ fontSize: 12 }}>
                      No APIs linked.
                    </span>
                  ) : (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {inspectedProject.apiNames.map(api => (
                        <Tag key={api} minimal intent="primary">
                          {api}
                        </Tag>
                      ))}
                    </div>
                  )}
                </SectionCard>
              </Section>
            </>
          )}
        </div>
      </Drawer>

      {/* =====================================================================
          CRUD DIALOGS: Functional Divisions, Squad/Stream, System, Ownership Rule
          =================================================================== */}
      <Dialog
        isOpen={divisionsDialogOpen}
        onClose={() => setDivisionsDialogOpen(false)}
        title="Functional Divisions (Database Registry)"
        style={{ width: 640 }}
      >
        <DialogBody>
          <p className="idp-text-muted" style={{ fontSize: 12, marginTop: 0 }}>
            Functional divisions are managed in the database. Each person
            belongs to one primary functional division while collaborating
            across vertical squads.
          </p>
          <HTMLTable compact striped bordered style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>Code</th>
                <th>Title</th>
                <th>Order</th>
                <th>Slug</th>
                <th style={{ width: 60 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {graph.divisions.map(d => (
                <tr key={d.slug}>
                  <td>
                    <Tag intent={divisionTagIntent(d.color)}>{d.code}</Tag>
                  </td>
                  <td>{d.title}</td>
                  <td>{d.displayOrder}</td>
                  <td className="idp-mono">{d.slug}</td>
                  <td>
                    {canWriteOrg && (
                      <Button
                        minimal
                        small
                        intent="danger"
                        icon="trash"
                        aria-label={`Delete division ${d.slug}`}
                        onClick={() => handleDeleteFunctionalDivision(d.slug)}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </HTMLTable>

          {canWriteOrg && (
            <div style={{ marginTop: 14 }}>
              <Divider />
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '90px 1fr 110px 80px',
                  gap: 8,
                  marginTop: 12,
                }}
              >
                <FormGroup label="Code">
                  <InputGroup
                    placeholder="Short code"
                    value={divDraft.code}
                    onChange={e =>
                      setDivDraft({ ...divDraft, code: e.target.value })
                    }
                  />
                </FormGroup>
                <FormGroup label="Division Title">
                  <InputGroup
                    placeholder="Division name"
                    value={divDraft.title}
                    onChange={e =>
                      setDivDraft({ ...divDraft, title: e.target.value })
                    }
                  />
                </FormGroup>
                <FormGroup label="Badge Color">
                  <HTMLSelect
                    fill
                    value={divDraft.color}
                    onChange={e =>
                      setDivDraft({ ...divDraft, color: e.target.value })
                    }
                  >
                    <option value="none">Neutral</option>
                    <option value="primary">Blue</option>
                    <option value="success">Green</option>
                    <option value="warning">Amber</option>
                    <option value="danger">Red</option>
                  </HTMLSelect>
                </FormGroup>
                <FormGroup label="Order">
                  <InputGroup
                    type="number"
                    value={String(divDraft.displayOrder)}
                    onChange={e =>
                      setDivDraft({
                        ...divDraft,
                        displayOrder: Number(e.target.value) || 0,
                      })
                    }
                  />
                </FormGroup>
              </div>
              <Button
                intent="primary"
                icon="plus"
                text="Add / Update Division"
                disabled={!divDraft.title.trim() || busy}
                onClick={handleSaveFunctionalDivision}
              />
            </div>
          )}
        </DialogBody>
        <DialogFooter
          actions={
            <Button
              text="Close"
              onClick={() => setDivisionsDialogOpen(false)}
            />
          }
        />
      </Dialog>

      <Dialog
        isOpen={unitDialogOpen}
        onClose={() => setUnitDialogOpen(false)}
        title="Create Vertical Squad or Stream"
      >
        <DialogBody>
          <FormGroup label="Unit Type">
            <HTMLSelect
              fill
              value={unitDraft.unitType}
              onChange={e =>
                setUnitDraft({
                  ...unitDraft,
                  unitType: e.target.value as OrgUnitType,
                })
              }
            >
              <option value="squad">Vertical Squad</option>
              <option value="stream">Value Stream / Tribe</option>
              <option value="division">Org Division</option>
              <option value="department">Department</option>
            </HTMLSelect>
          </FormGroup>
          <FormGroup label="Title">
            <InputGroup
              value={unitDraft.title}
              onChange={e =>
                setUnitDraft({ ...unitDraft, title: e.target.value })
              }
              placeholder="e.g. Payment Platform Squad"
            />
          </FormGroup>
          <FormGroup label="Slug (optional)">
            <InputGroup
              value={unitDraft.slug}
              onChange={e =>
                setUnitDraft({ ...unitDraft, slug: e.target.value })
              }
              placeholder="auto-generated from title"
            />
          </FormGroup>
          {unitDraft.unitType === 'squad' && (
            <FormGroup label="Parent Stream / Org Unit">
              <HTMLSelect
                fill
                value={unitDraft.parentSlug}
                onChange={e =>
                  setUnitDraft({ ...unitDraft, parentSlug: e.target.value })
                }
              >
                <option value="">None (Independent Squad)</option>
                {graph.streams.map(st => (
                  <option key={st.slug} value={st.slug}>
                    {st.title}
                  </option>
                ))}
              </HTMLSelect>
            </FormGroup>
          )}
          <FormGroup label="GitLab Group Path">
            <InputGroup
              value={unitDraft.gitlabGroupPath}
              onChange={e =>
                setUnitDraft({
                  ...unitDraft,
                  gitlabGroupPath: e.target.value,
                })
              }
              placeholder="e.g. banking/payments"
            />
          </FormGroup>
          <FormGroup label="Jira Project Key">
            <InputGroup
              value={unitDraft.jiraProjectKey}
              onChange={e =>
                setUnitDraft({ ...unitDraft, jiraProjectKey: e.target.value })
              }
              placeholder="e.g. PAY"
            />
          </FormGroup>
        </DialogBody>
        <DialogFooter
          actions={
            <>
              <Button text="Cancel" onClick={() => setUnitDialogOpen(false)} />
              <Button
                intent="primary"
                text="Save"
                disabled={!unitDraft.title.trim() || busy}
                onClick={handleSaveOrgUnit}
              />
            </>
          }
        />
      </Dialog>

      <Dialog
        isOpen={systemDialogOpen}
        onClose={() => setSystemDialogOpen(false)}
        title="Create Architecture System"
      >
        <DialogBody>
          <FormGroup label="System Title">
            <InputGroup
              value={systemDraft.title}
              onChange={e =>
                setSystemDraft({ ...systemDraft, title: e.target.value })
              }
              placeholder="e.g. Core Payments"
            />
          </FormGroup>
          <FormGroup label="Domain">
            <HTMLSelect
              fill
              value={systemDraft.domainSlug}
              onChange={e =>
                setSystemDraft({ ...systemDraft, domainSlug: e.target.value })
              }
            >
              <option value="">Unassigned Domain</option>
              {graph.domains.map(d => (
                <option key={d.slug} value={d.slug}>
                  {d.title}
                </option>
              ))}
            </HTMLSelect>
          </FormGroup>
          <FormGroup label="Owner Squad">
            <HTMLSelect
              fill
              value={systemDraft.ownerUnitSlug}
              onChange={e =>
                setSystemDraft({
                  ...systemDraft,
                  ownerUnitSlug: e.target.value,
                })
              }
            >
              <option value="">Unassigned</option>
              {graph.squads.map(sq => (
                <option key={sq.slug} value={sq.slug}>
                  {sq.title}
                </option>
              ))}
            </HTMLSelect>
          </FormGroup>
          <FormGroup label="Description">
            <InputGroup
              value={systemDraft.description}
              onChange={e =>
                setSystemDraft({ ...systemDraft, description: e.target.value })
              }
            />
          </FormGroup>
        </DialogBody>
        <DialogFooter
          actions={
            <>
              <Button
                text="Cancel"
                onClick={() => setSystemDialogOpen(false)}
              />
              <Button
                intent="primary"
                text="Save System"
                disabled={!systemDraft.title.trim() || busy}
                onClick={handleSaveSystem}
              />
            </>
          }
        />
      </Dialog>

      <Dialog
        isOpen={ruleDialogOpen}
        onClose={() => setRuleDialogOpen(false)}
        title="Create Ownership Mapping Rule"
      >
        <DialogBody>
          <FormGroup label="Match Type">
            <HTMLSelect
              fill
              value={ruleDraft.matchType}
              onChange={e =>
                setRuleDraft({
                  ...ruleDraft,
                  matchType: e.target.value as OwnershipMatchType,
                })
              }
            >
              <option value="gitlab_path_glob">GitLab Path Glob</option>
              <option value="exact_component">Exact Component Slug</option>
              <option value="component_prefix">Component Name Prefix</option>
              <option value="gitlab_group">GitLab Group Prefix</option>
            </HTMLSelect>
          </FormGroup>
          <FormGroup label="Pattern">
            <InputGroup
              value={ruleDraft.pattern}
              onChange={e =>
                setRuleDraft({ ...ruleDraft, pattern: e.target.value })
              }
              placeholder="e.g. banking/payments/**"
            />
          </FormGroup>
          <FormGroup label="Owner Squad">
            <HTMLSelect
              fill
              value={ruleDraft.ownerUnitSlug}
              onChange={e =>
                setRuleDraft({ ...ruleDraft, ownerUnitSlug: e.target.value })
              }
            >
              <option value="">Unassigned</option>
              {graph.squads.map(sq => (
                <option key={sq.slug} value={sq.slug}>
                  {sq.title}
                </option>
              ))}
            </HTMLSelect>
          </FormGroup>
          <FormGroup label="Target System">
            <HTMLSelect
              fill
              value={ruleDraft.systemSlug}
              onChange={e =>
                setRuleDraft({ ...ruleDraft, systemSlug: e.target.value })
              }
            >
              <option value="">Unassigned</option>
              {graph.systems
                .filter(s => s.slug !== UNASSIGNED_SYSTEM_SLUG)
                .map(s => (
                  <option key={s.slug} value={s.slug}>
                    {s.title}
                  </option>
                ))}
            </HTMLSelect>
          </FormGroup>
          <FormGroup label="Priority (lower wins)">
            <InputGroup
              type="number"
              value={String(ruleDraft.priority)}
              onChange={e =>
                setRuleDraft({
                  ...ruleDraft,
                  priority: Number(e.target.value) || 100,
                })
              }
            />
          </FormGroup>
        </DialogBody>
        <DialogFooter
          actions={
            <>
              <Button text="Cancel" onClick={() => setRuleDialogOpen(false)} />
              <Button
                intent="primary"
                text="Create Rule"
                disabled={!ruleDraft.pattern.trim() || busy}
                onClick={handleCreateRule}
              />
            </>
          }
        />
      </Dialog>
    </div>
  );
};
