import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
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
import { configApiRef, useApi } from '@backstage/frontend-plugin-api';
import {
  CATALOG_FILTER_EXISTS,
  catalogApiRef,
} from '@backstage/plugin-catalog-react';
import {
  Alert,
  Dashboard,
  GRAFANA_ANNOTATION_ALERT_LABEL_SELECTOR,
  GRAFANA_ANNOTATION_DASHBOARD_SELECTOR,
  GRAFANA_ANNOTATION_HOST_ID,
  GRAFANA_ANNOTATION_OVERVIEW_DASHBOARD,
  grafanaApiRef,
} from '@backstage-community/plugin-grafana';
import { MicroFrontendContainer } from '../../components/MicroFrontendContainer';
import { useIsDarkTheme } from '../theme/BlueprintRootWrapper';

type GrafanaTab = 'embedded' | 'browser';

interface GrafanaHostConfig {
  id: string;
  domain: string;
}

interface GrafanaAnnotatedEntity {
  key: string;
  kind: string;
  namespace: string;
  name: string;
  title?: string;
  owner?: string;
  dashboardSelector?: string;
  overviewDashboard?: string;
  alertLabelSelector?: string;
  hostId?: string;
}

function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, '');
}

function extractTagFromSelector(selector?: string): string | undefined {
  if (!selector) return undefined;
  const trimmed = selector.trim();
  if (/^[\w-]+$/.test(trimmed)) {
    return trimmed;
  }
  const containsMatch = trimmed.match(/tags\s*@>\s*['"]([^'"]+)['"]/i);
  if (containsMatch?.[1]) {
    return containsMatch[1];
  }
  const inMatch = trimmed.match(/['"]([^'"]+)['"]\s+in\s+tags/i);
  if (inMatch?.[1]) {
    return inMatch[1];
  }
  return undefined;
}

function withEmbedParams(
  rawUrl: string,
  kioskEnabled: boolean,
  isDark: boolean,
): string {
  try {
    const parsed = new URL(rawUrl);
    if (kioskEnabled) {
      parsed.searchParams.set('kiosk', 'tv');
    } else {
      parsed.searchParams.delete('kiosk');
    }
    if (isDark) {
      parsed.searchParams.set('theme', 'dark');
    } else {
      parsed.searchParams.delete('theme');
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

function buildEntityGrafanaUrl(
  baseUrl: string,
  entity: GrafanaAnnotatedEntity,
): string {
  if (entity.overviewDashboard) {
    if (/^https?:\/\//i.test(entity.overviewDashboard)) {
      return entity.overviewDashboard;
    }
    const path = entity.overviewDashboard.startsWith('/')
      ? entity.overviewDashboard
      : `/${entity.overviewDashboard}`;
    return `${baseUrl}${path}`;
  }
  const tag = extractTagFromSelector(entity.dashboardSelector);
  if (tag) {
    return `${baseUrl}/dashboards?tag=${encodeURIComponent(tag)}`;
  }
  if (entity.dashboardSelector) {
    return `${baseUrl}/dashboards?query=${encodeURIComponent(
      entity.dashboardSelector,
    )}`;
  }
  return `${baseUrl}/dashboards`;
}

function formatGrafanaError(err: unknown): {
  summary: string;
  detail?: string;
  isConnectivityOrAuthError: boolean;
} {
  if (err && typeof err === 'object') {
    const record = err as {
      message?: string;
      statusCode?: number;
      cause?: { message?: string };
      body?: { error?: { message?: string } };
    };
    const summary = record.message ?? String(err);
    const detail = record.body?.error?.message ?? record.cause?.message;
    const isConnectivityOrAuthError =
      (typeof record.statusCode === 'number' &&
        (record.statusCode >= 500 ||
          record.statusCode === 401 ||
          record.statusCode === 403)) ||
      /\b(401|403|500|502|503|504)\b/.test(summary) ||
      Boolean(detail && /ECONNREFUSED|ENOTFOUND|ETIMEDOUT/i.test(detail));
    return {
      summary,
      detail: detail && detail !== summary ? detail : undefined,
      isConnectivityOrAuthError,
    };
  }
  const summary = String(err);
  return {
    summary,
    isConnectivityOrAuthError: /\b(401|403|500|502|503|504)\b/.test(summary),
  };
}

function alertTagIntent(state: string): Intent {
  const normalized = state.toLowerCase();
  if (normalized === 'alerting' || normalized === 'error') {
    return Intent.DANGER;
  }
  if (normalized === 'pending') {
    return Intent.WARNING;
  }
  return Intent.NONE;
}

export const GrafanaPage = () => {
  const configApi = useApi(configApiRef);
  const grafanaApi = useApi(grafanaApiRef);
  const catalogApi = useApi(catalogApiRef);

  const browserRef = useRef<HTMLDivElement | null>(null);

  const { defaultBaseUrl, hostsById } = useMemo(() => {
    const hostMap = new Map<string, string>();
    const hostsConfig = configApi.getOptionalConfigArray('grafana.hosts') ?? [];
    const parsedHosts: GrafanaHostConfig[] = hostsConfig
      .map(hostCfg => ({
        id: hostCfg.getOptionalString('id') ?? '',
        domain: hostCfg.getOptionalString('domain') ?? '',
      }))
      .filter(h => Boolean(h.id && h.domain));

    parsedHosts.forEach(host => {
      hostMap.set(host.id, normalizeBaseUrl(host.domain));
    });

    const defaultHostId = configApi.getOptionalString('grafana.defaultHost');
    const configuredDomain =
      (defaultHostId ? hostMap.get(defaultHostId) : undefined) ??
      parsedHosts[0]?.domain ??
      configApi.getOptionalString('grafana.domain') ??
      'http://localhost:3001';

    return {
      defaultBaseUrl: normalizeBaseUrl(configuredDomain),
      hostsById: hostMap,
    };
  }, [configApi]);

  const resolveBaseUrl = useCallback(
    (hostId?: string) => {
      if (hostId && hostsById.has(hostId)) {
        return hostsById.get(hostId)!;
      }
      return defaultBaseUrl;
    },
    [defaultBaseUrl, hostsById],
  );

  const defaultGrafanaUiUrl = `${defaultBaseUrl}/dashboards`;

  const [activeTab, setActiveTab] = useState<GrafanaTab>('embedded');
  const [rawEmbeddedUrl, setRawEmbeddedUrl] =
    useState<string>(defaultGrafanaUiUrl);
  const [kioskMode, setKioskMode] = useState(false);
  const [selectedTargetKey, setSelectedTargetKey] = useState<string>('');
  const [reloadKey, setReloadKey] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  const isDark = useIsDarkTheme();
  const embeddedUrl = useMemo(
    () => withEmbedParams(rawEmbeddedUrl, kioskMode, isDark),
    [rawEmbeddedUrl, kioskMode, isDark],
  );

  const [dashboardQuery, setDashboardQuery] = useState('');
  const [hostIdInput, setHostIdInput] = useState('');
  const [activeQuery, setActiveQuery] = useState<string | null>(null);
  const [dashboardsLoading, setDashboardsLoading] = useState(false);
  const [dashboardsError, setDashboardsError] = useState<{
    summary: string;
    detail?: string;
    isConnectivityOrAuthError: boolean;
  } | null>(null);
  const [dashboards, setDashboards] = useState<Dashboard[] | null>(null);
  const [alerts, setAlerts] = useState<Alert[]>([]);

  const [entities, setEntities] = useState<GrafanaAnnotatedEntity[]>([]);
  const [entitiesLoading, setEntitiesLoading] = useState(true);
  const [entitiesError, setEntitiesError] = useState<string | null>(null);
  const [entitySearch, setEntitySearch] = useState('');

  const loadEntities = useCallback(async () => {
    setEntitiesLoading(true);
    setEntitiesError(null);
    try {
      const response = await catalogApi.getEntities({
        filter: [
          {
            [`metadata.annotations.${GRAFANA_ANNOTATION_DASHBOARD_SELECTOR}`]:
              CATALOG_FILTER_EXISTS,
          },
          {
            [`metadata.annotations.${GRAFANA_ANNOTATION_OVERVIEW_DASHBOARD}`]:
              CATALOG_FILTER_EXISTS,
          },
          {
            [`metadata.annotations.${GRAFANA_ANNOTATION_ALERT_LABEL_SELECTOR}`]:
              CATALOG_FILTER_EXISTS,
          },
        ],
      });

      const seen = new Set<string>();
      const mapped: GrafanaAnnotatedEntity[] = response.items
        .map((entity): GrafanaAnnotatedEntity | null => {
          const annotations = entity.metadata.annotations ?? {};
          const dashboardSelector =
            annotations[GRAFANA_ANNOTATION_DASHBOARD_SELECTOR];
          const overviewDashboard =
            annotations[GRAFANA_ANNOTATION_OVERVIEW_DASHBOARD];
          const alertLabelSelector =
            annotations[GRAFANA_ANNOTATION_ALERT_LABEL_SELECTOR];
          if (!dashboardSelector && !overviewDashboard && !alertLabelSelector) {
            return null;
          }
          const namespace = entity.metadata.namespace ?? 'default';
          const key = `${entity.kind}:${namespace}/${entity.metadata.name}`;
          if (seen.has(key)) return null;
          seen.add(key);

          return {
            key,
            kind: entity.kind,
            namespace,
            name: entity.metadata.name,
            title: entity.metadata.title,
            owner:
              typeof entity.spec?.owner === 'string'
                ? entity.spec.owner
                : undefined,
            dashboardSelector,
            overviewDashboard,
            alertLabelSelector,
            hostId: annotations[GRAFANA_ANNOTATION_HOST_ID],
          };
        })
        .filter((item): item is GrafanaAnnotatedEntity => item !== null)
        .sort((a, b) => a.name.localeCompare(b.name));

      setEntities(mapped);
    } catch (err) {
      setEntitiesError(err instanceof Error ? err.message : String(err));
    } finally {
      setEntitiesLoading(false);
    }
  }, [catalogApi]);

  useEffect(() => {
    loadEntities();
  }, [loadEntities]);

  const openInEmbeddedUi = useCallback(
    (url: string, targetKey = '', useKiosk?: boolean) => {
      setRawEmbeddedUrl(url);
      setSelectedTargetKey(targetKey);
      if (typeof useKiosk === 'boolean') {
        setKioskMode(useKiosk);
      }
      setActiveTab('embedded');
    },
    [],
  );

  const resetEmbeddedUi = useCallback(() => {
    setSelectedTargetKey('');
    setKioskMode(false);
    setRawEmbeddedUrl(defaultGrafanaUiUrl);
  }, [defaultGrafanaUiUrl]);

  const handleJumpToTarget = (targetKey: string) => {
    setSelectedTargetKey(targetKey);
    if (!targetKey) {
      setRawEmbeddedUrl(defaultGrafanaUiUrl);
      return;
    }
    if (targetKey === '__explore__') {
      setRawEmbeddedUrl(`${defaultBaseUrl}/explore`);
      return;
    }
    if (targetKey === '__alerting__') {
      setRawEmbeddedUrl(`${defaultBaseUrl}/alerting/list`);
      return;
    }
    const entity = entities.find(item => item.key === targetKey);
    if (entity) {
      setRawEmbeddedUrl(
        buildEntityGrafanaUrl(resolveBaseUrl(entity.hostId), entity),
      );
    }
  };

  const searchDashboards = useCallback(
    async (
      rawQuery: string,
      rawHostId?: string,
      alertSelector?: string,
    ) => {
      const trimmedQuery = rawQuery.trim();
      const trimmedHostId = rawHostId?.trim() || undefined;
      if (!trimmedQuery) {
        setDashboardsError({
          summary:
            'Enter a Grafana dashboard tag or selector expression to search.',
          isConnectivityOrAuthError: false,
        });
        return;
      }

      setDashboardsLoading(true);
      setDashboardsError(null);
      setDashboards(null);
      setAlerts([]);
      setActiveQuery(trimmedQuery);

      try {
        const result = await grafanaApi.listDashboards(
          trimmedQuery,
          trimmedHostId,
        );
        setDashboards(result);
        if (alertSelector) {
          try {
            const alertResult = await grafanaApi.alertsForSelector(
              alertSelector,
              trimmedHostId,
            );
            setAlerts(alertResult);
          } catch {
            // keep dashboards visible
          }
        }
      } catch (err) {
        setDashboardsError(formatGrafanaError(err));
      } finally {
        setDashboardsLoading(false);
      }
    },
    [grafanaApi],
  );

  const handleSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    searchDashboards(dashboardQuery, hostIdInput);
  };

  const handleInspectEntity = (entity: GrafanaAnnotatedEntity) => {
    const query = entity.dashboardSelector ?? entity.name;
    setDashboardQuery(query);
    setHostIdInput(entity.hostId ?? '');
    searchDashboards(query, entity.hostId, entity.alertLabelSelector);
    browserRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const filteredEntities = useMemo(() => {
    const query = entitySearch.trim().toLowerCase();
    if (!query) return entities;
    return entities.filter(entity =>
      [
        entity.name,
        entity.title ?? '',
        entity.kind,
        entity.owner ?? '',
        entity.dashboardSelector ?? '',
        entity.overviewDashboard ?? '',
        entity.alertLabelSelector ?? '',
        entity.hostId ?? '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(query),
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
        <Tabs
          id="idp-grafana-tabs"
          selectedTabId={activeTab}
          onChange={id => setActiveTab(id as GrafanaTab)}
        >
          <Tab id="embedded" title="Embedded Grafana" icon="application" />
          <Tab
            id="browser"
            title={`Dashboards & Entities (${entities.length})`}
            icon="search"
          />
        </Tabs>

        {activeTab === 'embedded' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <HTMLSelect
              aria-label="Jump to Grafana view or entity"
              value={selectedTargetKey}
              onChange={e => handleJumpToTarget(e.target.value)}
            >
              <option value="">Grafana Dashboards</option>
              <option value="__explore__">Grafana Explore</option>
              <option value="__alerting__">Grafana Alerting</option>
              {entities.map(entity => (
                <option key={entity.key} value={entity.key}>
                  {entity.title ?? entity.name}
                  {entity.dashboardSelector
                    ? ` (${extractTagFromSelector(entity.dashboardSelector) ?? entity.dashboardSelector})`
                    : ''}
                </option>
              ))}
            </HTMLSelect>
            <Tooltip
              content={
                kioskMode
                  ? 'Exit kiosk mode (show Grafana sidebar)'
                  : 'Kiosk TV mode (hide Grafana sidebar)'
              }
            >
              <Button
                variant="minimal"
                size="small"
                icon="desktop"
                intent={kioskMode ? 'primary' : 'none'}
                aria-label="Toggle Grafana kiosk mode"
                onClick={() => setKioskMode(prev => !prev)}
              />
            </Tooltip>
            <Tooltip content="Return to Grafana dashboards home">
              <Button
                variant="minimal"
                size="small"
                icon="home"
                aria-label="Reset Grafana UI"
                onClick={resetEmbeddedUi}
              />
            </Tooltip>
            <Tooltip content="Reload embedded Grafana UI">
              <Button
                variant="minimal"
                size="small"
                icon="refresh"
                aria-label="Reload Grafana UI"
                onClick={() => setReloadKey(prev => prev + 1)}
              />
            </Tooltip>
            <Tooltip content="Embedding & sign-in info">
              <Button
                variant="minimal"
                size="small"
                icon="info-sign"
                intent={showHelp ? 'primary' : 'none'}
                aria-label="Info for Grafana UI"
                onClick={() => setShowHelp(prev => !prev)}
              />
            </Tooltip>
            <Tooltip content="Expand fullscreen">
              <Button
                variant="minimal"
                size="small"
                icon="maximize"
                aria-label="Fullscreen Grafana UI"
                onClick={() => setIsFullscreen(true)}
              />
            </Tooltip>
            <Tooltip content={`Open in new tab (${embeddedUrl})`}>
              <AnchorButton
                variant="minimal"
                size="small"
                icon="share"
                aria-label="Open Grafana UI in new tab"
                href={embeddedUrl}
                target="_blank"
                rel="noopener noreferrer"
              />
            </Tooltip>
          </div>
        )}
      </div>

      <div style={{ display: activeTab === 'embedded' ? 'block' : 'none' }}>
        <MicroFrontendContainer
          title="Grafana UI"
          badge="Micro-Frontend"
          src={embeddedUrl}
          frameless
          hideToolbar
          reloadKey={reloadKey}
          fullscreen={isFullscreen}
          onFullscreenChange={setIsFullscreen}
          showHelp={showHelp}
          minHeight="calc(100vh - 82px)"
          onReset={resetEmbeddedUi}
          helpText={
            <div>
              <div>
                <strong>Active URL:</strong> <code>{embeddedUrl}</code> —
                isolated in Grafana&apos;s origin (<code>{defaultBaseUrl}</code>
                ).
              </div>
              <div style={{ color: 'var(--idp-fg-secondary)', marginTop: 2 }}>
                Enable <code>GF_SECURITY_ALLOW_EMBEDDING=true</code> on Grafana.
              </div>
            </div>
          }
        />
      </div>

      {activeTab === 'browser' && (
        <div
          className="idp-page"
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          <div ref={browserRef}>
            <Section
              compact
              title="Grafana Dashboard Browser"
              subtitle="Queries Grafana via Backstage's /grafana/api proxy and deep-links dashboards straight into the embedded Grafana view."
              icon="timeline-area-chart"
            >
              <SectionCard padded>
                <form
                  onSubmit={handleSearchSubmit}
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: 8,
                    marginBottom: 10,
                  }}
                >
                  <InputGroup
                    leftIcon="tag"
                    placeholder="Tag or selector (e.g. payment-process-api)"
                    value={dashboardQuery}
                    onChange={e => setDashboardQuery(e.target.value)}
                    style={{ minWidth: 280 }}
                  />
                  <InputGroup
                    placeholder="Host ID (optional)"
                    value={hostIdInput}
                    onChange={e => setHostIdInput(e.target.value)}
                    style={{ minWidth: 160 }}
                  />
                  <Button
                    type="submit"
                    intent="primary"
                    icon="search"
                    disabled={dashboardsLoading || !dashboardQuery.trim()}
                  >
                    Search Dashboards
                  </Button>
                  <Button
                    variant="outlined"
                    size="small"
                    icon="application"
                    onClick={() => openInEmbeddedUi(defaultGrafanaUiUrl)}
                  >
                    Open All in Portal
                  </Button>
                </form>

                {dashboardsLoading && <ProgressBar intent="primary" />}

                {dashboardsError && (
                  <Callout
                    intent="danger"
                    title={dashboardsError.summary}
                    style={{ marginBottom: 10 }}
                  >
                    {dashboardsError.detail && (
                      <div>{dashboardsError.detail}</div>
                    )}
                    {dashboardsError.isConnectivityOrAuthError && (
                      <div style={{ marginTop: 4 }}>
                        Check that Grafana is reachable at{' '}
                        <code>grafana.domain</code> and{' '}
                        <code>GRAFANA_TOKEN</code> is valid.
                      </div>
                    )}
                  </Callout>
                )}

                {activeQuery && dashboards && (
                  <div>
                    <div
                      style={{
                        marginBottom: 8,
                        fontSize: 12,
                        color: 'var(--idp-fg-secondary)',
                      }}
                    >
                      Selector: <code>{activeQuery}</code> — {dashboards.length}{' '}
                      dashboard{dashboards.length === 1 ? '' : 's'} found
                    </div>
                    <div className="idp-table-wrap">
                      <HTMLTable compact striped>
                        <thead>
                          <tr>
                            <th>Dashboard</th>
                            <th>Folder</th>
                            <th>Tags</th>
                            <th style={{ textAlign: 'right' }}>Grafana UI</th>
                          </tr>
                        </thead>
                        <tbody>
                          {dashboards.map(dashboard => (
                            <tr key={dashboard.url}>
                              <td>
                                <strong>{dashboard.title}</strong>
                              </td>
                              <td>{dashboard.folderTitle || 'General'}</td>
                              <td>
                                <div
                                  style={{
                                    display: 'flex',
                                    flexWrap: 'wrap',
                                    gap: 4,
                                  }}
                                >
                                  {dashboard.tags.map(tag => (
                                    <Tag key={tag} minimal>
                                      {tag}
                                    </Tag>
                                  ))}
                                </div>
                              </td>
                              <td style={{ textAlign: 'right' }}>
                                <div
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 6,
                                  }}
                                >
                                  <Button
                                    size="small"
                                    intent="primary"
                                    variant="outlined"
                                    onClick={() =>
                                      openInEmbeddedUi(dashboard.url, '', false)
                                    }
                                  >
                                    View in Portal
                                  </Button>
                                  <Button
                                    size="small"
                                    variant="outlined"
                                    onClick={() =>
                                      openInEmbeddedUi(dashboard.url, '', true)
                                    }
                                  >
                                    Kiosk View
                                  </Button>
                                  <AnchorButton
                                    size="small"
                                    variant="minimal"
                                    icon="share"
                                    href={dashboard.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    aria-label={`Open ${dashboard.title} in new tab`}
                                  />
                                </div>
                              </td>
                            </tr>
                          ))}
                          {dashboards.length === 0 && (
                            <tr>
                              <td
                                colSpan={4}
                                style={{
                                  textAlign: 'center',
                                  padding: 14,
                                  color: 'var(--idp-fg-muted)',
                                }}
                              >
                                No dashboards matched this selector.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </HTMLTable>
                    </div>
                  </div>
                )}

                {alerts.length > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <div
                      style={{
                        fontSize: 12,
                        fontWeight: 600,
                        marginBottom: 6,
                      }}
                    >
                      Matching Alerts ({alerts.length})
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {alerts.map(alert => (
                        <Tag
                          key={`${alert.name}-${alert.url}`}
                          interactive
                          intent={alertTagIntent(alert.state)}
                          onClick={() => openInEmbeddedUi(alert.url)}
                        >
                          {alert.name} ({alert.state})
                        </Tag>
                      ))}
                    </div>
                  </div>
                )}

                {!activeQuery && !dashboardsLoading && (
                  <div style={{ color: 'var(--idp-fg-secondary)' }}>
                    Enter a tag or selector above or click{' '}
                    <strong>Browse Dashboards</strong> on any catalog entity
                    below.
                  </div>
                )}
              </SectionCard>
            </Section>
          </div>

          <Section
            compact
            title="Grafana-Annotated Catalog Entities"
            subtitle={`Entities annotated with ${GRAFANA_ANNOTATION_DASHBOARD_SELECTOR}`}
            rightElement={
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <InputGroup
                  size="small"
                  leftIcon="filter"
                  placeholder="Name, owner, selector..."
                  value={entitySearch}
                  onChange={e => setEntitySearch(e.target.value)}
                />
                <Button
                  size="small"
                  variant="outlined"
                  icon="refresh"
                  disabled={entitiesLoading}
                  onClick={loadEntities}
                >
                  Refresh
                </Button>
              </div>
            }
          >
            {entitiesLoading && <ProgressBar intent="primary" />}
            {entitiesError && (
              <Callout intent="danger">
                Failed to load catalog entities: {entitiesError}
              </Callout>
            )}
            {!entitiesLoading && !entitiesError && (
              <div className="idp-table-wrap" style={{ border: 0 }}>
                <HTMLTable compact interactive striped>
                  <thead>
                    <tr>
                      <th>Entity</th>
                      <th>Owner</th>
                      <th>Dashboard Selector / Overview</th>
                      <th style={{ textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEntities.map(entity => {
                      const entityUrl = `/catalog/${entity.namespace}/${entity.kind.toLowerCase()}/${entity.name}`;
                      const grafanaTargetUrl = buildEntityGrafanaUrl(
                        resolveBaseUrl(entity.hostId),
                        entity,
                      );
                      return (
                        <tr key={entity.key}>
                          <td>
                            <RouterLink to={entityUrl} className="idp-link">
                              {entity.title ?? entity.name}
                            </RouterLink>
                            <div
                              className="idp-mono"
                              style={{ color: 'var(--idp-fg-muted)' }}
                            >
                              {entity.kind} · {entity.namespace}/{entity.name}
                            </div>
                          </td>
                          <td>{entity.owner ?? '—'}</td>
                          <td>
                            {entity.dashboardSelector && (
                              <div>
                                <code className="idp-mono">
                                  {entity.dashboardSelector}
                                </code>
                              </div>
                            )}
                            {entity.overviewDashboard && (
                              <div
                                style={{
                                  fontSize: 11,
                                  color: 'var(--idp-fg-secondary)',
                                }}
                              >
                                Overview:{' '}
                                <code>{entity.overviewDashboard}</code>
                              </div>
                            )}
                            {entity.hostId && (
                              <Tag minimal style={{ marginTop: 3 }}>
                                host: {entity.hostId}
                              </Tag>
                            )}
                          </td>
                          <td
                            style={{ textAlign: 'right', whiteSpace: 'nowrap' }}
                          >
                            <div
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 6,
                              }}
                            >
                              <Button
                                size="small"
                                intent="primary"
                                icon="application"
                                onClick={() =>
                                  openInEmbeddedUi(grafanaTargetUrl, entity.key)
                                }
                              >
                                Open in Grafana UI
                              </Button>
                              <Button
                                size="small"
                                variant="outlined"
                                onClick={() => handleInspectEntity(entity)}
                              >
                                Browse Dashboards
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredEntities.length === 0 && (
                      <tr>
                        <td
                          colSpan={4}
                          style={{
                            textAlign: 'center',
                            padding: 16,
                            color: 'var(--idp-fg-muted)',
                          }}
                        >
                          {entities.length === 0
                            ? `No catalog entities are currently annotated with ${GRAFANA_ANNOTATION_DASHBOARD_SELECTOR}.`
                            : 'No annotated entities match your filter.'}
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
