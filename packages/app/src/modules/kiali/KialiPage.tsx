import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AnchorButton,
  Button,
  HTMLSelect,
  ProgressBar,
  Tab,
  Tabs,
  Tag,
  Tooltip,
} from '@blueprintjs/core';
import {
  configApiRef,
  discoveryApiRef,
  fetchApiRef,
  useApi,
} from '@backstage/frontend-plugin-api';
import {
  CATALOG_FILTER_EXISTS,
  catalogApiRef,
} from '@backstage/plugin-catalog-react';
import { MicroFrontendContainer } from '../../components/MicroFrontendContainer';
import {
  buildLiveIndex,
  DEFAULT_MESH_LAYER_MAPPING,
  KialiRawGraphResponse,
  LiveGroupMode,
  MeshLayerMappingConfig,
  parseKialiGraph,
  SAMPLE_KIALI_GRAPH,
} from './liveGraphModel';
import { LiveGroupMapView } from './LiveGroupMapView';
import { LiveImpactView } from './LiveImpactView';
import { LiveRankingsView } from './LiveRankingsView';

function liveDataSourceLabel(source: LiveDataSource): string {
  return source === 'live' ? 'Live' : 'Sample';
}

function liveDataSourceHint(source: LiveDataSource): string {
  if (source === 'live') return 'Live Kiali graph data';
  if (source === 'preview-empty') {
    return 'Showing sample topology (no traffic in selected window)';
  }
  return 'Showing sample topology (Kiali API unreachable)';
}

type KialiTab = 'embedded' | 'group-map' | 'impact' | 'rankings';

type LiveDataSource = 'live' | 'preview-unreachable' | 'preview-empty';

const LIVE_DURATION_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '600s', label: '10m' },
  { value: '3600s', label: '1h' },
  { value: '21600s', label: '6h' },
  { value: '86400s', label: '24h' },
];

const ALL_MESHED_NAMESPACES = [
  'istio-ingress',
  'open-banking-hub',
  'payment-orchestration',
  'org-new-mcs',
  'org-retail-squad',
  'composite-domain',
  'composite-customer',
  'atomic-layer',
  'support-tools',
  'mcp',
].join(',');

interface KialiMeshEntity {
  key: string;
  name: string;
  title?: string;
  owner?: string;
  k8sId: string;
  k8sNamespace: string;
  architectureLayer?: string;
}

interface KialiStatusSummary {
  kialiVersion?: string;
  meshVersion?: string;
  prometheusConnected: boolean;
}

function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, '');
}

function withKialiEmbedParams(rawUrl: string, kioskEnabled: boolean): string {
  try {
    const isRelative = rawUrl.startsWith('/');
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'http://localhost';
    const parsed = isRelative ? new URL(rawUrl, origin) : new URL(rawUrl);
    if (kioskEnabled) {
      parsed.searchParams.set('kiosk', 'true');
    } else {
      parsed.searchParams.delete('kiosk');
    }
    return isRelative
      ? `${parsed.pathname}${parsed.search}${parsed.hash}`
      : parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function buildKialiGraphUrl(
  baseUrl: string,
  namespacesCsv: string,
): string {
  return `${baseUrl}/console/graph/namespaces?namespaces=${encodeURIComponent(
    namespacesCsv,
  )}&graphType=versionedApp&duration=120&refresh=15000`;
}

export function buildKialiWorkloadUrl(
  baseUrl: string,
  namespace: string,
  workload: string,
): string {
  return `${baseUrl}/console/namespaces/${encodeURIComponent(
    namespace,
  )}/workloads/${encodeURIComponent(workload)}`;
}

export const KialiPage = () => {
  const configApi = useApi(configApiRef);
  const catalogApi = useApi(catalogApiRef);
  const discoveryApi = useApi(discoveryApiRef);
  const fetchApi = useApi(fetchApiRef);
  const [searchParams] = useSearchParams();

  const kialiBaseUrl = useMemo(() => {
    const configured = configApi.getOptionalString('kiali.url');
    if (configured) {
      return normalizeBaseUrl(configured);
    }
    const backendBase = configApi.getOptionalString('backend.baseUrl');
    if (backendBase) {
      return `${normalizeBaseUrl(backendBase)}/kiali`;
    }
    return '/kiali';
  }, [configApi]);

  // YAML-driven namespace-to-layer mapping loaded from backend (hot-reloaded on file change)
  const [layerMapping, setLayerMapping] = useState<MeshLayerMappingConfig>(
    DEFAULT_MESH_LAYER_MAPPING,
  );

  const activeNamespacesCsv = useMemo(
    () =>
      layerMapping.defaultNamespaces.length > 0
        ? layerMapping.defaultNamespaces.join(',')
        : ALL_MESHED_NAMESPACES,
    [layerMapping.defaultNamespaces],
  );

  const defaultGraphUrl = useMemo(
    () => buildKialiGraphUrl(kialiBaseUrl, activeNamespacesCsv),
    [kialiBaseUrl, activeNamespacesCsv],
  );

  const initialTargetUrl = useMemo(() => {
    const nsParam = searchParams.get('namespace');
    const workloadParam = searchParams.get('workload');
    if (nsParam && workloadParam) {
      return buildKialiWorkloadUrl(kialiBaseUrl, nsParam, workloadParam);
    }
    if (nsParam) {
      return buildKialiGraphUrl(kialiBaseUrl, nsParam);
    }
    return defaultGraphUrl;
  }, [defaultGraphUrl, kialiBaseUrl, searchParams]);

  const initialTab = useMemo<KialiTab>(() => {
    const param = searchParams.get('tab');
    if (
      param === 'group-map' ||
      param === 'impact' ||
      param === 'rankings'
    ) {
      return param;
    }
    return 'embedded';
  }, [searchParams]);

  const [activeTab, setActiveTab] = useState<KialiTab>(initialTab);
  const [rawEmbeddedUrl, setRawEmbeddedUrl] =
    useState<string>(initialTargetUrl);
  const [kioskMode, setKioskMode] = useState(true);
  const [selectedPreset, setSelectedPreset] = useState<string>('__all_meshed__');
  const [reloadKey, setReloadKey] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  const [entities, setEntities] = useState<KialiMeshEntity[]>([]);

  const [kialiStatus, setKialiStatus] = useState<KialiStatusSummary | null>(
    null,
  );

  // Live Kiali graph state for Views 1-4 (Flow Map, Impact Explorer, Rankings)
  const [graphDuration, setGraphDuration] = useState<string>('3600s');
  const [groupMode, setGroupMode] = useState<LiveGroupMode>('namespace');
  const [rawLiveGraph, setRawLiveGraph] =
    useState<KialiRawGraphResponse | null>(null);
  const [liveDataSource, setLiveDataSource] =
    useState<LiveDataSource>('preview-unreachable');
  const [liveGraphLoading, setLiveGraphLoading] = useState(false);
  const [selectedImpactNodeId, setSelectedImpactNodeId] = useState<
    string | null
  >(() => searchParams.get('node'));

  const isLiveAnalyticsTab =
    activeTab === 'group-map' ||
    activeTab === 'impact' ||
    activeTab === 'rankings';

  const loadLiveGraph = useCallback(async () => {
    setLiveGraphLoading(true);
    const query = `namespaces=${encodeURIComponent(
      activeNamespacesCsv,
    )}&graphType=versionedApp&duration=${encodeURIComponent(
      graphDuration,
    )}&appenders=deadNode,istio,serviceEntry,sidecarsCheck,responseTime`;

    try {
      const proxyBase = await discoveryApi.getBaseUrl('proxy');
      const candidates = [
        `${proxyBase}/kiali/api/namespaces/graph?${query}`,
        `${kialiBaseUrl}/api/namespaces/graph?${query}`,
      ];

      let fetched: KialiRawGraphResponse | null = null;
      for (const url of candidates) {
        try {
          const res = await fetchApi.fetch(url);
          if (res.ok) {
            const payload = (await res.json()) as KialiRawGraphResponse;
            if (payload && typeof payload === 'object') {
              fetched = payload;
              break;
            }
          }
        } catch {
          // Try next endpoint candidate
        }
      }

      if (!fetched) {
        setRawLiveGraph(SAMPLE_KIALI_GRAPH);
        setLiveDataSource('preview-unreachable');
        return;
      }

      const hasNodes = (fetched.elements?.nodes?.length ?? 0) > 0;
      if (!hasNodes) {
        setRawLiveGraph(SAMPLE_KIALI_GRAPH);
        setLiveDataSource('preview-empty');
        return;
      }

      setRawLiveGraph(fetched);
      setLiveDataSource('live');
    } finally {
      setLiveGraphLoading(false);
    }
  }, [activeNamespacesCsv, discoveryApi, fetchApi, graphDuration, kialiBaseUrl]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const uatBase = await discoveryApi.getBaseUrl('uat-k8s-ops');
        const res = await fetchApi.fetch(`${uatBase}/mesh-layers`);
        if (res.ok && active) {
          const payload = (await res.json()) as MeshLayerMappingConfig;
          if (Array.isArray(payload?.layers) && payload.layers.length > 0) {
            setLayerMapping(payload);
          }
        }
      } catch {
        // Fallback silently to built-in default layer mapping
      }
    })();
    return () => {
      active = false;
    };
  }, [discoveryApi, fetchApi]);

  useEffect(() => {
    if (selectedPreset === '__all_meshed__' && !searchParams.get('namespace')) {
      setRawEmbeddedUrl(defaultGraphUrl);
    }
  }, [defaultGraphUrl, selectedPreset, searchParams]);

  useEffect(() => {
    if (isLiveAnalyticsTab) {
      loadLiveGraph();
    }
  }, [isLiveAnalyticsTab, loadLiveGraph]);

  const liveGraph = useMemo(
    () => parseKialiGraph(rawLiveGraph ?? SAMPLE_KIALI_GRAPH, groupMode, layerMapping),
    [rawLiveGraph, groupMode, layerMapping],
  );
  const liveGraphIndex = useMemo(() => buildLiveIndex(liveGraph), [liveGraph]);

  const openImpactForNode = useCallback((nodeId: string) => {
    setSelectedImpactNodeId(nodeId);
    setActiveTab('impact');
  }, []);

  const openWorkloadInEmbeddedKiali = useCallback(
    (namespace: string, workload: string) => {
      setSelectedPreset('');
      setRawEmbeddedUrl(buildKialiWorkloadUrl(kialiBaseUrl, namespace, workload));
      setActiveTab('embedded');
    },
    [kialiBaseUrl],
  );

  const embeddedUrl = useMemo(
    () => withKialiEmbedParams(rawEmbeddedUrl, kioskMode),
    [rawEmbeddedUrl, kioskMode],
  );

  const loadMeshEntitiesAndStatus = useCallback(async () => {
    try {
      const response = await catalogApi.getEntities({
        filter: [
          {
            kind: 'Component',
            'metadata.annotations.backstage.io/kubernetes-id':
              CATALOG_FILTER_EXISTS,
          },
        ],
      });

      const mapped: KialiMeshEntity[] = response.items
        .map((entity): KialiMeshEntity | null => {
          const annotations = entity.metadata.annotations ?? {};
          const k8sId = annotations['backstage.io/kubernetes-id'];
          if (!k8sId) return null;
          const k8sNamespace =
            annotations['backstage.io/kubernetes-namespace'] ??
            annotations['idp.internal/k8s-namespace'] ??
            'default';
          const ns = entity.metadata.namespace ?? 'default';
          return {
            key: `Component:${ns}/${entity.metadata.name}`,
            name: entity.metadata.name,
            title: entity.metadata.title,
            owner:
              typeof entity.spec?.owner === 'string'
                ? entity.spec.owner
                : undefined,
            k8sId,
            k8sNamespace,
            architectureLayer: annotations['idp.internal/architecture-layer'],
          };
        })
        .filter((item): item is KialiMeshEntity => item !== null)
        .sort((a, b) => a.name.localeCompare(b.name));

      setEntities(mapped);
    } catch {
      setEntities([]);
    }

    try {
      const proxyBase = await discoveryApi.getBaseUrl('proxy');
      const res = await fetchApi.fetch(`${proxyBase}/kiali/api/status`);
      if (res.ok) {
        const body = (await res.json()) as {
          status?: Record<string, string>;
          externalServices?: Array<{ name?: string; version?: string }>;
        };
        const ext = body.externalServices ?? [];
        const istioSvc = ext.find(s =>
          (s.name ?? '').toLowerCase().includes('istio'),
        );
        const promSvc = ext.find(s =>
          (s.name ?? '').toLowerCase().includes('prometheus'),
        );
        setKialiStatus({
          kialiVersion: body.status?.['Kiali version'],
          meshVersion: istioSvc?.version,
          prometheusConnected: Boolean(promSvc),
        });
      }
    } catch {
      // Non-fatal: proxy status badge is optional enhancement
    }
  }, [catalogApi, discoveryApi, fetchApi]);

  useEffect(() => {
    loadMeshEntitiesAndStatus();
  }, [loadMeshEntitiesAndStatus]);

  const handlePresetChange = (value: string) => {
    setSelectedPreset(value);
    if (!value || value === '__all_meshed__') {
      setRawEmbeddedUrl(defaultGraphUrl);
      return;
    }
    if (value === '__overview__') {
      setRawEmbeddedUrl(`${kialiBaseUrl}/console/overview`);
      return;
    }
    if (value === '__north_south_chain__') {
      setRawEmbeddedUrl(
        buildKialiGraphUrl(
          kialiBaseUrl,
          'istio-ingress,open-banking-hub,payment-orchestration,org-new-mcs,org-retail-squad,composite-domain,composite-customer,atomic-layer',
        ),
      );
      return;
    }
    if (value === '__atomic_external__') {
      setRawEmbeddedUrl(
        buildKialiGraphUrl(
          kialiBaseUrl,
          'composite-domain,composite-customer,atomic-layer',
        ),
      );
      return;
    }
    if (value === '__devex_sidecars__') {
      setRawEmbeddedUrl(buildKialiGraphUrl(kialiBaseUrl, 'support-tools,mcp'));
      return;
    }
    if (value === '__istio_configs__') {
      setRawEmbeddedUrl(`${kialiBaseUrl}/console/istio`);
      return;
    }
    if (value === '__mesh_control_plane__') {
      setRawEmbeddedUrl(`${kialiBaseUrl}/console/mesh`);
      return;
    }
    const entity = entities.find(item => item.key === value);
    if (entity) {
      setRawEmbeddedUrl(
        buildKialiWorkloadUrl(
          kialiBaseUrl,
          entity.k8sNamespace,
          entity.k8sId,
        ),
      );
    }
  };

  const resetEmbeddedUi = () => {
    setSelectedPreset('__all_meshed__');
    setRawEmbeddedUrl(defaultGraphUrl);
  };

  return (
    <div className="idp-page--flush">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
          padding: '4px 12px',
          minHeight: 38,
          borderBottom: '1px solid var(--idp-border)',
          background: 'var(--idp-bg-surface)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Tabs
            id="idp-kiali-tabs"
            selectedTabId={activeTab}
            onChange={id => setActiveTab(id as KialiTab)}
          >
            <Tab id="embedded" title="Embedded Kiali Topology" icon="graph" />
            <Tab id="group-map" title="Flow Map" icon="flow-branch" />
            <Tab id="impact" title="Impact Explorer" icon="flows" />
            <Tab id="rankings" title="Rankings" icon="grouped-bar-chart" />
          </Tabs>
          <Tag minimal intent="success" icon="endorsed">
            L7 Envoy Telemetry · No ztunnel PodMonitor
          </Tag>
          {kialiStatus?.kialiVersion && (
            <Tag minimal intent="primary">
              Kiali {kialiStatus.kialiVersion}
            </Tag>
          )}
        </div>

        {isLiveAnalyticsTab && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Tooltip content={liveDataSourceHint(liveDataSource)}>
              <Tag
                minimal
                intent={liveDataSource === 'live' ? 'success' : 'warning'}
              >
                {liveDataSourceLabel(liveDataSource)}
              </Tag>
            </Tooltip>
            <HTMLSelect
              aria-label="Kiali telemetry time window"
              value={graphDuration}
              onChange={e => setGraphDuration(e.target.value)}
            >
              {LIVE_DURATION_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </HTMLSelect>
            <Tooltip content="Refresh live graph from Kiali API">
              <Button
                variant="minimal"
                size="small"
                icon="refresh"
                loading={liveGraphLoading}
                aria-label="Refresh live Kiali graph"
                onClick={loadLiveGraph}
              />
            </Tooltip>
          </div>
        )}

        {activeTab === 'embedded' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <HTMLSelect
              aria-label="Jump to Kiali layer topology or workload"
              value={selectedPreset}
              onChange={e => handlePresetChange(e.target.value)}
            >
              <option value="__all_meshed__">
                Graph: All Meshed Enterprise Layers
              </option>
              <option value="__north_south_chain__">
                Graph: Edge ➔ Channel ➔ Composite ➔ Atomic
              </option>
              <option value="__atomic_external__">
                Graph: Atomic Waypoint ➔ External (CP4I &amp; Postgres)
              </option>
              <option value="__devex_sidecars__">
                Graph: DevEx &amp; AI Sidecars (Backstage &amp; MCP)
              </option>
              <option value="__overview__">Kiali Namespace Overview</option>
              <option value="__istio_configs__">
                Istio Policy &amp; Config Validation
              </option>
              <option value="__mesh_control_plane__">
                Mesh Control Plane (istiod / Waypoints)
              </option>
              {entities.map(entity => (
                <option key={entity.key} value={entity.key}>
                  Workload: {entity.title ?? entity.name} ({entity.k8sNamespace})
                </option>
              ))}
            </HTMLSelect>

            <Tooltip
              content={
                kioskMode
                  ? 'Exit kiosk mode (show Kiali masthead & left nav)'
                  : 'Kiosk mode (hide Kiali masthead for full-bleed graph)'
              }
            >
              <Button
                variant="minimal"
                size="small"
                icon="desktop"
                intent={kioskMode ? 'primary' : 'none'}
                aria-label="Toggle Kiali kiosk mode"
                onClick={() => setKioskMode(prev => !prev)}
              />
            </Tooltip>
            <Tooltip content="Reset to All Meshed Enterprise Layers graph">
              <Button
                variant="minimal"
                size="small"
                icon="home"
                aria-label="Reset Kiali UI"
                onClick={resetEmbeddedUi}
              />
            </Tooltip>
            <Tooltip content="Reload embedded Kiali UI">
              <Button
                variant="minimal"
                size="small"
                icon="refresh"
                aria-label="Reload Kiali UI"
                onClick={() => setReloadKey(prev => prev + 1)}
              />
            </Tooltip>
            <Tooltip content="Telemetry & framing architecture notes">
              <Button
                variant="minimal"
                size="small"
                icon="info-sign"
                intent={showHelp ? 'primary' : 'none'}
                aria-label="Toggle Kiali help"
                onClick={() => setShowHelp(prev => !prev)}
              />
            </Tooltip>
            <Tooltip content="Expand Kiali fullscreen">
              <Button
                variant="minimal"
                size="small"
                icon="maximize"
                aria-label="Fullscreen Kiali UI"
                onClick={() => setIsFullscreen(true)}
              />
            </Tooltip>
            <Tooltip content={`Open Kiali in new tab (${embeddedUrl})`}>
              <AnchorButton
                variant="minimal"
                size="small"
                icon="share"
                aria-label="Open Kiali in new tab"
                href={embeddedUrl}
                target="_blank"
                rel="noopener noreferrer"
              />
            </Tooltip>
          </div>
        )}
      </div>

      {activeTab === 'embedded' && (
        <MicroFrontendContainer
          title="Kiali Service Mesh"
          src={embeddedUrl}
          frameless
          hideToolbar
          minHeight="calc(100vh - 86px)"
          reloadKey={reloadKey}
          fullscreen={isFullscreen}
          onFullscreenChange={setIsFullscreen}
          showHelp={showHelp}
          helpText={
            <div>
              <strong>Hybrid Istio 1.28 Telemetry (No ztunnel PodMonitor):</strong>{' '}
              Standalone Prometheus scrapes only <code>istiod</code> and Envoy L7
              proxies (<code>istio-ingress</code>, <code>istio-waypoint</code>{' '}
              Gateways in <code>composite-*</code> and <code>atomic-layer</code>,
              and <code>istio-proxy</code> Sidecars in <code>support-tools</code>{' '}
              / <code>mcp</code>), avoiding <code>ztunnel</code> L4 series
              cardinality. Embedded via Backstage backend reverse proxy at{' '}
              <code>{kialiBaseUrl}</code> (zero Istio ingress modifications
              required when Kiali runs in <code>support-tools</code>).
            </div>
          }
        />
      )}

      {activeTab === 'group-map' && (
        <div className="idp-page">
          {liveGraphLoading && !rawLiveGraph && (
            <div style={{ marginBottom: 10 }}>
              <ProgressBar intent="primary" />
            </div>
          )}
          <LiveGroupMapView
            graph={liveGraph}
            groupMode={groupMode}
            layerMapping={layerMapping}
            onGroupModeChange={setGroupMode}
            onSelectNode={openImpactForNode}
          />
        </div>
      )}

      {activeTab === 'impact' && (
        <div className="idp-page">
          {liveGraphLoading && !rawLiveGraph && (
            <div style={{ marginBottom: 10 }}>
              <ProgressBar intent="primary" />
            </div>
          )}
          <LiveImpactView
            graph={liveGraph}
            index={liveGraphIndex}
            selectedNodeId={selectedImpactNodeId}
            onSelectNode={setSelectedImpactNodeId}
            onInspectInKiali={openWorkloadInEmbeddedKiali}
          />
        </div>
      )}

      {activeTab === 'rankings' && (
        <div className="idp-page">
          {liveGraphLoading && !rawLiveGraph && (
            <div style={{ marginBottom: 10 }}>
              <ProgressBar intent="primary" />
            </div>
          )}
          <LiveRankingsView
            graph={liveGraph}
            onSelectNode={openImpactForNode}
          />
        </div>
      )}
    </div>
  );
};
