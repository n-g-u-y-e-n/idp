import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import {
  AnchorButton,
  Button,
  Callout,
  HTMLSelect,
  HTMLTable,
  InputGroup,
  Intent,
  ProgressBar,
  Section,
  SectionCard,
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

type KialiTab = 'embedded' | 'layers';

export interface EnterpriseLayerDefinition {
  id: string;
  order: string;
  title: string;
  meshMode: 'ingress-gateway' | 'ambient' | 'ambient-waypoint' | 'unmeshed' | 'sidecar';
  meshModeLabel: string;
  defaultNamespaces: string[];
  telemetrySource: string;
  enforcementRule: string;
  externalTargets?: string[];
}

export const ENTERPRISE_MESH_LAYERS: readonly EnterpriseLayerDefinition[] = [
  {
    id: 'edge',
    order: 'L1',
    title: 'Shared Entry / Edge',
    meshMode: 'ingress-gateway',
    meshModeLabel: 'Envoy Ingress Gateway',
    defaultNamespaces: ['istio-ingress'],
    telemetrySource: 'Envoy L7 Source Metrics (:15090/stats/prometheus)',
    enforcementRule:
      'North-South entry serving uat-api.org.vn, Keycloak (/auth), and Admin UIs (/kiali with framing headers).',
  },
  {
    id: 'channel',
    order: 'L2',
    title: 'Channel / Orchestration',
    meshMode: 'ambient',
    meshModeLabel: 'Ambient L4 (ztunnel)',
    defaultNamespaces: [
      'open-banking-hub',
      'payment-orchestration',
      'org-new-mcs',
      'org-retail-squad',
    ],
    telemetrySource:
      'Inbound from istio-ingress Envoy + Outbound via Composite L7 Waypoints (zero ztunnel scraping)',
    enforcementRule:
      'STRICT mTLS + L4 AuthorizationPolicy accepting inbound ONLY from istio-ingress.',
  },
  {
    id: 'composite',
    order: 'L3',
    title: 'Domain / Composite Layer',
    meshMode: 'ambient-waypoint',
    meshModeLabel: 'Ambient + L7 Waypoint',
    defaultNamespaces: ['composite-domain', 'composite-customer'],
    telemetrySource: 'Namespace Waypoint Envoy L7 Metrics (reporter="waypoint")',
    enforcementRule:
      'Waypoint L7 AuthorizationPolicy allowing ONLY Channel squads, intra-composite, and Backstage GET checks.',
  },
  {
    id: 'atomic',
    order: 'L4',
    title: 'Core / Atomic Layer',
    meshMode: 'ambient-waypoint',
    meshModeLabel: 'Ambient + L7 Waypoint (Inbound & Egress)',
    defaultNamespaces: ['atomic-layer'],
    telemetrySource:
      'Atomic Waypoint Envoy L7/TCP Metrics (inbound + ServiceEntry use-waypoint egress)',
    enforcementRule:
      'Waypoint L7 AuthorizationPolicy allowing inbound ONLY from composite-* (blocks Channel->Atomic bypass with 403).',
    externalTargets: ['cpd-cp4i.internal.org.vn:8080', 'postgres.internal.org.vn:5432'],
  },
  {
    id: 'platform',
    order: 'L5',
    title: 'Platform / Identity / Secrets',
    meshMode: 'unmeshed',
    meshModeLabel: 'Unmeshed',
    defaultNamespaces: [
      'vault',
      'keycloak',
      'argocd',
      'temporal',
      'airflow',
      'devlake',
    ],
    telemetrySource: 'Edge Envoy Metrics on exposed OIDC / Admin UI routes',
    enforcementRule:
      'Excluded from HBONE/sidecar capture to prevent bootstrap deadlocks; blocked from meshed apps by STRICT mTLS.',
  },
  {
    id: 'devex-ai',
    order: 'L6',
    title: 'DevEx / AI Tooling',
    meshMode: 'sidecar',
    meshModeLabel: 'Envoy Sidecar',
    defaultNamespaces: ['support-tools', 'mcp'],
    telemetrySource: 'Pod Envoy Sidecar Metrics (reporter="source" / "destination")',
    enforcementRule:
      'Sidecar REGISTRY_ONLY egress + AuthorizationPolicy isolating mcp-postgres-server to Backstage -> Postgres only.',
    externalTargets: ['postgres.internal.org.vn:5432'],
  },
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

function meshModeTagIntent(mode: string): Intent {
  if (mode === 'ambient-waypoint') return Intent.SUCCESS;
  if (mode === 'ambient' || mode === 'ingress-gateway') return Intent.PRIMARY;
  if (mode === 'sidecar') return Intent.WARNING;
  return Intent.NONE;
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

  const defaultGraphUrl = useMemo(
    () => buildKialiGraphUrl(kialiBaseUrl, ALL_MESHED_NAMESPACES),
    [kialiBaseUrl],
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

  const [activeTab, setActiveTab] = useState<KialiTab>('embedded');
  const [rawEmbeddedUrl, setRawEmbeddedUrl] =
    useState<string>(initialTargetUrl);
  const [kioskMode, setKioskMode] = useState(true);
  const [selectedPreset, setSelectedPreset] = useState<string>('__all_meshed__');
  const [reloadKey, setReloadKey] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  const [entities, setEntities] = useState<KialiMeshEntity[]>([]);
  const [entitiesLoading, setEntitiesLoading] = useState(true);
  const [entitySearch, setEntitySearch] = useState('');

  const [kialiStatus, setKialiStatus] = useState<KialiStatusSummary | null>(
    null,
  );

  const embeddedUrl = useMemo(
    () => withKialiEmbedParams(rawEmbeddedUrl, kioskMode),
    [rawEmbeddedUrl, kioskMode],
  );

  const loadMeshEntitiesAndStatus = useCallback(async () => {
    setEntitiesLoading(true);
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
    } finally {
      setEntitiesLoading(false);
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

  const focusNamespacesInGraph = (namespaces: string[], presetKey = '') => {
    const activeNs = namespaces.filter(
      ns =>
        !['vault', 'temporal', 'airflow', 'devlake', 'argocd'].includes(ns),
    );
    const targetCsv =
      activeNs.length > 0 ? activeNs.join(',') : namespaces.join(',');
    setSelectedPreset(presetKey);
    setRawEmbeddedUrl(buildKialiGraphUrl(kialiBaseUrl, targetCsv));
    setActiveTab('embedded');
  };

  const focusWorkloadInKiali = (entity: KialiMeshEntity) => {
    setSelectedPreset(entity.key);
    setRawEmbeddedUrl(
      buildKialiWorkloadUrl(
        kialiBaseUrl,
        entity.k8sNamespace,
        entity.k8sId,
      ),
    );
    setActiveTab('embedded');
  };

  const resetEmbeddedUi = () => {
    setSelectedPreset('__all_meshed__');
    setRawEmbeddedUrl(defaultGraphUrl);
  };

  const filteredEntities = useMemo(() => {
    const q = entitySearch.trim().toLowerCase();
    if (!q) return entities;
    return entities.filter(e =>
      `${e.name} ${e.title ?? ''} ${e.k8sNamespace} ${e.architectureLayer ?? ''} ${e.owner ?? ''}`
        .toLowerCase()
        .includes(q),
    );
  }, [entities, entitySearch]);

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
            <Tab
              id="layers"
              title={`Enterprise Layer Matrix (${ENTERPRISE_MESH_LAYERS.length} Layers · ${entities.length} Workloads)`}
              icon="layers"
            />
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

      {activeTab === 'layers' && (
        <div className="idp-page" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Callout
            intent="primary"
            icon="shield"
            title="6-Layer Enterprise Mesh Governance & L7 Waypoint Telemetry"
          >
            Directional layer boundaries are enforced by Istio{' '}
            <code>PeerAuthentication (STRICT)</code>, L4 <code>ztunnel</code>{' '}
            policies on Channel namespaces, L7 Waypoint{' '}
            <code>AuthorizationPolicy</code> guards on{' '}
            <code>composite-*</code> and <code>atomic-layer</code> (including
            Waypoint-bound egress <code>ServiceEntry</code>s for{' '}
            <code>cpd-cp4i.internal.org.vn</code> and{' '}
            <code>postgres.internal.org.vn</code>), and{' '}
            <code>Sidecar (REGISTRY_ONLY)</code> isolation on{' '}
            <code>mcp-postgres-server</code>.
          </Callout>

          <Section
            compact
            title="Enterprise Architectural Layers"
            rightElement={
              <Button
                size="small"
                intent="primary"
                icon="graph"
                onClick={() =>
                  focusNamespacesInGraph(
                    ALL_MESHED_NAMESPACES.split(','),
                    '__all_meshed__',
                  )
                }
              >
                View Full 6-Layer Topology
              </Button>
            }
          >
            <div className="idp-table-wrap" style={{ border: 0 }}>
              <HTMLTable compact striped>
                <thead>
                  <tr>
                    <th>Layer</th>
                    <th>Dataplane Mode</th>
                    <th>Namespaces</th>
                    <th>Policy Enforcement</th>
                    <th>External Egress / Telemetry</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {ENTERPRISE_MESH_LAYERS.map(layer => (
                    <tr key={layer.id}>
                      <td>
                        <strong>
                          {layer.order} · {layer.title}
                        </strong>
                      </td>
                      <td>
                        <Tag
                          minimal
                          intent={meshModeTagIntent(layer.meshMode)}
                        >
                          {layer.meshModeLabel}
                        </Tag>
                      </td>
                      <td className="idp-mono">
                        {layer.defaultNamespaces.join(', ')}
                      </td>
                      <td>{layer.enforcementRule}</td>
                      <td>
                        <div>{layer.telemetrySource}</div>
                        {layer.externalTargets && (
                          <div style={{ marginTop: 4, display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            {layer.externalTargets.map(ext => (
                              <Tag key={ext} minimal intent="warning" icon="globe-network">
                                {ext}
                              </Tag>
                            ))}
                          </div>
                        )}
                      </td>
                      <td>
                        <Button
                          size="small"
                          variant="outlined"
                          icon="graph"
                          onClick={() =>
                            focusNamespacesInGraph(layer.defaultNamespaces)
                          }
                        >
                          Focus Layer
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </HTMLTable>
            </div>
          </Section>

          <Section
            compact
            title={`Catalog Workloads in Kubernetes (${filteredEntities.length})`}
            rightElement={
              <InputGroup
                size="small"
                leftIcon="search"
                placeholder="Filter workload or namespace..."
                value={entitySearch}
                onChange={e => setEntitySearch(e.target.value)}
              />
            }
          >
            {entitiesLoading ? (
              <SectionCard padded>
                <ProgressBar intent="primary" />
              </SectionCard>
            ) : (
              <div className="idp-table-wrap" style={{ border: 0 }}>
                <HTMLTable compact striped>
                  <thead>
                    <tr>
                      <th>Component</th>
                      <th>Namespace</th>
                      <th>Architecture Layer</th>
                      <th>Owner</th>
                      <th>Kiali Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEntities.map(entity => (
                      <tr key={entity.key}>
                        <td>
                          <RouterLink
                            to={`/catalog/default/component/${encodeURIComponent(
                              entity.name,
                            )}`}
                            className="idp-link"
                          >
                            {entity.title ?? entity.name}
                          </RouterLink>
                        </td>
                        <td className="idp-mono">{entity.k8sNamespace}</td>
                        <td>
                          <Tag minimal>{entity.architectureLayer ?? 'service'}</Tag>
                        </td>
                        <td>
                          {(entity.owner ?? 'unassigned').replace(
                            /^group:default\//,
                            '',
                          )}
                        </td>
                        <td>
                          <Button
                            size="small"
                            variant="outlined"
                            intent="primary"
                            icon="eye-open"
                            onClick={() => focusWorkloadInKiali(entity)}
                          >
                            Inspect in Kiali
                          </Button>
                        </td>
                      </tr>
                    ))}
                    {filteredEntities.length === 0 && (
                      <tr>
                        <td
                          colSpan={5}
                          style={{
                            textAlign: 'center',
                            padding: 16,
                            color: 'var(--idp-fg-muted)',
                          }}
                        >
                          No Kubernetes-annotated catalog components matched the
                          filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </HTMLTable>
              </div>
            )}
          </Section>
        </div>
      )}
    </div>
  );
};
