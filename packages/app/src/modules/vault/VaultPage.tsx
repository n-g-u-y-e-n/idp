import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
  AnchorButton,
  Button,
  Callout,
  HTMLSelect,
  HTMLTable,
  InputGroup,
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
  ListSecretsResponse,
  VAULT_SECRET_PATH_ANNOTATION,
  vaultApiRef,
} from '@backstage-community/plugin-vault';
import { MicroFrontendContainer } from '../../components/MicroFrontendContainer';

const VAULT_SECRET_ENGINE_ANNOTATION = 'vault.io/secrets-engine';
const DEFAULT_VAULT_SECRET_ENGINE = 'secrets';

type VaultTab = 'embedded' | 'browser';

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
  const configApi = useApi(configApiRef);
  const vaultApi = useApi(vaultApiRef);
  const catalogApi = useApi(catalogApiRef);
  const navigate = useNavigate();

  const browserRef = useRef<HTMLDivElement | null>(null);

  const vaultBaseUrl = useMemo(() => {
    const configured =
      configApi.getOptionalString('vault.publicUrl') ??
      configApi.getOptionalString('vault.baseUrl') ??
      'http://localhost:8200';
    return configured.replace(/\/+$/, '');
  }, [configApi]);

  const defaultVaultUiUrl = `${vaultBaseUrl}/ui/vault`;

  const [activeTab, setActiveTab] = useState<VaultTab>('embedded');
  const [embeddedUrl, setEmbeddedUrl] = useState<string>(defaultVaultUiUrl);
  const [selectedEntityKey, setSelectedEntityKey] = useState<string>('');
  const [reloadKey, setReloadKey] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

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
          // ignore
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
          id="idp-vault-tabs"
          selectedTabId={activeTab}
          onChange={id => setActiveTab(id as VaultTab)}
        >
          <Tab id="embedded" title="Embedded Vault UI" icon="application" />
          <Tab
            id="browser"
            title={`Catalog & Secret Browser (${entities.length})`}
            icon="search"
          />
        </Tabs>

        {activeTab === 'embedded' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <HTMLSelect
              aria-label="Jump to catalog entity"
              value={selectedEntityKey}
              onChange={e => handleJumpToEntity(e.target.value)}
            >
              <option value="">Vault UI Home</option>
              {entities.map(entity => (
                <option key={entity.key} value={entity.key}>
                  {entity.title ?? entity.name} ({entity.secretPath})
                </option>
              ))}
            </HTMLSelect>
            <Tooltip content="Return to Vault UI home">
              <Button
                variant="minimal"
                size="small"
                icon="home"
                aria-label="Reset HashiCorp Vault UI"
                onClick={resetEmbeddedUi}
              />
            </Tooltip>
            <Tooltip content="Reload embedded Vault UI">
              <Button
                variant="minimal"
                size="small"
                icon="refresh"
                aria-label="Reload HashiCorp Vault UI"
                onClick={() => setReloadKey(prev => prev + 1)}
              />
            </Tooltip>
            <Tooltip content="Embedding & sign-in info">
              <Button
                variant="minimal"
                size="small"
                icon="info-sign"
                intent={showHelp ? 'primary' : 'none'}
                aria-label="Info for HashiCorp Vault UI"
                onClick={() => setShowHelp(prev => !prev)}
              />
            </Tooltip>
            <Tooltip content="Expand fullscreen">
              <Button
                variant="minimal"
                size="small"
                icon="maximize"
                aria-label="Fullscreen HashiCorp Vault UI"
                onClick={() => setIsFullscreen(true)}
              />
            </Tooltip>
            <Tooltip content={`Open in new tab (${embeddedUrl})`}>
              <AnchorButton
                variant="minimal"
                size="small"
                icon="share"
                aria-label="Open HashiCorp Vault UI in new tab"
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
          title="HashiCorp Vault UI"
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
                isolated in Vault&apos;s origin (<code>{vaultBaseUrl}</code>) so
                Backstage never intercepts credentials or secret values.
              </div>
              <div style={{ color: 'var(--idp-fg-secondary)', marginTop: 2 }}>
                Allow this portal origin via Vault UI CSP{' '}
                <code>frame-ancestors</code>.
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
              title="Secret Path Browser"
              subtitle="Metadata & Vault UI deep-links only — secret values are never exposed through Backstage APIs."
              icon="lock"
            >
              <SectionCard padded>
                <form
                  onSubmit={handleBrowseSubmit}
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: 8,
                    marginBottom: 10,
                  }}
                >
                  <InputGroup
                    leftIcon="folder-close"
                    placeholder="Secret path (e.g. uat/payment/payment-process-api)"
                    value={secretPath}
                    onChange={e => setSecretPath(e.target.value)}
                    style={{ minWidth: 280 }}
                  />
                  <InputGroup
                    placeholder="Secrets engine (optional)"
                    value={secretEngine}
                    onChange={e => setSecretEngine(e.target.value)}
                    style={{ minWidth: 180 }}
                  />
                  <Button
                    type="submit"
                    intent="primary"
                    icon="search"
                    disabled={secretsLoading || !secretPath.trim()}
                  >
                    Browse Secrets
                  </Button>
                  {secretsResponse?.vaultUrl && (
                    <>
                      <Button
                        variant="outlined"
                        size="small"
                        icon="application"
                        onClick={() =>
                          openInEmbeddedUi(secretsResponse.vaultUrl!)
                        }
                      >
                        Open in Portal
                      </Button>
                      <AnchorButton
                        variant="outlined"
                        size="small"
                        endIcon="share"
                        href={secretsResponse.vaultUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open in Vault
                      </AnchorButton>
                    </>
                  )}
                  {createUrl && (
                    <Button
                      variant="outlined"
                      size="small"
                      icon="plus"
                      onClick={() => openInEmbeddedUi(createUrl)}
                    >
                      Create Secret
                    </Button>
                  )}
                </form>

                {secretsLoading && <ProgressBar intent="primary" />}

                {secretsError && (
                  <Callout
                    intent="danger"
                    title={secretsError.summary}
                    style={{ marginBottom: 10 }}
                  >
                    {secretsError.detail && <div>{secretsError.detail}</div>}
                    {secretsError.isConnectivityOrServerError && (
                      <div style={{ marginTop: 4 }}>
                        Check that HashiCorp Vault is reachable at{' '}
                        <code>vault.baseUrl</code> and that{' '}
                        <code>VAULT_TOKEN</code> is valid.
                      </div>
                    )}
                  </Callout>
                )}

                {activePath && secretsResponse && (
                  <div>
                    <div
                      style={{
                        marginBottom: 8,
                        fontSize: 12,
                        color: 'var(--idp-fg-secondary)',
                      }}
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
                    </div>
                    <div className="idp-table-wrap">
                      <HTMLTable compact striped>
                        <thead>
                          <tr>
                            <th>Secret Name</th>
                            <th>Path</th>
                            <th style={{ textAlign: 'right' }}>Vault UI</th>
                          </tr>
                        </thead>
                        <tbody>
                          {secretsResponse.secrets.map(secret => (
                            <tr key={`${secret.path}/${secret.name}`}>
                              <td>
                                <strong>{secret.name}</strong>
                              </td>
                              <td>
                                <code className="idp-mono">{secret.path}</code>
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
                                      openInEmbeddedUi(secret.showUrl)
                                    }
                                  >
                                    View in Portal
                                  </Button>
                                  <Button
                                    size="small"
                                    variant="outlined"
                                    onClick={() =>
                                      openInEmbeddedUi(secret.editUrl)
                                    }
                                  >
                                    Edit in Portal
                                  </Button>
                                  <AnchorButton
                                    size="small"
                                    variant="minimal"
                                    icon="share"
                                    href={secret.showUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    aria-label={`Open ${secret.name} in new tab`}
                                  />
                                </div>
                              </td>
                            </tr>
                          ))}
                          {secretsResponse.secrets.length === 0 && (
                            <tr>
                              <td
                                colSpan={3}
                                style={{
                                  textAlign: 'center',
                                  padding: 14,
                                  color: 'var(--idp-fg-muted)',
                                }}
                              >
                                No secrets found at this path.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </HTMLTable>
                    </div>
                  </div>
                )}

                {!activePath && !secretsLoading && (
                  <div style={{ color: 'var(--idp-fg-secondary)' }}>
                    Enter a secret path above or click{' '}
                    <strong>Inspect Secrets</strong> on any catalog entity
                    below.
                  </div>
                )}
              </SectionCard>
            </Section>
          </div>

          <Section
            compact
            title="Vault-Annotated Catalog Entities"
            subtitle={`Entities annotated with ${VAULT_SECRET_PATH_ANNOTATION}`}
            rightElement={
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <InputGroup
                  size="small"
                  leftIcon="filter"
                  placeholder="Name, owner, secret path..."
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
              <Callout intent="danger">{entitiesError}</Callout>
            )}
            <div className="idp-table-wrap" style={{ border: 0 }}>
              <HTMLTable compact interactive striped>
                <thead>
                  <tr>
                    <th>Entity</th>
                    <th>Kind</th>
                    <th>Owner</th>
                    <th>Secret Path</th>
                    <th>Engine</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEntities.map(entity => {
                    const entityUrl = `/catalog/${encodeURIComponent(
                      entity.namespace,
                    )}/${encodeURIComponent(
                      entity.kind.toLowerCase(),
                    )}/${encodeURIComponent(entity.name)}`;
                    return (
                      <tr key={entity.key}>
                        <td>
                          <RouterLink to={entityUrl} className="idp-link">
                            {entity.title ?? entity.name}
                          </RouterLink>
                        </td>
                        <td>
                          <Tag minimal>{entity.kind}</Tag>
                        </td>
                        <td>{entity.owner ?? '—'}</td>
                        <td>
                          <code className="idp-mono">{entity.secretPath}</code>
                        </td>
                        <td>
                          {entity.secretEngine ? (
                            <code className="idp-mono">
                              {entity.secretEngine}
                            </code>
                          ) : (
                            'default'
                          )}
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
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
                              onClick={() => handleInspectEntity(entity)}
                            >
                              Inspect Secrets
                            </Button>
                            <Button
                              size="small"
                              variant="minimal"
                              onClick={() => navigate(`${entityUrl}/vault`)}
                            >
                              Entity Tab
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {!entitiesLoading && filteredEntities.length === 0 && (
                    <tr>
                      <td
                        colSpan={6}
                        style={{
                          textAlign: 'center',
                          padding: 16,
                          color: 'var(--idp-fg-muted)',
                        }}
                      >
                        No Vault-annotated catalog entities found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </HTMLTable>
            </div>
          </Section>
        </div>
      )}
    </div>
  );
};
