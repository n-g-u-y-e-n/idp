import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Button,
  Callout,
  Card,
  Divider,
  Drawer,
  HTMLSelect,
  HTMLTable,
  InputGroup,
  Intent,
  Pre,
  ProgressBar,
  Section,
  SectionCard,
  Tab,
  Tabs,
  Tag,
} from '@blueprintjs/core';
import { useApi } from '@backstage/frontend-plugin-api';
import {
  formatUnknownErrorLog,
  LOADING_DEADLINE_MS,
  withLoadingDeadline,
} from '@internal/shared-types';
import {
  UatArgoCdAppItem,
  UatClusterSummary,
  uatK8sOpsApiRef,
  UatWorkloadItem,
} from './api';

type K8sTabId = 'workloads' | 'mesh' | 'argocd' | 'clusters';

function meshModeIntent(mode?: string): Intent {
  if (mode === 'ambient-waypoint') return Intent.SUCCESS;
  if (mode === 'ambient') return Intent.PRIMARY;
  if (mode === 'sidecar') return Intent.WARNING;
  return Intent.NONE;
}

function statusIntent(value: string): Intent {
  const normalized = value.toLowerCase();
  if (
    normalized === 'synced' ||
    normalized === 'healthy' ||
    normalized === 'running'
  ) {
    return Intent.SUCCESS;
  }
  if (
    normalized === 'outofsync' ||
    normalized === 'progressing' ||
    normalized === 'pending'
  ) {
    return Intent.WARNING;
  }
  return Intent.DANGER;
}

function provenanceIntent(
  provenance: 'governed' | 'claimed' | 'observed',
): Intent {
  if (provenance === 'governed') return Intent.SUCCESS;
  if (provenance === 'claimed') return Intent.PRIMARY;
  return Intent.WARNING;
}

export const UatK8sExplorerPage = () => {
  const api = useApi(uatK8sOpsApiRef);

  const [tab, setTab] = useState<K8sTabId>('workloads');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorLog, setErrorLog] = useState<string | null>(null);

  const [clusters, setClusters] = useState<UatClusterSummary[]>([]);
  const [workloads, setWorkloads] = useState<UatWorkloadItem[]>([]);
  const [argoApps, setArgoApps] = useState<UatArgoCdAppItem[]>([]);

  const [selectedCluster, setSelectedCluster] = useState('all');
  const [selectedNamespace, setSelectedNamespace] = useState('all');
  const [selectedProvenance, setSelectedProvenance] = useState('all');
  const [searchText, setSearchText] = useState('');
  const [previewWorkload, setPreviewWorkload] =
    useState<UatWorkloadItem | null>(null);

  const loadData = useCallback(async () => {
    const startedAt = Date.now();
    setLoading(true);
    setError(null);
    setErrorLog(null);
    try {
      const [c, w, a] = await withLoadingDeadline(
        Promise.all([
          api.listClusters(),
          api.listWorkloads(),
          api.listArgoCdApplications(),
        ]),
        {
          label: 'K8s Explorer · Load Clusters, Workloads & Argo CD',
          deadlineMs: LOADING_DEADLINE_MS,
        },
      );
      setClusters(c);
      setWorkloads(w);
      setArgoApps(a);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'K8s Explorer · Load Clusters, Workloads & Argo CD',
          elapsedMs: Date.now() - startedAt,
          deadlineMs: LOADING_DEADLINE_MS,
        }),
      );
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
      if (q) {
        const hay = `${w.name} ${w.entityName} ${w.namespace} ${w.owner} ${w.deployedImage}`
          .toLowerCase();
        if (!hay.includes(q)) return false;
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

  const totalPods = clusters.reduce((sum, c) => sum + c.counts.pods, 0);
  const runningPods = clusters.reduce(
    (sum, c) => sum + c.counts.runningPods,
    0,
  );
  const totalWaypoints = clusters.reduce(
    (sum, c) => sum + (c.counts.istioWaypoints ?? 0),
    0,
  );
  const totalAuthzPolicies = clusters.reduce(
    (sum, c) => sum + (c.counts.istioAuthorizationPolicies ?? 0),
    0,
  );
  const allNamespacePostures = useMemo(
    () =>
      clusters.flatMap(c =>
        c.namespaces.map(ns => ({
          ...ns,
          cluster: c.name,
        })),
      ),
    [clusters],
  );

  return (
    <div className="idp-page">
      <div className="idp-toolbar">
        <div className="idp-toolbar-left">
          <h1 className="idp-page-title">Non-Prod Kubernetes &amp; Argo CD</h1>
          <Tag minimal intent="primary" icon="shield">
            Secrets Redacted · Non-Prod Read-Only
          </Tag>
        </div>

        <div className="idp-toolbar-right">
          <HTMLSelect
            aria-label="Filter by cluster"
            value={selectedCluster}
            onChange={e => setSelectedCluster(e.target.value)}
          >
            <option value="all">Cluster: All</option>
            {clusters.map(c => (
              <option key={c.name} value={c.name}>
                {c.title || c.name} ({c.environment.toUpperCase()})
              </option>
            ))}
          </HTMLSelect>

          <HTMLSelect
            aria-label="Filter by namespace"
            value={selectedNamespace}
            onChange={e => setSelectedNamespace(e.target.value)}
          >
            <option value="all">Namespace: All</option>
            {allNamespaces.map(ns => (
              <option key={ns} value={ns}>
                {ns}
              </option>
            ))}
          </HTMLSelect>

          <HTMLSelect
            aria-label="Filter by provenance"
            value={selectedProvenance}
            onChange={e => setSelectedProvenance(e.target.value)}
          >
            <option value="all">Provenance: All</option>
            <option value="governed">governed</option>
            <option value="claimed">claimed</option>
            <option value="observed">observed</option>
          </HTMLSelect>

          <InputGroup
            size="small"
            leftIcon="search"
            placeholder="Filter workload, owner, image..."
            value={searchText}
            onChange={e => setSearchText(e.target.value)}
          />

          <Button
            size="small"
            variant="outlined"
            icon="refresh"
            disabled={loading}
            onClick={loadData}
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
                onClick={() => loadData()}
              >
                Retry
              </Button>
            </div>
          </div>
        </Callout>
      )}

      <div className="idp-kpi-grid">
        <Card className="idp-kpi-card">
          <div className="idp-kpi-label">Clusters Online</div>
          <div className="idp-kpi-value">
            {clusters.filter(c => c.healthy).length} / {clusters.length}
          </div>
        </Card>
        <Card className="idp-kpi-card">
          <div className="idp-kpi-label">Workloads</div>
          <div className="idp-kpi-value">{filteredWorkloads.length}</div>
        </Card>
        <Card className="idp-kpi-card">
          <div className="idp-kpi-label">Running Pods</div>
          <div className="idp-kpi-value">
            {runningPods} / {totalPods}
          </div>
        </Card>
        <Card className="idp-kpi-card">
          <div className="idp-kpi-label">Argo CD Applications</div>
          <div className="idp-kpi-value">{argoApps.length}</div>
        </Card>
        <Card className="idp-kpi-card">
          <div className="idp-kpi-label">Waypoints / Authz Policies</div>
          <div className="idp-kpi-value">
            {totalWaypoints} / {totalAuthzPolicies}
          </div>
        </Card>
      </div>

      <div style={{ marginBottom: 10 }}>
        <Tabs
          id="idp-k8s-tabs"
          selectedTabId={tab}
          onChange={id => setTab(id as K8sTabId)}
        >
          <Tab
            id="workloads"
            title={`Workloads (${filteredWorkloads.length})`}
            icon="cube"
          />
          <Tab
            id="mesh"
            title={`Mesh & Layer Posture (${allNamespacePostures.length})`}
            icon="graph"
          />
          <Tab
            id="argocd"
            title={`Argo CD Apps (${argoApps.length})`}
            icon="git-branch"
          />
          <Tab
            id="clusters"
            title={`Clusters (${clusters.length})`}
            icon="cloud-server"
          />
        </Tabs>
      </div>

      {tab === 'workloads' && (
        <div className="idp-table-wrap">
          <HTMLTable compact interactive striped>
            <thead>
              <tr>
                <th>Workload</th>
                <th>Cluster / Namespace</th>
                <th>Layer / Mesh</th>
                <th>Owner</th>
                <th>Provenance</th>
                <th>Replicas</th>
                <th>Argo Sync</th>
                <th>Argo Health</th>
                <th>Image / Version</th>
              </tr>
            </thead>
            <tbody>
              {filteredWorkloads.map(w => {
                const key = `${w.cluster}:${w.namespace}:${w.name}`;
                const isSelected =
                  previewWorkload &&
                  `${previewWorkload.cluster}:${previewWorkload.namespace}:${previewWorkload.name}` ===
                    key;
                return (
                  <tr
                    key={key}
                    className={
                      isSelected ? 'idp-table-row--selected' : undefined
                    }
                    onClick={() => setPreviewWorkload(w)}
                  >
                    <td>
                      <RouterLink
                        to={`/catalog/default/component/${encodeURIComponent(
                          w.entityName,
                        )}`}
                        className="idp-link"
                        onClick={e => e.stopPropagation()}
                      >
                        {w.name}
                      </RouterLink>
                    </td>
                    <td className="idp-mono">
                      {w.cluster} / {w.namespace}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {w.enterpriseLayer && (
                          <Tag minimal>{w.enterpriseLayer}</Tag>
                        )}
                        <Tag minimal intent={meshModeIntent(w.meshMode)}>
                          {w.meshMode ?? 'unmeshed'}
                        </Tag>
                      </div>
                    </td>
                    <td>{w.owner.replace(/^group:default\//, '')}</td>
                    <td>
                      <Tag minimal intent={provenanceIntent(w.provenance)}>
                        {w.provenance}
                      </Tag>
                    </td>
                    <td className="idp-mono">
                      {w.readyReplicas}/{w.desiredReplicas}
                    </td>
                    <td>
                      {w.argoCd ? (
                        <Tag
                          minimal
                          intent={statusIntent(w.argoCd.syncStatus)}
                        >
                          {w.argoCd.syncStatus}
                        </Tag>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>
                      {w.argoCd ? (
                        <Tag
                          minimal
                          intent={statusIntent(w.argoCd.healthStatus)}
                        >
                          {w.argoCd.healthStatus}
                        </Tag>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td
                      className="idp-mono"
                      style={{
                        maxWidth: 220,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {w.version || w.deployedImage}
                    </td>
                  </tr>
                );
              })}
              {!loading && filteredWorkloads.length === 0 && (
                <tr>
                  <td
                    colSpan={9}
                    style={{
                      textAlign: 'center',
                      padding: 18,
                      color: 'var(--idp-fg-muted)',
                    }}
                  >
                    No Kubernetes workloads matched the active filters.
                  </td>
                </tr>
              )}
            </tbody>
          </HTMLTable>
        </div>
      )}

      {tab === 'mesh' && (
        <div className="idp-table-wrap">
          <HTMLTable compact striped>
            <thead>
              <tr>
                <th>Namespace</th>
                <th>Enterprise Layer</th>
                <th>Dataplane Mode</th>
                <th>Waypoint Proxy</th>
                <th>mTLS</th>
                <th>Authz Policies</th>
                <th>External ServiceEntries</th>
                <th>Kiali</th>
              </tr>
            </thead>
            <tbody>
              {allNamespacePostures.map(ns => (
                <tr key={`${ns.cluster}:${ns.name}`}>
                  <td className="idp-mono">
                    <strong>{ns.name}</strong>
                  </td>
                  <td>
                    <Tag minimal>{ns.enterpriseLayer ?? 'application'}</Tag>
                  </td>
                  <td>
                    <Tag minimal intent={meshModeIntent(ns.meshMode)}>
                      {ns.meshMode ?? 'unmeshed'}
                    </Tag>
                  </td>
                  <td>
                    {ns.hasWaypoint ? (
                      <Tag
                        minimal
                        intent={ns.waypointReady ? 'success' : 'warning'}
                      >
                        {ns.waypointName ?? 'waypoint'} ·{' '}
                        {ns.waypointReady ? 'Programmed' : 'Provisioning'}
                      </Tag>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    <Tag
                      minimal
                      intent={ns.mtlsMode === 'STRICT' ? 'success' : 'none'}
                    >
                      {ns.mtlsMode ?? 'INHERITED'}
                    </Tag>
                  </td>
                  <td className="idp-mono">
                    {ns.authorizationPolicyCount ?? 0}
                  </td>
                  <td className="idp-mono">
                    {ns.serviceEntries && ns.serviceEntries.length > 0
                      ? ns.serviceEntries.join(', ')
                      : '—'}
                  </td>
                  <td>
                    <RouterLink
                      to={`/tools/kiali?namespace=${encodeURIComponent(
                        ns.name,
                      )}`}
                      className="idp-link"
                    >
                      Open Graph
                    </RouterLink>
                  </td>
                </tr>
              ))}
              {!loading && allNamespacePostures.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    style={{
                      textAlign: 'center',
                      padding: 18,
                      color: 'var(--idp-fg-muted)',
                    }}
                  >
                    No namespace mesh telemetry found.
                  </td>
                </tr>
              )}
            </tbody>
          </HTMLTable>
        </div>
      )}

      {tab === 'argocd' && (
        <div className="idp-table-wrap">
          <HTMLTable compact striped>
            <thead>
              <tr>
                <th>Application</th>
                <th>Project</th>
                <th>Cluster / Namespace</th>
                <th>Target Revision</th>
                <th>Sync</th>
                <th>Health</th>
              </tr>
            </thead>
            <tbody>
              {argoApps.map(app => {
                const sync = (app as any).syncStatus ?? 'Synced';
                const health = (app as any).healthStatus ?? 'Healthy';
                return (
                  <tr key={`${app.cluster}-${app.name}`}>
                    <td>
                      <strong>{app.name}</strong>
                    </td>
                    <td>{app.project}</td>
                    <td className="idp-mono">
                      {app.cluster} / {app.destinationNamespace}
                    </td>
                    <td className="idp-mono">{app.targetRevision}</td>
                    <td>
                      <Tag minimal intent={statusIntent(sync)}>
                        {sync}
                      </Tag>
                    </td>
                    <td>
                      <Tag minimal intent={statusIntent(health)}>
                        {health}
                      </Tag>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </HTMLTable>
        </div>
      )}

      {tab === 'clusters' && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
            gap: 12,
          }}
        >
          {clusters.map(c => (
            <Section
              key={c.name}
              compact
              title={`${c.title || c.name} (${c.environment.toUpperCase()})`}
              rightElement={
                <Tag minimal intent={c.healthy ? 'success' : 'danger'}>
                  {c.healthy ? 'HEALTHY' : 'DEGRADED'}
                </Tag>
              }
            >
              <SectionCard padded>
                <div className="idp-kv-grid">
                  <div className="idp-kv-key">API Endpoint</div>
                  <div className="idp-kv-val idp-mono">{c.url}</div>
                  <div className="idp-kv-key">K8s Version</div>
                  <div className="idp-kv-val idp-mono">
                    {c.gitVersion ?? '—'}
                  </div>
                  <div className="idp-kv-key">Namespaces</div>
                  <div className="idp-kv-val">{c.counts.namespaces}</div>
                  <div className="idp-kv-key">Deployments</div>
                  <div className="idp-kv-val">{c.counts.deployments}</div>
                  <div className="idp-kv-key">Pods</div>
                  <div className="idp-kv-val">
                    {c.counts.runningPods} / {c.counts.pods}
                  </div>
                  <div className="idp-kv-key">RBAC Boundary</div>
                  <div className="idp-kv-val">
                    {c.rbacPolicy.mode} (secrets blocked)
                  </div>
                </div>
              </SectionCard>
            </Section>
          ))}
        </div>
      )}

      <Drawer
        isOpen={Boolean(previewWorkload)}
        onClose={() => setPreviewWorkload(null)}
        size="500px"
        title={
          previewWorkload
            ? `${previewWorkload.name} (${previewWorkload.namespace})`
            : 'Workload Runtime'
        }
        icon="cloud-server"
      >
        {previewWorkload && (
          <div className="idp-drawer-body">
            <Section compact title="Deployment Metadata">
              <SectionCard padded>
                <div className="idp-kv-grid">
                  <div className="idp-kv-key">Cluster</div>
                  <div className="idp-kv-val idp-mono">
                    {previewWorkload.cluster} ({previewWorkload.environment})
                  </div>
                  <div className="idp-kv-key">Image</div>
                  <div className="idp-kv-val idp-mono">
                    {previewWorkload.deployedImage}
                  </div>
                  <div className="idp-kv-key">Owner</div>
                  <div className="idp-kv-val">{previewWorkload.owner}</div>
                  <div className="idp-kv-key">Replicas</div>
                  <div className="idp-kv-val">
                    {previewWorkload.readyReplicas} ready /{' '}
                    {previewWorkload.desiredReplicas} desired
                  </div>
                  <div className="idp-kv-key">Mesh Posture</div>
                  <div className="idp-kv-val">
                    <Tag minimal intent={meshModeIntent(previewWorkload.meshMode)}>
                      {previewWorkload.meshMode ?? 'unmeshed'}
                    </Tag>{' '}
                    <RouterLink
                      to={`/tools/kiali?namespace=${encodeURIComponent(
                        previewWorkload.namespace,
                      )}&workload=${encodeURIComponent(previewWorkload.name)}`}
                      className="idp-link"
                      style={{ marginLeft: 8 }}
                    >
                      View in Kiali ➔
                    </RouterLink>
                  </div>
                </div>
              </SectionCard>
            </Section>

            <Divider style={{ margin: '12px 0' }} />

            <Section compact title={`Pods (${previewWorkload.pods.length})`}>
              <div className="idp-table-wrap" style={{ border: 0 }}>
                <HTMLTable compact striped>
                  <thead>
                    <tr>
                      <th>Pod</th>
                      <th>Phase</th>
                      <th>Ready</th>
                      <th>Restarts</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewWorkload.pods.map(pod => (
                      <tr key={pod.name}>
                        <td className="idp-mono">{pod.name}</td>
                        <td>
                          <Tag minimal intent={statusIntent(pod.phase)}>
                            {pod.phase}
                          </Tag>
                        </td>
                        <td className="idp-mono">{pod.ready}</td>
                        <td className="idp-mono">{pod.restarts}</td>
                      </tr>
                    ))}
                  </tbody>
                </HTMLTable>
              </div>
            </Section>

            {previewWorkload.services.length > 0 && (
              <>
                <Divider style={{ margin: '12px 0' }} />
                <Section
                  compact
                  title={`Services (${previewWorkload.services.length})`}
                >
                  <SectionCard padded>
                    {previewWorkload.services.map(svc => (
                      <div key={svc.name} className="idp-mono">
                        <strong>{svc.name}</strong> ({svc.type}) ·{' '}
                        {svc.clusterIP} · [{svc.ports.join(', ')}]
                      </div>
                    ))}
                  </SectionCard>
                </Section>
              </>
            )}

            {previewWorkload.configMaps.length > 0 && (
              <>
                <Divider style={{ margin: '12px 0' }} />
                <Section
                  compact
                  title={`ConfigMap Keys (${previewWorkload.configMaps.length})`}
                >
                  <SectionCard padded>
                    {previewWorkload.configMaps.map(cm => (
                      <div key={cm.name} style={{ marginBottom: 6 }}>
                        <strong className="idp-mono">{cm.name}</strong>:{' '}
                        {cm.keys.join(', ')}
                      </div>
                    ))}
                  </SectionCard>
                </Section>
              </>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
};
