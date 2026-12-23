import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import {
  Button,
  ButtonGroup,
  Callout,
  Card,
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
  Tab,
  Tabs,
  Tag,
  Tree,
  TreeNodeInfo,
} from '@blueprintjs/core';
import { Entity } from '@backstage/catalog-model';
import { useApi } from '@backstage/frontend-plugin-api';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import { createPermission } from '@backstage/plugin-permission-common';
import { usePermission } from '@backstage/plugin-permission-react';
import {
  ArchDomainRecord,
  ArchSystemRecord,
  AuditEventRecord,
  DiscoveredPermissionDescriptor,
  formatUnknownErrorLog,
  GovernanceSummaryStats,
  LOADING_DEADLINE_MS,
  LegacyMigrationSummary,
  OrgMemberRole,
  OrgMembershipRecord,
  OrgUnitRecord,
  OrgUnitType,
  OrgUserRecord,
  OwnershipMatchType,
  OwnershipRuleRecord,
  RbacPolicyEffect,
  RbacRoleRecord,
  withLoadingDeadline,
} from '@internal/shared-types';
import { orgGovernanceApiRef, RbacMatrixSnapshot } from './api';

const orgWritePerm = createPermission({
  name: 'org.governance.org.write',
  attributes: { action: 'update' },
});
const ownershipWritePerm = createPermission({
  name: 'org.governance.ownership.write',
  attributes: { action: 'update' },
});
const rbacWritePerm = createPermission({
  name: 'org.governance.rbac.write',
  attributes: { action: 'update' },
});
const migrationExecPerm = createPermission({
  name: 'org.governance.migration.execute',
  attributes: { action: 'create' },
});

const TAB_KEYS = ['org', 'ownership', 'rbac', 'audit'] as const;
type GovernanceTabKey = (typeof TAB_KEYS)[number];

export const OrgGovernancePage = () => {
  const governanceApi = useApi(orgGovernanceApiRef);
  const catalogApi = useApi(catalogApiRef);
  const [searchParams, setSearchParams] = useSearchParams();

  const { allowed: canWriteOrg } = usePermission({ permission: orgWritePerm });
  const { allowed: canWriteOwnership } = usePermission({
    permission: ownershipWritePerm,
  });
  const { allowed: canWriteRbac } = usePermission({
    permission: rbacWritePerm,
  });
  const { allowed: canExecMigration } = usePermission({
    permission: migrationExecPerm,
  });

  const initialTab = useMemo<GovernanceTabKey>(() => {
    const raw = searchParams.get('tab');
    if (raw && (TAB_KEYS as readonly string[]).includes(raw)) {
      return raw as GovernanceTabKey;
    }
    return 'org';
  }, [searchParams]);

  const [activeTab, setActiveTab] = useState<GovernanceTabKey>(initialTab);

  useEffect(() => {
    const raw = searchParams.get('tab');
    if (
      raw &&
      (TAB_KEYS as readonly string[]).includes(raw) &&
      raw !== activeTab
    ) {
      setActiveTab(raw as GovernanceTabKey);
    }
  }, [searchParams, activeTab]);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorLog, setErrorLog] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [summary, setSummary] = useState<GovernanceSummaryStats | null>(null);
  const [units, setUnits] = useState<OrgUnitRecord[]>([]);
  const [users, setUsers] = useState<OrgUserRecord[]>([]);
  const [memberships, setMemberships] = useState<OrgMembershipRecord[]>([]);
  const [domains, setDomains] = useState<ArchDomainRecord[]>([]);
  const [systems, setSystems] = useState<ArchSystemRecord[]>([]);
  const [rules, setRules] = useState<OwnershipRuleRecord[]>([]);
  const [unmatchedEntities, setUnmatchedEntities] = useState<Entity[]>([]);
  const [rbacMatrix, setRbacMatrix] = useState<RbacMatrixSnapshot | null>(null);
  const [auditEvents, setAuditEvents] = useState<AuditEventRecord[]>([]);
  const [migrationRuns, setMigrationRuns] = useState<LegacyMigrationSummary[]>(
    [],
  );

  // Org & Squads state
  const [selectedUnitSlug, setSelectedUnitSlug] = useState<string>('');
  const [expandedSlugs, setExpandedSlugs] = useState<Set<string>>(new Set());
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
  const [newMemberUserSlug, setNewMemberUserSlug] = useState('');
  const [newMemberRole, setNewMemberRole] = useState<OrgMemberRole>('member');
  const [userSearch, setUserSearch] = useState('');
  const [editingUser, setEditingUser] = useState<OrgUserRecord | null>(null);
  const [userGitlabHandle, setUserGitlabHandle] = useState('');
  const [userEnabled, setUserEnabled] = useState(true);

  // Ownership & Triage state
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
  const [claimTargetName, setClaimTargetName] = useState<string | null>(null);
  const [claimOwnerUnit, setClaimOwnerUnit] = useState<string>('');
  const [claimSystemSlug, setClaimSystemSlug] = useState<string>('');

  // RBAC state
  const [selectedRoleSlug, setSelectedRoleSlug] = useState<string>('developer');
  const [draftPolicies, setDraftPolicies] = useState<
    Record<string, RbacPolicyEffect | 'inherit'>
  >({});
  const [policiesDirty, setPoliciesDirty] = useState(false);
  const [newRoleTitle, setNewRoleTitle] = useState('');
  const [newRoleDescription, setNewRoleDescription] = useState('');
  const [roleDialogOpen, setRoleDialogOpen] = useState(false);
  const [newSubjectRef, setNewSubjectRef] = useState('');
  const [permPluginFilter, setPermPluginFilter] = useState('all');

  // Audit state
  const [auditActorFilter, setAuditActorFilter] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditResultFilter, setAuditResultFilter] = useState('all');
  const [previewAuditEvent, setPreviewAuditEvent] =
    useState<AuditEventRecord | null>(null);

  const loadAll = useCallback(async () => {
    const startedAt = Date.now();
    setLoading(true);
    setError(null);
    setErrorLog(null);
    try {
      const [
        sumRes,
        unitsRes,
        usersRes,
        memRes,
        domRes,
        sysRes,
        rulesRes,
        matrixRes,
        auditRes,
        migRes,
        catRes,
      ] = await withLoadingDeadline(
        Promise.all([
          governanceApi.getSummary(),
          governanceApi.listOrgUnits(),
          governanceApi.listOrgUsers(),
          governanceApi.listMemberships(),
          governanceApi.listDomains(),
          governanceApi.listSystems(),
          governanceApi.listOwnershipRules(),
          governanceApi.getRbacMatrix(),
          governanceApi.listAuditEvents({ limit: 150 }),
          governanceApi
            .listMigrationRuns()
            .catch(() => [] as LegacyMigrationSummary[]),
          catalogApi
            .getEntities({ filter: { kind: 'Component' } })
            .catch(() => ({ items: [] as Entity[] })),
        ]),
        {
          label: 'Governance & RBAC · Load Control Plane',
          deadlineMs: LOADING_DEADLINE_MS,
        },
      );

      setSummary(sumRes);
      setUnits(unitsRes);
      setUsers(usersRes);
      setMemberships(memRes);
      setDomains(domRes);
      setSystems(sysRes);
      setRules(rulesRes);
      setRbacMatrix(matrixRes);
      setAuditEvents(auditRes);
      setMigrationRuns(migRes);

      const unmatched = catRes.items.filter(e => {
        const ann = e.metadata.annotations ?? {};
        const owner = String(e.spec?.owner ?? '');
        return (
          ann['idp.internal/reconciliation-status'] === 'unmatched' ||
          ann['idp.internal/provenance'] === 'observed' ||
          !owner ||
          owner.includes('unassigned')
        );
      });
      setUnmatchedEntities(unmatched);

      setExpandedSlugs(
        new Set(
          unitsRes
            .filter(u => u.unitType !== 'squad')
            .map(u => u.slug),
        ),
      );

      if (unitsRes.length > 0) {
        setSelectedUnitSlug(prev => {
          if (prev) return prev;
          const firstSquad =
            unitsRes.find(u => u.unitType === 'squad') ?? unitsRes[0];
          return firstSquad.slug;
        });
      }

      if (matrixRes.roles.length > 0) {
        setSelectedRoleSlug(prev => {
          const found = matrixRes.roles.find(r => r.roleSlug === prev);
          return found ? found.roleSlug : matrixRes.roles[0].roleSlug;
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Governance & RBAC · Load Control Plane',
          elapsedMs: Date.now() - startedAt,
          deadlineMs: LOADING_DEADLINE_MS,
        }),
      );
    } finally {
      setLoading(false);
    }
  }, [governanceApi, catalogApi]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!rbacMatrix || !selectedRoleSlug) return;
    const next: Record<string, RbacPolicyEffect | 'inherit'> = {};
    for (const perm of rbacMatrix.permissions) {
      next[perm.name] = 'inherit';
    }
    for (const pol of rbacMatrix.policies) {
      if (pol.roleSlug === selectedRoleSlug) {
        next[pol.permissionName] = pol.effect;
      }
    }
    setDraftPolicies(next);
    setPoliciesDirty(false);
  }, [rbacMatrix, selectedRoleSlug]);

  const handleTabChange = (next: GovernanceTabKey) => {
    setActiveTab(next);
    const params = new URLSearchParams(searchParams);
    params.set('tab', next);
    setSearchParams(params, { replace: true });
  };

  const selectedUnit = useMemo(
    () => units.find(u => u.slug === selectedUnitSlug) ?? units[0],
    [units, selectedUnitSlug],
  );

  const selectedUnitMembers = useMemo(
    () =>
      selectedUnit
        ? memberships.filter(m => m.unitSlug === selectedUnit.slug)
        : [],
    [memberships, selectedUnit],
  );

  const userBySlug = useMemo(() => {
    const map = new Map<string, OrgUserRecord>();
    for (const u of users) map.set(u.userSlug, u);
    return map;
  }, [users]);

  const orgTreeNodes = useMemo<TreeNodeInfo<OrgUnitRecord>[]>(() => {
    const byParent = new Map<string, OrgUnitRecord[]>();
    for (const unit of units) {
      const key = unit.parentSlug ?? '__root__';
      const arr = byParent.get(key) ?? [];
      arr.push(unit);
      byParent.set(key, arr);
    }
    const buildNodes = (parentKey: string): TreeNodeInfo<OrgUnitRecord>[] => {
      const children = byParent.get(parentKey) ?? [];
      return children.map(unit => {
        const childNodes = buildNodes(unit.slug);
        let icon: 'office' | 'folder-close' | 'people' = 'people';
        if (unit.unitType === 'division') icon = 'office';
        else if (unit.unitType === 'department') icon = 'folder-close';
        return {
          id: unit.slug,
          label: unit.title,
          icon,
          isSelected: selectedUnit?.slug === unit.slug,
          isExpanded: expandedSlugs.has(unit.slug),
          secondaryLabel: (
            <Tag minimal style={{ fontSize: 10 }}>
              {unit.unitType}
            </Tag>
          ),
          nodeData: unit,
          childNodes: childNodes.length > 0 ? childNodes : undefined,
        };
      });
    };
    const roots = buildNodes('__root__');
    if (roots.length > 0) return roots;
    return units.map(u => ({
      id: u.slug,
      label: u.title,
      icon: 'people',
      isSelected: selectedUnit?.slug === u.slug,
      nodeData: u,
    }));
  }, [units, selectedUnit, expandedSlugs]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users.slice(0, 50);
    return users
      .filter(u =>
        `${u.userSlug} ${u.displayName} ${u.email ?? ''} ${
          u.gitlabUsername ?? ''
        }`
          .toLowerCase()
          .includes(q),
      )
      .slice(0, 50);
  }, [users, userSearch]);

  const selectedRole: RbacRoleRecord | undefined = useMemo(
    () => rbacMatrix?.roles.find(r => r.roleSlug === selectedRoleSlug),
    [rbacMatrix, selectedRoleSlug],
  );

  const selectedRoleSubjects = useMemo(
    () =>
      (rbacMatrix?.subjects ?? []).filter(s => s.roleSlug === selectedRoleSlug),
    [rbacMatrix, selectedRoleSlug],
  );

  const availablePlugins = useMemo(() => {
    const set = new Set<string>();
    for (const p of rbacMatrix?.permissions ?? []) set.add(p.pluginId);
    return Array.from(set).sort();
  }, [rbacMatrix]);

  const groupedPermissions = useMemo(() => {
    const groups = new Map<string, DiscoveredPermissionDescriptor[]>();
    for (const perm of rbacMatrix?.permissions ?? []) {
      if (permPluginFilter !== 'all' && perm.pluginId !== permPluginFilter) {
        continue;
      }
      const list = groups.get(perm.pluginId) ?? [];
      list.push(perm);
      groups.set(perm.pluginId, list);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [rbacMatrix, permPluginFilter]);

  const filteredAuditEvents = useMemo(() => {
    return auditEvents.filter(ev => {
      if (
        auditActorFilter.trim() &&
        !ev.actor.toLowerCase().includes(auditActorFilter.trim().toLowerCase())
      ) {
        return false;
      }
      if (
        auditActionFilter.trim() &&
        !ev.action
          .toLowerCase()
          .includes(auditActionFilter.trim().toLowerCase())
      ) {
        return false;
      }
      if (auditResultFilter !== 'all' && ev.result !== auditResultFilter) {
        return false;
      }
      return true;
    });
  }, [
    auditEvents,
    auditActorFilter,
    auditActionFilter,
    auditResultFilter,
  ]);

  // Actions
  const handleSaveUnit = async () => {
    if (!unitDraft.slug.trim() || !unitDraft.title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await governanceApi.upsertOrgUnit(unitDraft.slug.trim(), {
        title: unitDraft.title.trim(),
        unitType: unitDraft.unitType,
        parentSlug: unitDraft.parentSlug || null,
        defaultDomainSlug: unitDraft.defaultDomainSlug || null,
        gitlabGroupPath: unitDraft.gitlabGroupPath || null,
        jiraProjectKey: unitDraft.jiraProjectKey || null,
      });
      setUnitDialogOpen(false);
      setNotice(`Saved org unit '${unitDraft.slug.trim()}'.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Governance & RBAC Action',
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAddMembership = async () => {
    if (!selectedUnit || !newMemberUserSlug) return;
    setBusy(true);
    setError(null);
    try {
      await governanceApi.upsertMembership({
        unitSlug: selectedUnit.slug,
        userSlug: newMemberUserSlug,
        memberRole: newMemberRole,
      });
      setNewMemberUserSlug('');
      setNotice(`Assigned ${newMemberUserSlug} to ${selectedUnit.title}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Governance & RBAC Action',
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMembership = async (unitSlug: string, userSlug: string) => {
    setBusy(true);
    try {
      await governanceApi.deleteMembership(unitSlug, userSlug);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Governance & RBAC Action',
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSaveUserMapping = async () => {
    if (!editingUser) return;
    setBusy(true);
    try {
      await governanceApi.upsertOrgUser(editingUser.userSlug, {
        displayName: editingUser.displayName,
        email: editingUser.email,
        gitlabUsername: userGitlabHandle.trim() || null,
        enabled: userEnabled,
      });
      setEditingUser(null);
      setNotice(`Updated user '${editingUser.userSlug}'.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Governance & RBAC Action',
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRule = async () => {
    if (!ruleDraft.pattern.trim()) return;
    setBusy(true);
    try {
      const contributorRefs = ruleDraft.contributorRefsText
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
      await governanceApi.createOwnershipRule({
        matchType: ruleDraft.matchType,
        pattern: ruleDraft.pattern.trim(),
        ownerUnitSlug: ruleDraft.ownerUnitSlug || null,
        systemSlug: ruleDraft.systemSlug || null,
        contributorRefs,
        priority: Number(ruleDraft.priority) || 100,
      });
      setRuleDialogOpen(false);
      setNotice('Created ownership rule.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Governance & RBAC Action',
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRule = async (id: number) => {
    setBusy(true);
    try {
      await governanceApi.deleteOwnershipRule(id);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Governance & RBAC Action',
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleClaimUnmatched = async () => {
    if (!claimTargetName || !claimOwnerUnit) return;
    setBusy(true);
    try {
      await governanceApi.claimWorkload(claimTargetName, {
        owner: `group:default/${claimOwnerUnit}`,
        system: claimSystemSlug
          ? `system:default/${claimSystemSlug}`
          : undefined,
      });
      setClaimTargetName(null);
      setNotice(`Claimed '${claimTargetName}' for ${claimOwnerUnit}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Governance & RBAC Action',
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRolePolicies = async () => {
    if (!selectedRoleSlug) return;
    setBusy(true);
    setError(null);
    try {
      const policies = Object.entries(draftPolicies)
        .filter(
          (entry): entry is [string, RbacPolicyEffect] =>
            entry[1] !== 'inherit',
        )
        .map(([permissionName, effect]) => ({ permissionName, effect }));
      await governanceApi.setRolePolicies(selectedRoleSlug, policies);
      setPoliciesDirty(false);
      setNotice(`Saved RBAC policies for role '${selectedRoleSlug}'.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Governance & RBAC Action',
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRole = async () => {
    if (!newRoleTitle.trim()) return;
    setBusy(true);
    try {
      const created = await governanceApi.createRole({
        title: newRoleTitle.trim(),
        description: newRoleDescription.trim() || null,
      });
      setRoleDialogOpen(false);
      setNewRoleTitle('');
      setNewRoleDescription('');
      setSelectedRoleSlug(created.roleSlug);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Governance & RBAC Action',
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAddRoleSubject = async () => {
    if (!selectedRoleSlug || !newSubjectRef.trim()) return;
    setBusy(true);
    try {
      await governanceApi.addRoleSubject(
        selectedRoleSlug,
        newSubjectRef.trim(),
      );
      setNewSubjectRef('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Governance & RBAC Action',
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveRoleSubject = async (subjectRef: string) => {
    if (!selectedRoleSlug) return;
    setBusy(true);
    try {
      await governanceApi.removeRoleSubject(selectedRoleSlug, subjectRef);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Governance & RBAC Action',
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRunMigration = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await governanceApi.runLegacyMigration(true);
      setNotice(`Legacy migration status: ${res.status}`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Governance & RBAC Action',
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="idp-page">
      <div className="idp-toolbar">
        <div className="idp-toolbar-left">
          <h1 className="idp-page-title">Platform Governance &amp; RBAC</h1>
          <Tag minimal intent="primary">
            Squads: {summary?.squadCount ?? 0}
          </Tag>
          <Tag minimal>Systems: {summary?.systemCount ?? 0}</Tag>
          <Tag minimal>Roles: {summary?.roleCount ?? 0}</Tag>
        </div>

        <div className="idp-toolbar-right">
          {canExecMigration && (
            <Button
              size="small"
              variant="outlined"
              icon="play"
              disabled={busy}
              onClick={handleRunMigration}
            >
              Run Legacy Sync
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
                  maxHeight: 200,
                  overflow: 'auto',
                  fontSize: 11.5,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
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

      {summary && (
        <div className="idp-kpi-grid">
          <Card className="idp-kpi-card">
            <div className="idp-kpi-label">Org Units &amp; Squads</div>
            <div className="idp-kpi-value">
              {summary.unitCount} ({summary.squadCount} squads)
            </div>
          </Card>
          <Card className="idp-kpi-card">
            <div className="idp-kpi-label">JIT / Provisioned Users</div>
            <div className="idp-kpi-value">{summary.userCount}</div>
          </Card>
          <Card className="idp-kpi-card">
            <div className="idp-kpi-label">Domains / Systems</div>
            <div className="idp-kpi-value">
              {summary.domainCount} / {summary.systemCount}
            </div>
          </Card>
          <Card className="idp-kpi-card">
            <div className="idp-kpi-label">Governed Inventory</div>
            <div className="idp-kpi-value" style={{ fontSize: 16 }}>
              {summary.brownfieldComponentCount} comps ·{' '}
              {summary.brownfieldApiCount} APIs
            </div>
          </Card>
        </div>
      )}

      <div style={{ marginBottom: 12 }}>
        <Tabs
          id="idp-governance-tabs"
          selectedTabId={activeTab}
          onChange={id => handleTabChange(id as GovernanceTabKey)}
        >
          <Tab id="org" title="Org & Squads" icon="diagram-tree" />
          <Tab
            id="ownership"
            title={`Ownership & Triage (${unmatchedEntities.length})`}
            icon="endorsed"
          />
          <Tab
            id="rbac"
            title="Roles & Permissions Matrix"
            icon="shield"
          />
          <Tab
            id="audit"
            title={`Audit Logs (${auditEvents.length})`}
            icon="history"
          />
        </Tabs>
      </div>

      {/* TAB 1: ORG & SQUADS */}
      {activeTab === 'org' && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(260px, 1fr) minmax(0, 2fr)',
            gap: 12,
            alignItems: 'start',
          }}
        >
          <Section
            compact
            title={`Hierarchy (${units.length})`}
            rightElement={
              canWriteOrg ? (
                <Button
                  size="small"
                  intent="primary"
                  icon="plus"
                  onClick={() => {
                    setUnitDraft({
                      slug: '',
                      title: '',
                      unitType: 'squad',
                      parentSlug: selectedUnit?.slug ?? '',
                      defaultDomainSlug: domains[0]?.slug ?? '',
                      gitlabGroupPath: '',
                      jiraProjectKey: '',
                    });
                    setUnitDialogOpen(true);
                  }}
                >
                  New Unit
                </Button>
              ) : undefined
            }
          >
            <SectionCard padded>
              <Tree<OrgUnitRecord>
                contents={orgTreeNodes}
                onNodeClick={node => setSelectedUnitSlug(String(node.id))}
                onNodeExpand={node => {
                  setExpandedSlugs(prev => new Set(prev).add(String(node.id)));
                }}
                onNodeCollapse={node => {
                  setExpandedSlugs(prev => {
                    const next = new Set(prev);
                    next.delete(String(node.id));
                    return next;
                  });
                }}
              />
            </SectionCard>
          </Section>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Section
              compact
              title={
                selectedUnit
                  ? `${selectedUnit.title} — Members (${selectedUnitMembers.length})`
                  : 'Squad Members'
              }
              subtitle={
                selectedUnit
                  ? `Slug: ${selectedUnit.slug}${
                      selectedUnit.parentSlug
                        ? ` · Parent: ${selectedUnit.parentSlug}`
                        : ''
                    }${
                      selectedUnit.defaultDomainSlug
                        ? ` · Domain: ${selectedUnit.defaultDomainSlug}`
                        : ''
                    }`
                  : undefined
              }
              rightElement={
                canWriteOrg && selectedUnit ? (
                  <Button
                    size="small"
                    variant="outlined"
                    icon="edit"
                    onClick={() => {
                      setUnitDraft({
                        slug: selectedUnit.slug,
                        title: selectedUnit.title,
                        unitType: selectedUnit.unitType,
                        parentSlug: selectedUnit.parentSlug ?? '',
                        defaultDomainSlug:
                          selectedUnit.defaultDomainSlug ?? '',
                        gitlabGroupPath: selectedUnit.gitlabGroupPath ?? '',
                        jiraProjectKey: selectedUnit.jiraProjectKey ?? '',
                      });
                      setUnitDialogOpen(true);
                    }}
                  >
                    Edit Unit
                  </Button>
                ) : undefined
              }
            >
              <SectionCard padded>
                {canWriteOrg && selectedUnit && (
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 6,
                      marginBottom: 10,
                    }}
                  >
                    <HTMLSelect
                      aria-label="Select member user"
                      value={newMemberUserSlug}
                      onChange={e => setNewMemberUserSlug(e.target.value)}
                    >
                      <option value="">Select user...</option>
                      {users.map(u => (
                        <option key={u.userSlug} value={u.userSlug}>
                          {u.displayName} ({u.userSlug})
                        </option>
                      ))}
                    </HTMLSelect>
                    <HTMLSelect
                      aria-label="Select member role"
                      value={newMemberRole}
                      onChange={e =>
                        setNewMemberRole(e.target.value as OrgMemberRole)
                      }
                    >
                      <option value="member">member</option>
                      <option value="tech_lead">tech_lead</option>
                      <option value="squad_lead">squad_lead</option>
                      <option value="po">po</option>
                    </HTMLSelect>
                    <Button
                      size="small"
                      intent="primary"
                      icon="plus"
                      disabled={!newMemberUserSlug || busy}
                      onClick={handleAddMembership}
                    >
                      Assign Member
                    </Button>
                  </div>
                )}

                <div className="idp-table-wrap">
                  <HTMLTable compact striped>
                    <thead>
                      <tr>
                        <th>User</th>
                        <th>Role</th>
                        <th>GitLab Handle</th>
                        {canWriteOrg && (
                          <th style={{ textAlign: 'right' }}>Action</th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {selectedUnitMembers.map(m => {
                        const u = userBySlug.get(m.userSlug);
                        return (
                          <tr key={`${m.unitSlug}-${m.userSlug}`}>
                            <td>
                              <strong>{u?.displayName ?? m.userSlug}</strong>
                              <span
                                className="idp-mono"
                                style={{
                                  marginLeft: 6,
                                  color: 'var(--idp-fg-muted)',
                                }}
                              >
                                {u?.email ?? m.userSlug}
                              </span>
                            </td>
                            <td>
                              <Tag
                                minimal
                                intent={
                                  m.memberRole === 'squad_lead' ||
                                  m.memberRole === 'tech_lead'
                                    ? 'primary'
                                    : 'none'
                                }
                              >
                                {m.memberRole}
                              </Tag>
                            </td>
                            <td className="idp-mono">
                              {u?.gitlabUsername
                                ? `@${u.gitlabUsername}`
                                : '—'}
                            </td>
                            {canWriteOrg && (
                              <td style={{ textAlign: 'right' }}>
                                <Button
                                  size="small"
                                  variant="minimal"
                                  intent="danger"
                                  icon="trash"
                                  aria-label={`Remove ${m.userSlug}`}
                                  onClick={() =>
                                    handleRemoveMembership(
                                      m.unitSlug,
                                      m.userSlug,
                                    )
                                  }
                                />
                              </td>
                            )}
                          </tr>
                        );
                      })}
                      {selectedUnitMembers.length === 0 && (
                        <tr>
                          <td
                            colSpan={4}
                            style={{
                              textAlign: 'center',
                              padding: 14,
                              color: 'var(--idp-fg-muted)',
                            }}
                          >
                            No members assigned to this unit yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </HTMLTable>
                </div>
              </SectionCard>
            </Section>

            <Section
              compact
              title="Entra JIT User Directory & GitLab Identity Mapping"
              rightElement={
                <InputGroup
                  size="small"
                  leftIcon="search"
                  placeholder="Search users..."
                  value={userSearch}
                  onChange={e => setUserSearch(e.target.value)}
                />
              }
            >
              <div className="idp-table-wrap" style={{ border: 0 }}>
                <HTMLTable compact interactive striped>
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Email</th>
                      <th>Entra OID</th>
                      <th>GitLab</th>
                      <th>Status</th>
                      {canWriteOrg && (
                        <th style={{ textAlign: 'right' }}>Map</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUsers.map(u => (
                      <tr key={u.userSlug}>
                        <td>
                          <strong>{u.displayName}</strong>{' '}
                          <span
                            className="idp-mono"
                            style={{ color: 'var(--idp-fg-muted)' }}
                          >
                            ({u.userSlug})
                          </span>
                        </td>
                        <td>{u.email ?? '—'}</td>
                        <td className="idp-mono">
                          {u.entraOid ? `${u.entraOid.slice(0, 12)}…` : '—'}
                        </td>
                        <td className="idp-mono">
                          {u.gitlabUsername ? `@${u.gitlabUsername}` : '—'}
                        </td>
                        <td>
                          <Tag
                            minimal
                            intent={u.enabled ? 'success' : 'danger'}
                          >
                            {u.enabled ? 'Enabled' : 'Disabled'}
                          </Tag>
                        </td>
                        {canWriteOrg && (
                          <td style={{ textAlign: 'right' }}>
                            <Button
                              size="small"
                              variant="minimal"
                              icon="edit"
                              onClick={() => {
                                setEditingUser(u);
                                setUserGitlabHandle(u.gitlabUsername ?? '');
                                setUserEnabled(u.enabled);
                              }}
                            />
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </HTMLTable>
              </div>
            </Section>
          </div>
        </div>
      )}

      {/* TAB 2: OWNERSHIP & TRIAGE */}
      {activeTab === 'ownership' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Section
            compact
            title={`Deterministic Ownership Rules (${rules.length})`}
            subtitle="Evaluated by OwnershipResolutionProcessor in ascending priority order"
            rightElement={
              canWriteOwnership ? (
                <Button
                  size="small"
                  intent="primary"
                  icon="plus"
                  onClick={() => {
                    setRuleDraft({
                      matchType: 'gitlab_path_glob',
                      pattern: '',
                      ownerUnitSlug:
                        units.find(u => u.unitType === 'squad')?.slug ?? '',
                      systemSlug: systems[0]?.slug ?? '',
                      contributorRefsText: '',
                      priority: 100,
                    });
                    setRuleDialogOpen(true);
                  }}
                >
                  Add Ownership Rule
                </Button>
              ) : undefined
            }
          >
            <div className="idp-table-wrap" style={{ border: 0 }}>
              <HTMLTable compact striped>
                <thead>
                  <tr>
                    <th>Priority</th>
                    <th>Match Type</th>
                    <th>Pattern</th>
                    <th>Owner Squad</th>
                    <th>System</th>
                    <th>Contributors</th>
                    {canWriteOwnership && (
                      <th style={{ textAlign: 'right' }}>Actions</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rules.map(rule => (
                    <tr key={rule.id}>
                      <td>
                        <Tag minimal>{rule.priority}</Tag>
                      </td>
                      <td className="idp-mono">{rule.matchType}</td>
                      <td className="idp-mono">{rule.pattern}</td>
                      <td>{rule.ownerUnitSlug ?? '—'}</td>
                      <td>{rule.systemSlug ?? '—'}</td>
                      <td className="idp-mono">
                        {(rule.contributorRefs ?? []).join(', ') || '—'}
                      </td>
                      {canWriteOwnership && (
                        <td style={{ textAlign: 'right' }}>
                          <Button
                            size="small"
                            variant="minimal"
                            intent="danger"
                            icon="trash"
                            onClick={() => handleDeleteRule(rule.id)}
                          />
                        </td>
                      )}
                    </tr>
                  ))}
                  {rules.length === 0 && (
                    <tr>
                      <td
                        colSpan={7}
                        style={{
                          textAlign: 'center',
                          padding: 16,
                          color: 'var(--idp-fg-muted)',
                        }}
                      >
                        No ownership rules configured yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </HTMLTable>
            </div>
          </Section>

          <Section
            compact
            title={`Unmatched / Unassigned Triage Queue (${unmatchedEntities.length})`}
          >
            <div className="idp-table-wrap" style={{ border: 0 }}>
              <HTMLTable compact interactive striped>
                <thead>
                  <tr>
                    <th>Component</th>
                    <th>System</th>
                    <th>GitLab Path / Namespace</th>
                    <th>Current Owner</th>
                    {canWriteOwnership && (
                      <th style={{ textAlign: 'right' }}>Claim</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {unmatchedEntities.slice(0, 60).map(ent => {
                    const ann = ent.metadata.annotations ?? {};
                    return (
                      <tr key={ent.metadata.name}>
                        <td>
                          <RouterLink
                            to={`/catalog/default/component/${encodeURIComponent(
                              ent.metadata.name,
                            )}`}
                            className="idp-link"
                          >
                            {ent.metadata.name}
                          </RouterLink>
                        </td>
                        <td>{String(ent.spec?.system ?? '—')}</td>
                        <td className="idp-mono">
                          {ann['gitlab.com/project-slug'] ||
                            ann['idp.internal/k8s-namespace'] ||
                            '—'}
                        </td>
                        <td>{String(ent.spec?.owner ?? 'unassigned')}</td>
                        {canWriteOwnership && (
                          <td style={{ textAlign: 'right' }}>
                            <Button
                              size="small"
                              variant="outlined"
                              intent="primary"
                              icon="endorsed"
                              onClick={() => {
                                setClaimTargetName(ent.metadata.name);
                                setClaimOwnerUnit(
                                  units.find(u => u.unitType === 'squad')
                                    ?.slug ?? '',
                                );
                                setClaimSystemSlug(systems[0]?.slug ?? '');
                              }}
                            >
                              Claim
                            </Button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {unmatchedEntities.length === 0 && (
                    <tr>
                      <td
                        colSpan={5}
                        style={{
                          textAlign: 'center',
                          padding: 16,
                          color: 'var(--idp-fg-muted)',
                        }}
                      >
                        All catalog components have resolved squad ownership.
                      </td>
                    </tr>
                  )}
                </tbody>
              </HTMLTable>
            </div>
          </Section>
        </div>
      )}

      {/* TAB 3: ROLES & PERMISSIONS MATRIX */}
      {activeTab === 'rbac' && rbacMatrix && (
        <div>
          <Callout
            intent="primary"
            icon="shield"
            style={{ marginBottom: 12, fontSize: 12 }}
          >
            Non-overridable guardrails active: Unauthenticated deny, Production
            environment mutations blocked (SRS NFR-SEC-021), and{' '}
            <code>secret.destroy</code> permanently denied.
          </Callout>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(240px, 1fr) minmax(0, 3fr)',
              gap: 12,
              alignItems: 'start',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Section
                compact
                title="Roles"
                rightElement={
                  canWriteRbac ? (
                    <Button
                      size="small"
                      intent="primary"
                      icon="plus"
                      onClick={() => setRoleDialogOpen(true)}
                    >
                      New Role
                    </Button>
                  ) : undefined
                }
              >
                <div className="idp-table-wrap" style={{ border: 0 }}>
                  <HTMLTable compact interactive>
                    <tbody>
                      {rbacMatrix.roles.map(role => (
                        <tr
                          key={role.roleSlug}
                          className={
                            role.roleSlug === selectedRoleSlug
                              ? 'idp-table-row--selected'
                              : undefined
                          }
                          onClick={() => setSelectedRoleSlug(role.roleSlug)}
                        >
                          <td>
                            <div style={{ fontWeight: 600 }}>{role.title}</div>
                            <div
                              className="idp-mono"
                              style={{ color: 'var(--idp-fg-muted)' }}
                            >
                              {role.roleSlug}
                            </div>
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            {role.isSystem ? (
                              <Tag minimal>System</Tag>
                            ) : (
                              canWriteRbac && (
                                <Button
                                  size="small"
                                  variant="minimal"
                                  intent="danger"
                                  icon="trash"
                                  onClick={e => {
                                    e.stopPropagation();
                                    governanceApi
                                      .deleteRole(role.roleSlug)
                                      .then(() => loadAll());
                                  }}
                                />
                              )
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </HTMLTable>
                </div>
              </Section>

              <Section
                compact
                title={`Assigned Subjects (${selectedRoleSubjects.length})`}
              >
                <SectionCard padded>
                  {canWriteRbac && (
                    <div
                      style={{
                        display: 'flex',
                        gap: 6,
                        marginBottom: 8,
                      }}
                    >
                      <InputGroup
                        size="small"
                        fill
                        placeholder="group:default/squad or user:default/alice"
                        value={newSubjectRef}
                        onChange={e => setNewSubjectRef(e.target.value)}
                      />
                      <Button
                        size="small"
                        variant="outlined"
                        onClick={handleAddRoleSubject}
                        disabled={!newSubjectRef.trim() || busy}
                      >
                        Bind
                      </Button>
                    </div>
                  )}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    {selectedRoleSubjects.map(sub => (
                      <Tag
                        key={sub.subjectRef}
                        minimal
                        className="idp-mono"
                        onRemove={
                          canWriteRbac
                            ? () => handleRemoveRoleSubject(sub.subjectRef)
                            : undefined
                        }
                      >
                        {sub.subjectRef}
                      </Tag>
                    ))}
                    {selectedRoleSubjects.length === 0 && (
                      <span style={{ color: 'var(--idp-fg-muted)' }}>
                        No groups or users bound to this role.
                      </span>
                    )}
                  </div>
                </SectionCard>
              </Section>
            </div>

            <Section
              compact
              title={`2D Permission Matrix — ${
                selectedRole?.title ?? selectedRoleSlug
              }`}
              subtitle={selectedRole?.description ?? undefined}
              rightElement={
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <HTMLSelect
                    aria-label="Filter permissions by plugin"
                    value={permPluginFilter}
                    onChange={e => setPermPluginFilter(e.target.value)}
                  >
                    <option value="all">All Plugins</option>
                    {availablePlugins.map(pid => (
                      <option key={pid} value={pid}>
                        {pid}
                      </option>
                    ))}
                  </HTMLSelect>
                  {canWriteRbac && (
                    <Button
                      size="small"
                      intent="primary"
                      icon="floppy-disk"
                      disabled={!policiesDirty || busy}
                      onClick={handleSaveRolePolicies}
                    >
                      Save Policies
                    </Button>
                  )}
                </div>
              }
            >
              <div className="idp-table-wrap" style={{ border: 0 }}>
                <HTMLTable compact striped>
                  <thead>
                    <tr>
                      <th>Plugin</th>
                      <th>Permission</th>
                      <th>Scope / Resource</th>
                      <th style={{ textAlign: 'right' }}>Effect</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groupedPermissions.flatMap(([pluginId, perms]) =>
                      perms.map(perm => {
                        const current = draftPolicies[perm.name] ?? 'inherit';
                        const setEffect = (
                          next: RbacPolicyEffect | 'inherit',
                        ) => {
                          if (!canWriteRbac) return;
                          setDraftPolicies(prev => ({
                            ...prev,
                            [perm.name]: next,
                          }));
                          setPoliciesDirty(true);
                        };

                        return (
                          <tr key={perm.name}>
                            <td>
                              <Tag minimal>{pluginId}</Tag>
                            </td>
                            <td>
                              <div
                                className="idp-mono"
                                style={{ fontWeight: 600 }}
                              >
                                {perm.name}
                              </div>
                              {perm.description && (
                                <div
                                  style={{
                                    fontSize: 11,
                                    color: 'var(--idp-fg-muted)',
                                  }}
                                >
                                  {perm.description}
                                </div>
                              )}
                            </td>
                            <td>
                              {perm.resourceType ? (
                                <Tag minimal intent="primary">
                                  {perm.resourceType}
                                </Tag>
                              ) : (
                                <span style={{ color: 'var(--idp-fg-muted)' }}>
                                  global
                                </span>
                              )}
                            </td>
                            <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <ButtonGroup size="small">
                                <Button
                                  size="small"
                                  active={current === 'inherit'}
                                  disabled={!canWriteRbac}
                                  onClick={() => setEffect('inherit')}
                                >
                                  Inherit
                                </Button>
                                <Button
                                  size="small"
                                  active={current === 'allow'}
                                  intent={
                                    current === 'allow' ? 'success' : 'none'
                                  }
                                  disabled={!canWriteRbac}
                                  aria-label={`Allow ${perm.name}`}
                                  onClick={() => setEffect('allow')}
                                >
                                  Global Allow
                                </Button>
                                {perm.supportsConditionalOwner && (
                                  <Button
                                    size="small"
                                    active={current === 'conditional_owner'}
                                    intent={
                                      current === 'conditional_owner'
                                        ? 'primary'
                                        : 'none'
                                    }
                                    disabled={!canWriteRbac}
                                    aria-label={`Owner Squad Only ${perm.name}`}
                                    onClick={() =>
                                      setEffect('conditional_owner')
                                    }
                                  >
                                    Owner Squad Only
                                  </Button>
                                )}
                                <Button
                                  size="small"
                                  active={current === 'deny'}
                                  intent={
                                    current === 'deny' ? 'danger' : 'none'
                                  }
                                  disabled={!canWriteRbac}
                                  aria-label={`Deny ${perm.name}`}
                                  onClick={() => setEffect('deny')}
                                >
                                  Deny
                                </Button>
                              </ButtonGroup>
                            </td>
                          </tr>
                        );
                      }),
                    )}
                  </tbody>
                </HTMLTable>
              </div>
            </Section>
          </div>
        </div>
      )}

      {/* TAB 4: AUDIT LOGS */}
      {activeTab === 'audit' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Section
            compact
            title="Platform & Governance Audit Trail"
            rightElement={
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <InputGroup
                  size="small"
                  leftIcon="person"
                  placeholder="Filter actor..."
                  value={auditActorFilter}
                  onChange={e => setAuditActorFilter(e.target.value)}
                />
                <InputGroup
                  size="small"
                  leftIcon="filter"
                  placeholder="Filter action..."
                  value={auditActionFilter}
                  onChange={e => setAuditActionFilter(e.target.value)}
                />
                <HTMLSelect
                  aria-label="Filter audit result"
                  value={auditResultFilter}
                  onChange={e => setAuditResultFilter(e.target.value)}
                >
                  <option value="all">All Results</option>
                  <option value="SUCCESS">SUCCESS</option>
                  <option value="DENIED">DENIED</option>
                  <option value="FAILURE">FAILURE</option>
                </HTMLSelect>
              </div>
            }
          >
            <div className="idp-table-wrap" style={{ border: 0 }}>
              <HTMLTable compact interactive striped>
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Actor</th>
                    <th>Action</th>
                    <th>Target Resource</th>
                    <th>Environment</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAuditEvents.map(ev => {
                    let resultIntent: Intent = Intent.DANGER;
                    if (ev.result === 'SUCCESS') resultIntent = Intent.SUCCESS;
                    else if (ev.result === 'DENIED') {
                      resultIntent = Intent.WARNING;
                    }
                    return (
                      <tr
                        key={ev.eventId}
                        onClick={() => setPreviewAuditEvent(ev)}
                      >
                        <td className="idp-mono" style={{ whiteSpace: 'nowrap' }}>
                          {ev.occurredAt}
                        </td>
                        <td className="idp-mono">{ev.actor}</td>
                        <td className="idp-mono" style={{ fontWeight: 600 }}>
                          {ev.action}
                        </td>
                        <td className="idp-mono">
                          {ev.resourceType}:{ev.resourceId}
                        </td>
                        <td>{ev.environment}</td>
                        <td>
                          <Tag minimal intent={resultIntent}>
                            {ev.result}
                          </Tag>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredAuditEvents.length === 0 && (
                    <tr>
                      <td
                        colSpan={6}
                        style={{
                          textAlign: 'center',
                          padding: 16,
                          color: 'var(--idp-fg-muted)',
                        }}
                      >
                        No audit events matched the selected filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </HTMLTable>
            </div>
          </Section>

          {migrationRuns.length > 0 && (
            <Section compact title="Legacy Portal Migration Runs">
              <div className="idp-table-wrap" style={{ border: 0 }}>
                <HTMLTable compact striped>
                  <thead>
                    <tr>
                      <th>Run Key</th>
                      <th>Status</th>
                      <th>Started</th>
                      <th>Completed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {migrationRuns.map(run => (
                      <tr key={run.runId}>
                        <td className="idp-mono">{run.runId}</td>
                        <td>
                          <Tag minimal>{run.status}</Tag>
                        </td>
                        <td className="idp-mono">{run.startedAt}</td>
                        <td className="idp-mono">{run.finishedAt ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </HTMLTable>
              </div>
            </Section>
          )}
        </div>
      )}

      {/* Audit Event Inspector Drawer */}
      <Drawer
        isOpen={Boolean(previewAuditEvent)}
        onClose={() => setPreviewAuditEvent(null)}
        size="460px"
        title={
          previewAuditEvent
            ? `Audit Event · ${previewAuditEvent.action}`
            : 'Audit Event'
        }
        icon="history"
      >
        {previewAuditEvent && (
          <div className="idp-drawer-body">
            <Section compact title="Event Envelope">
              <SectionCard padded>
                <div className="idp-kv-grid">
                  <div className="idp-kv-key">Event ID</div>
                  <div className="idp-kv-val idp-mono">
                    {previewAuditEvent.eventId}
                  </div>
                  <div className="idp-kv-key">Timestamp</div>
                  <div className="idp-kv-val idp-mono">
                    {previewAuditEvent.occurredAt}
                  </div>
                  <div className="idp-kv-key">Actor</div>
                  <div className="idp-kv-val idp-mono">
                    {previewAuditEvent.actor}
                  </div>
                  <div className="idp-kv-key">Resource</div>
                  <div className="idp-kv-val idp-mono">
                    {previewAuditEvent.resourceType}:
                    {previewAuditEvent.resourceId}
                  </div>
                  <div className="idp-kv-key">Environment</div>
                  <div className="idp-kv-val">
                    {previewAuditEvent.environment}
                  </div>
                  <div className="idp-kv-key">Correlation ID</div>
                  <div className="idp-kv-val idp-mono">
                    {previewAuditEvent.correlationId}
                  </div>
                </div>
              </SectionCard>
            </Section>
            <Divider style={{ margin: '12px 0' }} />
            <Section compact title="Raw Event Payload">
              <SectionCard padded>
                <Pre style={{ margin: 0, fontSize: 11.5, overflow: 'auto' }}>
                  {JSON.stringify(previewAuditEvent, null, 2)}
                </Pre>
              </SectionCard>
            </Section>
          </div>
        )}
      </Drawer>

      {/* Dialog: Create/Edit Org Unit */}
      <Dialog
        isOpen={unitDialogOpen}
        onClose={() => setUnitDialogOpen(false)}
        title="Upsert Org Unit / Squad"
        icon="diagram-tree"
      >
        <DialogBody>
          <FormGroup label="Unit Slug (e.g. payment-platform)">
            <InputGroup
              value={unitDraft.slug}
              onChange={e =>
                setUnitDraft(d => ({ ...d, slug: e.target.value }))
              }
            />
          </FormGroup>
          <FormGroup label="Display Title">
            <InputGroup
              value={unitDraft.title}
              onChange={e =>
                setUnitDraft(d => ({ ...d, title: e.target.value }))
              }
            />
          </FormGroup>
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
              <option value="division">division</option>
              <option value="department">department</option>
              <option value="squad">squad</option>
            </HTMLSelect>
          </FormGroup>
          <FormGroup label="Parent Unit Slug">
            <InputGroup
              value={unitDraft.parentSlug}
              onChange={e =>
                setUnitDraft(d => ({ ...d, parentSlug: e.target.value }))
              }
            />
          </FormGroup>
          <FormGroup label="Default Domain Slug">
            <InputGroup
              value={unitDraft.defaultDomainSlug}
              onChange={e =>
                setUnitDraft(d => ({
                  ...d,
                  defaultDomainSlug: e.target.value,
                }))
              }
            />
          </FormGroup>
        </DialogBody>
        <DialogFooter
          actions={
            <>
              <Button onClick={() => setUnitDialogOpen(false)}>Cancel</Button>
              <Button
                intent="primary"
                disabled={busy}
                onClick={handleSaveUnit}
              >
                Save Unit
              </Button>
            </>
          }
        />
      </Dialog>

      {/* Dialog: Edit User Mapping */}
      <Dialog
        isOpen={Boolean(editingUser)}
        onClose={() => setEditingUser(null)}
        title={`Edit User Mapping — ${editingUser?.displayName ?? ''}`}
        icon="person"
      >
        <DialogBody>
          <FormGroup label="GitLab Username">
            <InputGroup
              value={userGitlabHandle}
              onChange={e => setUserGitlabHandle(e.target.value)}
            />
          </FormGroup>
          <Switch
            label="Account Enabled"
            checked={userEnabled}
            onChange={e => setUserEnabled(e.currentTarget.checked)}
          />
        </DialogBody>
        <DialogFooter
          actions={
            <>
              <Button onClick={() => setEditingUser(null)}>Cancel</Button>
              <Button intent="primary" onClick={handleSaveUserMapping}>
                Save
              </Button>
            </>
          }
        />
      </Dialog>

      {/* Dialog: Add Ownership Rule */}
      <Dialog
        isOpen={ruleDialogOpen}
        onClose={() => setRuleDialogOpen(false)}
        title="Add Deterministic Ownership Rule"
        icon="endorsed"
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
              <option value="exact_component">exact_component</option>
              <option value="gitlab_path_glob">gitlab_path_glob</option>
              <option value="k8s_namespace_glob">k8s_namespace_glob</option>
              <option value="argocd_project">argocd_project</option>
            </HTMLSelect>
          </FormGroup>
          <FormGroup label="Pattern (e.g. payments/* or uat-pay-*)">
            <InputGroup
              value={ruleDraft.pattern}
              onChange={e =>
                setRuleDraft(d => ({ ...d, pattern: e.target.value }))
              }
            />
          </FormGroup>
          <FormGroup label="Owner Squad Slug">
            <InputGroup
              value={ruleDraft.ownerUnitSlug}
              onChange={e =>
                setRuleDraft(d => ({ ...d, ownerUnitSlug: e.target.value }))
              }
            />
          </FormGroup>
          <FormGroup label="System Slug">
            <InputGroup
              value={ruleDraft.systemSlug}
              onChange={e =>
                setRuleDraft(d => ({ ...d, systemSlug: e.target.value }))
              }
            />
          </FormGroup>
          <FormGroup label="Contributors (comma-separated user:default/...)">
            <InputGroup
              value={ruleDraft.contributorRefsText}
              onChange={e =>
                setRuleDraft(d => ({
                  ...d,
                  contributorRefsText: e.target.value,
                }))
              }
            />
          </FormGroup>
          <FormGroup label="Priority (lower runs first)">
            <InputGroup
              type="number"
              value={String(ruleDraft.priority)}
              onChange={e =>
                setRuleDraft(d => ({
                  ...d,
                  priority: Number(e.target.value),
                }))
              }
            />
          </FormGroup>
        </DialogBody>
        <DialogFooter
          actions={
            <>
              <Button onClick={() => setRuleDialogOpen(false)}>Cancel</Button>
              <Button intent="primary" onClick={handleCreateRule}>
                Create Rule
              </Button>
            </>
          }
        />
      </Dialog>

      {/* Dialog: Claim Unmatched Workload */}
      <Dialog
        isOpen={Boolean(claimTargetName)}
        onClose={() => setClaimTargetName(null)}
        title={`Claim Component — ${claimTargetName ?? ''}`}
        icon="endorsed"
      >
        <DialogBody>
          <FormGroup label="Owner Squad">
            <HTMLSelect
              fill
              value={claimOwnerUnit}
              onChange={e => setClaimOwnerUnit(e.target.value)}
            >
              {units
                .filter(u => u.unitType === 'squad')
                .map(u => (
                  <option key={u.slug} value={u.slug}>
                    {u.title} ({u.slug})
                  </option>
                ))}
            </HTMLSelect>
          </FormGroup>
          <FormGroup label="System (optional)">
            <HTMLSelect
              fill
              value={claimSystemSlug}
              onChange={e => setClaimSystemSlug(e.target.value)}
            >
              <option value="">None</option>
              {systems.map(s => (
                <option key={s.slug} value={s.slug}>
                  {s.title} ({s.slug})
                </option>
              ))}
            </HTMLSelect>
          </FormGroup>
        </DialogBody>
        <DialogFooter
          actions={
            <>
              <Button onClick={() => setClaimTargetName(null)}>Cancel</Button>
              <Button intent="primary" onClick={handleClaimUnmatched}>
                Confirm Claim
              </Button>
            </>
          }
        />
      </Dialog>

      {/* Dialog: Create Custom Role */}
      <Dialog
        isOpen={roleDialogOpen}
        onClose={() => setRoleDialogOpen(false)}
        title="Create Custom RBAC Role"
        icon="shield"
      >
        <DialogBody>
          <FormGroup label="Role Title">
            <InputGroup
              value={newRoleTitle}
              onChange={e => setNewRoleTitle(e.target.value)}
            />
          </FormGroup>
          <FormGroup label="Description">
            <InputGroup
              value={newRoleDescription}
              onChange={e => setNewRoleDescription(e.target.value)}
            />
          </FormGroup>
        </DialogBody>
        <DialogFooter
          actions={
            <>
              <Button onClick={() => setRoleDialogOpen(false)}>Cancel</Button>
              <Button intent="primary" onClick={handleCreateRole}>
                Create Role
              </Button>
            </>
          }
        />
      </Dialog>
    </div>
  );
};
