import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
  Button,
  ButtonGroup,
  Callout,
  Divider,
  Drawer,
  HTMLSelect,
  HTMLTable,
  Icon,
  InputGroup,
  NonIdealState,
  Pre,
  ProgressBar,
  Section,
  SectionCard,
  Tag,
  Tooltip,
} from '@blueprintjs/core';
import {
  Entity,
  RELATION_API_PROVIDED_BY,
  stringifyEntityRef,
} from '@backstage/catalog-model';
import { useApi } from '@backstage/frontend-plugin-api';
import {
  formatUnknownErrorLog,
  LOADING_DEADLINE_MS,
  withLoadingDeadline,
} from '@internal/shared-types';
import {
  catalogApiRef,
  useStarredEntities,
} from '@backstage/plugin-catalog-react';

function stripRefPrefix(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/^(group|user|system|domain|component|api):default\//i, '')
    .replace(/^(group|user|system|domain|component|api):/i, '');
}

function resolveSourceComponent(apiEntity: Entity): string {
  const fromAnn = stripRefPrefix(
    apiEntity.metadata.annotations?.['idp.internal/source-component'],
  );
  if (fromAnn) return fromAnn;
  const rel = apiEntity.relations?.find(
    r => r.type === RELATION_API_PROVIDED_BY,
  );
  return rel ? stripRefPrefix(rel.targetRef) : '';
}

function buildApiPath(entity: Entity): string {
  const ns = entity.metadata.namespace ?? 'default';
  return `/catalog/${encodeURIComponent(ns)}/api/${encodeURIComponent(
    entity.metadata.name,
  )}`;
}

export const BlueprintApiHubPage = () => {
  const catalogApi = useApi(catalogApiRef);
  const { isStarredEntity, toggleStarredEntity } = useStarredEntities();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorLog, setErrorLog] = useState<string | null>(null);
  const [apis, setApis] = useState<Entity[]>([]);
  const [systemDomainMap, setSystemDomainMap] = useState<Map<string, string>>(
    new Map(),
  );

  const [domainFilter, setDomainFilter] = useState('all');
  const [systemFilter, setSystemFilter] = useState('all');
  const [componentFilter, setComponentFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [starredOnly, setStarredOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(25);
  const [previewApi, setPreviewApi] = useState<Entity | null>(null);

  const loadApis = useCallback(async () => {
    const startedAt = Date.now();
    setLoading(true);
    setError(null);
    setErrorLog(null);
    try {
      const [apiRes, sysRes] = await withLoadingDeadline(
        Promise.all([
          catalogApi.getEntities({ filter: { kind: 'API' } }),
          catalogApi.getEntities({ filter: { kind: 'System' } }),
        ]),
        {
          label: 'API Hub · Load APIs & Systems',
          deadlineMs: LOADING_DEADLINE_MS,
        },
      );
      const sysMap = new Map<string, string>();
      for (const sys of sysRes.items) {
        const dom = stripRefPrefix(
          String(
            sys.spec?.domain ??
              sys.metadata.annotations?.['idp.internal/domain'] ??
              '',
          ),
        );
        if (dom) {
          sysMap.set(sys.metadata.name.toLowerCase(), dom);
        }
      }
      setSystemDomainMap(sysMap);
      setApis(apiRes.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'API Hub · Load APIs & Systems',
          elapsedMs: Date.now() - startedAt,
          deadlineMs: LOADING_DEADLINE_MS,
        }),
      );
    } finally {
      setLoading(false);
    }
  }, [catalogApi]);

  useEffect(() => {
    loadApis();
  }, [loadApis]);

  const resolveSystem = useCallback((apiEntity: Entity): string => {
    return stripRefPrefix(
      String(
        apiEntity.spec?.system ??
          apiEntity.metadata.annotations?.['idp.internal/legacy-system'] ??
          '',
      ),
    );
  }, []);

  const resolveDomain = useCallback(
    (apiEntity: Entity): string => {
      const direct = stripRefPrefix(
        String(
          apiEntity.spec?.domain ??
            apiEntity.metadata.annotations?.['idp.internal/domain'] ??
            '',
        ),
      );
      if (direct) return direct;
      const sys = resolveSystem(apiEntity);
      if (sys) {
        const mapped = systemDomainMap.get(sys.toLowerCase());
        if (mapped) return mapped;
      }
      return apiEntity.metadata.namespace ?? 'default';
    },
    [resolveSystem, systemDomainMap],
  );

  const availableDomains = useMemo(() => {
    const s = new Set<string>();
    for (const a of apis) {
      const d = resolveDomain(a);
      if (d) s.add(d);
    }
    return Array.from(s).sort();
  }, [apis, resolveDomain]);

  const availableSystems = useMemo(() => {
    const s = new Set<string>();
    for (const a of apis) {
      const sys = resolveSystem(a);
      if (sys) s.add(sys);
    }
    return Array.from(s).sort();
  }, [apis, resolveSystem]);

  const availableComponents = useMemo(() => {
    const s = new Set<string>();
    for (const a of apis) {
      const comp = resolveSourceComponent(a);
      if (comp) s.add(comp);
    }
    return Array.from(s).sort();
  }, [apis]);

  const availableTypes = useMemo(() => {
    const s = new Set<string>();
    for (const a of apis) {
      const t = String(a.spec?.type ?? '');
      if (t) s.add(t);
    }
    return Array.from(s).sort();
  }, [apis]);

  const filteredApis = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return apis.filter(api => {
      if (starredOnly && !isStarredEntity(api)) return false;
      if (domainFilter !== 'all' && resolveDomain(api) !== domainFilter) {
        return false;
      }
      if (systemFilter !== 'all' && resolveSystem(api) !== systemFilter) {
        return false;
      }
      if (
        componentFilter !== 'all' &&
        resolveSourceComponent(api) !== componentFilter
      ) {
        return false;
      }
      if (typeFilter !== 'all' && String(api.spec?.type ?? '') !== typeFilter) {
        return false;
      }
      if (q) {
        const haystack = [
          api.metadata.name,
          api.metadata.title ?? '',
          api.metadata.description ?? '',
          resolveDomain(api),
          resolveSystem(api),
          resolveSourceComponent(api),
          String(api.spec?.type ?? ''),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [
    apis,
    starredOnly,
    isStarredEntity,
    domainFilter,
    resolveDomain,
    systemFilter,
    resolveSystem,
    componentFilter,
    typeFilter,
    searchQuery,
  ]);

  const pagedApis = useMemo(
    () =>
      filteredApis.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage),
    [filteredApis, page, rowsPerPage],
  );
  const totalPages = Math.max(1, Math.ceil(filteredApis.length / rowsPerPage));

  return (
    <div className="idp-page">
      <div className="idp-toolbar">
        <div className="idp-toolbar-left">
          <h1 className="idp-page-title">All APIs ({filteredApis.length})</h1>
        </div>

        <div className="idp-toolbar-right">
          <HTMLSelect
            aria-label="Filter APIs by domain"
            value={domainFilter}
            onChange={e => {
              setDomainFilter(e.target.value);
              setPage(0);
            }}
          >
            <option value="all">Domain: All</option>
            {availableDomains.map(d => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </HTMLSelect>

          <HTMLSelect
            aria-label="Filter APIs by system"
            value={systemFilter}
            onChange={e => {
              setSystemFilter(e.target.value);
              setPage(0);
            }}
          >
            <option value="all">System: All</option>
            {availableSystems.map(s => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </HTMLSelect>

          <HTMLSelect
            aria-label="Filter APIs by component"
            value={componentFilter}
            onChange={e => {
              setComponentFilter(e.target.value);
              setPage(0);
            }}
          >
            <option value="all">Component: All</option>
            {availableComponents.slice(0, 200).map(c => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </HTMLSelect>

          <HTMLSelect
            aria-label="Filter APIs by spec type"
            value={typeFilter}
            onChange={e => {
              setTypeFilter(e.target.value);
              setPage(0);
            }}
          >
            <option value="all">Type: All</option>
            {availableTypes.map(t => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </HTMLSelect>

          <Button
            size="small"
            variant="outlined"
            icon={starredOnly ? 'star' : 'star-empty'}
            intent={starredOnly ? 'warning' : 'none'}
            active={starredOnly}
            onClick={() => {
              setStarredOnly(v => !v);
              setPage(0);
            }}
          >
            Starred
          </Button>

          <InputGroup
            size="small"
            leftIcon="search"
            placeholder="Search"
            value={searchQuery}
            onChange={e => {
              setSearchQuery(e.target.value);
              setPage(0);
            }}
            rightElement={
              searchQuery ? (
                <Button
                  size="small"
                  variant="minimal"
                  icon="cross"
                  aria-label="Clear API search"
                  onClick={() => setSearchQuery('')}
                />
              ) : undefined
            }
          />

          <Button
            size="small"
            intent="primary"
            icon="plus"
            onClick={() => navigate('/catalog-import')}
          >
            Register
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
                onClick={() => loadApis()}
              >
                Retry
              </Button>
            </div>
          </div>
        </Callout>
      )}

      <div className="idp-table-wrap">
        <HTMLTable compact interactive striped>
          <thead>
            <tr>
              <th>Name</th>
              <th>Description</th>
              <th>Domain</th>
              <th>System</th>
              <th>Component</th>
              <th>Type</th>
              <th style={{ textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {pagedApis.map(api => {
              const ref = stringifyEntityRef(api);
              const apiPath = buildApiPath(api);
              const dom = resolveDomain(api);
              const sys = resolveSystem(api);
              const comp = resolveSourceComponent(api);
              const apiType = String(api.spec?.type ?? 'openapi');
              const starred = isStarredEntity(api);
              const isSelected =
                previewApi && stringifyEntityRef(previewApi) === ref;

              return (
                <tr
                  key={ref}
                  className={isSelected ? 'idp-table-row--selected' : undefined}
                  onClick={() => setPreviewApi(api)}
                >
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <Icon
                        icon="code"
                        size={13}
                        style={{ color: 'var(--idp-fg-muted)' }}
                      />
                      <RouterLink
                        to={apiPath}
                        className="idp-link"
                        onClick={e => e.stopPropagation()}
                      >
                        {api.metadata.title || api.metadata.name}
                      </RouterLink>
                    </span>
                  </td>
                  <td
                    style={{
                      maxWidth: 300,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      color: 'var(--idp-fg-secondary)',
                    }}
                  >
                    {api.metadata.description || '—'}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{dom}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {sys ? (
                      <RouterLink
                        to={`/catalog/default/system/${encodeURIComponent(sys)}`}
                        className="idp-link"
                        onClick={e => e.stopPropagation()}
                      >
                        {sys}
                      </RouterLink>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {comp ? (
                      <RouterLink
                        to={`/catalog/default/component/${encodeURIComponent(
                          comp,
                        )}`}
                        className="idp-link"
                        onClick={e => e.stopPropagation()}
                      >
                        {comp}
                      </RouterLink>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <Tag minimal className="idp-mono">
                      {apiType}
                    </Tag>
                  </td>
                  <td
                    style={{ textAlign: 'right', whiteSpace: 'nowrap' }}
                    onClick={e => e.stopPropagation()}
                  >
                    <Tooltip
                      content={starred ? 'Remove from starred' : 'Star API'}
                    >
                      <Button
                        size="small"
                        variant="minimal"
                        icon={starred ? 'star' : 'star-empty'}
                        intent={starred ? 'warning' : 'none'}
                        aria-label={`Star ${api.metadata.name}`}
                        onClick={() => toggleStarredEntity(api)}
                      />
                    </Tooltip>
                    <Tooltip content="Quick-preview API spec in drawer">
                      <Button
                        size="small"
                        variant="minimal"
                        icon="panel-stats"
                        aria-label={`Inspect ${api.metadata.name}`}
                        onClick={() => setPreviewApi(api)}
                      />
                    </Tooltip>
                    <Tooltip content="Open API workspace">
                      <Button
                        size="small"
                        variant="minimal"
                        icon="arrow-top-right"
                        aria-label={`Open ${api.metadata.name}`}
                        onClick={() => navigate(apiPath)}
                      />
                    </Tooltip>
                  </td>
                </tr>
              );
            })}
            {!loading && pagedApis.length === 0 && (
              <tr>
                <td colSpan={7} style={{ padding: 24 }}>
                  <NonIdealState
                    icon="code"
                    title="No matching APIs"
                    description="Adjust or clear your API filter criteria."
                  />
                </td>
              </tr>
            )}
          </tbody>
        </HTMLTable>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginTop: 8,
          fontSize: 12,
          color: 'var(--idp-fg-secondary)',
        }}
      >
        <span>
          Showing {filteredApis.length === 0 ? 0 : page * rowsPerPage + 1}–
          {Math.min((page + 1) * rowsPerPage, filteredApis.length)} of{' '}
          {filteredApis.length}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <HTMLSelect
            aria-label="API rows per page"
            value={rowsPerPage}
            onChange={e => {
              setRowsPerPage(Number(e.target.value));
              setPage(0);
            }}
          >
            <option value={25}>25 / page</option>
            <option value={50}>50 / page</option>
            <option value={100}>100 / page</option>
          </HTMLSelect>
          <ButtonGroup size="small">
            <Button
              size="small"
              icon="chevron-left"
              disabled={page === 0}
              onClick={() => setPage(p => Math.max(0, p - 1))}
            />
            <Button size="small" variant="outlined" disabled>
              {page + 1} / {totalPages}
            </Button>
            <Button
              size="small"
              icon="chevron-right"
              disabled={page + 1 >= totalPages}
              onClick={() => setPage(p => p + 1)}
            />
          </ButtonGroup>
        </div>
      </div>

      <Drawer
        isOpen={Boolean(previewApi)}
        onClose={() => setPreviewApi(null)}
        size="500px"
        title={
          previewApi
            ? previewApi.metadata.title || previewApi.metadata.name
            : 'API Spec Preview'
        }
        icon="code"
      >
        {previewApi && (
          <div className="idp-drawer-body">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 12,
              }}
            >
              <div style={{ display: 'flex', gap: 4 }}>
                <Tag minimal intent="primary" className="idp-mono">
                  {String(previewApi.spec?.type ?? 'openapi')}
                </Tag>
                {Boolean(previewApi.spec?.lifecycle) && (
                  <Tag minimal>{String(previewApi.spec?.lifecycle)}</Tag>
                )}
              </div>
              <Button
                size="small"
                intent="primary"
                endIcon="arrow-right"
                onClick={() => {
                  const target = buildApiPath(previewApi);
                  setPreviewApi(null);
                  navigate(target);
                }}
              >
                Open Full API Spec
              </Button>
            </div>

            {previewApi.metadata.description && (
              <p
                style={{
                  margin: '0 0 12px',
                  color: 'var(--idp-fg-secondary)',
                }}
              >
                {previewApi.metadata.description}
              </p>
            )}

            <Section compact title="API Lineage & Ownership">
              <SectionCard padded>
                <div className="idp-kv-grid">
                  <div className="idp-kv-key">Domain</div>
                  <div className="idp-kv-val">{resolveDomain(previewApi)}</div>
                  <div className="idp-kv-key">System</div>
                  <div className="idp-kv-val">
                    {resolveSystem(previewApi) || '—'}
                  </div>
                  <div className="idp-kv-key">Source Component</div>
                  <div className="idp-kv-val idp-mono">
                    {resolveSourceComponent(previewApi) || '—'}
                  </div>
                  <div className="idp-kv-key">Owner Squad</div>
                  <div className="idp-kv-val">
                    {stripRefPrefix(String(previewApi.spec?.owner ?? '')) ||
                      '—'}
                  </div>
                </div>
              </SectionCard>
            </Section>

            {typeof previewApi.spec?.definition === 'string' && (
              <>
                <Divider style={{ margin: '12px 0' }} />
                <Section compact title="Definition Snippet">
                  <SectionCard padded>
                    <Pre
                      style={{
                        margin: 0,
                        maxHeight: 320,
                        overflow: 'auto',
                        fontSize: 11.5,
                      }}
                    >
                      {previewApi.spec.definition.slice(0, 2400)}
                    </Pre>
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
