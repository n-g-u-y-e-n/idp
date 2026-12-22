import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  Grid,
  IconButton,
  InputLabel,
  makeStyles,
  MenuItem,
  Paper,
  Select,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@material-ui/core';
import AddIcon from '@material-ui/icons/Add';
import AssignmentTurnedInIcon from '@material-ui/icons/AssignmentTurnedIn';
import DeleteOutlineIcon from '@material-ui/icons/DeleteOutline';
import EditIcon from '@material-ui/icons/Edit';
import PlayArrowIcon from '@material-ui/icons/PlayArrow';
import RefreshIcon from '@material-ui/icons/Refresh';
import SaveIcon from '@material-ui/icons/Save';
import SecurityIcon from '@material-ui/icons/Security';
import { Entity } from '@backstage/catalog-model';
import {
  Content,
  Header,
  HeaderLabel,
  Page,
  Progress,
} from '@backstage/core-components';
import { useApi } from '@backstage/frontend-plugin-api';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import { createPermission } from '@backstage/plugin-permission-common';
import { usePermission } from '@backstage/plugin-permission-react';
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
  RbacRoleRecord,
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

const useStyles = makeStyles(theme => ({
  kpiCard: {
    borderRadius: 10,
    border: `1px solid ${theme.palette.divider}`,
    backgroundColor: theme.palette.background.paper,
    height: '100%',
  },
  sectionCard: {
    borderRadius: 10,
    border: `1px solid ${theme.palette.divider}`,
    backgroundColor: theme.palette.background.paper,
    padding: 18,
    marginBottom: 18,
  },
  unitRowSelected: {
    backgroundColor: '#EEF2FF',
  },
  effectGroup: {
    display: 'inline-flex',
    gap: 4,
    flexWrap: 'wrap',
  },
  effectBtn: {
    borderRadius: 999,
    padding: '2px 10px',
    fontSize: '0.74rem',
    fontWeight: 600,
    minWidth: 0,
    textTransform: 'none',
    border: `1px solid ${theme.palette.divider}`,
  },
  effectAllow: {
    backgroundColor: '#ECFDF5',
    borderColor: '#10B981',
    color: '#047857',
  },
  effectConditional: {
    backgroundColor: '#EEF2FF',
    borderColor: '#4F46E5',
    color: '#4338CA',
  },
  effectDeny: {
    backgroundColor: '#FEF2F2',
    borderColor: '#EF4444',
    color: '#B91C1C',
  },
  effectInherit: {
    backgroundColor: theme.palette.background.paper,
    color: theme.palette.text.secondary,
  },
  guardrailBanner: {
    padding: '10px 14px',
    borderRadius: 8,
    border: '1px solid #C7D2FE',
    backgroundColor: '#EEF2FF',
    color: '#312E81',
    marginBottom: 14,
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    fontSize: '0.82rem',
  },
}));

export const OrgGovernancePage = () => {
  const classes = useStyles();
  const governanceApi = useApi(orgGovernanceApiRef);
  const catalogApi = useApi(catalogApiRef);
  const [searchParams, setSearchParams] = useSearchParams();

  const canWriteOrg = usePermission({ permission: orgWritePerm }).allowed;
  const canWriteOwnership = usePermission({
    permission: ownershipWritePerm,
  }).allowed;
  const canWriteRbac = usePermission({ permission: rbacWritePerm }).allowed;
  const canRunMigration = usePermission({
    permission: migrationExecPerm,
  }).allowed;

  const initialTabKey = (searchParams.get('tab') ?? 'org') as GovernanceTabKey;
  const initialTabIndex = Math.max(0, TAB_KEYS.indexOf(initialTabKey));
  const [tabIndex, setTabIndex] = useState<number>(initialTabIndex);

  useEffect(() => {
    const paramKey = (searchParams.get('tab') ?? 'org') as GovernanceTabKey;
    const idx = TAB_KEYS.indexOf(paramKey);
    if (idx >= 0 && idx !== tabIndex) {
      setTabIndex(idx);
    }
  }, [searchParams, tabIndex]);

  const handleTabChange = (_e: unknown, nextIdx: number) => {
    setTabIndex(nextIdx);
    const next = new URLSearchParams(searchParams);
    next.set('tab', TAB_KEYS[nextIdx] ?? 'org');
    setSearchParams(next, { replace: true });
  };

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [summary, setSummary] = useState<GovernanceSummaryStats | null>(null);
  const [units, setUnits] = useState<OrgUnitRecord[]>([]);
  const [users, setUsers] = useState<OrgUserRecord[]>([]);
  const [memberships, setMemberships] = useState<OrgMembershipRecord[]>([]);
  const [domains, setDomains] = useState<ArchDomainRecord[]>([]);
  const [systems, setSystems] = useState<ArchSystemRecord[]>([]);
  const [rules, setRules] = useState<OwnershipRuleRecord[]>([]);
  const [unclaimedEntities, setUnclaimedEntities] = useState<Entity[]>([]);
  const [rbacMatrix, setRbacMatrix] = useState<RbacMatrixSnapshot | null>(null);
  const [auditEvents, setAuditEvents] = useState<AuditEventRecord[]>([]);
  const [migrationRuns, setMigrationRuns] = useState<LegacyMigrationSummary[]>(
    [],
  );

  // Selected state across tabs
  const [selectedUnitSlug, setSelectedUnitSlug] = useState<string>('');
  const [selectedRoleSlug, setSelectedRoleSlug] = useState<string>('');

  // Tab 0 forms: Create Org Unit, Add Member, Edit User
  const [newUnitSlug, setNewUnitSlug] = useState('');
  const [newUnitTitle, setNewUnitTitle] = useState('');
  const [newUnitType, setNewUnitType] = useState<OrgUnitType>('squad');
  const [newUnitParent, setNewUnitParent] = useState('');
  const [newUnitDomain, setNewUnitDomain] = useState('');
  const [newUnitGitlab, setNewUnitGitlab] = useState('');
  const [newUnitJira, setNewUnitJira] = useState('');

  const [memberUserSlug, setMemberUserSlug] = useState('');
  const [memberRole, setMemberRole] = useState<OrgMemberRole>('member');

  const [editingUser, setEditingUser] = useState<OrgUserRecord | null>(null);
  const [editUserGitlab, setEditUserGitlab] = useState('');
  const [editUserEmail, setEditUserEmail] = useState('');
  const [editUserEnabled, setEditUserEnabled] = useState(true);
  const [migrating, setMigrating] = useState(false);

  // Tab 1 forms: Create Rule, Claim Unclaimed Component
  const [ruleMatchType, setRuleMatchType] =
    useState<OwnershipMatchType>('gitlab_path_glob');
  const [rulePattern, setRulePattern] = useState('');
  const [ruleOwnerSlug, setRuleOwnerSlug] = useState('');
  const [ruleSystemSlug, setRuleSystemSlug] = useState('');
  const [ruleContributors, setRuleContributors] = useState('');
  const [rulePriority, setRulePriority] = useState(50);

  const [claimTargetEntity, setClaimTargetEntity] = useState<Entity | null>(
    null,
  );
  const [claimSquadSlug, setClaimSquadSlug] = useState('');
  const [claimSystemSlug, setClaimSystemSlug] = useState('');

  // Tab 2 forms: RBAC Role Creator, Subject Binding, Draft Policy Map
  const [newRoleTitle, setNewRoleTitle] = useState('');
  const [newRoleDescription, setNewRoleDescription] = useState('');
  const [newSubjectRef, setNewSubjectRef] = useState('');
  const [permissionSearch, setPermissionSearch] = useState('');
  const [draftPolicies, setDraftPolicies] = useState<
    Record<string, RbacPolicyEffect | 'inherit'>
  >({});
  const [policiesDirty, setPoliciesDirty] = useState(false);
  const [savingPolicies, setSavingPolicies] = useState(false);

  // Tab 3 filters: Audit Logs
  const [auditActorFilter, setAuditActorFilter] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditResultFilter, setAuditResultFilter] = useState('all');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [
        sumRes,
        unitsRes,
        usersRes,
        memRes,
        domRes,
        sysRes,
        rulesRes,
        catRes,
        matrixRes,
        auditRes,
        migRes,
      ] = await Promise.all([
        governanceApi.getSummary(),
        governanceApi.listOrgUnits(),
        governanceApi.listOrgUsers(),
        governanceApi.listMemberships(),
        governanceApi.listDomains(),
        governanceApi.listSystems(),
        governanceApi.listOwnershipRules(),
        catalogApi
          .getEntities({ filter: { kind: 'Component' } })
          .catch(() => ({ items: [] as Entity[] })),
        governanceApi.getRbacMatrix().catch(() => null),
        governanceApi.listAuditEvents({ limit: 150 }).catch(() => []),
        governanceApi.listMigrationRuns().catch(() => []),
      ]);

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

      const unclaimed = catRes.items.filter(entity => {
        const ann = entity.metadata.annotations ?? {};
        const status = ann['idp.internal/reconciliation-status'];
        const prov = ann['idp.internal/provenance'];
        const owner = String(entity.spec?.owner ?? '').trim();
        return (
          status === 'unmatched' ||
          prov === 'observed' ||
          !owner ||
          owner === 'unassigned'
        );
      });
      setUnclaimedEntities(unclaimed);

      if (unitsRes.length > 0 && !selectedUnitSlug) {
        const firstSquad =
          unitsRes.find(u => u.unitType === 'squad') ?? unitsRes[0];
        setSelectedUnitSlug(firstSquad.slug);
        setRuleOwnerSlug(firstSquad.slug);
        setClaimSquadSlug(firstSquad.slug);
      }
      if (matrixRes && matrixRes.roles.length > 0 && !selectedRoleSlug) {
        setSelectedRoleSlug(matrixRes.roles[0].roleSlug);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [governanceApi, catalogApi, selectedUnitSlug, selectedRoleSlug]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Sync draftPolicies whenever selectedRoleSlug or rbacMatrix changes
  useEffect(() => {
    if (!rbacMatrix || !selectedRoleSlug) return;
    const nextMap: Record<string, RbacPolicyEffect | 'inherit'> = {};
    for (const perm of rbacMatrix.permissions) {
      nextMap[perm.name] = 'inherit';
    }
    for (const pol of rbacMatrix.policies) {
      if (pol.roleSlug === selectedRoleSlug) {
        nextMap[pol.permissionName] = pol.effect;
      }
    }
    setDraftPolicies(nextMap);
    setPoliciesDirty(false);
  }, [rbacMatrix, selectedRoleSlug]);

  const squads = useMemo(
    () => units.filter(u => u.unitType === 'squad'),
    [units],
  );

  const selectedUnit = useMemo(
    () => units.find(u => u.slug === selectedUnitSlug) ?? units[0],
    [units, selectedUnitSlug],
  );

  const selectedUnitMemberships = useMemo(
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

  const selectedRole: RbacRoleRecord | undefined = useMemo(
    () =>
      rbacMatrix?.roles.find(r => r.roleSlug === selectedRoleSlug) ??
      rbacMatrix?.roles[0],
    [rbacMatrix, selectedRoleSlug],
  );

  const selectedRoleSubjects = useMemo(
    () =>
      rbacMatrix && selectedRole
        ? rbacMatrix.subjects.filter(s => s.roleSlug === selectedRole.roleSlug)
        : [],
    [rbacMatrix, selectedRole],
  );

  const permissionsByPlugin = useMemo(() => {
    const grouped = new Map<string, DiscoveredPermissionDescriptor[]>();
    if (!rbacMatrix) return grouped;
    const q = permissionSearch.trim().toLowerCase();
    for (const p of rbacMatrix.permissions) {
      if (q) {
        const hay =
          `${p.name} ${p.pluginId} ${p.description ?? ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const list = grouped.get(p.pluginId) ?? [];
      list.push(p);
      grouped.set(p.pluginId, list);
    }
    return grouped;
  }, [rbacMatrix, permissionSearch]);

  const filteredAuditEvents = useMemo(() => {
    return auditEvents.filter(ev => {
      if (
        auditResultFilter !== 'all' &&
        ev.result !== auditResultFilter
      ) {
        return false;
      }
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
      return true;
    });
  }, [auditEvents, auditResultFilter, auditActorFilter, auditActionFilter]);

  // --- Handlers ---

  const handleSaveOrgUnit = async () => {
    if (!newUnitTitle.trim()) return;
    const slug = (newUnitSlug.trim() || newUnitTitle.trim())
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-');
    try {
      await governanceApi.upsertOrgUnit(slug, {
        unitType: newUnitType,
        parentSlug: newUnitParent || null,
        title: newUnitTitle.trim(),
        defaultDomainSlug: newUnitDomain || null,
        gitlabGroupPath: newUnitGitlab || null,
        jiraProjectKey: newUnitJira || null,
      });
      setNewUnitSlug('');
      setNewUnitTitle('');
      setNewUnitGitlab('');
      setNewUnitJira('');
      setNotice(`Saved ${newUnitType} "${slug}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteOrgUnit = async (slug: string) => {
    try {
      await governanceApi.deleteOrgUnit(slug);
      setNotice(`Deleted org unit "${slug}".`);
      if (selectedUnitSlug === slug) setSelectedUnitSlug('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAddMembership = async () => {
    if (!selectedUnit || !memberUserSlug) return;
    try {
      await governanceApi.upsertMembership({
        unitSlug: selectedUnit.slug,
        userSlug: memberUserSlug,
        memberRole,
      });
      setMemberUserSlug('');
      setNotice(`Updated membership in ${selectedUnit.title}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRemoveMembership = async (unitSlug: string, userSlug: string) => {
    try {
      await governanceApi.deleteMembership(unitSlug, userSlug);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveUserIdentity = async () => {
    if (!editingUser) return;
    try {
      await governanceApi.upsertOrgUser(editingUser.userSlug, {
        displayName: editingUser.displayName,
        email: editUserEmail.trim() || null,
        gitlabUsername: editUserGitlab.trim() || null,
        enabled: editUserEnabled,
      });
      setEditingUser(null);
      setNotice(`Updated identity mapping for ${editingUser.userSlug}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRunMigration = async () => {
    setMigrating(true);
    setError(null);
    try {
      const res = await governanceApi.runLegacyMigration(false);
      setNotice(
        `Legacy migration ${res.status} (run ${res.runId.slice(0, 8)}).`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setMigrating(false);
    }
  };

  const handleCreateRule = async () => {
    if (!rulePattern.trim()) return;
    const contributorRefs = ruleContributors
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    try {
      await governanceApi.createOwnershipRule({
        matchType: ruleMatchType,
        pattern: rulePattern.trim(),
        ownerUnitSlug: ruleOwnerSlug || null,
        systemSlug: ruleSystemSlug || null,
        contributorRefs,
        priority: Number(rulePriority) || 50,
      });
      setRulePattern('');
      setRuleContributors('');
      setNotice('Created ownership reconciliation rule.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteRule = async (id: number) => {
    try {
      await governanceApi.deleteOwnershipRule(id);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleConfirmClaim = async () => {
    if (!claimTargetEntity || !claimSquadSlug) return;
    try {
      await governanceApi.claimWorkload(claimTargetEntity.metadata.name, {
        owner: `group:default/${claimSquadSlug}`,
        system: claimSystemSlug || undefined,
      });
      setNotice(
        `Claimed "${claimTargetEntity.metadata.name}" for squad "${claimSquadSlug}".`,
      );
      setClaimTargetEntity(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateRole = async () => {
    if (!newRoleTitle.trim()) return;
    try {
      const created = await governanceApi.createRole({
        title: newRoleTitle.trim(),
        description: newRoleDescription.trim() || null,
      });
      setNewRoleTitle('');
      setNewRoleDescription('');
      setSelectedRoleSlug(created.roleSlug);
      setNotice(`Created role "${created.title}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteRole = async (roleSlug: string) => {
    try {
      await governanceApi.deleteRole(roleSlug);
      setSelectedRoleSlug('');
      setNotice(`Deleted custom role "${roleSlug}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAddSubject = async () => {
    if (!selectedRole || !newSubjectRef.trim()) return;
    try {
      await governanceApi.addRoleSubject(
        selectedRole.roleSlug,
        newSubjectRef.trim(),
      );
      setNewSubjectRef('');
      setNotice(`Bound ${newSubjectRef.trim()} to ${selectedRole.title}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRemoveSubject = async (subjectRef: string) => {
    if (!selectedRole) return;
    try {
      await governanceApi.removeRoleSubject(selectedRole.roleSlug, subjectRef);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSetPermissionEffect = (
    permissionName: string,
    effect: RbacPolicyEffect | 'inherit',
  ) => {
    setDraftPolicies(prev => ({
      ...prev,
      [permissionName]: effect,
    }));
    setPoliciesDirty(true);
  };

  const handleSaveRolePolicies = async () => {
    if (!selectedRole) return;
    setSavingPolicies(true);
    setError(null);
    try {
      const policies = Object.entries(draftPolicies)
        .filter(
          (entry): entry is [string, RbacPolicyEffect] =>
            entry[1] !== 'inherit',
        )
        .map(([permissionName, effect]) => ({ permissionName, effect }));
      await governanceApi.setRolePolicies(selectedRole.roleSlug, policies);
      setPoliciesDirty(false);
      setNotice(
        `Saved ${policies.length} permission policies for role "${selectedRole.title}".`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingPolicies(false);
    }
  };

  return (
    <Page themeId="home">
      <Header
        title="Platform Governance & RBAC"
        subtitle="Organization hierarchy, Entra-to-GitLab identity linking, ownership rules, and dynamic 2D permission matrix"
      >
        <HeaderLabel
          label="Squads"
          value={String(summary?.squadCount ?? squads.length)}
        />
        <HeaderLabel
          label="Users"
          value={String(summary?.userCount ?? users.length)}
        />
        <HeaderLabel
          label="Systems"
          value={String(summary?.systemCount ?? systems.length)}
        />
        <HeaderLabel
          label="Roles"
          value={String(summary?.roleCount ?? rbacMatrix?.roles.length ?? 0)}
        />
      </Header>

      <Content>
        {loading && <Progress />}

        {error && (
          <Paper
            variant="outlined"
            style={{
              padding: 12,
              marginBottom: 14,
              borderColor: '#FCA5A5',
              backgroundColor: '#FEF2F2',
            }}
          >
            <Typography color="error" variant="body2">
              {error}
            </Typography>
          </Paper>
        )}

        {notice && (
          <Paper
            variant="outlined"
            style={{
              padding: 10,
              marginBottom: 14,
              borderColor: '#A7F3D0',
              backgroundColor: '#ECFDF5',
            }}
          >
            <Box
              display="flex"
              justifyContent="space-between"
              alignItems="center"
            >
              <Typography variant="body2" style={{ color: '#065F46' }}>
                {notice}
              </Typography>
              <Button size="small" onClick={() => setNotice(null)}>
                Dismiss
              </Button>
            </Box>
          </Paper>
        )}

        {summary && (
          <Grid container spacing={2} style={{ marginBottom: 16 }}>
            {[
              {
                label: 'Org Units & Squads',
                value: `${summary.unitCount} (${summary.squadCount} squads)`,
              },
              {
                label: 'Entra / Portal Users',
                value: String(summary.userCount),
              },
              {
                label: 'Domains & Systems',
                value: `${summary.domainCount} / ${summary.systemCount}`,
              },
              {
                label: 'Brownfield Inventory',
                value: `${summary.brownfieldComponentCount} comps · ${summary.brownfieldApiCount} APIs`,
              },
            ].map(kpi => (
              <Grid item xs={12} sm={6} md={3} key={kpi.label}>
                <Card variant="outlined" className={classes.kpiCard}>
                  <CardContent style={{ padding: '12px 16px' }}>
                    <Typography
                      variant="caption"
                      color="textSecondary"
                      style={{ fontWeight: 600, textTransform: 'uppercase' }}
                    >
                      {kpi.label}
                    </Typography>
                    <Typography
                      variant="h6"
                      style={{ fontWeight: 700, marginTop: 4 }}
                    >
                      {kpi.value}
                    </Typography>
                  </CardContent>
                </Card>
              </Grid>
            ))}
          </Grid>
        )}

        <Box
          display="flex"
          justifyContent="space-between"
          alignItems="center"
          mb={2}
          flexWrap="wrap"
        >
          <Tabs
            value={tabIndex}
            onChange={handleTabChange}
            indicatorColor="primary"
            textColor="primary"
          >
            <Tab label="Org & Squads" />
            <Tab
              label={`Ownership & Triage (${unclaimedEntities.length} unclaimed)`}
            />
            <Tab label="Roles & Permissions Matrix" />
            <Tab label={`Audit Logs (${auditEvents.length})`} />
          </Tabs>

          <Button
            size="small"
            variant="outlined"
            startIcon={<RefreshIcon />}
            onClick={loadAll}
          >
            Refresh
          </Button>
        </Box>

        {/* ================= TAB 0: ORG & SQUADS ================= */}
        {tabIndex === 0 && (
          <Grid container spacing={2}>
            <Grid item xs={12} md={7}>
              <div className={classes.sectionCard}>
                <Typography
                  variant="subtitle1"
                  style={{ fontWeight: 700, marginBottom: 12 }}
                >
                  Organization Hierarchy (Division → Department → Squad)
                </Typography>

                <TableContainer>
                  <Table size="small" aria-label="Organization units table">
                    <TableHead>
                      <TableRow>
                        <TableCell>Unit</TableCell>
                        <TableCell>Type</TableCell>
                        <TableCell>Parent</TableCell>
                        <TableCell>Domain / Integrations</TableCell>
                        <TableCell align="right">Actions</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {units.map(unit => {
                        const isSelected = unit.slug === selectedUnit?.slug;
                        return (
                          <TableRow
                            key={unit.slug}
                            hover
                            onClick={() => setSelectedUnitSlug(unit.slug)}
                            className={
                              isSelected ? classes.unitRowSelected : undefined
                            }
                            style={{ cursor: 'pointer' }}
                          >
                            <TableCell>
                              <Typography
                                variant="body2"
                                style={{ fontWeight: 600 }}
                              >
                                {unit.title}
                              </Typography>
                              <Typography
                                variant="caption"
                                color="textSecondary"
                              >
                                {unit.slug}
                              </Typography>
                            </TableCell>
                            <TableCell>
                              <Chip
                                size="small"
                                color={
                                  unit.unitType === 'squad'
                                    ? 'primary'
                                    : 'default'
                                }
                                label={unit.unitType}
                              />
                            </TableCell>
                            <TableCell>{unit.parentSlug ?? '—'}</TableCell>
                            <TableCell>
                              <Box
                                display="flex"
                                flexWrap="wrap"
                                style={{ gap: 4 }}
                              >
                                {unit.defaultDomainSlug && (
                                  <Chip
                                    size="small"
                                    variant="outlined"
                                    label={`Domain: ${unit.defaultDomainSlug}`}
                                  />
                                )}
                                {unit.jiraProjectKey && (
                                  <Chip
                                    size="small"
                                    variant="outlined"
                                    label={`Jira: ${unit.jiraProjectKey}`}
                                  />
                                )}
                                {unit.gitlabGroupPath && (
                                  <Chip
                                    size="small"
                                    variant="outlined"
                                    label={`GitLab: ${unit.gitlabGroupPath}`}
                                  />
                                )}
                              </Box>
                            </TableCell>
                            <TableCell align="right">
                              {canWriteOrg && (
                                <IconButton
                                  size="small"
                                  aria-label={`Delete ${unit.slug}`}
                                  onClick={e => {
                                    e.stopPropagation();
                                    handleDeleteOrgUnit(unit.slug);
                                  }}
                                >
                                  <DeleteOutlineIcon fontSize="small" />
                                </IconButton>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </TableContainer>

                {canWriteOrg && (
                  <Box mt={2} pt={2} borderTop="1px solid #E5E7EB">
                    <Typography
                      variant="subtitle2"
                      style={{ fontWeight: 700, marginBottom: 10 }}
                    >
                      Create or Update Org Unit
                    </Typography>
                    <Grid container spacing={1}>
                      <Grid item xs={12} sm={3}>
                        <FormControl
                          variant="outlined"
                          size="small"
                          fullWidth
                        >
                          <InputLabel id="unit-type-label">Type</InputLabel>
                          <Select
                            labelId="unit-type-label"
                            label="Type"
                            value={newUnitType}
                            onChange={e =>
                              setNewUnitType(e.target.value as OrgUnitType)
                            }
                          >
                            <MenuItem value="division">Division</MenuItem>
                            <MenuItem value="department">Department</MenuItem>
                            <MenuItem value="squad">Squad</MenuItem>
                          </Select>
                        </FormControl>
                      </Grid>
                      <Grid item xs={12} sm={5}>
                        <TextField
                          variant="outlined"
                          size="small"
                          fullWidth
                          label="Title"
                          placeholder="e.g. Payment Core Squad"
                          value={newUnitTitle}
                          onChange={e => setNewUnitTitle(e.target.value)}
                        />
                      </Grid>
                      <Grid item xs={12} sm={4}>
                        <TextField
                          variant="outlined"
                          size="small"
                          fullWidth
                          label="Slug (optional)"
                          placeholder="payment-core"
                          value={newUnitSlug}
                          onChange={e => setNewUnitSlug(e.target.value)}
                        />
                      </Grid>
                      <Grid item xs={12} sm={3}>
                        <FormControl
                          variant="outlined"
                          size="small"
                          fullWidth
                        >
                          <InputLabel id="parent-unit-label">Parent</InputLabel>
                          <Select
                            labelId="parent-unit-label"
                            label="Parent"
                            value={newUnitParent}
                            onChange={e =>
                              setNewUnitParent(String(e.target.value))
                            }
                          >
                            <MenuItem value="">None (Root)</MenuItem>
                            {units.map(u => (
                              <MenuItem key={u.slug} value={u.slug}>
                                {u.title} ({u.unitType})
                              </MenuItem>
                            ))}
                          </Select>
                        </FormControl>
                      </Grid>
                      <Grid item xs={12} sm={3}>
                        <FormControl
                          variant="outlined"
                          size="small"
                          fullWidth
                        >
                          <InputLabel id="default-domain-label">
                            Domain
                          </InputLabel>
                          <Select
                            labelId="default-domain-label"
                            label="Domain"
                            value={newUnitDomain}
                            onChange={e =>
                              setNewUnitDomain(String(e.target.value))
                            }
                          >
                            <MenuItem value="">None</MenuItem>
                            {domains.map(d => (
                              <MenuItem key={d.slug} value={d.slug}>
                                {d.title}
                              </MenuItem>
                            ))}
                          </Select>
                        </FormControl>
                      </Grid>
                      <Grid item xs={12} sm={3}>
                        <TextField
                          variant="outlined"
                          size="small"
                          fullWidth
                          label="GitLab Group"
                          placeholder="org/payments"
                          value={newUnitGitlab}
                          onChange={e => setNewUnitGitlab(e.target.value)}
                        />
                      </Grid>
                      <Grid item xs={12} sm={3}>
                        <Box display="flex" style={{ gap: 6 }}>
                          <TextField
                            variant="outlined"
                            size="small"
                            fullWidth
                            label="Jira Key"
                            placeholder="PAY"
                            value={newUnitJira}
                            onChange={e => setNewUnitJira(e.target.value)}
                          />
                          <Button
                            variant="contained"
                            color="primary"
                            startIcon={<AddIcon />}
                            onClick={handleSaveOrgUnit}
                          >
                            Save
                          </Button>
                        </Box>
                      </Grid>
                    </Grid>
                  </Box>
                )}
              </div>

              <div className={classes.sectionCard}>
                <Typography
                  variant="subtitle1"
                  style={{ fontWeight: 700, marginBottom: 12 }}
                >
                  Entra SSO ↔ GitLab User Identity Directory ({users.length})
                </Typography>

                <TableContainer style={{ maxHeight: 380 }}>
                  <Table size="small" aria-label="User identities table">
                    <TableHead>
                      <TableRow>
                        <TableCell>User</TableCell>
                        <TableCell>Email</TableCell>
                        <TableCell>Entra JIT Status</TableCell>
                        <TableCell>GitLab Username</TableCell>
                        <TableCell>Status</TableCell>
                        <TableCell align="right">Edit</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {users.map(u => (
                        <TableRow key={u.userSlug}>
                          <TableCell>
                            <Typography
                              variant="body2"
                              style={{ fontWeight: 600 }}
                            >
                              {u.displayName}
                            </Typography>
                            <Typography
                              variant="caption"
                              color="textSecondary"
                            >
                              {u.userSlug}
                            </Typography>
                          </TableCell>
                          <TableCell>{u.email ?? '—'}</TableCell>
                          <TableCell>
                            <Chip
                              size="small"
                              color={u.entraOid ? 'primary' : 'default'}
                              variant={u.entraOid ? 'default' : 'outlined'}
                              label={
                                u.entraOid ? 'Entra Linked' : 'Pending SSO'
                              }
                            />
                          </TableCell>
                          <TableCell>
                            {u.gitlabUsername ? (
                              <code>@{u.gitlabUsername}</code>
                            ) : (
                              '—'
                            )}
                          </TableCell>
                          <TableCell>
                            <Chip
                              size="small"
                              label={u.enabled ? 'Enabled' : 'Disabled'}
                              style={{
                                backgroundColor: u.enabled
                                  ? '#ECFDF5'
                                  : '#FEF2F2',
                                color: u.enabled ? '#047857' : '#B91C1C',
                              }}
                            />
                          </TableCell>
                          <TableCell align="right">
                            {canWriteOrg && (
                              <IconButton
                                size="small"
                                aria-label={`Edit user ${u.userSlug}`}
                                onClick={() => {
                                  setEditingUser(u);
                                  setEditUserEmail(u.email ?? '');
                                  setEditUserGitlab(u.gitlabUsername ?? '');
                                  setEditUserEnabled(u.enabled);
                                }}
                              >
                                <EditIcon fontSize="small" />
                              </IconButton>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </div>
            </Grid>

            <Grid item xs={12} md={5}>
              <div className={classes.sectionCard}>
                <Typography
                  variant="subtitle1"
                  style={{ fontWeight: 700, marginBottom: 4 }}
                >
                  {selectedUnit
                    ? `${selectedUnit.title} — Members & Leads`
                    : 'Select an Org Unit'}
                </Typography>
                <Typography
                  variant="caption"
                  color="textSecondary"
                  display="block"
                  style={{ marginBottom: 12 }}
                >
                  Assign Squad Leads, Tech Leads, and Members for transitive
                  Catalog ownership & RBAC
                </Typography>

                {selectedUnit && (
                  <>
                    <TableContainer>
                      <Table size="small">
                        <TableHead>
                          <TableRow>
                            <TableCell>Member</TableCell>
                            <TableCell>Role</TableCell>
                            <TableCell align="right">Remove</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {selectedUnitMemberships.map(m => {
                            const usr = userBySlug.get(m.userSlug);
                            return (
                              <TableRow key={`${m.unitSlug}:${m.userSlug}`}>
                                <TableCell>
                                  <Typography
                                    variant="body2"
                                    style={{ fontWeight: 600 }}
                                  >
                                    {usr?.displayName ?? m.userSlug}
                                  </Typography>
                                  <Typography
                                    variant="caption"
                                    color="textSecondary"
                                  >
                                    {usr?.email ?? m.userSlug}
                                  </Typography>
                                </TableCell>
                                <TableCell>
                                  <Chip
                                    size="small"
                                    color={
                                      m.memberRole === 'squad_lead' ||
                                      m.memberRole === 'tech_lead'
                                        ? 'primary'
                                        : 'default'
                                    }
                                    label={m.memberRole}
                                  />
                                </TableCell>
                                <TableCell align="right">
                                  {canWriteOrg && (
                                    <IconButton
                                      size="small"
                                      onClick={() =>
                                        handleRemoveMembership(
                                          m.unitSlug,
                                          m.userSlug,
                                        )
                                      }
                                    >
                                      <DeleteOutlineIcon fontSize="small" />
                                    </IconButton>
                                  )}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                          {selectedUnitMemberships.length === 0 && (
                            <TableRow>
                              <TableCell colSpan={3}>
                                <Typography
                                  variant="body2"
                                  color="textSecondary"
                                >
                                  No direct members assigned to this unit.
                                </Typography>
                              </TableCell>
                            </TableRow>
                          )}
                        </TableBody>
                      </Table>
                    </TableContainer>

                    {canWriteOrg && (
                      <Box
                        mt={2}
                        display="flex"
                        flexWrap="wrap"
                        style={{ gap: 8 }}
                      >
                        <FormControl
                          variant="outlined"
                          size="small"
                          style={{ flex: 1, minWidth: 150 }}
                        >
                          <InputLabel id="member-user-label">User</InputLabel>
                          <Select
                            labelId="member-user-label"
                            label="User"
                            value={memberUserSlug}
                            onChange={e =>
                              setMemberUserSlug(String(e.target.value))
                            }
                          >
                            {users.map(u => (
                              <MenuItem key={u.userSlug} value={u.userSlug}>
                                {u.displayName} ({u.userSlug})
                              </MenuItem>
                            ))}
                          </Select>
                        </FormControl>

                        <FormControl
                          variant="outlined"
                          size="small"
                          style={{ minWidth: 130 }}
                        >
                          <InputLabel id="member-role-label">Role</InputLabel>
                          <Select
                            labelId="member-role-label"
                            label="Role"
                            value={memberRole}
                            onChange={e =>
                              setMemberRole(e.target.value as OrgMemberRole)
                            }
                          >
                            <MenuItem value="member">member</MenuItem>
                            <MenuItem value="squad_lead">squad_lead</MenuItem>
                            <MenuItem value="tech_lead">tech_lead</MenuItem>
                            <MenuItem value="contributor">contributor</MenuItem>
                          </Select>
                        </FormControl>

                        <Button
                          variant="contained"
                          color="primary"
                          onClick={handleAddMembership}
                        >
                          Assign
                        </Button>
                      </Box>
                    )}
                  </>
                )}
              </div>

              <div className={classes.sectionCard}>
                <Box
                  display="flex"
                  justifyContent="space-between"
                  alignItems="center"
                  mb={1}
                >
                  <Typography variant="subtitle1" style={{ fontWeight: 700 }}>
                    Legacy Portal One-Time Migration
                  </Typography>
                  {canRunMigration && (
                    <Button
                      size="small"
                      variant="contained"
                      color="primary"
                      startIcon={<PlayArrowIcon />}
                      disabled={migrating}
                      onClick={handleRunMigration}
                    >
                      {migrating ? 'Migrating…' : 'Run Migration'}
                    </Button>
                  )}
                </Box>
                <Typography
                  variant="body2"
                  color="textSecondary"
                  style={{ marginBottom: 10 }}
                >
                  Idempotently imports all 31 legacy portal tables (1,686
                  components, 5,555 APIs, org squads, users, ACLs, clusters, and
                  audit history).
                </Typography>

                {migrationRuns[0] ? (
                  <Box>
                    <Chip
                      size="small"
                      color="primary"
                      label={`Last run: ${migrationRuns[0].status}`}
                      style={{ marginBottom: 6 }}
                    />
                    <Typography
                      variant="caption"
                      display="block"
                      color="textSecondary"
                    >
                      Finished: {migrationRuns[0].finishedAt} · Checksum:{' '}
                      <code>{migrationRuns[0].checksum.slice(0, 12)}</code>
                    </Typography>
                  </Box>
                ) : (
                  <Typography variant="caption" color="textSecondary">
                    No migration runs recorded yet in this environment.
                  </Typography>
                )}
              </div>
            </Grid>
          </Grid>
        )}

        {/* ================= TAB 1: OWNERSHIP RULES & TRIAGE ================= */}
        {tabIndex === 1 && (
          <Grid container spacing={2}>
            <Grid item xs={12} md={7}>
              <div className={classes.sectionCard}>
                <Typography
                  variant="subtitle1"
                  style={{ fontWeight: 700, marginBottom: 4 }}
                >
                  4-Tier Ownership Mapping Rules ({rules.length})
                </Typography>
                <Typography
                  variant="caption"
                  color="textSecondary"
                  display="block"
                  style={{ marginBottom: 12 }}
                >
                  Precedence: 1. Git catalog-info.yaml (governed) → 2.
                  exact_component (claimed) → 3. gitlab_path_glob /
                  k8s_namespace (rule-matched) → 4. observed
                </Typography>

                <TableContainer style={{ maxHeight: 420 }}>
                  <Table size="small" aria-label="Ownership rules table">
                    <TableHead>
                      <TableRow>
                        <TableCell>Match Type</TableCell>
                        <TableCell>Pattern</TableCell>
                        <TableCell>Owner Squad</TableCell>
                        <TableCell>System</TableCell>
                        <TableCell>Contributors</TableCell>
                        <TableCell>Priority</TableCell>
                        <TableCell align="right">Delete</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {rules.map(rule => (
                        <TableRow key={rule.id}>
                          <TableCell>
                            <Chip
                              size="small"
                              variant="outlined"
                              label={rule.matchType}
                            />
                          </TableCell>
                          <TableCell>
                            <code>{rule.pattern}</code>
                          </TableCell>
                          <TableCell>{rule.ownerUnitSlug ?? '—'}</TableCell>
                          <TableCell>{rule.systemSlug ?? '—'}</TableCell>
                          <TableCell>
                            {rule.contributorRefs.length > 0
                              ? rule.contributorRefs.join(', ')
                              : '—'}
                          </TableCell>
                          <TableCell>{rule.priority}</TableCell>
                          <TableCell align="right">
                            {canWriteOwnership && (
                              <IconButton
                                size="small"
                                aria-label={`Delete rule ${rule.id}`}
                                onClick={() => handleDeleteRule(rule.id)}
                              >
                                <DeleteOutlineIcon fontSize="small" />
                              </IconButton>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                      {rules.length === 0 && (
                        <TableRow>
                          <TableCell colSpan={7}>
                            <Typography variant="body2" color="textSecondary">
                              No ownership rules configured yet.
                            </Typography>
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>

                {canWriteOwnership && (
                  <Box mt={2} pt={2} borderTop="1px solid #E5E7EB">
                    <Typography
                      variant="subtitle2"
                      style={{ fontWeight: 700, marginBottom: 10 }}
                    >
                      Add Ownership Rule / Cross-Squad Contributor Grant
                    </Typography>
                    <Grid container spacing={1}>
                      <Grid item xs={12} sm={4}>
                        <FormControl
                          variant="outlined"
                          size="small"
                          fullWidth
                        >
                          <InputLabel id="rule-match-type-label">
                            Match Type
                          </InputLabel>
                          <Select
                            labelId="rule-match-type-label"
                            label="Match Type"
                            value={ruleMatchType}
                            onChange={e =>
                              setRuleMatchType(
                                e.target.value as OwnershipMatchType,
                              )
                            }
                          >
                            <MenuItem value="gitlab_path_glob">
                              gitlab_path_glob
                            </MenuItem>
                            <MenuItem value="k8s_namespace">
                              k8s_namespace
                            </MenuItem>
                            <MenuItem value="exact_component">
                              exact_component
                            </MenuItem>
                          </Select>
                        </FormControl>
                      </Grid>
                      <Grid item xs={12} sm={5}>
                        <TextField
                          variant="outlined"
                          size="small"
                          fullWidth
                          label="Pattern"
                          placeholder="payments/* or uat-payments"
                          value={rulePattern}
                          onChange={e => setRulePattern(e.target.value)}
                        />
                      </Grid>
                      <Grid item xs={12} sm={3}>
                        <TextField
                          variant="outlined"
                          size="small"
                          fullWidth
                          type="number"
                          label="Priority"
                          value={rulePriority}
                          onChange={e =>
                            setRulePriority(Number(e.target.value))
                          }
                        />
                      </Grid>
                      <Grid item xs={12} sm={4}>
                        <FormControl
                          variant="outlined"
                          size="small"
                          fullWidth
                        >
                          <InputLabel id="rule-owner-label">
                            Owner Squad
                          </InputLabel>
                          <Select
                            labelId="rule-owner-label"
                            label="Owner Squad"
                            value={ruleOwnerSlug}
                            onChange={e =>
                              setRuleOwnerSlug(String(e.target.value))
                            }
                          >
                            {units.map(u => (
                              <MenuItem key={u.slug} value={u.slug}>
                                {u.title} ({u.unitType})
                              </MenuItem>
                            ))}
                          </Select>
                        </FormControl>
                      </Grid>
                      <Grid item xs={12} sm={4}>
                        <FormControl
                          variant="outlined"
                          size="small"
                          fullWidth
                        >
                          <InputLabel id="rule-system-label">System</InputLabel>
                          <Select
                            labelId="rule-system-label"
                            label="System"
                            value={ruleSystemSlug}
                            onChange={e =>
                              setRuleSystemSlug(String(e.target.value))
                            }
                          >
                            <MenuItem value="">None</MenuItem>
                            {systems.map(s => (
                              <MenuItem key={s.slug} value={s.slug}>
                                {s.title}
                              </MenuItem>
                            ))}
                          </Select>
                        </FormControl>
                      </Grid>
                      <Grid item xs={12} sm={4}>
                        <Box display="flex" style={{ gap: 6 }}>
                          <TextField
                            variant="outlined"
                            size="small"
                            fullWidth
                            label="Contributors (comma refs)"
                            placeholder="user:default/alice"
                            value={ruleContributors}
                            onChange={e => setRuleContributors(e.target.value)}
                          />
                          <Button
                            variant="contained"
                            color="primary"
                            onClick={handleCreateRule}
                          >
                            Add
                          </Button>
                        </Box>
                      </Grid>
                    </Grid>
                  </Box>
                )}
              </div>
            </Grid>

            <Grid item xs={12} md={5}>
              <div className={classes.sectionCard}>
                <Typography
                  variant="subtitle1"
                  style={{ fontWeight: 700, marginBottom: 4 }}
                >
                  Unclaimed Brownfield Triage ({unclaimedEntities.length})
                </Typography>
                <Typography
                  variant="caption"
                  color="textSecondary"
                  display="block"
                  style={{ marginBottom: 12 }}
                >
                  Components discovered without an explicit Git owner or
                  matching rule
                </Typography>

                <TableContainer style={{ maxHeight: 460 }}>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Component</TableCell>
                        <TableCell>GitLab / Namespace</TableCell>
                        <TableCell align="right">Claim</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {unclaimedEntities.map(entity => (
                        <TableRow key={entity.metadata.name}>
                          <TableCell>
                            <RouterLink
                              to={`/catalog/default/component/${entity.metadata.name}`}
                              style={{ fontWeight: 600, textDecoration: 'none' }}
                            >
                              {entity.metadata.title ?? entity.metadata.name}
                            </RouterLink>
                          </TableCell>
                          <TableCell>
                            <Typography
                              variant="caption"
                              color="textSecondary"
                            >
                              {entity.metadata.annotations?.[
                                'gitlab.com/project-slug'
                              ] ??
                                entity.metadata.annotations?.[
                                  'backstage.io/kubernetes-namespace'
                                ] ??
                                'brownfield'}
                            </Typography>
                          </TableCell>
                          <TableCell align="right">
                            {canWriteOwnership && (
                              <Button
                                size="small"
                                variant="contained"
                                color="primary"
                                startIcon={<AssignmentTurnedInIcon />}
                                onClick={() => setClaimTargetEntity(entity)}
                              >
                                Claim
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                      {unclaimedEntities.length === 0 && (
                        <TableRow>
                          <TableCell colSpan={3}>
                            <Typography variant="body2" color="textSecondary">
                              All catalog components have resolved squad
                              ownership.
                            </Typography>
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </div>
            </Grid>
          </Grid>
        )}

        {/* ================= TAB 2: ROLES & PERMISSIONS MATRIX ================= */}
        {tabIndex === 2 && rbacMatrix && (
          <Grid container spacing={2}>
            <Grid item xs={12} md={4}>
              <div className={classes.sectionCard}>
                <Typography
                  variant="subtitle1"
                  style={{ fontWeight: 700, marginBottom: 10 }}
                >
                  RBAC Roles ({rbacMatrix.roles.length})
                </Typography>

                <TableContainer>
                  <Table size="small" aria-label="RBAC roles list">
                    <TableHead>
                      <TableRow>
                        <TableCell>Role</TableCell>
                        <TableCell>Kind</TableCell>
                        <TableCell align="right">Action</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {rbacMatrix.roles.map(role => {
                        const isSelected =
                          role.roleSlug === selectedRole?.roleSlug;
                        return (
                          <TableRow
                            key={role.roleSlug}
                            hover
                            onClick={() => setSelectedRoleSlug(role.roleSlug)}
                            className={
                              isSelected ? classes.unitRowSelected : undefined
                            }
                            style={{ cursor: 'pointer' }}
                          >
                            <TableCell>
                              <Typography
                                variant="body2"
                                style={{ fontWeight: 600 }}
                              >
                                {role.title}
                              </Typography>
                              <Typography
                                variant="caption"
                                color="textSecondary"
                              >
                                {role.roleSlug}
                              </Typography>
                            </TableCell>
                            <TableCell>
                              <Chip
                                size="small"
                                variant="outlined"
                                label={role.isSystem ? 'System' : 'Custom'}
                              />
                            </TableCell>
                            <TableCell align="right">
                              {!role.isSystem && canWriteRbac && (
                                <IconButton
                                  size="small"
                                  aria-label={`Delete role ${role.roleSlug}`}
                                  onClick={e => {
                                    e.stopPropagation();
                                    handleDeleteRole(role.roleSlug);
                                  }}
                                >
                                  <DeleteOutlineIcon fontSize="small" />
                                </IconButton>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </TableContainer>

                {canWriteRbac && (
                  <Box mt={2} pt={2} borderTop="1px solid #E5E7EB">
                    <Typography
                      variant="subtitle2"
                      style={{ fontWeight: 700, marginBottom: 8 }}
                    >
                      Create Custom Role
                    </Typography>
                    <Box
                      display="flex"
                      flexDirection="column"
                      style={{ gap: 8 }}
                    >
                      <TextField
                        variant="outlined"
                        size="small"
                        label="Role Title"
                        placeholder="e.g. Release Manager"
                        value={newRoleTitle}
                        onChange={e => setNewRoleTitle(e.target.value)}
                      />
                      <TextField
                        variant="outlined"
                        size="small"
                        label="Description"
                        placeholder="Optional role purpose"
                        value={newRoleDescription}
                        onChange={e => setNewRoleDescription(e.target.value)}
                      />
                      <Button
                        variant="contained"
                        color="primary"
                        startIcon={<AddIcon />}
                        onClick={handleCreateRole}
                      >
                        Create Role
                      </Button>
                    </Box>
                  </Box>
                )}
              </div>

              {selectedRole && (
                <div className={classes.sectionCard}>
                  <Typography
                    variant="subtitle1"
                    style={{ fontWeight: 700, marginBottom: 4 }}
                  >
                    Bound Users & Squads ({selectedRoleSubjects.length})
                  </Typography>
                  <Typography
                    variant="caption"
                    color="textSecondary"
                    display="block"
                    style={{ marginBottom: 10 }}
                  >
                    Subjects bound to <strong>{selectedRole.title}</strong>
                  </Typography>

                  <Box
                    display="flex"
                    flexWrap="wrap"
                    style={{ gap: 6, marginBottom: 12 }}
                  >
                    {selectedRoleSubjects.map(sub => (
                      <Chip
                        key={sub.subjectRef}
                        size="small"
                        label={sub.subjectRef}
                        onDelete={
                          canWriteRbac
                            ? () => handleRemoveSubject(sub.subjectRef)
                            : undefined
                        }
                      />
                    ))}
                    {selectedRoleSubjects.length === 0 && (
                      <Typography variant="body2" color="textSecondary">
                        No users or groups bound to this role yet.
                      </Typography>
                    )}
                  </Box>

                  {canWriteRbac && (
                    <Box display="flex" style={{ gap: 8 }}>
                      <TextField
                        variant="outlined"
                        size="small"
                        fullWidth
                        label="Subject Entity Ref"
                        placeholder="group:default/payment-platform or user:default/alice"
                        value={newSubjectRef}
                        onChange={e => setNewSubjectRef(e.target.value)}
                      />
                      <Button
                        variant="contained"
                        color="primary"
                        onClick={handleAddSubject}
                      >
                        Bind
                      </Button>
                    </Box>
                  )}
                </div>
              )}
            </Grid>

            <Grid item xs={12} md={8}>
              {selectedRole && (
                <div className={classes.sectionCard}>
                  <Box
                    display="flex"
                    justifyContent="space-between"
                    alignItems="center"
                    flexWrap="wrap"
                    mb={1.5}
                    style={{ gap: 10 }}
                  >
                    <Box>
                      <Typography
                        variant="subtitle1"
                        style={{ fontWeight: 700 }}
                      >
                        2D Permission Matrix — {selectedRole.title}
                      </Typography>
                      <Typography variant="caption" color="textSecondary">
                        {selectedRole.description ??
                          'Configure Allow, Owner Squad + Contributors, or Explicit Deny per plugin permission'}
                      </Typography>
                    </Box>

                    <Box display="flex" alignItems="center" style={{ gap: 8 }}>
                      <TextField
                        variant="outlined"
                        size="small"
                        placeholder="Filter permissions…"
                        value={permissionSearch}
                        onChange={e => setPermissionSearch(e.target.value)}
                      />
                      {canWriteRbac && (
                        <Button
                          variant="contained"
                          color="primary"
                          startIcon={<SaveIcon />}
                          disabled={!policiesDirty || savingPolicies}
                          onClick={handleSaveRolePolicies}
                        >
                          {savingPolicies ? 'Saving…' : 'Save Policies'}
                        </Button>
                      )}
                    </Box>
                  </Box>

                  <div className={classes.guardrailBanner}>
                    <SecurityIcon fontSize="small" />
                    <span>
                      <strong>Layer-0 Hard Safety Invariants:</strong>{' '}
                      Unauthenticated requests, production runtime mutations,
                      and <code>secret.destroy</code> are permanently blocked
                      and cannot be overridden by role policies.
                    </span>
                  </div>

                  {Array.from(permissionsByPlugin.entries()).map(
                    ([pluginId, perms]) => (
                      <Box key={pluginId} mb={2}>
                        <Typography
                          variant="overline"
                          style={{
                            fontWeight: 700,
                            color: '#4F46E5',
                            letterSpacing: '0.08em',
                          }}
                        >
                          Plugin: {pluginId} ({perms.length})
                        </Typography>

                        <TableContainer>
                          <Table
                            size="small"
                            aria-label={`Permissions for ${pluginId}`}
                          >
                            <TableHead>
                              <TableRow>
                                <TableCell>Permission</TableCell>
                                <TableCell>Action</TableCell>
                                <TableCell align="right">
                                  Policy Effect
                                </TableCell>
                              </TableRow>
                            </TableHead>
                            <TableBody>
                              {perms.map(perm => {
                                const current =
                                  draftPolicies[perm.name] ?? 'inherit';
                                return (
                                  <TableRow key={perm.name}>
                                    <TableCell>
                                      <Typography
                                        variant="body2"
                                        style={{
                                          fontWeight: 600,
                                          fontFamily: 'monospace',
                                        }}
                                      >
                                        {perm.name}
                                      </Typography>
                                      {perm.description && (
                                        <Typography
                                          variant="caption"
                                          color="textSecondary"
                                        >
                                          {perm.description}
                                        </Typography>
                                      )}
                                    </TableCell>
                                    <TableCell>
                                      <Chip
                                        size="small"
                                        variant="outlined"
                                        label={perm.action ?? 'access'}
                                      />
                                    </TableCell>
                                    <TableCell align="right">
                                      <div className={classes.effectGroup}>
                                        <Button
                                          size="small"
                                          disabled={!canWriteRbac}
                                          className={`${classes.effectBtn} ${
                                            current === 'inherit'
                                              ? classes.effectInherit
                                              : ''
                                          }`}
                                          onClick={() =>
                                            handleSetPermissionEffect(
                                              perm.name,
                                              'inherit',
                                            )
                                          }
                                        >
                                          Default
                                        </Button>

                                        <Button
                                          size="small"
                                          disabled={!canWriteRbac}
                                          aria-label={`Allow ${perm.name}`}
                                          className={`${classes.effectBtn} ${
                                            current === 'allow'
                                              ? classes.effectAllow
                                              : ''
                                          }`}
                                          onClick={() =>
                                            handleSetPermissionEffect(
                                              perm.name,
                                              'allow',
                                            )
                                          }
                                        >
                                          Allow
                                        </Button>

                                        {perm.supportsConditionalOwner && (
                                          <Button
                                            size="small"
                                            disabled={!canWriteRbac}
                                            aria-label={`Owner Squad Only ${perm.name}`}
                                            className={`${classes.effectBtn} ${
                                              current === 'conditional_owner'
                                                ? classes.effectConditional
                                                : ''
                                            }`}
                                            onClick={() =>
                                              handleSetPermissionEffect(
                                                perm.name,
                                                'conditional_owner',
                                              )
                                            }
                                          >
                                            Owner Squad Only
                                          </Button>
                                        )}

                                        <Button
                                          size="small"
                                          disabled={!canWriteRbac}
                                          aria-label={`Deny ${perm.name}`}
                                          className={`${classes.effectBtn} ${
                                            current === 'deny'
                                              ? classes.effectDeny
                                              : ''
                                          }`}
                                          onClick={() =>
                                            handleSetPermissionEffect(
                                              perm.name,
                                              'deny',
                                            )
                                          }
                                        >
                                          Deny
                                        </Button>
                                      </div>
                                    </TableCell>
                                  </TableRow>
                                );
                              })}
                            </TableBody>
                          </Table>
                        </TableContainer>
                      </Box>
                    ),
                  )}
                </div>
              )}
            </Grid>
          </Grid>
        )}

        {/* ================= TAB 3: AUDIT LOGS ================= */}
        {tabIndex === 3 && (
          <div className={classes.sectionCard}>
            <Box
              display="flex"
              justifyContent="space-between"
              alignItems="center"
              flexWrap="wrap"
              mb={2}
              style={{ gap: 10 }}
            >
              <Typography variant="subtitle1" style={{ fontWeight: 700 }}>
                Platform Audit Events ({filteredAuditEvents.length})
              </Typography>

              <Box display="flex" flexWrap="wrap" style={{ gap: 8 }}>
                <TextField
                  variant="outlined"
                  size="small"
                  placeholder="Filter by actor…"
                  value={auditActorFilter}
                  onChange={e => setAuditActorFilter(e.target.value)}
                />
                <TextField
                  variant="outlined"
                  size="small"
                  placeholder="Filter by action…"
                  value={auditActionFilter}
                  onChange={e => setAuditActionFilter(e.target.value)}
                />
                <Select
                  variant="outlined"
                  value={auditResultFilter}
                  onChange={e => setAuditResultFilter(String(e.target.value))}
                  style={{ height: 40, minWidth: 130 }}
                >
                  <MenuItem value="all">All Results</MenuItem>
                  <MenuItem value="SUCCESS">SUCCESS</MenuItem>
                  <MenuItem value="DENIED">DENIED</MenuItem>
                  <MenuItem value="FAILURE">FAILURE</MenuItem>
                </Select>
              </Box>
            </Box>

            <TableContainer>
              <Table size="small" aria-label="Audit events table">
                <TableHead>
                  <TableRow>
                    <TableCell>Occurred At</TableCell>
                    <TableCell>Actor</TableCell>
                    <TableCell>Action</TableCell>
                    <TableCell>Resource</TableCell>
                    <TableCell>Env</TableCell>
                    <TableCell>Result</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {filteredAuditEvents.map(ev => (
                    <TableRow key={ev.eventId}>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>
                        {ev.occurredAt}
                      </TableCell>
                      <TableCell>
                        <code>{ev.actor}</code>
                      </TableCell>
                      <TableCell style={{ fontWeight: 600 }}>
                        {ev.action}
                      </TableCell>
                      <TableCell>
                        {ev.resourceType}:{ev.resourceId}
                      </TableCell>
                      <TableCell>{ev.environment}</TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={ev.result}
                          style={{
                            backgroundColor:
                              ev.result === 'SUCCESS'
                                ? '#ECFDF5'
                                : '#FEF2F2',
                            color:
                              ev.result === 'SUCCESS'
                                ? '#047857'
                                : '#B91C1C',
                            fontWeight: 600,
                          }}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                  {filteredAuditEvents.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6}>
                        <Typography variant="body2" color="textSecondary">
                          No audit events match the active filters.
                        </Typography>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </div>
        )}

        {/* Edit User Identity Dialog */}
        <Dialog
          open={Boolean(editingUser)}
          onClose={() => setEditingUser(null)}
          maxWidth="xs"
          fullWidth
        >
          <DialogTitle>
            Link User Identity — {editingUser?.displayName}
          </DialogTitle>
          <DialogContent>
            <Box
              display="flex"
              flexDirection="column"
              style={{ gap: 12 }}
              mt={1}
            >
              <TextField
                variant="outlined"
                size="small"
                fullWidth
                label="Email (Entra UPN)"
                value={editUserEmail}
                onChange={e => setEditUserEmail(e.target.value)}
              />
              <TextField
                variant="outlined"
                size="small"
                fullWidth
                label="GitLab Username"
                placeholder="e.g. nguyenvana"
                value={editUserGitlab}
                onChange={e => setEditUserGitlab(e.target.value)}
              />
              <FormControlLabel
                control={
                  <Switch
                    color="primary"
                    checked={editUserEnabled}
                    onChange={e => setEditUserEnabled(e.target.checked)}
                  />
                }
                label="Account Enabled for IDP Sign-In"
              />
            </Box>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setEditingUser(null)}>Cancel</Button>
            <Button
              variant="contained"
              color="primary"
              onClick={handleSaveUserIdentity}
            >
              Save Mapping
            </Button>
          </DialogActions>
        </Dialog>

        {/* Claim Unclaimed Component Dialog */}
        <Dialog
          open={Boolean(claimTargetEntity)}
          onClose={() => setClaimTargetEntity(null)}
          maxWidth="xs"
          fullWidth
        >
          <DialogTitle>
            Claim {claimTargetEntity?.metadata.name}
          </DialogTitle>
          <DialogContent>
            <Box
              display="flex"
              flexDirection="column"
              style={{ gap: 12 }}
              mt={1}
            >
              <FormControl variant="outlined" size="small" fullWidth>
                <InputLabel id="claim-squad-label">Owner Squad</InputLabel>
                <Select
                  labelId="claim-squad-label"
                  label="Owner Squad"
                  value={claimSquadSlug}
                  onChange={e => setClaimSquadSlug(String(e.target.value))}
                >
                  {units.map(u => (
                    <MenuItem key={u.slug} value={u.slug}>
                      {u.title} ({u.unitType})
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>

              <FormControl variant="outlined" size="small" fullWidth>
                <InputLabel id="claim-system-label">System</InputLabel>
                <Select
                  labelId="claim-system-label"
                  label="System"
                  value={claimSystemSlug}
                  onChange={e => setClaimSystemSlug(String(e.target.value))}
                >
                  <MenuItem value="">Unassigned</MenuItem>
                  {systems.map(s => (
                    <MenuItem key={s.slug} value={s.slug}>
                      {s.title}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Box>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setClaimTargetEntity(null)}>Cancel</Button>
            <Button
              variant="contained"
              color="primary"
              onClick={handleConfirmClaim}
            >
              Confirm Claim
            </Button>
          </DialogActions>
        </Dialog>
      </Content>
    </Page>
  );
};
