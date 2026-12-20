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
import FullscreenIcon from '@material-ui/icons/Fullscreen';
import HomeIcon from '@material-ui/icons/Home';
import InfoOutlinedIcon from '@material-ui/icons/InfoOutlined';
import LaunchIcon from '@material-ui/icons/Launch';
import LockIcon from '@material-ui/icons/Lock';
import RefreshIcon from '@material-ui/icons/Refresh';
import SearchIcon from '@material-ui/icons/Search';
import { Content, Page, Progress } from '@backstage/core-components';
import { configApiRef, useApi } from '@backstage/frontend-plugin-api';
import {
  CATALOG_FILTER_EXISTS,
  catalogApiRef,
} from '@backstage/plugin-catalog-react';
import {
  ListSecretsResponse,
  VAULT_SECRET_PATH_ANNOTATION,
  vaultApiRef,
} from '@backstage-community/plugin-vault';
import { MicroFrontendContainer } from '../../components/MicroFrontendContainer';

const VAULT_SECRET_ENGINE_ANNOTATION = 'vault.io/secrets-engine';
const DEFAULT_VAULT_SECRET_ENGINE = 'secrets';

type VaultTab = 'embedded' | 'browser';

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

function buildVaultUiListUrl(
  baseUrl: string,
  secretPath: string,
  secretEngine?: string,
): string {
  const cleanEngine = encodeURIComponent(
    (secretEngine ?? DEFAULT_VAULT_SECRET_ENGINE).replace(/^\/+|\/+$/g, '') ||
      DEFAULT_VAULT_SECRET_ENGINE,
  );
  const cleanPath = secretPath
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/');
  return `${baseUrl}/ui/vault/secrets/${cleanEngine}/list/${cleanPath}/`;
}

function formatVaultError(err: unknown): {
  summary: string;
  detail?: string;
  isConnectivityOrServerError: boolean;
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
    const isConnectivityOrServerError =
      (typeof record.statusCode === 'number' && record.statusCode >= 500) ||
      summary.includes('500') ||
      Boolean(detail && /ECONNREFUSED|ENOTFOUND|ETIMEDOUT/i.test(detail));
    return {
      summary,
      detail: detail && detail !== summary ? detail : undefined,
      isConnectivityOrServerError,
    };
  }
  const summary = String(err);
  return {
    summary,
    isConnectivityOrServerError: summary.includes('500'),
  };
}

interface VaultAnnotatedEntity {
  key: string;
  kind: string;
  namespace: string;
  name: string;
  title?: string;
  owner?: string;
  secretPath: string;
  secretEngine?: string;
}

export const VaultPage = () => {
  const classes = useStyles();
  const configApi = useApi(configApiRef);
  const vaultApi = useApi(vaultApiRef);
  const catalogApi = useApi(catalogApiRef);

  const browserRef = useRef<HTMLDivElement | null>(null);

  const vaultBaseUrl = useMemo(() => {
    const configured =
      configApi.getOptionalString('vault.publicUrl') ??
      configApi.getOptionalString('vault.baseUrl') ??
      'http://localhost:8200';
    return configured.replace(/\/+$/, '');
  }, [configApi]);

  const defaultVaultUiUrl = `${vaultBaseUrl}/ui/vault`;

  // Micro-frontend shell state
  const [activeTab, setActiveTab] = useState<VaultTab>('embedded');
  const [embeddedUrl, setEmbeddedUrl] = useState<string>(defaultVaultUiUrl);
  const [selectedEntityKey, setSelectedEntityKey] = useState<string>('');
  const [reloadKey, setReloadKey] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  // Secret Path Browser state
  const [secretPath, setSecretPath] = useState('');
  const [secretEngine, setSecretEngine] = useState('');
  const [activePath, setActivePath] = useState<string | null>(null);
  const [activeEngine, setActiveEngine] = useState<string | undefined>(
    undefined,
  );
  const [secretsLoading, setSecretsLoading] = useState(false);
  const [secretsError, setSecretsError] = useState<{
    summary: string;
    detail?: string;
    isConnectivityOrServerError: boolean;
  } | null>(null);
  const [secretsResponse, setSecretsResponse] =
    useState<ListSecretsResponse | null>(null);
  const [fallbackCreateUrl, setFallbackCreateUrl] = useState<
    string | undefined
  >(undefined);

  // Vault-Annotated Catalog Entities state
  const [entities, setEntities] = useState<VaultAnnotatedEntity[]>([]);
  const [entitiesLoading, setEntitiesLoading] = useState(true);
  const [entitiesError, setEntitiesError] = useState<string | null>(null);
  const [entitySearch, setEntitySearch] = useState('');

  const loadEntities = useCallback(async () => {
    setEntitiesLoading(true);
    setEntitiesError(null);
    try {
      const response = await catalogApi.getEntities({
        filter: {
          [`metadata.annotations.${VAULT_SECRET_PATH_ANNOTATION}`]:
            CATALOG_FILTER_EXISTS,
        },
      });
      const mapped: VaultAnnotatedEntity[] = response.items
        .map((entity): VaultAnnotatedEntity | null => {
          const annotations = entity.metadata.annotations ?? {};
          const path = annotations[VAULT_SECRET_PATH_ANNOTATION];
          if (!path) return null;
          const namespace = entity.metadata.namespace ?? 'default';
          return {
            key: `${entity.kind}:${namespace}/${entity.metadata.name}`,
            kind: entity.kind,
            namespace,
            name: entity.metadata.name,
            title: entity.metadata.title,
            owner:
              typeof entity.spec?.owner === 'string'
                ? entity.spec.owner
                : undefined,
            secretPath: path,
            secretEngine: annotations[VAULT_SECRET_ENGINE_ANNOTATION],
          };
        })
        .filter((item): item is VaultAnnotatedEntity => item !== null)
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

  const openInEmbeddedUi = useCallback((url: string, entityKey = '') => {
    setEmbeddedUrl(url);
    setSelectedEntityKey(entityKey);
    setActiveTab('embedded');
  }, []);

  const resetEmbeddedUi = useCallback(() => {
    setSelectedEntityKey('');
    setEmbeddedUrl(defaultVaultUiUrl);
  }, [defaultVaultUiUrl]);

  const handleJumpToEntity = (entityKey: string) => {
    setSelectedEntityKey(entityKey);
    if (!entityKey) {
      setEmbeddedUrl(defaultVaultUiUrl);
      return;
    }
    const entity = entities.find(item => item.key === entityKey);
    if (entity) {
      setEmbeddedUrl(
        buildVaultUiListUrl(
          vaultBaseUrl,
          entity.secretPath,
          entity.secretEngine,
        ),
      );
    }
  };

  const browseSecrets = useCallback(
    async (rawPath: string, rawEngine?: string) => {
      const trimmedPath = rawPath.trim();
      const trimmedEngine = rawEngine?.trim() || undefined;
      if (!trimmedPath) {
        setSecretsError({
          summary: 'Enter a Vault secret path to browse.',
          isConnectivityOrServerError: false,
        });
        return;
      }

      setSecretsLoading(true);
      setSecretsError(null);
      setSecretsResponse(null);
      setFallbackCreateUrl(undefined);
      setActivePath(trimmedPath);
      setActiveEngine(trimmedEngine);

      try {
        const res = await vaultApi.listSecrets(
          trimmedPath,
          trimmedEngine ? { secretEngine: trimmedEngine } : undefined,
        );
        setSecretsResponse(res);
      } catch (err) {
        setSecretsError(formatVaultError(err));
        try {
          const createUrl = await vaultApi.getCreateUrl(
            trimmedPath,
            trimmedEngine ? { secretEngine: trimmedEngine } : undefined,
          );
          setFallbackCreateUrl(createUrl);
        } catch {
          // Ignore fallback URL errors when Vault backend is unavailable
        }
      } finally {
        setSecretsLoading(false);
      }
    },
    [vaultApi],
  );

  const handleBrowseSubmit = (event: FormEvent) => {
    event.preventDefault();
    browseSecrets(secretPath, secretEngine);
  };

  const handleInspectEntity = (entity: VaultAnnotatedEntity) => {
    setSecretPath(entity.secretPath);
    setSecretEngine(entity.secretEngine ?? '');
    browseSecrets(entity.secretPath, entity.secretEngine);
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
        entity.secretPath,
        entity.secretEngine ?? '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(query),
    );
  }, [entities, entitySearch]);

  const createUrl = secretsResponse?.createUrl ?? fallbackCreateUrl;

  return (
    <Page themeId="tool">
      <Content noPadding>
        {/* Single compact unified bar: tabs on left, micro-frontend controls on right */}
        <Box className={classes.topBar}>
          <Tabs
            value={activeTab}
            onChange={(_, value: VaultTab) => setActiveTab(value)}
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
                  Embedded Vault UI
                </span>
              }
            />
            <Tab
              value="browser"
              className={classes.tab}
              label={
                <span className={classes.tabLabel}>
                  <SearchIcon fontSize="small" />
                  Catalog &amp; Secret Browser ({entities.length})
                </span>
              }
            />
          </Tabs>

          {activeTab === 'embedded' && (
            <Box className={classes.controls}>
              <Select
                variant="outlined"
                value={selectedEntityKey}
                onChange={e => handleJumpToEntity(String(e.target.value))}
                displayEmpty
                className={classes.entitySelect}
                inputProps={{ 'aria-label': 'Jump to catalog entity' }}
              >
                <MenuItem value="">
                  <em>Vault UI Home</em>
                </MenuItem>
                {entities.map(entity => (
                  <MenuItem key={entity.key} value={entity.key}>
                    {entity.title ?? entity.name} ({entity.secretPath})
                  </MenuItem>
                ))}
              </Select>
              <Tooltip title="Return to Vault UI home">
                <IconButton
                  size="small"
                  aria-label="Reset HashiCorp Vault UI"
                  onClick={resetEmbeddedUi}
                >
                  <HomeIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <Tooltip title="Reload embedded Vault UI">
                <IconButton
                  size="small"
                  aria-label="Reload HashiCorp Vault UI"
                  onClick={() => setReloadKey(prev => prev + 1)}
                >
                  <RefreshIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <Tooltip title="Embedding & sign-in info">
                <IconButton
                  size="small"
                  aria-label="Info for HashiCorp Vault UI"
                  color={showHelp ? 'primary' : 'default'}
                  onClick={() => setShowHelp(prev => !prev)}
                >
                  <InfoOutlinedIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <Tooltip title="Expand fullscreen">
                <IconButton
                  size="small"
                  aria-label="Fullscreen HashiCorp Vault UI"
                  onClick={() => setIsFullscreen(true)}
                >
                  <FullscreenIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <Tooltip title={`Open in new tab (${embeddedUrl})`}>
                <IconButton
                  size="small"
                  aria-label="Open HashiCorp Vault UI in new tab"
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

        {/* Tab 1: Full-bleed Micro-Frontend Embedded Vault UI (kept mounted to preserve session state) */}
        <Box display={activeTab === 'embedded' ? 'block' : 'none'}>
          <MicroFrontendContainer
            title="HashiCorp Vault UI"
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
                  isolated in Vault&apos;s origin (<code>{vaultBaseUrl}</code>)
                  so Backstage never intercepts credentials or secret values.
                </Typography>
                <Typography variant="caption" color="textSecondary">
                  <strong>Local Dev Sign-in:</strong> Select <code>Token</code>{' '}
                  auth and enter <code>dev-placeholder</code>. For external
                  Vault clusters, allow this portal origin via{' '}
                  <code>
                    vault write sys/config/ui/headers/Content-Security-Policy
                  </code>{' '}
                  with <code>frame-ancestors</code>.
                </Typography>
              </Box>
            }
          />
        </Box>

        {/* Tab 2: Secret Path Browser & Vault-Annotated Catalog Entities */}
        {activeTab === 'browser' && (
          <Box
            p={2.5}
            display="flex"
            flexDirection="column"
            style={{ gap: 20 }}
          >
            {/* Section 1: Secret Path Browser */}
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
                  <LockIcon fontSize="small" color="primary" />
                  <Typography variant="h6">Secret Path Browser</Typography>
                </Box>
                <Typography variant="caption" color="textSecondary">
                  Metadata &amp; Vault UI deep-links only — secret values are
                  never exposed through Backstage APIs.
                </Typography>
              </Box>

              <form onSubmit={handleBrowseSubmit}>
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
                    label="Secret Path"
                    placeholder="e.g. uat/payment/payment-process-api"
                    value={secretPath}
                    onChange={e => setSecretPath(e.target.value)}
                    style={{ minWidth: 320, flex: '2 1 280px' }}
                  />
                  <TextField
                    size="small"
                    variant="outlined"
                    label="Secrets Engine (optional)"
                    placeholder="default from app-config"
                    value={secretEngine}
                    onChange={e => setSecretEngine(e.target.value)}
                    style={{ minWidth: 200, flex: '1 1 180px' }}
                  />
                  <Button
                    type="submit"
                    variant="contained"
                    color="primary"
                    startIcon={<SearchIcon />}
                    disabled={secretsLoading || !secretPath.trim()}
                  >
                    Browse Secrets
                  </Button>
                  {secretsResponse?.vaultUrl && (
                    <>
                      <Button
                        variant="outlined"
                        color="primary"
                        size="small"
                        startIcon={<AppsIcon />}
                        onClick={() =>
                          openInEmbeddedUi(secretsResponse.vaultUrl!)
                        }
                      >
                        Open in Portal
                      </Button>
                      <Button
                        variant="outlined"
                        size="small"
                        component="a"
                        href={secretsResponse.vaultUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        endIcon={<LaunchIcon />}
                      >
                        Open in Vault
                      </Button>
                    </>
                  )}
                  {createUrl && (
                    <Button
                      variant="outlined"
                      size="small"
                      onClick={() => openInEmbeddedUi(createUrl)}
                    >
                      Create Secret
                    </Button>
                  )}
                </Box>
              </form>

              {secretsLoading && <Progress />}

              {secretsError && (
                <Paper
                  variant="outlined"
                  style={{ padding: 12, marginBottom: 12 }}
                >
                  <Typography color="error" variant="body2">
                    <strong>{secretsError.summary}</strong>
                  </Typography>
                  {secretsError.detail && (
                    <Typography
                      color="error"
                      variant="caption"
                      component="p"
                      style={{ marginTop: 4 }}
                    >
                      {secretsError.detail}
                    </Typography>
                  )}
                  {secretsError.isConnectivityOrServerError && (
                    <Typography
                      variant="caption"
                      color="textSecondary"
                      component="p"
                      style={{ marginTop: 6 }}
                    >
                      Check that HashiCorp Vault is reachable at{' '}
                      <code>vault.baseUrl</code> (default{' '}
                      <code>http://localhost:8200</code>), that{' '}
                      <code>vault.token</code> / <code>VAULT_TOKEN</code> is
                      valid, and that <code>vault.secretEngine</code> matches
                      your KV mount (plugin default is <code>secrets</code>;
                      Vault dev mode uses <code>secret</code>).
                    </Typography>
                  )}
                </Paper>
              )}

              {activePath && secretsResponse && (
                <Box>
                  <Typography
                    variant="body2"
                    color="textSecondary"
                    style={{ marginBottom: 8 }}
                  >
                    Path: <code>{activePath}</code>
                    {activeEngine ? (
                      <>
                        {' '}
                        (Engine: <code>{activeEngine}</code>)
                      </>
                    ) : null}{' '}
                    — {secretsResponse.secrets.length} secret
                    {secretsResponse.secrets.length === 1 ? '' : 's'} found
                  </Typography>
                  <TableContainer style={{ overflowX: 'auto' }}>
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          <TableCell style={{ whiteSpace: 'nowrap' }}>
                            Secret Name
                          </TableCell>
                          <TableCell style={{ whiteSpace: 'nowrap' }}>
                            Path
                          </TableCell>
                          <TableCell
                            align="right"
                            style={{ whiteSpace: 'nowrap' }}
                          >
                            Vault UI
                          </TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {secretsResponse.secrets.map(secret => (
                          <TableRow key={`${secret.path}/${secret.name}`}>
                            <TableCell style={{ whiteSpace: 'nowrap' }}>
                              <strong>{secret.name}</strong>
                            </TableCell>
                            <TableCell>
                              <code>{secret.path}</code>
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
                                    openInEmbeddedUi(secret.showUrl)
                                  }
                                >
                                  View in Portal
                                </Button>
                                <Button
                                  size="small"
                                  onClick={() =>
                                    openInEmbeddedUi(secret.editUrl)
                                  }
                                >
                                  Edit in Portal
                                </Button>
                                <Tooltip title="Open in external Vault tab">
                                  <Link
                                    href={secret.showUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                    }}
                                    aria-label={`Open ${secret.name} in new tab`}
                                  >
                                    <LaunchIcon fontSize="small" />
                                  </Link>
                                </Tooltip>
                              </Box>
                            </TableCell>
                          </TableRow>
                        ))}
                        {secretsResponse.secrets.length === 0 && (
                          <TableRow>
                            <TableCell colSpan={3} align="center">
                              <Typography
                                variant="body2"
                                color="textSecondary"
                                style={{ padding: 12 }}
                              >
                                No secrets found at this path.
                              </Typography>
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </Box>
              )}

              {!activePath && !secretsLoading && (
                <Typography variant="body2" color="textSecondary">
                  Enter a secret path above or click{' '}
                  <strong>Inspect Secrets</strong> on any catalog entity below.
                </Typography>
              )}
            </Paper>

            {/* Section 2: Vault-Annotated Catalog Entities */}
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
                    Vault-Annotated Catalog Entities
                  </Typography>
                  <Typography variant="caption" color="textSecondary">
                    Entities annotated with{' '}
                    <code>{VAULT_SECRET_PATH_ANNOTATION}</code>
                  </Typography>
                </Box>
                <Box display="flex" alignItems="center" style={{ gap: 12 }}>
                  <TextField
                    size="small"
                    variant="outlined"
                    label="Filter entities"
                    placeholder="Name, owner, secret path..."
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
                <Paper
                  variant="outlined"
                  style={{ padding: 12, marginBottom: 12 }}
                >
                  <Typography color="error" variant="body2">
                    {entitiesError}
                  </Typography>
                </Paper>
              )}

              <TableContainer style={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>
                        Entity
                      </TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>
                        Kind
                      </TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>
                        Owner
                      </TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>
                        Secret Path
                      </TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>
                        Engine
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
                      const entityUrl = `/catalog/${encodeURIComponent(
                        entity.namespace,
                      )}/${encodeURIComponent(
                        entity.kind.toLowerCase(),
                      )}/${encodeURIComponent(entity.name)}`;
                      return (
                        <TableRow key={entity.key}>
                          <TableCell style={{ whiteSpace: 'nowrap' }}>
                            <Link component={RouterLink} to={entityUrl}>
                              <strong>{entity.title ?? entity.name}</strong>
                            </Link>
                          </TableCell>
                          <TableCell style={{ whiteSpace: 'nowrap' }}>
                            <Chip
                              size="small"
                              variant="outlined"
                              label={entity.kind}
                            />
                          </TableCell>
                          <TableCell style={{ whiteSpace: 'nowrap' }}>
                            {entity.owner ?? '—'}
                          </TableCell>
                          <TableCell>
                            <code>{entity.secretPath}</code>
                          </TableCell>
                          <TableCell style={{ whiteSpace: 'nowrap' }}>
                            {entity.secretEngine ? (
                              <code>{entity.secretEngine}</code>
                            ) : (
                              'default'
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
                                onClick={() =>
                                  openInEmbeddedUi(
                                    buildVaultUiListUrl(
                                      vaultBaseUrl,
                                      entity.secretPath,
                                      entity.secretEngine,
                                    ),
                                    entity.key,
                                  )
                                }
                              >
                                Open in Vault UI
                              </Button>
                              <Button
                                size="small"
                                variant="outlined"
                                color="primary"
                                onClick={() => handleInspectEntity(entity)}
                              >
                                Inspect Secrets
                              </Button>
                              <Button
                                size="small"
                                component={RouterLink}
                                to={`${entityUrl}/vault`}
                              >
                                Entity Tab
                              </Button>
                            </Box>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    {!entitiesLoading && filteredEntities.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={6} align="center">
                          <Typography
                            variant="body2"
                            color="textSecondary"
                            style={{ padding: 16 }}
                          >
                            No catalog entities found with the{' '}
                            <code>{VAULT_SECRET_PATH_ANNOTATION}</code>{' '}
                            annotation.
                          </Typography>
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>
          </Box>
        )}
      </Content>
    </Page>
  );
};
