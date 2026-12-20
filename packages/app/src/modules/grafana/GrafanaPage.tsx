import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Box,
  Button,
  Chip,
  IconButton,
  Link,
  MenuItem,
  Paper,
  Select,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@material-ui/core';
import { makeStyles } from '@material-ui/core/styles';
import AppsIcon from '@material-ui/icons/Apps';
import AssessmentIcon from '@material-ui/icons/Assessment';
import FullscreenIcon from '@material-ui/icons/Fullscreen';
import HomeIcon from '@material-ui/icons/Home';
import InfoOutlinedIcon from '@material-ui/icons/InfoOutlined';
import LaunchIcon from '@material-ui/icons/Launch';
import RefreshIcon from '@material-ui/icons/Refresh';
import SearchIcon from '@material-ui/icons/Search';
import ViewCompactIcon from '@material-ui/icons/ViewCompact';
import { Content, Page, Progress } from '@backstage/core-components';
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

type GrafanaTab = 'embedded' | 'browser';

const useStyles = makeStyles(theme => ({
  topBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing(1),
    padding: theme.spacing(0, 1.5),
    minHeight: 44,
    borderBottom: `1px solid ${theme.palette.divider}`,
    backgroundColor: theme.palette.background.paper,
  },
  tabs: {
    minHeight: 44,
  },
  tab: {
    minHeight: 44,
    minWidth: 'auto',
    padding: theme.spacing(0.75, 1.5),
    textTransform: 'none',
    fontWeight: 600,
    fontSize: '0.85rem',
  },
  tabLabel: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: theme.spacing(0.75),
  },
  controls: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing(0.5),
    padding: theme.spacing(0.5, 0),
  },
  entitySelect: {
    minWidth: 220,
    maxWidth: 340,
    fontSize: '0.8125rem',
    '& .MuiSelect-select': {
      paddingTop: 5,
      paddingBottom: 5,
    },
  },
}));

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

/**
 * Extracts a Grafana tag from common selector expressions such as:
 *   - "payment-process-api"
 *   - "tags @> 'payment-process-api'"
 *   - "'payment-process-api' in tags"
 */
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

function withKioskMode(rawUrl: string, enabled: boolean): string {
  try {
    const parsed = new URL(rawUrl);
    if (enabled) {
      parsed.searchParams.set('kiosk', 'tv');
    } else {
      parsed.searchParams.delete('kiosk');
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
    return `${baseUrl}/dashboards?query=${encodeURIComponent(entity.dashboardSelector)}`;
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

function alertChipColor(
  state: string,
): 'default' | 'primary' | 'secondary' {
  const normalized = state.toLowerCase();
  if (normalized === 'alerting' || normalized === 'error') {
    return 'secondary';
  }
  if (normalized === 'pending') {
    return 'primary';
  }
  return 'default';
}

export const GrafanaPage = () => {
  const classes = useStyles();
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

  // Micro-frontend shell state
  const [activeTab, setActiveTab] = useState<GrafanaTab>('embedded');
  const [rawEmbeddedUrl, setRawEmbeddedUrl] =
    useState<string>(defaultGrafanaUiUrl);
  const [kioskMode, setKioskMode] = useState(false);
  const [selectedTargetKey, setSelectedTargetKey] = useState<string>('');
  const [reloadKey, setReloadKey] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  const embeddedUrl = useMemo(
    () => withKioskMode(rawEmbeddedUrl, kioskMode),
    [rawEmbeddedUrl, kioskMode],
  );

  // Dashboard & Alert Browser state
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

  // Grafana-Annotated Catalog Entities state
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
            // Keep dashboard results visible even if alerting API is unavailable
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
    <Page themeId="tool">
      <Content noPadding>
        {/* Single compact unified bar: tabs on left, micro-frontend controls on right */}
        <Box className={classes.topBar}>
          <Tabs
            value={activeTab}
            onChange={(_, value: GrafanaTab) => setActiveTab(value)}
            indicatorColor="primary"
            textColor="primary"
            className={classes.tabs}
          >
            <Tab
              value="embedded"
              className={classes.tab}
              label={
                <span className={classes.tabLabel}>
                  <AppsIcon fontSize="small" />
                  Embedded Grafana
                </span>
              }
            />
            <Tab
              value="browser"
              className={classes.tab}
              label={
                <span className={classes.tabLabel}>
                  <SearchIcon fontSize="small" />
                  Dashboards &amp; Entities ({entities.length})
                </span>
              }
            />
          </Tabs>

          {activeTab === 'embedded' && (
            <Box className={classes.controls}>
              <Select
                variant="outlined"
                value={selectedTargetKey}
                onChange={e => handleJumpToTarget(String(e.target.value))}
                displayEmpty
                className={classes.entitySelect}
                inputProps={{ 'aria-label': 'Jump to Grafana view or entity' }}
              >
                <MenuItem value="">
                  <em>Grafana Dashboards</em>
                </MenuItem>
                <MenuItem value="__explore__">Grafana Explore</MenuItem>
                <MenuItem value="__alerting__">Grafana Alerting</MenuItem>
                {entities.map(entity => (
                  <MenuItem key={entity.key} value={entity.key}>
                    {entity.title ?? entity.name}
                    {entity.dashboardSelector
                      ? ` (${extractTagFromSelector(entity.dashboardSelector) ?? entity.dashboardSelector})`
                      : ''}
                  </MenuItem>
                ))}
              </Select>
              <Tooltip
                title={
                  kioskMode
                    ? 'Exit kiosk mode (show Grafana sidebar)'
                    : 'Kiosk TV mode (hide Grafana sidebar)'
                }
              >
                <IconButton
                  size="small"
                  aria-label="Toggle Grafana kiosk mode"
                  color={kioskMode ? 'primary' : 'default'}
                  onClick={() => setKioskMode(prev => !prev)}
                >
                  <ViewCompactIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <Tooltip title="Return to Grafana dashboards home">
                <IconButton
                  size="small"
                  aria-label="Reset Grafana UI"
                  onClick={resetEmbeddedUi}
                >
                  <HomeIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <Tooltip title="Reload embedded Grafana UI">
                <IconButton
                  size="small"
                  aria-label="Reload Grafana UI"
                  onClick={() => setReloadKey(prev => prev + 1)}
                >
                  <RefreshIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <Tooltip title="Embedding & sign-in info">
                <IconButton
                  size="small"
                  aria-label="Info for Grafana UI"
                  color={showHelp ? 'primary' : 'default'}
                  onClick={() => setShowHelp(prev => !prev)}
                >
                  <InfoOutlinedIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <Tooltip title="Expand fullscreen">
                <IconButton
                  size="small"
                  aria-label="Fullscreen Grafana UI"
                  onClick={() => setIsFullscreen(true)}
                >
                  <FullscreenIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <Tooltip title={`Open in new tab (${embeddedUrl})`}>
                <IconButton
                  size="small"
                  aria-label="Open Grafana UI in new tab"
                  component="a"
                  href={embeddedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <LaunchIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </Box>
          )}
        </Box>

        {/* Tab 1: Full-bleed Micro-Frontend Embedded Grafana UI (kept mounted to preserve session & time range) */}
        <Box display={activeTab === 'embedded' ? 'block' : 'none'}>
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
            minHeight="calc(100vh - 96px)"
            onReset={resetEmbeddedUi}
            helpText={
              <Box display="flex" flexDirection="column" style={{ gap: 4 }}>
                <Typography variant="caption" color="textPrimary">
                  <strong>Active URL:</strong> <code>{embeddedUrl}</code> —
                  isolated in Grafana&apos;s origin (
                  <code>{defaultBaseUrl}</code>) with native auth, live queries,
                  and dashboard exploration.
                </Typography>
                <Typography variant="caption" color="textSecondary">
                  <strong>Framing requirements:</strong> Enable{' '}
                  <code>GF_SECURITY_ALLOW_EMBEDDING=true</code> on Grafana (and{' '}
                  <code>GF_SECURITY_COOKIE_SAMESITE=none</code> over HTTPS for
                  cross-site SSO). Local K8s dev Grafana enables anonymous
                  Viewer access and admin sign-in (<code>admin</code> /{' '}
                  <code>admin</code>).
                </Typography>
              </Box>
            }
          />
        </Box>

        {/* Tab 2: Dashboard Browser & Grafana-Annotated Catalog Entities */}
        {activeTab === 'browser' && (
          <Box
            p={2.5}
            display="flex"
            flexDirection="column"
            style={{ gap: 20 }}
          >
            {/* Section 1: Dashboard Search Browser */}
            <Paper
              ref={browserRef}
              variant="outlined"
              style={{ padding: 16 }}
            >
              <Box
                display="flex"
                alignItems="center"
                justifyContent="space-between"
                flexWrap="wrap"
                style={{ gap: 8 }}
                mb={1}
              >
                <Box display="flex" alignItems="center" style={{ gap: 8 }}>
                  <AssessmentIcon fontSize="small" color="primary" />
                  <Typography variant="h6">
                    Grafana Dashboard Browser
                  </Typography>
                </Box>
                <Typography variant="caption" color="textSecondary">
                  Queries Grafana via Backstage&apos;s <code>/grafana/api</code>{' '}
                  proxy and deep-links dashboards straight into the embedded
                  Grafana view.
                </Typography>
              </Box>

              <form onSubmit={handleSearchSubmit}>
                <Box
                  display="flex"
                  flexWrap="wrap"
                  alignItems="center"
                  style={{ gap: 12 }}
                  mt={1}
                  mb={2}
                >
                  <TextField
                    size="small"
                    variant="outlined"
                    label="Tag or Dashboard Selector"
                    placeholder="e.g. payment-process-api or tags @> 'payment-process-api'"
                    value={dashboardQuery}
                    onChange={e => setDashboardQuery(e.target.value)}
                    style={{ minWidth: 320, flex: '2 1 280px' }}
                  />
                  <TextField
                    size="small"
                    variant="outlined"
                    label="Host ID (optional)"
                    placeholder="default from app-config"
                    value={hostIdInput}
                    onChange={e => setHostIdInput(e.target.value)}
                    style={{ minWidth: 180, flex: '1 1 160px' }}
                  />
                  <Button
                    type="submit"
                    variant="contained"
                    color="primary"
                    startIcon={<SearchIcon />}
                    disabled={dashboardsLoading || !dashboardQuery.trim()}
                  >
                    Search Dashboards
                  </Button>
                  <Button
                    variant="outlined"
                    size="small"
                    startIcon={<AppsIcon />}
                    onClick={() => openInEmbeddedUi(defaultGrafanaUiUrl)}
                  >
                    Open All in Portal
                  </Button>
                </Box>
              </form>

              {dashboardsLoading && <Progress />}

              {dashboardsError && (
                <Paper
                  variant="outlined"
                  style={{ padding: 12, marginBottom: 12 }}
                >
                  <Typography color="error" variant="body2">
                    <strong>{dashboardsError.summary}</strong>
                  </Typography>
                  {dashboardsError.detail && (
                    <Typography
                      color="error"
                      variant="caption"
                      component="p"
                      style={{ marginTop: 4 }}
                    >
                      {dashboardsError.detail}
                    </Typography>
                  )}
                  {dashboardsError.isConnectivityOrAuthError && (
                    <Typography
                      variant="caption"
                      color="textSecondary"
                      component="p"
                      style={{ marginTop: 6 }}
                    >
                      Check that Grafana is reachable at{' '}
                      <code>grafana.domain</code> /{' '}
                      <code>proxy.endpoints[&apos;/grafana/api&apos;]</code>{' '}
                      (default <code>http://localhost:3001</code>) and that
                      either <code>GRAFANA_TOKEN</code> is valid or anonymous
                      Viewer access is enabled for local development.
                    </Typography>
                  )}
                </Paper>
              )}

              {activeQuery && dashboards && (
                <Box>
                  <Typography
                    variant="body2"
                    color="textSecondary"
                    style={{ marginBottom: 8 }}
                  >
                    Selector: <code>{activeQuery}</code> — {dashboards.length}{' '}
                    dashboard{dashboards.length === 1 ? '' : 's'} found
                  </Typography>
                  <TableContainer style={{ overflowX: 'auto' }}>
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          <TableCell style={{ whiteSpace: 'nowrap' }}>
                            Dashboard
                          </TableCell>
                          <TableCell style={{ whiteSpace: 'nowrap' }}>
                            Folder
                          </TableCell>
                          <TableCell style={{ whiteSpace: 'nowrap' }}>
                            Tags
                          </TableCell>
                          <TableCell
                            align="right"
                            style={{ whiteSpace: 'nowrap' }}
                          >
                            Grafana UI
                          </TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {dashboards.map(dashboard => (
                          <TableRow key={dashboard.url}>
                            <TableCell style={{ whiteSpace: 'nowrap' }}>
                              <strong>{dashboard.title}</strong>
                            </TableCell>
                            <TableCell style={{ whiteSpace: 'nowrap' }}>
                              {dashboard.folderTitle || 'General'}
                            </TableCell>
                            <TableCell>
                              <Box
                                display="flex"
                                flexWrap="wrap"
                                style={{ gap: 4 }}
                              >
                                {dashboard.tags.map(tag => (
                                  <Chip
                                    key={tag}
                                    size="small"
                                    variant="outlined"
                                    label={tag}
                                  />
                                ))}
                              </Box>
                            </TableCell>
                            <TableCell
                              align="right"
                              style={{ whiteSpace: 'nowrap' }}
                            >
                              <Box
                                display="inline-flex"
                                alignItems="center"
                                style={{ gap: 8 }}
                              >
                                <Button
                                  size="small"
                                  color="primary"
                                  onClick={() =>
                                    openInEmbeddedUi(dashboard.url, '', false)
                                  }
                                >
                                  View in Portal
                                </Button>
                                <Button
                                  size="small"
                                  onClick={() =>
                                    openInEmbeddedUi(dashboard.url, '', true)
                                  }
                                >
                                  Kiosk View
                                </Button>
                                <Tooltip title="Open in external Grafana tab">
                                  <Link
                                    href={dashboard.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                    }}
                                    aria-label={`Open ${dashboard.title} in new tab`}
                                  >
                                    <LaunchIcon fontSize="small" />
                                  </Link>
                                </Tooltip>
                              </Box>
                            </TableCell>
                          </TableRow>
                        ))}
                        {dashboards.length === 0 && (
                          <TableRow>
                            <TableCell colSpan={4} align="center">
                              <Typography
                                variant="body2"
                                color="textSecondary"
                                style={{ padding: 12 }}
                              >
                                No dashboards matched this selector.
                              </Typography>
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </Box>
              )}

              {alerts.length > 0 && (
                <Box mt={2}>
                  <Typography
                    variant="subtitle2"
                    style={{ marginBottom: 8 }}
                  >
                    Matching Alerts ({alerts.length})
                  </Typography>
                  <Box display="flex" flexWrap="wrap" style={{ gap: 8 }}>
                    {alerts.map(alert => (
                      <Chip
                        key={`${alert.name}-${alert.url}`}
                        size="small"
                        color={alertChipColor(alert.state)}
                        label={`${alert.name} (${alert.state})`}
                        onClick={() => openInEmbeddedUi(alert.url)}
                      />
                    ))}
                  </Box>
                </Box>
              )}

              {!activeQuery && !dashboardsLoading && (
                <Typography variant="body2" color="textSecondary">
                  Enter a tag or selector above or click{' '}
                  <strong>Browse Dashboards</strong> on any catalog entity
                  below.
                </Typography>
              )}
            </Paper>

            {/* Section 2: Grafana-Annotated Catalog Entities */}
            <Paper variant="outlined" style={{ padding: 16 }}>
              <Box
                display="flex"
                flexWrap="wrap"
                alignItems="center"
                justifyContent="space-between"
                style={{ gap: 12 }}
                mb={2}
              >
                <Box>
                  <Typography variant="h6">
                    Grafana-Annotated Catalog Entities
                  </Typography>
                  <Typography variant="caption" color="textSecondary">
                    Entities annotated with{' '}
                    <code>{GRAFANA_ANNOTATION_DASHBOARD_SELECTOR}</code>,{' '}
                    <code>{GRAFANA_ANNOTATION_OVERVIEW_DASHBOARD}</code>, or{' '}
                    <code>{GRAFANA_ANNOTATION_ALERT_LABEL_SELECTOR}</code>
                  </Typography>
                </Box>
                <Box display="flex" alignItems="center" style={{ gap: 12 }}>
                  <TextField
                    size="small"
                    variant="outlined"
                    label="Filter entities"
                    placeholder="Name, owner, selector..."
                    value={entitySearch}
                    onChange={e => setEntitySearch(e.target.value)}
                  />
                  <Button
                    variant="outlined"
                    size="small"
                    startIcon={<RefreshIcon />}
                    onClick={loadEntities}
                    disabled={entitiesLoading}
                  >
                    Refresh
                  </Button>
                </Box>
              </Box>

              {entitiesLoading && <Progress />}

              {entitiesError && (
                <Typography color="error" variant="body2">
                  Failed to load catalog entities: {entitiesError}
                </Typography>
              )}

              {!entitiesLoading && !entitiesError && (
                <TableContainer style={{ overflowX: 'auto' }}>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          Entity
                        </TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          Owner
                        </TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          Dashboard Selector / Overview
                        </TableCell>
                        <TableCell
                          align="right"
                          style={{ whiteSpace: 'nowrap' }}
                        >
                          Actions
                        </TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {filteredEntities.map(entity => {
                        const entityUrl = `/catalog/${entity.namespace}/${entity.kind.toLowerCase()}/${entity.name}`;
                        const grafanaTargetUrl = buildEntityGrafanaUrl(
                          resolveBaseUrl(entity.hostId),
                          entity,
                        );
                        return (
                          <TableRow key={entity.key} hover>
                            <TableCell style={{ whiteSpace: 'nowrap' }}>
                              <Link component={RouterLink} to={entityUrl}>
                                <strong>{entity.title ?? entity.name}</strong>
                              </Link>
                              <Typography
                                variant="caption"
                                color="textSecondary"
                                display="block"
                              >
                                {entity.kind} · {entity.namespace}/{entity.name}
                              </Typography>
                            </TableCell>
                            <TableCell style={{ whiteSpace: 'nowrap' }}>
                              {entity.owner ?? '—'}
                            </TableCell>
                            <TableCell>
                              {entity.dashboardSelector && (
                                <Box>
                                  <code>{entity.dashboardSelector}</code>
                                </Box>
                              )}
                              {entity.overviewDashboard && (
                                <Typography
                                  variant="caption"
                                  color="textSecondary"
                                  display="block"
                                >
                                  Overview:{' '}
                                  <code>{entity.overviewDashboard}</code>
                                </Typography>
                              )}
                              {entity.hostId && (
                                <Chip
                                  size="small"
                                  variant="outlined"
                                  label={`host: ${entity.hostId}`}
                                  style={{ marginTop: 4 }}
                                />
                              )}
                            </TableCell>
                            <TableCell
                              align="right"
                              style={{ whiteSpace: 'nowrap' }}
                            >
                              <Box
                                display="inline-flex"
                                alignItems="center"
                                style={{ gap: 8 }}
                              >
                                <Button
                                  size="small"
                                  variant="contained"
                                  color="primary"
                                  startIcon={<AppsIcon />}
                                  onClick={() =>
                                    openInEmbeddedUi(
                                      grafanaTargetUrl,
                                      entity.key,
                                    )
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
                              </Box>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                      {filteredEntities.length === 0 && (
                        <TableRow>
                          <TableCell colSpan={4} align="center">
                            <Typography
                              variant="body2"
                              color="textSecondary"
                              style={{ padding: 16 }}
                            >
                              {entities.length === 0
                                ? `No catalog entities are currently annotated with ${GRAFANA_ANNOTATION_DASHBOARD_SELECTOR}.`
                                : 'No annotated entities match your filter.'}
                            </Typography>
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </Paper>
          </Box>
        )}
      </Content>
    </Page>
  );
};
