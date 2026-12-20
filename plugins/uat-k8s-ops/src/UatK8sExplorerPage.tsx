import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Collapse,
  Grid,
  MenuItem,
  Paper,
  Select,
  Tab,
  Tabs,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@material-ui/core';
import RefreshIcon from '@material-ui/icons/Refresh';
import CheckCircleIcon from '@material-ui/icons/CheckCircle';
import WarningIcon from '@material-ui/icons/Warning';
import ErrorIcon from '@material-ui/icons/Error';
import ExpandMoreIcon from '@material-ui/icons/ExpandMore';
import ExpandLessIcon from '@material-ui/icons/ExpandLess';
import {
  Content,
  Header,
  Page,
  Progress,
} from '@backstage/core-components';
import { useApi } from '@backstage/frontend-plugin-api';
import {
  UatArgoCdAppItem,
  UatClusterSummary,
  uatK8sOpsApiRef,
  UatWorkloadItem,
} from './api';

function provenanceColor(
  provenance: 'governed' | 'claimed' | 'observed',
): 'primary' | 'secondary' | 'default' {
  if (provenance === 'governed') return 'primary';
  if (provenance === 'claimed') return 'secondary';
  return 'default';
}

function StatusChip({ value }: { value: string }) {
  const normalized = value.toLowerCase();
  if (normalized === 'synced' || normalized === 'healthy' || normalized === 'running') {
    return (
      <Chip
        size="small"
        icon={<CheckCircleIcon style={{ color: '#2e7d32' }} />}
        label={value}
        style={{
          backgroundColor: 'rgba(46, 125, 50, 0.14)',
          color: '#2e7d32',
          fontWeight: 600,
        }}
      />
    );
  }
  if (normalized === 'outofsync' || normalized === 'progressing' || normalized === 'pending') {
    return (
      <Chip
        size="small"
        icon={<WarningIcon style={{ color: '#ed6c02' }} />}
        label={value}
        style={{
          backgroundColor: 'rgba(237, 108, 2, 0.14)',
          color: '#ed6c02',
          fontWeight: 600,
        }}
      />
    );
  }
  return (
    <Chip
      size="small"
      icon={<ErrorIcon style={{ color: '#d32f2f' }} />}
      label={value}
      style={{
        backgroundColor: 'rgba(211, 47, 47, 0.14)',
        color: '#d32f2f',
        fontWeight: 600,
      }}
    />
  );
}

export const UatK8sExplorerPage = () => {
  const api = useApi(uatK8sOpsApiRef);

  const [tab, setTab] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [clusters, setClusters] = useState<UatClusterSummary[]>([]);
  const [workloads, setWorkloads] = useState<UatWorkloadItem[]>([]);
  const [argoApps, setArgoApps] = useState<UatArgoCdAppItem[]>([]);

  const [selectedCluster, setSelectedCluster] = useState('all');
  const [selectedNamespace, setSelectedNamespace] = useState('all');
  const [selectedProvenance, setSelectedProvenance] = useState('all');
  const [searchText, setSearchText] = useState('');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [c, w, a] = await Promise.all([
        api.listClusters(),
        api.listWorkloads(),
        api.listArgoCdApplications(),
      ]);
      setClusters(c);
      setWorkloads(w);
      setArgoApps(a);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const allNamespaces = useMemo(() => {
    const set = new Set<string>();
    for (const w of workloads) {
      set.add(w.namespace);
    }
    return Array.from(set).sort();
  }, [workloads]);

  const filteredWorkloads = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return workloads.filter(w => {
      if (selectedCluster !== 'all' && w.cluster !== selectedCluster) {
        return false;
      }
      if (selectedNamespace !== 'all' && w.namespace !== selectedNamespace) {
        return false;
      }
      if (selectedProvenance !== 'all' && w.provenance !== selectedProvenance) {
        return false;
      }
      if (
        q &&
        !w.name.toLowerCase().includes(q) &&
        !w.namespace.toLowerCase().includes(q) &&
        !w.owner.toLowerCase().includes(q) &&
        !(w.gitlabSlug ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [
    workloads,
    selectedCluster,
    selectedNamespace,
    selectedProvenance,
    searchText,
  ]);

  const summary = useMemo(() => {
    const totalPods = workloads.reduce((acc, w) => acc + w.pods.length, 0);
    const runningPods = workloads.reduce(
      (acc, w) =>
        acc + w.pods.filter(p => p.phase.toLowerCase() === 'running').length,
      0,
    );
    const syncedArgo = argoApps.filter(a => a.syncStatus === 'Synced').length;
    const outOfSyncArgo = argoApps.filter(
      a => a.syncStatus !== 'Synced',
    ).length;
    const observedCount = workloads.filter(
      w => w.provenance === 'observed',
    ).length;
    return {
      totalPods,
      runningPods,
      syncedArgo,
      outOfSyncArgo,
      observedCount,
    };
  }, [workloads, argoApps]);

  return (
    <Page themeId="tool">
      <Header
        title="K8s & Argo CD"
        subtitle="Non-prod clusters, workloads, and GitOps sync"
      />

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
          mb={2}
          flexWrap="wrap"
          style={{ gap: 12 }}
        >
          <Grid container spacing={2} style={{ flex: 1 }}>
            {[
              {
                label: 'Clusters',
                value: `${clusters.filter(c => c.healthy).length} / ${clusters.length}`,
              },
              {
                label: 'Workloads',
                value: `${workloads.length}`,
              },
              {
                label: 'Running Pods',
                value: `${summary.runningPods} / ${summary.totalPods}`,
              },
              {
                label: 'Synced / Drift',
                value: `${summary.syncedArgo} / ${summary.outOfSyncArgo}`,
              },
              {
                label: 'Unclaimed',
                value: `${summary.observedCount}`,
              },
            ].map(item => (
              <Grid item xs={6} sm={4} md={2} key={item.label}>
                <Card variant="outlined">
                  <CardContent style={{ padding: 12 }}>
                    <Typography variant="h6" color="primary">
                      {item.value}
                    </Typography>
                    <Typography variant="caption" color="textSecondary">
                      {item.label}
                    </Typography>
                  </CardContent>
                </Card>
              </Grid>
            ))}
          </Grid>

          <Button
            variant="outlined"
            color="primary"
            startIcon={<RefreshIcon />}
            onClick={loadData}
            disabled={loading}
          >
            Refresh
          </Button>
        </Box>

        <Tabs
          value={tab}
          onChange={(_e, v) => setTab(v)}
          indicatorColor="primary"
          textColor="primary"
          style={{ marginBottom: 16 }}
        >
          <Tab label={`Workloads (${workloads.length})`} />
          <Tab label={`Argo CD (${argoApps.length})`} />
          <Tab label={`Clusters (${clusters.length})`} />
        </Tabs>

        {tab === 0 && (
          <Paper variant="outlined" style={{ padding: 16 }}>
            <Box
              display="flex"
              flexWrap="wrap"
              alignItems="center"
              style={{ gap: 12 }}
              mb={2}
            >
              <TextField
                size="small"
                variant="outlined"
                label="Filter workloads"
                value={searchText}
                onChange={e => setSearchText(e.target.value)}
                style={{ minWidth: 260 }}
              />
              <Select
                variant="outlined"
                margin="dense"
                value={selectedCluster}
                onChange={e => setSelectedCluster(String(e.target.value))}
              >
                <MenuItem value="all">All Clusters</MenuItem>
                {clusters.map(c => (
                  <MenuItem key={c.name} value={c.name}>
                    {c.title}
                  </MenuItem>
                ))}
              </Select>
              <Select
                variant="outlined"
                margin="dense"
                value={selectedNamespace}
                onChange={e => setSelectedNamespace(String(e.target.value))}
              >
                <MenuItem value="all">All Namespaces</MenuItem>
                {allNamespaces.map(ns => (
                  <MenuItem key={ns} value={ns}>
                    {ns}
                  </MenuItem>
                ))}
              </Select>
              <Select
                variant="outlined"
                margin="dense"
                value={selectedProvenance}
                onChange={e => setSelectedProvenance(String(e.target.value))}
              >
                <MenuItem value="all">All Provenance</MenuItem>
                <MenuItem value="governed">Governed</MenuItem>
                <MenuItem value="claimed">Claimed</MenuItem>
                <MenuItem value="observed">Observed</MenuItem>
              </Select>
            </Box>

            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Workload</TableCell>
                  <TableCell>Namespace</TableCell>
                  <TableCell>Version</TableCell>
                  <TableCell>Replicas</TableCell>
                  <TableCell>Services</TableCell>
                  <TableCell>Argo CD</TableCell>
                  <TableCell>Provenance</TableCell>
                  <TableCell>Owner</TableCell>
                  <TableCell align="right">Details</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {filteredWorkloads.map(w => {
                  const rowKey = `${w.cluster}/${w.namespace}/${w.name}`;
                  const isOpen = expandedKey === rowKey;
                  return (
                    <Fragment key={rowKey}>
                      <TableRow hover>
                        <TableCell>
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
                            {w.architectureLayer} · {w.cluster}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Chip size="small" variant="outlined" label={w.namespace} />
                        </TableCell>
                        <TableCell>
                          <code>{w.version}</code>
                        </TableCell>
                        <TableCell>
                          <strong>
                            {w.readyReplicas}/{w.desiredReplicas}
                          </strong>
                        </TableCell>
                        <TableCell>
                          {w.services.length > 0
                            ? w.services
                                .map(s => `${s.name} (${s.ports.join(', ')})`)
                                .join('; ')
                            : '—'}
                        </TableCell>
                        <TableCell>
                          {w.argoCd ? (
                            <StatusChip value={w.argoCd.syncStatus} />
                          ) : (
                            '—'
                          )}
                        </TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            color={provenanceColor(w.provenance)}
                            label={w.provenance}
                          />
                        </TableCell>
                        <TableCell>
                          {w.owner === 'unassigned' ? (
                            <RouterLink to="/squads">Unclaimed → Claim</RouterLink>
                          ) : (
                            w.owner.replace('group:default/', '')
                          )}
                        </TableCell>
                        <TableCell align="right">
                          <Button
                            size="small"
                            endIcon={
                              isOpen ? <ExpandLessIcon /> : <ExpandMoreIcon />
                            }
                            onClick={() =>
                              setExpandedKey(isOpen ? null : rowKey)
                            }
                          >
                            Inspect
                          </Button>
                        </TableCell>
                      </TableRow>

                      <TableRow>
                        <TableCell
                          colSpan={9}
                          style={{ paddingBottom: 0, paddingTop: 0 }}
                        >
                          <Collapse in={isOpen} timeout="auto" unmountOnExit>
                            <Box p={2} bgcolor="rgba(0,0,0,0.03)">
                              <Grid container spacing={2}>
                                <Grid item xs={12} md={6}>
                                  <Typography variant="subtitle2" gutterBottom>
                                    Pods ({w.pods.length})
                                  </Typography>
                                  <Table size="small">
                                    <TableHead>
                                      <TableRow>
                                        <TableCell>Pod</TableCell>
                                        <TableCell>Phase</TableCell>
                                        <TableCell>Ready</TableCell>
                                        <TableCell>IP</TableCell>
                                        <TableCell>Restarts</TableCell>
                                      </TableRow>
                                    </TableHead>
                                    <TableBody>
                                      {w.pods.map(p => (
                                        <TableRow key={p.name}>
                                          <TableCell>
                                            <code>{p.name}</code>
                                          </TableCell>
                                          <TableCell>
                                            <StatusChip value={p.phase} />
                                          </TableCell>
                                          <TableCell>{p.ready}</TableCell>
                                          <TableCell>{p.podIP}</TableCell>
                                          <TableCell>{p.restarts}</TableCell>
                                        </TableRow>
                                      ))}
                                    </TableBody>
                                  </Table>
                                </Grid>

                                <Grid item xs={12} md={6}>
                                  <Typography variant="subtitle2" gutterBottom>
                                    ConfigMaps &amp; Routing
                                  </Typography>
                                  {w.configMaps.map(cm => (
                                    <Box key={cm.name} mb={1}>
                                      <Typography variant="caption" color="textSecondary">
                                        ConfigMap: <strong>{cm.name}</strong>
                                      </Typography>
                                      <Box
                                        display="flex"
                                        flexWrap="wrap"
                                        style={{ gap: 4 }}
                                        mt={0.5}
                                      >
                                        {cm.keys.map(k => (
                                          <Chip
                                            key={k}
                                            size="small"
                                            variant="outlined"
                                            label={k}
                                          />
                                        ))}
                                      </Box>
                                    </Box>
                                  ))}
                                  {w.istioVirtualServices.length > 0 && (
                                    <Box mt={1}>
                                      <Typography variant="caption" color="textSecondary">
                                        Istio VirtualServices:
                                      </Typography>
                                      {w.istioVirtualServices.map(vs => (
                                        <Typography
                                          key={vs.name}
                                          variant="body2"
                                        >
                                          <strong>{vs.hosts.join(', ')}</strong> (
                                          {vs.paths.join(', ')})
                                        </Typography>
                                      ))}
                                    </Box>
                                  )}
                                  <Box mt={1.5} display="flex" style={{ gap: 8 }}>
                                    <Button
                                      size="small"
                                      variant="outlined"
                                      component={RouterLink}
                                      to={`/catalog/default/component/${w.entityName}/kubernetes`}
                                    >
                                      K8s
                                    </Button>
                                    {w.argoCd && (
                                      <Button
                                        size="small"
                                        variant="outlined"
                                        component={RouterLink}
                                        to={`/catalog/default/component/${w.entityName}/argocd`}
                                      >
                                        Argo CD
                                      </Button>
                                    )}
                                  </Box>
                                </Grid>
                              </Grid>
                            </Box>
                          </Collapse>
                        </TableCell>
                      </TableRow>
                    </Fragment>
                  );
                })}
                {!loading && filteredWorkloads.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={9}>
                      <Typography variant="body2" color="textSecondary">
                        No workloads found.
                      </Typography>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </Paper>
        )}

        {tab === 1 && (
          <Paper variant="outlined" style={{ padding: 16 }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Application</TableCell>
                  <TableCell>Project</TableCell>
                  <TableCell>Namespace</TableCell>
                  <TableCell>Sync Status</TableCell>
                  <TableCell>Health</TableCell>
                  <TableCell>Branch / Revision</TableCell>
                  <TableCell>Auto-Sync</TableCell>
                  <TableCell>Deployed Image</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {argoApps.map(app => (
                  <TableRow key={`${app.cluster}/${app.name}`} hover>
                    <TableCell>
                      <RouterLink
                        to={`/catalog/default/component/${app.entityName}`}
                        style={{ fontWeight: 600, textDecoration: 'none' }}
                      >
                        {app.name}
                      </RouterLink>
                      <Typography
                        variant="caption"
                        display="block"
                        color="textSecondary"
                      >
                        {app.gitlabSlug ?? app.repoURL}
                      </Typography>
                    </TableCell>
                    <TableCell>{app.project}</TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        variant="outlined"
                        label={app.destinationNamespace}
                      />
                    </TableCell>
                    <TableCell>
                      <StatusChip value={app.syncStatus} />
                    </TableCell>
                    <TableCell>
                      <StatusChip value={app.healthStatus} />
                    </TableCell>
                    <TableCell>
                      <code>
                        {app.targetRevision} @ {app.revision.slice(0, 8)}
                      </code>
                    </TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        label={app.autoSync ? 'Automated' : 'Manual'}
                        variant={app.autoSync ? 'default' : 'outlined'}
                      />
                    </TableCell>
                    <TableCell>
                      <code>{app.images[0] ?? '—'}</code>
                    </TableCell>
                  </TableRow>
                ))}
                {!loading && argoApps.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={8}>
                      <Typography variant="body2" color="textSecondary">
                        No Argo CD applications found.
                      </Typography>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </Paper>
        )}

        {tab === 2 && (
          <Grid container spacing={2}>
            {clusters.map(cluster => (
              <Grid item xs={12} md={6} key={cluster.name}>
                <Card variant="outlined">
                  <CardContent>
                    <Box
                      display="flex"
                      justifyContent="space-between"
                      alignItems="center"
                      mb={1}
                    >
                      <Typography variant="h6">{cluster.title}</Typography>
                      <StatusChip
                        value={cluster.healthy ? 'Healthy' : 'Unreachable'}
                      />
                    </Box>
                    <Typography
                      variant="caption"
                      color="textSecondary"
                      display="block"
                      gutterBottom
                    >
                      {cluster.url} · {cluster.gitVersion ?? 'Unknown K8s version'} · Env:{' '}
                      <strong>{cluster.environment.toUpperCase()}</strong>
                    </Typography>

                    {cluster.error && (
                      <Typography color="error" variant="body2" paragraph>
                        {cluster.error}
                      </Typography>
                    )}

                    <Typography variant="subtitle2" gutterBottom style={{ marginTop: 12 }}>
                      Namespaces ({cluster.namespaces.length})
                    </Typography>
                    <Box display="flex" flexWrap="wrap" style={{ gap: 6 }} mb={1.5}>
                      {cluster.namespaces.map(ns => (
                        <Chip
                          key={ns.name}
                          size="small"
                          variant="outlined"
                          label={`${ns.name}${ns.domain ? ` (${ns.domain})` : ''}`}
                        />
                      ))}
                    </Box>

                    {cluster.istioGateways.length > 0 && (
                      <>
                        <Typography variant="subtitle2" gutterBottom>
                          Istio Gateways
                        </Typography>
                        {cluster.istioGateways.map(gw => (
                          <Typography key={gw.name} variant="body2">
                            <strong>{gw.namespace}/{gw.name}</strong> →{' '}
                            {gw.hosts.join(', ')}
                          </Typography>
                        ))}
                      </>
                    )}
                  </CardContent>
                </Card>
              </Grid>
            ))}
          </Grid>
        )}
      </Content>
    </Page>
  );
};
