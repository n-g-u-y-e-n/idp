import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
  Button,
  Callout,
  Card,
  Dialog,
  DialogBody,
  DialogFooter,
  FormGroup,
  HTMLSelect,
  HTMLTable,
  Pre,
  ProgressBar,
  Section,
  SectionCard,
  Tab,
  Tabs,
  Tag,
} from '@blueprintjs/core';
import { Entity, stringifyEntityRef } from '@backstage/catalog-model';
import { useApi, useApiHolder } from '@backstage/frontend-plugin-api';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import {
  DoraMetricsSnapshot,
  opsIntegrationsApiRef,
} from '@internal/plugin-ops-integrations';
import { orgGovernanceApiRef } from '@internal/plugin-org-governance';
import {
  ClaimWorkloadPayload,
  uatK8sOpsApiRef,
  UatWorkloadItem,
} from '@internal/plugin-uat-k8s-ops';
import {
  ArchSystemRecord,
  formatUnknownErrorLog,
  LOADING_DEADLINE_MS,
  OrgMembershipRecord,
  OrgUnitRecord,
  OrgUserRecord,
  withLoadingDeadline,
} from '@internal/shared-types';

type SquadTabId = 'services' | 'apis' | 'triage';

export const SquadHubPage = () => {
  const apiHolder = useApiHolder();
  const governanceApi = apiHolder.get(orgGovernanceApiRef);
  const catalogApi = useApi(catalogApiRef);
  const uatK8sApi = useApi(uatK8sOpsApiRef);
  const opsApi = useApi(opsIntegrationsApiRef);
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorLog, setErrorLog] = useState<string | null>(null);
  const [tab, setTab] = useState<SquadTabId>('services');

  const [groups, setGroups] = useState<Entity[]>([]);
  const [users, setUsers] = useState<Entity[]>([]);
  const [components, setComponents] = useState<Entity[]>([]);
  const [apis, setApis] = useState<Entity[]>([]);
  const [workloads, setWorkloads] = useState<UatWorkloadItem[]>([]);
  const [govUnits, setGovUnits] = useState<OrgUnitRecord[]>([]);
  const [govUsers, setGovUsers] = useState<OrgUserRecord[]>([]);
  const [govMemberships, setGovMemberships] = useState<OrgMembershipRecord[]>(
    [],
  );
  const [govSystems, setGovSystems] = useState<ArchSystemRecord[]>([]);
  const [parentFilter, setParentFilter] = useState<string>('all');
  const [selectedSquadName, setSelectedSquadName] = useState<string>('');
  const [dora, setDora] = useState<DoraMetricsSnapshot | null>(null);

  const [claimTarget, setClaimTarget] = useState<UatWorkloadItem | null>(null);
  const [claimOwner, setClaimOwner] = useState<string>(
    'group:default/payment-platform',
  );
  const [claimLayer, setClaimLayer] =
    useState<ClaimWorkloadPayload['architectureLayer']>('service');
  const [claimCriticality, setClaimCriticality] =
    useState<ClaimWorkloadPayload['criticality']>('tier-2');
  const [claiming, setClaiming] = useState(false);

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
        unitsRes,
        orgUsersRes,
        memRes,
        sysRes,
      ] = await withLoadingDeadline(
        Promise.all([
          catalogApi.getEntities({ filter: { kind: 'Group' } }),
          catalogApi.getEntities({ filter: { kind: 'User' } }),
          catalogApi.getEntities({ filter: { kind: 'Component' } }),
          catalogApi.getEntities({ filter: { kind: 'API' } }),
          uatK8sApi.listWorkloads().catch(() => [] as UatWorkloadItem[]),
          governanceApi
            ? governanceApi.listOrgUnits().catch(() => [] as OrgUnitRecord[])
            : Promise.resolve([] as OrgUnitRecord[]),
          governanceApi
            ? governanceApi.listOrgUsers().catch(() => [] as OrgUserRecord[])
            : Promise.resolve([] as OrgUserRecord[]),
          governanceApi
            ? governanceApi
                .listMemberships()
                .catch(() => [] as OrgMembershipRecord[])
            : Promise.resolve([] as OrgMembershipRecord[]),
          governanceApi
            ? governanceApi.listSystems().catch(() => [] as ArchSystemRecord[])
            : Promise.resolve([] as ArchSystemRecord[]),
        ]),
        {
          label: 'Squad Hub · Load Squads & Inventory',
          deadlineMs: LOADING_DEADLINE_MS,
        },
      );
      setGroups(gRes.items);
      setUsers(uRes.items);
      setComponents(cRes.items);
      setApis(aRes.items);
      setWorkloads(wRes);
      setGovUnits(unitsRes);
      setGovUsers(orgUsersRes);
      setGovMemberships(memRes);
      setGovSystems(sysRes);

      const squadsOnly = gRes.items.filter(
        g => String(g.spec?.type ?? '').toLowerCase() === 'squad',
      );
      const defaultGroup = squadsOnly[0] ?? gRes.items[0];
      if (defaultGroup) {
        setSelectedSquadName(prev => prev || defaultGroup.metadata.name);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Squad Hub · Load Squads & Inventory',
          elapsedMs: Date.now() - startedAt,
          deadlineMs: LOADING_DEADLINE_MS,
        }),
      );
    } finally {
      setLoading(false);
    }
  }, [catalogApi, uatK8sApi, governanceApi]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!selectedSquadName) return;
    opsApi
      .getDoraMetrics(selectedSquadName, 30)
      .then(setDora)
      .catch(() => setDora(null));
  }, [opsApi, selectedSquadName]);

  const govUnitBySlug = useMemo(() => {
    const map = new Map<string, OrgUnitRecord>();
    for (const u of govUnits) map.set(u.slug.toLowerCase(), u);
    return map;
  }, [govUnits]);

  const govUserBySlug = useMemo(() => {
    const map = new Map<string, OrgUserRecord>();
    for (const u of govUsers) map.set(u.userSlug.toLowerCase(), u);
    return map;
  }, [govUsers]);

  const memberRoleByUnitAndUser = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of govMemberships) {
      map.set(
        `${m.unitSlug.toLowerCase()}:${m.userSlug.toLowerCase()}`,
        m.memberRole,
      );
    }
    return map;
  }, [govMemberships]);

  const parentUnits = useMemo(
    () => govUnits.filter(u => u.unitType !== 'squad'),
    [govUnits],
  );

  const sortedGroups = useMemo(() => {
    return [...groups]
      .filter(g => {
        if (String(g.spec?.type ?? '').toLowerCase() === 'role') return false;
        if (parentFilter !== 'all') {
          const unit = govUnitBySlug.get(g.metadata.name.toLowerCase());
          const parentFromSpec = String(g.spec?.parent ?? '')
            .replace(/^group:default\//i, '')
            .toLowerCase();
          const unitParent = (unit?.parentSlug ?? parentFromSpec).toLowerCase();
          if (
            g.metadata.name.toLowerCase() !== parentFilter.toLowerCase() &&
            unitParent !== parentFilter.toLowerCase()
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        const aSquad =
          String(a.spec?.type ?? '').toLowerCase() === 'squad' ? 0 : 1;
        const bSquad =
          String(b.spec?.type ?? '').toLowerCase() === 'squad' ? 0 : 1;
        if (aSquad !== bSquad) return aSquad - bSquad;
        return a.metadata.name.localeCompare(b.metadata.name);
      });
  }, [groups, parentFilter, govUnitBySlug]);

  const selectedGroup = useMemo(
    () =>
      sortedGroups.find(g => g.metadata.name === selectedSquadName) ??
      sortedGroups[0],
    [sortedGroups, selectedSquadName],
  );

  const selectedGroupRef = selectedGroup
    ? stringifyEntityRef(selectedGroup).toLowerCase()
    : '';

  const membersByGroup = useMemo(() => {
    const map = new Map<string, Entity[]>();
    for (const user of users) {
      const memberOf = (user.spec?.memberOf as string[] | undefined) ?? [];
      for (const rawGroup of memberOf) {
        const ref = rawGroup.includes(':')
          ? rawGroup.toLowerCase()
          : `group:default/${rawGroup.toLowerCase()}`;
        const list = map.get(ref) ?? [];
        list.push(user);
        map.set(ref, list);
      }
    }
    return map;
  }, [users]);

  const selectedMembers = useMemo(
    () => (selectedGroupRef ? membersByGroup.get(selectedGroupRef) ?? [] : []),
    [membersByGroup, selectedGroupRef],
  );

  const ownedComponents = useMemo(() => {
    if (!selectedGroupRef) return [];
    return components.filter(c => {
      const owner = String(c.spec?.owner ?? '').toLowerCase();
      return (
        owner === selectedGroupRef ||
        owner === selectedGroup?.metadata.name.toLowerCase()
      );
    });
  }, [components, selectedGroupRef, selectedGroup]);

  const ownedApis = useMemo(() => {
    if (!selectedGroupRef) return [];
    return apis.filter(a => {
      const owner = String(a.spec?.owner ?? '').toLowerCase();
      return (
        owner === selectedGroupRef ||
        owner === selectedGroup?.metadata.name.toLowerCase()
      );
    });
  }, [apis, selectedGroupRef, selectedGroup]);

  const workloadByEntityName = useMemo(() => {
    const map = new Map<string, UatWorkloadItem>();
    for (const w of workloads) {
      map.set(w.entityName.toLowerCase(), w);
    }
    return map;
  }, [workloads]);

  const unclaimedWorkloads = useMemo(
    () => workloads.filter(w => w.provenance === 'observed'),
    [workloads],
  );

  const ownedSystems = useMemo(() => {
    if (!selectedGroup) return [];
    const slug = selectedGroup.metadata.name.toLowerCase();
    return govSystems.filter(
      s => (s.ownerUnitSlug ?? '').toLowerCase() === slug,
    );
  }, [govSystems, selectedGroup]);

  const openClaimDialog = (w: UatWorkloadItem) => {
    setClaimTarget(w);
    setClaimOwner(selectedGroupRef || 'group:default/payment-platform');
    const validLayers = [
      'channel',
      'bff',
      'process-api',
      'system-api',
      'adapter',
      'worker',
      'service',
    ] as const;
    const matchedLayer = validLayers.find(l => l === w.architectureLayer);
    setClaimLayer(matchedLayer ?? 'service');
    setClaimCriticality('tier-2');
  };

  const submitClaim = async () => {
    if (!claimTarget) return;
    setClaiming(true);
    try {
      if (governanceApi) {
        await governanceApi.claimWorkload(claimTarget.entityName, {
          owner: claimOwner,
          architectureLayer: claimLayer,
          criticality: claimCriticality,
          dataClassification: 'internal',
        });
      } else {
        await uatK8sApi.claimWorkload(claimTarget.entityName, {
          owner: claimOwner,
          architectureLayer: claimLayer,
          criticality: claimCriticality,
          dataClassification: 'internal',
        });
      }
      setClaimTarget(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setClaiming(false);
    }
  };

  return (
    <div className="idp-page">
      <div className="idp-toolbar">
        <div className="idp-toolbar-left">
          <h1 className="idp-page-title">
            Squads &amp; Org Units ({sortedGroups.length})
          </h1>
          <Tag minimal intent="primary">
            Members: {users.length}
          </Tag>
          <Tag minimal intent={unclaimedWorkloads.length > 0 ? 'warning' : 'none'}>
            Unclaimed: {unclaimedWorkloads.length}
          </Tag>
          {parentUnits.length > 0 && (
            <HTMLSelect
              aria-label="Filter squads by division or department"
              value={parentFilter}
              onChange={e => setParentFilter(e.target.value)}
            >
              <option value="all">All Divisions / Departments</option>
              {parentUnits.map(pu => (
                <option key={pu.slug} value={pu.slug}>
                  {pu.title} ({pu.unitType})
                </option>
              ))}
            </HTMLSelect>
          )}
        </div>

        <div className="idp-toolbar-right">
          <Button
            size="small"
            variant="outlined"
            icon="shield"
            onClick={() => navigate('/governance')}
          >
            Governance &amp; RBAC
          </Button>
          <Button
            size="small"
            variant="outlined"
            icon="refresh"
            disabled={loading}
            onClick={loadAll}
          >
            Refresh
          </Button>
        </div>
      </div>

      {loading && <ProgressBar intent="primary" />}
      {error && (
        <Callout
          intent="danger"
          icon="error"
          title={error}
          style={{ marginBottom: 12 }}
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

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(250px, 1fr) minmax(0, 3fr)',
          gap: 12,
          alignItems: 'start',
        }}
      >
        {/* Left pane: Dense Squad Selector List */}
        <Section compact title="Squad Directory">
          <div className="idp-table-wrap" style={{ border: 0 }}>
            <HTMLTable compact interactive>
              <tbody>
                {sortedGroups.map(group => {
                  const ref = stringifyEntityRef(group).toLowerCase();
                  const count = (membersByGroup.get(ref) ?? []).length;
                  const isSelected =
                    selectedGroup?.metadata.name === group.metadata.name;
                  const unitType = String(group.spec?.type ?? 'team');

                  return (
                    <tr
                      key={group.metadata.name}
                      className={
                        isSelected ? 'idp-table-row--selected' : undefined
                      }
                      onClick={() => setSelectedSquadName(group.metadata.name)}
                    >
                      <td>
                        <div style={{ fontWeight: 600 }}>
                          {group.metadata.title ?? group.metadata.name}
                        </div>
                        <div
                          className="idp-mono"
                          style={{ color: 'var(--idp-fg-muted)' }}
                        >
                          {unitType} · {count} members
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </HTMLTable>
          </div>
        </Section>

        {/* Right pane: Selected Squad Operational Detail */}
        {selectedGroup && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Section
              compact
              title={
                selectedGroup.metadata.title ?? selectedGroup.metadata.name
              }
              subtitle={selectedGroup.metadata.description}
              rightElement={
                <RouterLink
                  to={`/catalog/default/group/${selectedGroup.metadata.name}`}
                  style={{ textDecoration: 'none' }}
                >
                  <Button size="small" variant="outlined" endIcon="arrow-right">
                    Catalog Group Entity
                  </Button>
                </RouterLink>
              }
            >
              <SectionCard padded>
                {ownedSystems.length > 0 && (
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 6,
                      marginBottom: 10,
                    }}
                  >
                    {ownedSystems.map(sys => (
                      <RouterLink
                        key={sys.slug}
                        to={`/catalog/default/system/${encodeURIComponent(
                          sys.slug,
                        )}`}
                        style={{ textDecoration: 'none' }}
                      >
                        <Tag interactive intent="primary" minimal>
                          System: {sys.title}
                        </Tag>
                      </RouterLink>
                    ))}
                  </div>
                )}

                {dora && (
                  <div className="idp-kpi-grid">
                    <Card className="idp-kpi-card">
                      <div className="idp-kpi-label">Deploys / wk</div>
                      <div className="idp-kpi-value">
                        {dora.deploymentFrequencyPerWeek}
                      </div>
                    </Card>
                    <Card className="idp-kpi-card">
                      <div className="idp-kpi-label">Lead Time</div>
                      <div className="idp-kpi-value">{dora.leadTimeHours}h</div>
                    </Card>
                    <Card className="idp-kpi-card">
                      <div className="idp-kpi-label">Change Failure</div>
                      <div className="idp-kpi-value">
                        {dora.changeFailureRatePct}%
                      </div>
                    </Card>
                    <Card className="idp-kpi-card">
                      <div className="idp-kpi-label">MTTR</div>
                      <div className="idp-kpi-value">{dora.mttrMinutes}m</div>
                    </Card>
                  </div>
                )}

                <div
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    textTransform: 'uppercase',
                    letterSpacing: '0.05em',
                    color: 'var(--idp-fg-secondary)',
                    marginBottom: 6,
                  }}
                >
                  Roster ({selectedMembers.length})
                </div>
                <div className="idp-table-wrap">
                  <HTMLTable compact striped>
                    <thead>
                      <tr>
                        <th>Member</th>
                        <th>Role</th>
                        <th>Email</th>
                        <th>GitLab</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedMembers.map(member => {
                        const profile =
                          (member.spec?.profile as
                            | { displayName?: string; email?: string }
                            | undefined) ?? {};
                        const displayName =
                          profile.displayName ?? member.metadata.name;
                        const govUser = govUserBySlug.get(
                          member.metadata.name.toLowerCase(),
                        );
                        const memberRole = selectedGroup
                          ? memberRoleByUnitAndUser.get(
                              `${selectedGroup.metadata.name.toLowerCase()}:${member.metadata.name.toLowerCase()}`,
                            )
                          : undefined;

                        return (
                          <tr key={member.metadata.name}>
                            <td>
                              <RouterLink
                                to={`/catalog/default/user/${member.metadata.name}`}
                                className="idp-link"
                              >
                                {displayName}
                              </RouterLink>
                            </td>
                            <td>
                              <Tag
                                minimal
                                intent={
                                  memberRole === 'squad_lead' ||
                                  memberRole === 'tech_lead'
                                    ? 'primary'
                                    : 'none'
                                }
                              >
                                {memberRole ?? 'member'}
                              </Tag>
                            </td>
                            <td>{profile.email ?? govUser?.email ?? '—'}</td>
                            <td className="idp-mono">
                              {govUser?.gitlabUsername
                                ? `@${govUser.gitlabUsername}`
                                : '—'}
                            </td>
                          </tr>
                        );
                      })}
                      {selectedMembers.length === 0 && (
                        <tr>
                          <td
                            colSpan={4}
                            style={{
                              textAlign: 'center',
                              padding: 14,
                              color: 'var(--idp-fg-muted)',
                            }}
                          >
                            No members currently listed in this group.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </HTMLTable>
                </div>
              </SectionCard>
            </Section>

            <div>
              <Tabs
                id="idp-squad-detail-tabs"
                selectedTabId={tab}
                onChange={id => setTab(id as SquadTabId)}
              >
                <Tab
                  id="services"
                  title={`Owned Services (${ownedComponents.length})`}
                  icon="cube"
                />
                <Tab
                  id="apis"
                  title={`Owned APIs (${ownedApis.length})`}
                  icon="code"
                />
                <Tab
                  id="triage"
                  title={`Unclaimed Triage (${unclaimedWorkloads.length})`}
                  icon="endorsed"
                />
              </Tabs>

              <div className="idp-table-wrap" style={{ marginTop: 8 }}>
                {tab === 'services' && (
                  <HTMLTable compact interactive striped>
                    <thead>
                      <tr>
                        <th>Component</th>
                        <th>Layer / Type</th>
                        <th>System</th>
                        <th>Provenance</th>
                        <th>UAT Sync / Health</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ownedComponents.map(comp => {
                        const ann = comp.metadata.annotations ?? {};
                        const runtime = workloadByEntityName.get(
                          comp.metadata.name.toLowerCase(),
                        );
                        return (
                          <tr key={comp.metadata.name}>
                            <td>
                              <RouterLink
                                to={`/catalog/default/component/${comp.metadata.name}`}
                                className="idp-link"
                              >
                                {comp.metadata.name}
                              </RouterLink>
                            </td>
                            <td>
                              <Tag minimal className="idp-mono">
                                {ann['idp.internal/architecture-layer'] ??
                                  String(comp.spec?.type ?? 'service')}
                              </Tag>
                            </td>
                            <td>{String(comp.spec?.system ?? '—')}</td>
                            <td>
                              <Tag minimal intent="primary">
                                {ann['idp.internal/provenance'] ?? 'governed'}
                              </Tag>
                            </td>
                            <td>
                              {runtime ? (
                                <span>
                                  {runtime.argoCd?.syncStatus ?? '—'} /{' '}
                                  {runtime.argoCd?.healthStatus ?? '—'}
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {ownedComponents.length === 0 && (
                        <tr>
                          <td
                            colSpan={5}
                            style={{
                              textAlign: 'center',
                              padding: 16,
                              color: 'var(--idp-fg-muted)',
                            }}
                          >
                            No components owned by this squad yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </HTMLTable>
                )}

                {tab === 'apis' && (
                  <HTMLTable compact interactive striped>
                    <thead>
                      <tr>
                        <th>API</th>
                        <th>Type</th>
                        <th>Lifecycle</th>
                        <th>System</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ownedApis.map(api => (
                        <tr key={api.metadata.name}>
                          <td>
                            <RouterLink
                              to={`/catalog/default/api/${api.metadata.name}`}
                              className="idp-link"
                            >
                              {api.metadata.name}
                            </RouterLink>
                          </td>
                          <td>
                            <Tag minimal className="idp-mono">
                              {String(api.spec?.type ?? 'openapi')}
                            </Tag>
                          </td>
                          <td>{String(api.spec?.lifecycle ?? '—')}</td>
                          <td>{String(api.spec?.system ?? '—')}</td>
                        </tr>
                      ))}
                      {ownedApis.length === 0 && (
                        <tr>
                          <td
                            colSpan={4}
                            style={{
                              textAlign: 'center',
                              padding: 16,
                              color: 'var(--idp-fg-muted)',
                            }}
                          >
                            No APIs owned by this squad yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </HTMLTable>
                )}

                {tab === 'triage' && (
                  <HTMLTable compact interactive striped>
                    <thead>
                      <tr>
                        <th>Workload</th>
                        <th>Cluster / Namespace</th>
                        <th>Replicas</th>
                        <th>Sync / Health</th>
                        <th style={{ textAlign: 'right' }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {unclaimedWorkloads.map(w => (
                        <tr key={`${w.cluster}-${w.namespace}-${w.name}`}>
                          <td>
                            <strong>{w.name}</strong>
                          </td>
                          <td className="idp-mono">
                            {w.cluster} / {w.namespace}
                          </td>
                          <td>
                            {w.readyReplicas}/{w.desiredReplicas}
                          </td>
                          <td>
                            {w.argoCd?.syncStatus ?? '—'} /{' '}
                            {w.argoCd?.healthStatus ?? '—'}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <Button
                              size="small"
                              intent="primary"
                              icon="endorsed"
                              onClick={() => openClaimDialog(w)}
                            >
                              Claim Ownership
                            </Button>
                          </td>
                        </tr>
                      ))}
                      {unclaimedWorkloads.length === 0 && (
                        <tr>
                          <td
                            colSpan={5}
                            style={{
                              textAlign: 'center',
                              padding: 16,
                              color: 'var(--idp-fg-muted)',
                            }}
                          >
                            All discovered UAT workloads are claimed or
                            governed.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </HTMLTable>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      <Dialog
        isOpen={Boolean(claimTarget)}
        onClose={() => setClaimTarget(null)}
        title={`Claim Workload — ${claimTarget?.name ?? ''}`}
        icon="endorsed"
      >
        <DialogBody>
          <FormGroup label="Owner Squad">
            <HTMLSelect
              fill
              value={claimOwner}
              onChange={e => setClaimOwner(e.target.value)}
            >
              {sortedGroups.map(g => {
                const ref = stringifyEntityRef(g);
                return (
                  <option key={ref} value={ref}>
                    {g.metadata.title ?? g.metadata.name} ({ref})
                  </option>
                );
              })}
            </HTMLSelect>
          </FormGroup>
          <FormGroup label="Architecture Layer">
            <HTMLSelect
              fill
              value={claimLayer}
              onChange={e =>
                setClaimLayer(
                  e.target.value as ClaimWorkloadPayload['architectureLayer'],
                )
              }
            >
              {[
                'channel',
                'bff',
                'process-api',
                'system-api',
                'adapter',
                'worker',
                'service',
              ].map(l => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </HTMLSelect>
          </FormGroup>
          <FormGroup label="Criticality Tier">
            <HTMLSelect
              fill
              value={claimCriticality}
              onChange={e =>
                setClaimCriticality(
                  e.target.value as ClaimWorkloadPayload['criticality'],
                )
              }
            >
              {['tier-1', 'tier-2', 'tier-3', 'tier-4'].map(t => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </HTMLSelect>
          </FormGroup>
        </DialogBody>
        <DialogFooter
          actions={
            <>
              <Button
                disabled={claiming}
                onClick={() => setClaimTarget(null)}
              >
                Cancel
              </Button>
              <Button
                intent="primary"
                loading={claiming}
                disabled={claiming}
                onClick={submitClaim}
              >
                Confirm Claim
              </Button>
            </>
          }
        />
      </Dialog>
    </div>
  );
};
