import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Link as RouterLink,
  Navigate,
  useSearchParams,
} from 'react-router-dom';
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
  Pre,
  ProgressBar,
  Section,
  SectionCard,
  Switch,
  Tab,
  Tabs,
  Tag,
} from '@blueprintjs/core';
import { useApi } from '@backstage/frontend-plugin-api';
import { createPermission } from '@backstage/plugin-permission-common';
import { usePermission } from '@backstage/plugin-permission-react';
import {
  AuditEventRecord,
  DiscoveredPermissionDescriptor,
  formatUnknownErrorLog,
  GovernanceSummaryStats,
  GovernedK8sClusterRecord,
  LOADING_DEADLINE_MS,
  LegacyMigrationSummary,
  PlatformSettingRecord,
  PlatformSettingVersionRecord,
  RbacPolicyEffect,
  withLoadingDeadline,
} from '@internal/shared-types';
import { orgGovernanceApiRef, RbacMatrixSnapshot } from './api';

const rbacWritePerm = createPermission({
  name: 'org.governance.rbac.write',
  attributes: { action: 'update' },
});
const migrationExecPerm = createPermission({
  name: 'org.governance.migration.execute',
  attributes: { action: 'create' },
});

const TAB_KEYS = ['rbac', 'settings', 'audit'] as const;
type GovernanceTabKey = (typeof TAB_KEYS)[number];

export const OrgGovernancePage = () => {
  const governanceApi = useApi(orgGovernanceApiRef);
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTabParam = searchParams.get('tab');

  const { allowed: canWriteRbac } = usePermission({
    permission: rbacWritePerm,
  });
  const { allowed: canExecMigration } = usePermission({
    permission: migrationExecPerm,
  });

  const initialTab = useMemo<GovernanceTabKey>(() => {
    if (rawTabParam && (TAB_KEYS as readonly string[]).includes(rawTabParam)) {
      return rawTabParam as GovernanceTabKey;
    }
    return 'rbac';
  }, [rawTabParam]);

  const [activeTab, setActiveTab] = useState<GovernanceTabKey>(initialTab);

  useEffect(() => {
    if (
      rawTabParam &&
      (TAB_KEYS as readonly string[]).includes(rawTabParam) &&
      rawTabParam !== activeTab
    ) {
      setActiveTab(rawTabParam as GovernanceTabKey);
    }
  }, [rawTabParam, activeTab]);

  const handleTabChange = (nextTab: GovernanceTabKey) => {
    setActiveTab(nextTab);
    const next = new URLSearchParams(searchParams);
    if (nextTab === 'rbac') {
      next.delete('tab');
    } else {
      next.set('tab', nextTab);
    }
    setSearchParams(next, { replace: true });
  };

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorLog, setErrorLog] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [summary, setSummary] = useState<GovernanceSummaryStats | null>(null);
  const [rbacMatrix, setRbacMatrix] = useState<RbacMatrixSnapshot | null>(null);
  const [k8sClusters, setK8sClusters] = useState<GovernedK8sClusterRecord[]>(
    [],
  );
  const [platformSettings, setPlatformSettings] = useState<
    PlatformSettingRecord[]
  >([]);
  const [settingVersions, setSettingVersions] = useState<
    PlatformSettingVersionRecord[]
  >([]);
  const [auditEvents, setAuditEvents] = useState<AuditEventRecord[]>([]);
  const [migrationRuns, setMigrationRuns] = useState<LegacyMigrationSummary[]>(
    [],
  );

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

  // K8s & Platform Settings state
  const [clusterDialogOpen, setClusterDialogOpen] = useState(false);
  const [clusterDraft, setClusterDraft] = useState({
    clusterKey: '',
    displayName: '',
    apiServer: '',
    authType: 'service_account',
    defaultNamespace: 'default',
    token: '',
    skipTlsVerify: false,
    enabled: true,
  });

  const [settingDialogOpen, setSettingDialogOpen] = useState(false);
  const [settingDraft, setSettingDraft] = useState({
    settingKey: '',
    value: '',
    isSecret: false,
  });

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
      const [sumRes, matrixRes, clustersRes, settingsRes, auditRes, migRes] =
        await withLoadingDeadline(
          Promise.all([
            governanceApi.getSummary(),
            governanceApi.getRbacMatrix(),
            governanceApi.listGovernedK8sClusters
              ? governanceApi
                  .listGovernedK8sClusters()
                  .catch(() => [] as GovernedK8sClusterRecord[])
              : Promise.resolve([] as GovernedK8sClusterRecord[]),
            governanceApi.getPlatformSettings
              ? governanceApi
                  .getPlatformSettings()
                  .catch(() => ({ items: [], versions: [] }))
              : Promise.resolve({ items: [], versions: [] }),
            governanceApi.listAuditEvents({ limit: 150 }),
            governanceApi
              .listMigrationRuns()
              .catch(() => [] as LegacyMigrationSummary[]),
          ]),
          {
            label: 'Governance & RBAC · Load Control Plane',
            deadlineMs: LOADING_DEADLINE_MS,
          },
        );

      setSummary(sumRes);
      setRbacMatrix(matrixRes);
      setK8sClusters(clustersRes);
      setPlatformSettings(settingsRes.items);
      setSettingVersions(settingsRes.versions);
      setAuditEvents(auditRes);
      setMigrationRuns(migRes);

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
  }, [governanceApi]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const selectedRole = useMemo(
    () =>
      rbacMatrix?.roles.find(r => r.roleSlug === selectedRoleSlug) ??
      rbacMatrix?.roles[0] ??
      null,
    [rbacMatrix, selectedRoleSlug],
  );

  useEffect(() => {
    if (!rbacMatrix || !selectedRole) return;
    const nextDraft: Record<string, RbacPolicyEffect | 'inherit'> = {};
    for (const perm of rbacMatrix.permissions) {
      nextDraft[perm.name] = 'inherit';
    }
    for (const pol of rbacMatrix.policies) {
      if (pol.roleSlug === selectedRole.roleSlug) {
        nextDraft[pol.permissionName] = pol.effect;
      }
    }
    setDraftPolicies(nextDraft);
    setPoliciesDirty(false);
  }, [rbacMatrix, selectedRole]);

  // Redirect legacy org / ownership tab bookmarks to unified Org & Squads workspace
  if (rawTabParam === 'org') {
    return <Navigate to="/squads" replace />;
  }
  if (rawTabParam === 'ownership') {
    return <Navigate to="/squads?perspective=triage" replace />;
  }

  const roleSubjects = (rbacMatrix?.subjects ?? []).filter(
    s => s.roleSlug === selectedRole?.roleSlug,
  );

  const pluginIds = Array.from(
    new Set((rbacMatrix?.permissions ?? []).map(p => p.pluginId)),
  ).sort();

  const filteredPermissions = (rbacMatrix?.permissions ?? []).filter(
    (p: DiscoveredPermissionDescriptor) =>
      permPluginFilter === 'all' || p.pluginId === permPluginFilter,
  );

  const filteredAuditEvents = auditEvents.filter(ev => {
    if (
      auditActorFilter.trim() &&
      !ev.actor.toLowerCase().includes(auditActorFilter.trim().toLowerCase())
    ) {
      return false;
    }
    if (
      auditActionFilter.trim() &&
      !ev.action.toLowerCase().includes(auditActionFilter.trim().toLowerCase())
    ) {
      return false;
    }
    if (auditResultFilter !== 'all' && ev.result !== auditResultFilter) {
      return false;
    }
    return true;
  });

  // --- Actions ---
  const handleSaveRolePolicies = async () => {
    if (!selectedRole) return;
    setBusy(true);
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
      setNotice(`Saved RBAC policies for role '${selectedRole.roleSlug}'.`);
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

  const handleDeleteRole = async (roleSlug: string) => {
    setBusy(true);
    try {
      await governanceApi.deleteRole(roleSlug);
      setNotice(`Deleted custom role '${roleSlug}'.`);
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
    if (!selectedRole || !newSubjectRef.trim()) return;
    setBusy(true);
    try {
      await governanceApi.addRoleSubject(
        selectedRole.roleSlug,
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
    if (!selectedRole) return;
    setBusy(true);
    try {
      await governanceApi.removeRoleSubject(selectedRole.roleSlug, subjectRef);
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

  const handleSaveK8sCluster = async () => {
    if (!clusterDraft.clusterKey.trim() || !clusterDraft.apiServer.trim()) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await governanceApi.upsertGovernedK8sCluster(
        clusterDraft.clusterKey.trim(),
        {
          displayName:
            clusterDraft.displayName.trim() || clusterDraft.clusterKey.trim(),
          apiServer: clusterDraft.apiServer.trim(),
          authType: clusterDraft.authType,
          defaultNamespace: clusterDraft.defaultNamespace.trim() || null,
          ...(clusterDraft.token.trim()
            ? { credentials: { token: clusterDraft.token.trim() } }
            : {}),
          skipTlsVerify: clusterDraft.skipTlsVerify,
          enabled: clusterDraft.enabled,
        },
      );
      setClusterDialogOpen(false);
      setNotice(
        `Saved governed K8s cluster '${clusterDraft.clusterKey.trim()}'.`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Save Governed K8s Cluster',
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteK8sCluster = async (clusterKey: string) => {
    setBusy(true);
    try {
      await governanceApi.deleteGovernedK8sCluster(clusterKey);
      setNotice(`Removed governed K8s cluster '${clusterKey}'.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSavePlatformSetting = async () => {
    if (!settingDraft.settingKey.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await governanceApi.upsertPlatformSetting(
        settingDraft.settingKey.trim(),
        {
          value: settingDraft.value,
          isSecret: settingDraft.isSecret,
        },
      );
      setSettingDialogOpen(false);
      setNotice(`Saved platform setting '${settingDraft.settingKey.trim()}'.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Save Platform Setting',
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePlatformSetting = async (settingKey: string) => {
    setBusy(true);
    try {
      await governanceApi.deletePlatformSetting(settingKey);
      setNotice(`Removed setting '${settingKey}'.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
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
            Roles: {summary?.roleCount ?? rbacMatrix?.roles.length ?? 0}
          </Tag>
          <Tag minimal>K8s Clusters: {k8sClusters.length}</Tag>
          <Tag minimal>Settings: {platformSettings.length}</Tag>
          <Tag minimal>Audit Events: {summary?.auditEventCount ?? 0}</Tag>
        </div>

        <div className="idp-toolbar-right">
          <RouterLink to="/squads" style={{ textDecoration: 'none' }}>
            <Button size="small" variant="outlined" icon="people" endIcon="arrow-right">
              Org &amp; Squads
            </Button>
          </RouterLink>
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
            <div className="idp-kpi-label">RBAC Roles &amp; Permissions</div>
            <div className="idp-kpi-value">
              {summary.roleCount} roles ·{' '}
              {rbacMatrix?.permissions.length ?? 0} perms
            </div>
          </Card>
          <Card className="idp-kpi-card">
            <div className="idp-kpi-label">Governed Non-Prod K8s</div>
            <div className="idp-kpi-value">
              {k8sClusters.filter(c => c.enabled).length} / {k8sClusters.length}{' '}
              clusters
            </div>
          </Card>
          <Card className="idp-kpi-card">
            <div className="idp-kpi-label">Org &amp; Squad Footprint</div>
            <div className="idp-kpi-value" style={{ fontSize: 16 }}>
              {summary.squadCount} squads · {summary.userCount} users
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
          <Tab
            id="rbac"
            title="Roles & Permissions Matrix"
            icon="shield"
          />
          <Tab
            id="settings"
            title={`K8s & Platform Settings (${k8sClusters.length + platformSettings.length})`}
            icon="cog"
          />
          <Tab
            id="audit"
            title={`Audit Logs (${auditEvents.length})`}
            icon="history"
          />
        </Tabs>
      </div>

      {/* TAB 1: ROLES & 2D PERMISSIONS MATRIX */}
      {activeTab === 'rbac' && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(270px, 1fr) minmax(0, 2.5fr)',
            gap: 12,
            alignItems: 'start',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Section
              compact
              title={`Roles (${rbacMatrix?.roles.length ?? 0})`}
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
              <SectionCard padded={false}>
                <div className="idp-table-wrap" style={{ border: 'none' }}>
                  <HTMLTable compact interactive>
                    <tbody>
                      {(rbacMatrix?.roles ?? []).map(role => {
                        const isSelected =
                          role.roleSlug === selectedRole?.roleSlug;
                        return (
                          <tr
                            key={role.roleSlug}
                            className={
                              isSelected ? 'idp-table-row--selected' : undefined
                            }
                            onClick={() => setSelectedRoleSlug(role.roleSlug)}
                          >
                            <td>
                              <div style={{ fontWeight: 600 }}>
                                {role.title}
                              </div>
                              <div
                                className="idp-mono"
                                style={{
                                  fontSize: 11,
                                  color: 'var(--idp-fg-muted)',
                                }}
                              >
                                {role.roleSlug}
                              </div>
                            </td>
                            <td style={{ textAlign: 'right' }}>
                              {role.isSystem && <Tag minimal>System</Tag>}
                              {!role.isSystem && canWriteRbac && (
                                <Button
                                  size="small"
                                  variant="minimal"
                                  intent="danger"
                                  icon="trash"
                                  onClick={e => {
                                    e.stopPropagation();
                                    handleDeleteRole(role.roleSlug);
                                  }}
                                />
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </HTMLTable>
                </div>
              </SectionCard>
            </Section>

            {selectedRole && (
              <Section
                compact
                title={`Bound Subjects (${roleSubjects.length})`}
              >
                <SectionCard padded>
                  <div
                    style={{
                      fontSize: 11.5,
                      color: 'var(--idp-fg-secondary)',
                      marginBottom: 8,
                    }}
                  >
                    Bind users (<code>user:default/&lt;user&gt;</code>), vertical squads
                    (<code>group:default/&lt;squad&gt;</code>), or horizontal
                    functional divisions (<code>group:default/fn-&lt;division&gt;</code>).
                  </div>
                  {canWriteRbac && (
                    <div
                      style={{
                        display: 'flex',
                        gap: 6,
                        marginBottom: 8,
                      }}
                    >
                      <InputGroup
                        fill
                        size="small"
                        placeholder="group:default/fn-<division> or user:default/..."
                        value={newSubjectRef}
                        onChange={e => setNewSubjectRef(e.target.value)}
                      />
                      <Button
                        size="small"
                        intent="primary"
                        icon="plus"
                        disabled={!newSubjectRef.trim() || busy}
                        onClick={handleAddRoleSubject}
                      >
                        Bind
                      </Button>
                    </div>
                  )}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    {roleSubjects.map(subj => (
                      <Tag
                        key={subj.subjectRef}
                        minimal
                        intent="primary"
                        className="idp-mono"
                        onRemove={
                          canWriteRbac
                            ? () => handleRemoveRoleSubject(subj.subjectRef)
                            : undefined
                        }
                      >
                        {subj.subjectRef}
                      </Tag>
                    ))}
                    {roleSubjects.length === 0 && (
                      <span
                        style={{
                          fontSize: 11.5,
                          color: 'var(--idp-fg-muted)',
                        }}
                      >
                        No subjects directly bound.
                      </span>
                    )}
                  </div>
                </SectionCard>
              </Section>
            )}
          </div>

          {selectedRole && (
            <Section
              compact
              title={`2D Permission Matrix — ${selectedRole.title}`}
              rightElement={
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <HTMLSelect
                    aria-label="Filter permissions by plugin"
                    value={permPluginFilter}
                    onChange={e => setPermPluginFilter(e.target.value)}
                  >
                    <option value="all">All Plugins</option>
                    {pluginIds.map(pid => (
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
              <SectionCard padded={false}>
                <div className="idp-table-wrap" style={{ border: 'none' }}>
                  <HTMLTable compact striped>
                    <thead>
                      <tr>
                        <th>Plugin</th>
                        <th>Permission</th>
                        <th>Action</th>
                        <th>Policy Effect</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredPermissions.map(perm => {
                        const current = draftPolicies[perm.name] ?? 'inherit';
                        return (
                          <tr key={perm.name}>
                            <td>
                              <Tag minimal>{perm.pluginId}</Tag>
                            </td>
                            <td>
                              <div className="idp-mono" style={{ fontWeight: 600 }}>
                                {perm.name}
                              </div>
                              {perm.description && (
                                <div
                                  style={{
                                    fontSize: 11,
                                    color: 'var(--idp-fg-secondary)',
                                  }}
                                >
                                  {perm.description}
                                </div>
                              )}
                            </td>
                            <td>
                              <Tag minimal>{perm.action ?? '—'}</Tag>
                            </td>
                            <td>
                              <ButtonGroup>
                                <Button
                                  size="small"
                                  aria-label={`Allow ${perm.name}`}
                                  intent={
                                    current === 'allow' ? 'success' : 'none'
                                  }
                                  variant={
                                    current === 'allow' ? 'solid' : 'outlined'
                                  }
                                  disabled={!canWriteRbac}
                                  onClick={() => {
                                    setDraftPolicies(prev => ({
                                      ...prev,
                                      [perm.name]: 'allow',
                                    }));
                                    setPoliciesDirty(true);
                                  }}
                                >
                                  Allow
                                </Button>
                                {perm.supportsConditionalOwner && (
                                  <Button
                                    size="small"
                                    aria-label={`Owner Squad Only ${perm.name}`}
                                    intent={
                                      current === 'conditional_owner'
                                        ? 'primary'
                                        : 'none'
                                    }
                                    variant={
                                      current === 'conditional_owner'
                                        ? 'solid'
                                        : 'outlined'
                                    }
                                    disabled={!canWriteRbac}
                                    onClick={() => {
                                      setDraftPolicies(prev => ({
                                        ...prev,
                                        [perm.name]: 'conditional_owner',
                                      }));
                                      setPoliciesDirty(true);
                                    }}
                                  >
                                    Owner Squad Only
                                  </Button>
                                )}
                                <Button
                                  size="small"
                                  aria-label={`Deny ${perm.name}`}
                                  intent={
                                    current === 'deny' ? 'danger' : 'none'
                                  }
                                  variant={
                                    current === 'deny' ? 'solid' : 'outlined'
                                  }
                                  disabled={!canWriteRbac}
                                  onClick={() => {
                                    setDraftPolicies(prev => ({
                                      ...prev,
                                      [perm.name]: 'deny',
                                    }));
                                    setPoliciesDirty(true);
                                  }}
                                >
                                  Deny
                                </Button>
                                <Button
                                  size="small"
                                  aria-label={`Inherit ${perm.name}`}
                                  variant={
                                    current === 'inherit' ? 'solid' : 'outlined'
                                  }
                                  disabled={!canWriteRbac}
                                  onClick={() => {
                                    setDraftPolicies(prev => ({
                                      ...prev,
                                      [perm.name]: 'inherit',
                                    }));
                                    setPoliciesDirty(true);
                                  }}
                                >
                                  Inherit
                                </Button>
                              </ButtonGroup>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </HTMLTable>
                </div>
              </SectionCard>
            </Section>
          )}
        </div>
      )}

      {/* TAB 2: GOVERNED K8S CLUSTERS & PLATFORM SETTINGS */}
      {activeTab === 'settings' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Section
            compact
            title={`Governed Non-Prod Kubernetes Clusters (${k8sClusters.length})`}
            rightElement={
              canWriteRbac ? (
                <Button
                  size="small"
                  intent="primary"
                  icon="plus"
                  onClick={() => {
                    setClusterDraft({
                      clusterKey: '',
                      displayName: '',
                      apiServer: '',
                      authType: 'service_account',
                      defaultNamespace: 'default',
                      token: '',
                      skipTlsVerify: false,
                      enabled: true,
                    });
                    setClusterDialogOpen(true);
                  }}
                >
                  Register Cluster
                </Button>
              ) : undefined
            }
          >
            <SectionCard padded={false}>
              <div className="idp-table-wrap" style={{ border: 'none' }}>
                <HTMLTable compact striped>
                  <thead>
                    <tr>
                      <th>Cluster</th>
                      <th>API Server</th>
                      <th>Auth &amp; Namespace</th>
                      <th>Contexts</th>
                      <th>Status</th>
                      {canWriteRbac && <th />}
                    </tr>
                  </thead>
                  <tbody>
                    {k8sClusters.map(cl => (
                      <tr key={cl.clusterKey}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{cl.displayName}</div>
                          <div
                            className="idp-mono"
                            style={{
                              fontSize: 11,
                              color: 'var(--idp-fg-muted)',
                            }}
                          >
                            {cl.clusterKey}
                          </div>
                        </td>
                        <td className="idp-mono">{cl.apiServer}</td>
                        <td>
                          <Tag minimal>{cl.authType}</Tag>{' '}
                          <span className="idp-mono">
                            ns:{cl.defaultNamespace || 'default'}
                          </span>
                        </td>
                        <td>
                          <Tag minimal>{cl.contexts.length} contexts</Tag>
                        </td>
                        <td>
                          <Tag
                            minimal
                            intent={cl.enabled ? 'success' : 'warning'}
                          >
                            {cl.enabled ? 'Enabled' : 'Disabled'}
                          </Tag>{' '}
                          <Tag minimal icon="lock">
                            AES-256-GCM
                          </Tag>
                        </td>
                        {canWriteRbac && (
                          <td style={{ textAlign: 'right' }}>
                            <Button
                              size="small"
                              variant="minimal"
                              icon="edit"
                              onClick={() => {
                                setClusterDraft({
                                  clusterKey: cl.clusterKey,
                                  displayName: cl.displayName,
                                  apiServer: cl.apiServer,
                                  authType: cl.authType,
                                  defaultNamespace:
                                    cl.defaultNamespace || 'default',
                                  token: '',
                                  skipTlsVerify: cl.skipTlsVerify,
                                  enabled: cl.enabled,
                                });
                                setClusterDialogOpen(true);
                              }}
                            />
                            <Button
                              size="small"
                              variant="minimal"
                              intent="danger"
                              icon="trash"
                              aria-label={`Delete cluster ${cl.clusterKey}`}
                              onClick={() =>
                                handleDeleteK8sCluster(cl.clusterKey)
                              }
                            />
                          </td>
                        )}
                      </tr>
                    ))}
                    {k8sClusters.length === 0 && (
                      <tr>
                        <td
                          colSpan={6}
                          style={{
                            textAlign: 'center',
                            padding: 16,
                            color: 'var(--idp-fg-muted)',
                          }}
                        >
                          No governed Kubernetes clusters registered in DB yet.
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
            title={`Platform Settings (${platformSettings.length})`}
            rightElement={
              canWriteRbac ? (
                <Button
                  size="small"
                  intent="primary"
                  icon="plus"
                  onClick={() => {
                    setSettingDraft({
                      settingKey: '',
                      value: '',
                      isSecret: false,
                    });
                    setSettingDialogOpen(true);
                  }}
                >
                  Upsert Setting
                </Button>
              ) : undefined
            }
          >
            <SectionCard padded={false}>
              <div className="idp-table-wrap" style={{ border: 'none' }}>
                <HTMLTable compact striped>
                  <thead>
                    <tr>
                      <th>Setting Key</th>
                      <th>Value (Secrets Redacted)</th>
                      <th>Visibility</th>
                      <th>Updated</th>
                      {canWriteRbac && <th />}
                    </tr>
                  </thead>
                  <tbody>
                    {platformSettings.map(st => (
                      <tr key={st.settingKey}>
                        <td className="idp-mono" style={{ fontWeight: 600 }}>
                          {st.settingKey}
                        </td>
                        <td className="idp-mono">{st.value}</td>
                        <td>
                          <Tag
                            minimal
                            intent={st.isSecret ? 'warning' : 'none'}
                            icon={st.isSecret ? 'lock' : 'eye-open'}
                          >
                            {st.isSecret ? 'Encrypted Secret' : 'Plain'}
                          </Tag>
                        </td>
                        <td className="idp-mono">{st.updatedAt}</td>
                        {canWriteRbac && (
                          <td style={{ textAlign: 'right' }}>
                            <Button
                              size="small"
                              variant="minimal"
                              icon="edit"
                              onClick={() => {
                                setSettingDraft({
                                  settingKey: st.settingKey,
                                  value: st.isSecret ? '' : st.value,
                                  isSecret: st.isSecret,
                                });
                                setSettingDialogOpen(true);
                              }}
                            />
                            <Button
                              size="small"
                              variant="minimal"
                              intent="danger"
                              icon="trash"
                              aria-label={`Delete setting ${st.settingKey}`}
                              onClick={() =>
                                handleDeletePlatformSetting(st.settingKey)
                              }
                            />
                          </td>
                        )}
                      </tr>
                    ))}
                    {platformSettings.length === 0 && (
                      <tr>
                        <td
                          colSpan={5}
                          style={{
                            textAlign: 'center',
                            padding: 16,
                            color: 'var(--idp-fg-muted)',
                          }}
                        >
                          No platform settings stored yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </HTMLTable>
              </div>
            </SectionCard>
          </Section>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 12,
              alignItems: 'start',
            }}
          >
            <Section
              compact
              title={`Setting Version History (${settingVersions.length})`}
            >
              <SectionCard padded={false}>
                <div className="idp-table-wrap" style={{ border: 'none' }}>
                  <HTMLTable compact striped>
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>Environment</th>
                        <th>Updated By</th>
                        <th>Created At</th>
                      </tr>
                    </thead>
                    <tbody>
                      {settingVersions.slice(0, 15).map(ver => (
                        <tr key={ver.id}>
                          <td className="idp-mono">#{ver.id}</td>
                          <td>
                            <Tag minimal>{ver.environment}</Tag>
                          </td>
                          <td>{ver.updatedBy || '—'}</td>
                          <td className="idp-mono">{ver.createdAt}</td>
                        </tr>
                      ))}
                      {settingVersions.length === 0 && (
                        <tr>
                          <td
                            colSpan={4}
                            style={{
                              textAlign: 'center',
                              color: 'var(--idp-fg-muted)',
                            }}
                          >
                            No version snapshots recorded.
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
              title={`Legacy Portal Sync Runs (${migrationRuns.length})`}
            >
              <SectionCard padded={false}>
                <div className="idp-table-wrap" style={{ border: 'none' }}>
                  <HTMLTable compact striped>
                    <thead>
                      <tr>
                        <th>Run ID</th>
                        <th>Status</th>
                        <th>Finished At</th>
                      </tr>
                    </thead>
                    <tbody>
                      {migrationRuns.slice(0, 15).map(run => {
                        let runIntent: 'danger' | 'success' | 'none' = 'none';
                        if (run.status === 'failed') runIntent = 'danger';
                        else if (run.status === 'completed') {
                          runIntent = 'success';
                        }
                        return (
                          <tr key={run.runId}>
                            <td className="idp-mono">
                              {run.runId.slice(0, 10)}...
                            </td>
                            <td>
                              <Tag minimal intent={runIntent}>
                                {run.status}
                              </Tag>
                            </td>
                            <td className="idp-mono">{run.finishedAt}</td>
                          </tr>
                        );
                      })}
                      {migrationRuns.length === 0 && (
                        <tr>
                          <td
                            colSpan={3}
                            style={{
                              textAlign: 'center',
                              color: 'var(--idp-fg-muted)',
                            }}
                          >
                            No legacy sync runs executed yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </HTMLTable>
                </div>
              </SectionCard>
            </Section>
          </div>
        </div>
      )}

      {/* TAB 3: AUDIT LOGS */}
      {activeTab === 'audit' && (
        <Section
          compact
          title={`Platform Audit Trail (${filteredAuditEvents.length})`}
          rightElement={
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <InputGroup
                size="small"
                placeholder="Filter actor..."
                value={auditActorFilter}
                onChange={e => setAuditActorFilter(e.target.value)}
              />
              <InputGroup
                size="small"
                placeholder="Filter action..."
                value={auditActionFilter}
                onChange={e => setAuditActionFilter(e.target.value)}
              />
              <HTMLSelect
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
          <SectionCard padded={false}>
            <div className="idp-table-wrap" style={{ border: 'none' }}>
              <HTMLTable compact interactive striped>
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Actor</th>
                    <th>Action</th>
                    <th>Resource</th>
                    <th>Env</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAuditEvents.map(ev => {
                    let resultIntent: 'success' | 'warning' | 'danger' =
                      'danger';
                    if (ev.result === 'SUCCESS') resultIntent = 'success';
                    else if (ev.result === 'DENIED') resultIntent = 'warning';
                    return (
                      <tr
                        key={ev.eventId}
                        onClick={() => setPreviewAuditEvent(ev)}
                      >
                        <td className="idp-mono">{ev.occurredAt}</td>
                        <td className="idp-mono">{ev.actor}</td>
                        <td className="idp-mono" style={{ fontWeight: 600 }}>
                          {ev.action}
                        </td>
                        <td className="idp-mono">
                          {ev.resourceType}:{ev.resourceId}
                        </td>
                        <td>
                          <Tag minimal>{ev.environment}</Tag>
                        </td>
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
                          padding: 18,
                          color: 'var(--idp-fg-muted)',
                        }}
                      >
                        No audit events match the active filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </HTMLTable>
            </div>
          </SectionCard>
        </Section>
      )}

      {/* AUDIT EVENT INSPECTOR DRAWER */}
      <Drawer
        isOpen={Boolean(previewAuditEvent)}
        onClose={() => setPreviewAuditEvent(null)}
        size="440px"
        title="Audit Event Inspector"
        icon="history"
      >
        <div className="idp-drawer-body">
          {previewAuditEvent && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="idp-kv-grid">
                <div className="idp-kv-key">Event ID</div>
                <div className="idp-kv-val idp-mono">
                  {previewAuditEvent.eventId}
                </div>
                <div className="idp-kv-key">Occurred At</div>
                <div className="idp-kv-val idp-mono">
                  {previewAuditEvent.occurredAt}
                </div>
                <div className="idp-kv-key">Actor</div>
                <div className="idp-kv-val idp-mono">
                  {previewAuditEvent.actor}
                </div>
                <div className="idp-kv-key">Action</div>
                <div className="idp-kv-val idp-mono">
                  {previewAuditEvent.action}
                </div>
                <div className="idp-kv-key">Resource</div>
                <div className="idp-kv-val idp-mono">
                  {previewAuditEvent.resourceType}:{previewAuditEvent.resourceId}
                </div>
                <div className="idp-kv-key">Correlation ID</div>
                <div className="idp-kv-val idp-mono">
                  {previewAuditEvent.correlationId}
                </div>
              </div>
              <Divider />
              <Pre style={{ margin: 0, fontSize: 11.5, overflow: 'auto' }}>
                {JSON.stringify(previewAuditEvent, null, 2)}
              </Pre>
            </div>
          )}
        </div>
      </Drawer>

      {/* DIALOG: CREATE RBAC ROLE */}
      <Dialog
        isOpen={roleDialogOpen}
        onClose={() => setRoleDialogOpen(false)}
        title="Create Custom RBAC Role"
      >
        <DialogBody>
          <FormGroup label="Role Title">
            <InputGroup
              placeholder="e.g. QA Automation Engineer"
              value={newRoleTitle}
              onChange={e => setNewRoleTitle(e.target.value)}
            />
          </FormGroup>
          <FormGroup label="Description">
            <InputGroup
              placeholder="Permissions for QC automation & UAT inspection"
              value={newRoleDescription}
              onChange={e => setNewRoleDescription(e.target.value)}
            />
          </FormGroup>
        </DialogBody>
        <DialogFooter
          actions={
            <Fragment>
              <Button
                variant="outlined"
                onClick={() => setRoleDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                intent="primary"
                disabled={!newRoleTitle.trim() || busy}
                onClick={handleCreateRole}
              >
                Create Role
              </Button>
            </Fragment>
          }
        />
      </Dialog>

      {/* DIALOG: REGISTER / EDIT GOVERNED K8S CLUSTER */}
      <Dialog
        isOpen={clusterDialogOpen}
        onClose={() => setClusterDialogOpen(false)}
        title="Governed Non-Prod Kubernetes Cluster"
      >
        <DialogBody>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <FormGroup label="Cluster Key">
              <InputGroup
                placeholder="uat-ocp-01"
                value={clusterDraft.clusterKey}
                onChange={e =>
                  setClusterDraft(d => ({ ...d, clusterKey: e.target.value }))
                }
              />
            </FormGroup>
            <FormGroup label="Display Name">
              <InputGroup
                placeholder="UAT OpenShift Cluster 01"
                value={clusterDraft.displayName}
                onChange={e =>
                  setClusterDraft(d => ({ ...d, displayName: e.target.value }))
                }
              />
            </FormGroup>
          </div>
          <FormGroup label="Kubernetes API Server URL">
            <InputGroup
              placeholder="https://api.uat-k8s.internal:6443"
              value={clusterDraft.apiServer}
              onChange={e =>
                setClusterDraft(d => ({ ...d, apiServer: e.target.value }))
              }
            />
          </FormGroup>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <FormGroup label="Auth Type">
              <HTMLSelect
                fill
                value={clusterDraft.authType}
                onChange={e =>
                  setClusterDraft(d => ({ ...d, authType: e.target.value }))
                }
              >
                <option value="service_account">service_account</option>
                <option value="client_cert">client_cert</option>
                <option value="kubeconfig">kubeconfig</option>
              </HTMLSelect>
            </FormGroup>
            <FormGroup label="Default Namespace">
              <InputGroup
                value={clusterDraft.defaultNamespace}
                onChange={e =>
                  setClusterDraft(d => ({
                    ...d,
                    defaultNamespace: e.target.value,
                  }))
                }
              />
            </FormGroup>
          </div>
          <FormGroup
            label="Bearer Token (optional on edit — encrypted with AES-256-GCM)"
          >
            <InputGroup
              type="password"
              placeholder="Leave blank to preserve existing encrypted credentials"
              value={clusterDraft.token}
              onChange={e =>
                setClusterDraft(d => ({ ...d, token: e.target.value }))
              }
            />
          </FormGroup>
          <div style={{ display: 'flex', gap: 16 }}>
            <Switch
              checked={clusterDraft.enabled}
              onChange={e =>
                setClusterDraft(d => ({
                  ...d,
                  enabled: e.currentTarget.checked,
                }))
              }
              label="Cluster Enabled"
            />
            <Switch
              checked={clusterDraft.skipTlsVerify}
              onChange={e =>
                setClusterDraft(d => ({
                  ...d,
                  skipTlsVerify: e.currentTarget.checked,
                }))
              }
              label="Skip TLS Verify (UAT)"
            />
          </div>
        </DialogBody>
        <DialogFooter
          actions={
            <Fragment>
              <Button
                variant="outlined"
                onClick={() => setClusterDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                intent="primary"
                disabled={
                  !clusterDraft.clusterKey.trim() ||
                  !clusterDraft.apiServer.trim() ||
                  busy
                }
                onClick={handleSaveK8sCluster}
              >
                Save Cluster
              </Button>
            </Fragment>
          }
        />
      </Dialog>

      {/* DIALOG: UPSERT PLATFORM SETTING */}
      <Dialog
        isOpen={settingDialogOpen}
        onClose={() => setSettingDialogOpen(false)}
        title="Upsert Platform Setting"
      >
        <DialogBody>
          <FormGroup label="Setting Key">
            <InputGroup
              placeholder="e.g. gitlab.catalog.default_branch"
              value={settingDraft.settingKey}
              onChange={e =>
                setSettingDraft(d => ({ ...d, settingKey: e.target.value }))
              }
            />
          </FormGroup>
          <FormGroup label="Setting Value">
            <InputGroup
              type={settingDraft.isSecret ? 'password' : 'text'}
              placeholder={
                settingDraft.isSecret
                  ? 'Encrypted at rest via AES-256-GCM'
                  : 'Setting value'
              }
              value={settingDraft.value}
              onChange={e =>
                setSettingDraft(d => ({ ...d, value: e.target.value }))
              }
            />
          </FormGroup>
          <Switch
            checked={settingDraft.isSecret}
            onChange={e =>
              setSettingDraft(d => ({
                ...d,
                isSecret: e.currentTarget.checked,
              }))
            }
            label="Encrypt & Redact as Secret (AES-256-GCM)"
          />
        </DialogBody>
        <DialogFooter
          actions={
            <Fragment>
              <Button
                variant="outlined"
                onClick={() => setSettingDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                intent="primary"
                disabled={!settingDraft.settingKey.trim() || busy}
                onClick={handleSavePlatformSetting}
              >
                Save Setting
              </Button>
            </Fragment>
          }
        />
      </Dialog>
    </div>
  );
};
