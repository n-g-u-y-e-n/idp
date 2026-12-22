import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Avatar,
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
  Grid,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Tab,
  Tabs,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@material-ui/core';
import GroupIcon from '@material-ui/icons/Group';
import AssignmentTurnedInIcon from '@material-ui/icons/AssignmentTurnedIn';
import GavelIcon from '@material-ui/icons/Gavel';
import RefreshIcon from '@material-ui/icons/Refresh';
import { Entity, stringifyEntityRef } from '@backstage/catalog-model';
import {
  Content,
  Header,
  HeaderLabel,
  Page,
  Progress,
} from '@backstage/core-components';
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
  OrgMembershipRecord,
  OrgUnitRecord,
  OrgUserRecord,
} from '@internal/shared-types';

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map(p => p[0]?.toUpperCase() ?? '')
    .join('');
}

export const SquadHubPage = () => {
  const apiHolder = useApiHolder();
  const governanceApi = apiHolder.get(orgGovernanceApiRef);
  const catalogApi = useApi(catalogApiRef);
  const uatK8sApi = useApi(uatK8sOpsApiRef);
  const opsApi = useApi(opsIntegrationsApiRef);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState(0);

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

  // Claim Dialog state
  const [claimTarget, setClaimTarget] = useState<UatWorkloadItem | null>(null);
  const [claimOwner, setClaimOwner] = useState<string>('group:default/payment-platform');
  const [claimLayer, setClaimLayer] =
    useState<ClaimWorkloadPayload['architectureLayer']>('service');
  const [claimCriticality, setClaimCriticality] =
    useState<ClaimWorkloadPayload['criticality']>('tier-2');
  const [claiming, setClaiming] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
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
      ] = await Promise.all([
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
      ]);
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
      if (defaultGroup && !selectedSquadName) {
        setSelectedSquadName(defaultGroup.metadata.name);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [catalogApi, uatK8sApi, governanceApi, selectedSquadName]);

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
        // Hide internal RBAC role groups from Squad cards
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

  const openClaimDialog = (w: UatWorkloadItem) => {
    setClaimTarget(w);
    setClaimOwner(
      selectedGroupRef || 'group:default/payment-platform',
    );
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

  const ownedSystems = useMemo(() => {
    if (!selectedGroup) return [];
    const slug = selectedGroup.metadata.name.toLowerCase();
    return govSystems.filter(
      s => (s.ownerUnitSlug ?? '').toLowerCase() === slug,
    );
  }, [govSystems, selectedGroup]);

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
    <Page themeId="home">
      <Header
        title="Squad Hub"
        subtitle="Teams, owned services, and DORA metrics"
      >
        <HeaderLabel label="Teams" value={String(groups.length)} />
        <HeaderLabel label="Members" value={String(users.length)} />
        <HeaderLabel label="Unclaimed" value={String(unclaimedWorkloads.length)} />
      </Header>

      <Content>
        {loading && <Progress />}
        {error && (
          <Paper variant="outlined" style={{ padding: 12, marginBottom: 16 }}>
            <Typography color="error" variant="body2">
              {error}
            </Typography>
          </Paper>
        )}

        <Box
          display="flex"
          justifyContent="space-between"
          alignItems="center"
          flexWrap="wrap"
          style={{ gap: 10 }}
          mb={1.5}
        >
          <Box display="flex" alignItems="center" style={{ gap: 12 }}>
            <Typography variant="h6" style={{ fontWeight: 700 }}>
              Squads & Org Units ({sortedGroups.length})
            </Typography>
            {parentUnits.length > 0 && (
              <Select
                variant="outlined"
                value={parentFilter}
                onChange={e => setParentFilter(String(e.target.value))}
                style={{
                  height: 32,
                  borderRadius: 999,
                  backgroundColor: '#FFFFFF',
                  fontSize: '0.8rem',
                }}
              >
                <MenuItem value="all">All Divisions / Departments</MenuItem>
                {parentUnits.map(pu => (
                  <MenuItem key={pu.slug} value={pu.slug}>
                    {pu.title} ({pu.unitType})
                  </MenuItem>
                ))}
              </Select>
            )}
          </Box>
          <Box display="flex" style={{ gap: 8 }}>
            <Button
              size="small"
              variant="outlined"
              startIcon={<GavelIcon />}
              component={RouterLink}
              to="/governance"
            >
              Governance & RBAC
            </Button>
            <Button
              size="small"
              variant="outlined"
              startIcon={<RefreshIcon />}
              onClick={loadAll}
            >
              Refresh
            </Button>
          </Box>
        </Box>

        <Grid container spacing={2} style={{ marginBottom: 20 }}>
          {sortedGroups.map(group => {
            const ref = stringifyEntityRef(group).toLowerCase();
            const memberCount = (membersByGroup.get(ref) ?? []).length;
            const svcCount = components.filter(
              c => String(c.spec?.owner ?? '').toLowerCase() === ref,
            ).length;
            const isSelected = group.metadata.name === selectedGroup?.metadata.name;
            const isSquad =
              String(group.spec?.type ?? '').toLowerCase() === 'squad';

            return (
              <Grid item xs={12} sm={6} md={4} key={group.metadata.name}>
                <Card
                  variant="outlined"
                  onClick={() => setSelectedSquadName(group.metadata.name)}
                  style={{
                    cursor: 'pointer',
                    borderColor: isSelected ? '#4F46E5' : undefined,
                    backgroundColor: isSelected ? '#EEF2FF' : undefined,
                    borderWidth: isSelected ? 2 : 1,
                    borderRadius: 10,
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                  }}
                >
                  <CardContent
                    style={{
                      flexGrow: 1,
                      display: 'flex',
                      flexDirection: 'column',
                    }}
                  >
                    <Box
                      display="flex"
                      justifyContent="space-between"
                      alignItems="flex-start"
                      style={{ gap: 8 }}
                      mb={0.75}
                    >
                      <Box display="flex" alignItems="center" style={{ gap: 8 }}>
                        <GroupIcon
                          color={isSelected ? 'primary' : 'action'}
                          fontSize="small"
                          style={{ flexShrink: 0 }}
                        />
                        <Typography variant="subtitle1" style={{ fontWeight: 600 }}>
                          {group.metadata.title ?? group.metadata.name}
                        </Typography>
                      </Box>
                      <Chip
                        size="small"
                        color={isSquad ? 'primary' : 'default'}
                        label={String(group.spec?.type ?? 'team')}
                        style={{ flexShrink: 0 }}
                      />
                    </Box>
                    <Typography
                      variant="body2"
                      color="textSecondary"
                      style={{ marginBottom: 14 }}
                    >
                      {group.metadata.description ?? 'No description'}
                    </Typography>
                    <Box display="flex" style={{ gap: 8, marginTop: 'auto' }}>
                      <Chip
                        size="small"
                        variant="outlined"
                        label={`${memberCount} Members`}
                      />
                      <Chip
                        size="small"
                        variant="outlined"
                        label={`${svcCount} Services`}
                      />
                    </Box>
                  </CardContent>
                </Card>
              </Grid>
            );
          })}
        </Grid>

        {selectedGroup && (
          <Paper variant="outlined" style={{ padding: 16 }}>
            <Box
              display="flex"
              justifyContent="space-between"
              alignItems="flex-start"
              flexWrap="wrap"
              style={{ gap: 12 }}
              mb={2}
            >
              <Box>
                <Typography variant="h5" style={{ fontWeight: 600 }}>
                  {selectedGroup.metadata.title ?? selectedGroup.metadata.name}
                </Typography>
                <Typography variant="body2" color="textSecondary">
                  {selectedGroup.metadata.description}
                </Typography>
                <Box display="flex" flexWrap="wrap" style={{ gap: 8 }} mt={1}>
                  {selectedGroup.metadata.annotations?.['idp.internal/domain'] && (
                    <Chip
                      size="small"
                      label={`Domain: ${selectedGroup.metadata.annotations['idp.internal/domain']}`}
                    />
                  )}
                  {selectedGroup.metadata.annotations?.['idp.internal/jira-project'] && (
                    <Chip
                      size="small"
                      label={`Jira: ${selectedGroup.metadata.annotations['idp.internal/jira-project']}`}
                    />
                  )}
                  {selectedGroup.metadata.annotations?.['idp.internal/gitlab-group'] && (
                    <Chip
                      size="small"
                      label={`GitLab: ${selectedGroup.metadata.annotations['idp.internal/gitlab-group']}`}
                    />
                  )}
                  {ownedSystems.map(sys => (
                    <Chip
                      key={sys.slug}
                      size="small"
                      variant="outlined"
                      color="primary"
                      component={RouterLink}
                      clickable
                      to={`/catalog?system=${encodeURIComponent(sys.slug)}`}
                      label={`System: ${sys.title}`}
                    />
                  ))}
                </Box>
              </Box>
              <Button
                size="small"
                variant="outlined"
                component={RouterLink}
                to={`/catalog/default/group/${selectedGroup.metadata.name}`}
              >
                Open in Catalog
              </Button>
            </Box>

            {dora && (
              <Grid container spacing={2} style={{ marginBottom: 16 }}>
                {[
                  {
                    label: 'Deploy Frequency',
                    value: `${dora.deploymentFrequencyPerWeek}/wk`,
                  },
                  { label: 'Lead Time', value: `${dora.leadTimeHours}h` },
                  {
                    label: 'Change Failure Rate',
                    value: `${dora.changeFailureRatePct}%`,
                  },
                  { label: 'MTTR', value: `${dora.mttrMinutes} min` },
                ].map(m => (
                  <Grid item xs={6} sm={3} key={m.label}>
                    <Card variant="outlined">
                      <CardContent style={{ padding: 12 }}>
                        <Typography variant="h6" color="primary">
                          {m.value}
                        </Typography>
                        <Typography variant="caption" color="textSecondary">
                          {m.label} (30d)
                        </Typography>
                      </CardContent>
                    </Card>
                  </Grid>
                ))}
              </Grid>
            )}

            <Tabs
              value={tab}
              onChange={(_e, v) => setTab(v)}
              indicatorColor="primary"
              textColor="primary"
              style={{ marginBottom: 16 }}
            >
              <Tab label={`Members (${selectedMembers.length})`} />
              <Tab
                label={`Services & APIs (${ownedComponents.length + ownedApis.length})`}
              />
              <Tab label={`Unclaimed (${unclaimedWorkloads.length})`} />
            </Tabs>

            {tab === 0 && (
              <TableContainer style={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Member</TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Email & GitLab</TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>
                        Squad Role
                      </TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Groups</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {selectedMembers.map(user => {
                      const profile = (user.spec?.profile ?? {}) as {
                        displayName?: string;
                        email?: string;
                      };
                      const displayName =
                        profile.displayName ?? user.metadata.name;
                      const memberOf =
                        (user.spec?.memberOf as string[] | undefined) ?? [];
                      const govUser = govUserBySlug.get(
                        user.metadata.name.toLowerCase(),
                      );
                      const govRole = selectedGroup
                        ? memberRoleByUnitAndUser.get(
                            `${selectedGroup.metadata.name.toLowerCase()}:${user.metadata.name.toLowerCase()}`,
                          )
                        : undefined;

                      return (
                        <TableRow key={user.metadata.name} hover>
                          <TableCell style={{ whiteSpace: 'nowrap' }}>
                            <Box display="flex" alignItems="center" style={{ gap: 10 }}>
                              <Avatar style={{ width: 28, height: 28, fontSize: 12 }}>
                                {getInitials(displayName)}
                              </Avatar>
                              <RouterLink
                                to={`/catalog/default/user/${user.metadata.name}`}
                                style={{ fontWeight: 600, textDecoration: 'none' }}
                              >
                                {displayName}
                              </RouterLink>
                            </Box>
                          </TableCell>
                          <TableCell style={{ whiteSpace: 'nowrap' }}>
                            <span>{profile.email ?? govUser?.email ?? '—'}</span>
                            {govUser?.gitlabUsername && (
                              <Typography
                                variant="caption"
                                display="block"
                                color="textSecondary"
                              >
                                @{govUser.gitlabUsername}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell>
                            <Chip
                              size="small"
                              color={
                                govRole === 'squad_lead' ||
                                govRole === 'tech_lead'
                                  ? 'primary'
                                  : 'default'
                              }
                              label={
                                govRole ?? user.metadata.title ?? 'member'
                              }
                            />
                          </TableCell>
                          <TableCell>
                            <Box display="flex" flexWrap="wrap" style={{ gap: 4 }}>
                              {memberOf.map(g => (
                                <Chip
                                  key={g}
                                  size="small"
                                  variant="outlined"
                                  label={g.replace('group:default/', '')}
                                />
                              ))}
                            </Box>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    {selectedMembers.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4}>
                          <Typography variant="body2" color="textSecondary">
                            No members currently mapped to this group.
                          </Typography>
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}

            {tab === 1 && (
              <TableContainer style={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Entity</TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Type</TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Provenance</TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Criticality</TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Runtime</TableCell>
                      <TableCell align="right" style={{ whiteSpace: 'nowrap' }}>
                        Actions
                      </TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {ownedComponents.map(comp => {
                      const live = workloadByEntityName.get(
                        comp.metadata.name.toLowerCase(),
                      );
                      const prov =
                        comp.metadata.annotations?.['idp.internal/provenance'] ??
                        live?.provenance ??
                        'governed';
                      return (
                        <TableRow key={comp.metadata.name} hover>
                          <TableCell style={{ minWidth: 180 }}>
                            <RouterLink
                              to={`/catalog/default/component/${comp.metadata.name}`}
                              style={{ fontWeight: 600, textDecoration: 'none' }}
                            >
                              {comp.metadata.title ?? comp.metadata.name}
                            </RouterLink>
                            <Typography
                              variant="caption"
                              display="block"
                              color="textSecondary"
                            >
                              {comp.metadata.name}
                            </Typography>
                          </TableCell>
                          <TableCell style={{ whiteSpace: 'nowrap' }}>
                            Component ·{' '}
                            {comp.metadata.annotations?.[
                              'idp.internal/architecture-layer'
                            ] ?? String(comp.spec?.type ?? 'service')}
                          </TableCell>
                          <TableCell style={{ whiteSpace: 'nowrap' }}>
                            <Chip
                              size="small"
                              color={
                                prov === 'governed'
                                  ? 'primary'
                                  : prov === 'claimed'
                                    ? 'secondary'
                                    : 'default'
                              }
                              label={prov}
                            />
                          </TableCell>
                          <TableCell style={{ whiteSpace: 'nowrap' }}>
                            {comp.metadata.annotations?.['idp.internal/criticality'] ??
                              '—'}
                          </TableCell>
                          <TableCell style={{ whiteSpace: 'nowrap' }}>
                            {live
                              ? `${live.namespace} · ${live.readyReplicas}/${live.desiredReplicas} pods · ${live.argoCd?.syncStatus ?? 'No Argo'}`
                              : 'Not deployed in UAT'}
                          </TableCell>
                          <TableCell align="right" style={{ whiteSpace: 'nowrap' }}>
                            <Box display="flex" justifyContent="flex-end" style={{ gap: 6 }}>
                              <Button
                                size="small"
                                variant="outlined"
                                component={RouterLink}
                                to={`/catalog/default/component/${comp.metadata.name}/kubernetes`}
                              >
                                K8s
                              </Button>
                              <Button
                                size="small"
                                variant="outlined"
                                component={RouterLink}
                                to={`/catalog/default/component/${comp.metadata.name}/argocd`}
                              >
                                Argo CD
                              </Button>
                            </Box>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    {ownedApis.map(apiEntity => (
                      <TableRow key={`api-${apiEntity.metadata.name}`} hover>
                        <TableCell style={{ minWidth: 180 }}>
                          <RouterLink
                            to={`/catalog/default/api/${apiEntity.metadata.name}`}
                            style={{ fontWeight: 600, textDecoration: 'none' }}
                          >
                            {apiEntity.metadata.title ?? apiEntity.metadata.name}
                          </RouterLink>
                        </TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          API ({String(apiEntity.spec?.type ?? 'openapi')})
                        </TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          <Chip size="small" color="primary" label="governed" />
                        </TableCell>
                        <TableCell>—</TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          OpenAPI Contract
                        </TableCell>
                        <TableCell align="right" style={{ whiteSpace: 'nowrap' }}>
                          <Button
                            size="small"
                            variant="outlined"
                            component={RouterLink}
                            to={`/catalog/default/api/${apiEntity.metadata.name}/definition`}
                          >
                            Spec
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                    {ownedComponents.length === 0 && ownedApis.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={6}>
                          <Typography variant="body2" color="textSecondary">
                            No services owned yet.
                          </Typography>
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}

            {tab === 2 && (
              <TableContainer style={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Service</TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Namespace</TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Layer</TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Version</TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Argo CD</TableCell>
                      <TableCell align="right" style={{ whiteSpace: 'nowrap' }}>
                        Action
                      </TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {unclaimedWorkloads.map(w => (
                      <TableRow key={`${w.cluster}/${w.namespace}/${w.name}`} hover>
                        <TableCell style={{ minWidth: 180 }}>
                          <RouterLink
                            to={`/catalog/default/component/${w.entityName}`}
                            style={{ fontWeight: 600, textDecoration: 'none' }}
                          >
                            {w.name}
                          </RouterLink>
                          <Typography
                            variant="caption"
                            display="block"
                            color="textSecondary"
                          >
                            {w.gitlabSlug ?? 'Auto-discovered from K8s'}
                          </Typography>
                        </TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          {w.namespace}
                        </TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          {w.architectureLayer}
                        </TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          <code>{w.version}</code>
                        </TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          {w.argoCd?.syncStatus ?? '—'}
                        </TableCell>
                        <TableCell align="right" style={{ whiteSpace: 'nowrap' }}>
                          <Button
                            size="small"
                            variant="contained"
                            color="primary"
                            startIcon={<AssignmentTurnedInIcon />}
                            onClick={() => openClaimDialog(w)}
                          >
                            Claim
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                    {unclaimedWorkloads.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={6}>
                          <Typography variant="body2" color="textSecondary">
                            All discovered services are claimed.
                          </Typography>
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Paper>
        )}

        <Dialog
          open={Boolean(claimTarget)}
          onClose={() => setClaimTarget(null)}
          maxWidth="xs"
          fullWidth
        >
          <DialogTitle>Claim {claimTarget?.name}</DialogTitle>
          <DialogContent>
            <Box display="flex" flexDirection="column" style={{ gap: 14 }} mt={1}>
              <FormControl variant="outlined" size="small" fullWidth>
                <InputLabel>Owner</InputLabel>
                <Select
                  label="Owner"
                  value={claimOwner}
                  onChange={e => setClaimOwner(String(e.target.value))}
                >
                  {sortedGroups.map(g => {
                    const ref = stringifyEntityRef(g).toLowerCase();
                    return (
                      <MenuItem key={ref} value={ref}>
                        {g.metadata.title ?? g.metadata.name}
                      </MenuItem>
                    );
                  })}
                </Select>
              </FormControl>

              <FormControl variant="outlined" size="small" fullWidth>
                <InputLabel>Layer</InputLabel>
                <Select
                  label="Layer"
                  value={claimLayer ?? 'service'}
                  onChange={e =>
                    setClaimLayer(
                      e.target.value as ClaimWorkloadPayload['architectureLayer'],
                    )
                  }
                >
                  <MenuItem value="channel">Channel</MenuItem>
                  <MenuItem value="bff">BFF</MenuItem>
                  <MenuItem value="process-api">Process API</MenuItem>
                  <MenuItem value="system-api">System API</MenuItem>
                  <MenuItem value="adapter">Adapter</MenuItem>
                  <MenuItem value="worker">Worker</MenuItem>
                  <MenuItem value="service">Service</MenuItem>
                </Select>
              </FormControl>

              <FormControl variant="outlined" size="small" fullWidth>
                <InputLabel>Criticality</InputLabel>
                <Select
                  label="Criticality"
                  value={claimCriticality ?? 'tier-2'}
                  onChange={e =>
                    setClaimCriticality(
                      e.target.value as ClaimWorkloadPayload['criticality'],
                    )
                  }
                >
                  <MenuItem value="tier-1">Tier 1 (Critical)</MenuItem>
                  <MenuItem value="tier-2">Tier 2 (High)</MenuItem>
                  <MenuItem value="tier-3">Tier 3 (Standard)</MenuItem>
                  <MenuItem value="tier-4">Tier 4 (Low)</MenuItem>
                </Select>
              </FormControl>
            </Box>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setClaimTarget(null)} disabled={claiming}>
              Cancel
            </Button>
            <Button
              variant="contained"
              color="primary"
              onClick={submitClaim}
              disabled={claiming}
            >
              {claiming ? 'Saving…' : 'Confirm'}
            </Button>
          </DialogActions>
        </Dialog>
      </Content>
    </Page>
  );
};
