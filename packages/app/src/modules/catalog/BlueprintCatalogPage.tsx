import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Button,
  ButtonGroup,
  Callout,
  Card,
  Divider,
  Drawer,
  HTMLSelect,
  HTMLTable,
  Icon,
  InputGroup,
  Intent,
  NonIdealState,
  Pre,
  ProgressBar,
  Section,
  SectionCard,
  Tag,
  Tooltip,
} from '@blueprintjs/core';
import { Entity, stringifyEntityRef } from '@backstage/catalog-model';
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
    .replace(/^(group|user|system|domain|component|api|resource):default\//i, '')
    .replace(/^(group|user|system|domain|component|api|resource):/i, '');
}

function getEntityProvenance(entity: Entity): string {
  const ann = entity.metadata.annotations ?? {};
  const explicit = ann['idp.internal/provenance'];
  if (explicit) return explicit;
  const status = ann['idp.internal/reconciliation-status'];
  if (status === 'unmatched') return 'observed';
  return 'governed';
}

function getProvenanceIntent(provenance: string): Intent {
  if (provenance === 'governed') return Intent.SUCCESS;
  if (provenance === 'claimed' || provenance === 'rule-matched') {
    return Intent.PRIMARY;
  }
  return Intent.WARNING;
}

function buildEntityPath(entity: Entity): string {
  const ns = entity.metadata.namespace ?? 'default';
  const kind = entity.kind.toLowerCase();
  return `/catalog/${encodeURIComponent(ns)}/${encodeURIComponent(
    kind,
  )}/${encodeURIComponent(entity.metadata.name)}`;
}

interface SystemSummaryCard {
  slug: string;
  title: string;
  description: string;
  domain: string;
  owner: string;
  componentCount: number;
  apiCount: number;
  resourceCount: number;
}

export const BlueprintCatalogPage = () => {
  const catalogApi = useApi(catalogApiRef);
  const { isStarredEntity, toggleStarredEntity } = useStarredEntities();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorLog, setErrorLog] = useState<string | null>(null);
  const [entities, setEntities] = useState<Entity[]>([]);

  const [viewMode, setViewMode] = useState<'list' | 'systems'>(
    searchParams.get('view') === 'systems' ? 'systems' : 'list',
  );
  const [kindFilter, setKindFilter] = useState<string>(
    searchParams.get('kind') ?? 'Component',
  );
  const [domainFilter, setDomainFilter] = useState<string>('all');
  const [systemFilter, setSystemFilter] = useState<string>(
    searchParams.get('system') ?? 'all',
  );
  const [ownerFilter, setOwnerFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [provenanceFilter, setProvenanceFilter] = useState<string>('all');
  const [starredOnly, setStarredOnly] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(25);
  const [previewEntity, setPreviewEntity] = useState<Entity | null>(null);

  const loadCatalog = useCallback(async () => {
    const startedAt = Date.now();
    setLoading(true);
    setError(null);
    setErrorLog(null);
    try {
      const res = await withLoadingDeadline(catalogApi.getEntities(), {
        label: 'Catalog · Load Entities',
        deadlineMs: LOADING_DEADLINE_MS,
      });
      setEntities(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Catalog · Load Entities',
          elapsedMs: Date.now() - startedAt,
          deadlineMs: LOADING_DEADLINE_MS,
        }),
      );
    } finally {
      setLoading(false);
    }
  }, [catalogApi]);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  const systemDomainMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const entity of entities) {
      if (entity.kind.toLowerCase() === 'system') {
        const dom = stripRefPrefix(
          String(
            entity.spec?.domain ??
              entity.metadata.annotations?.['idp.internal/domain'] ??
              '',
          ),
        );
        if (dom) {
          map.set(entity.metadata.name.toLowerCase(), dom);
        }
      }
    }
    return map;
  }, [entities]);

  const resolveEntityDomain = useCallback(
    (entity: Entity): string => {
      const direct = stripRefPrefix(
        String(
          entity.spec?.domain ??
            entity.metadata.annotations?.['idp.internal/domain'] ??
            '',
        ),
      );
      if (direct) return direct;
      const sys = stripRefPrefix(
        String(
          entity.spec?.system ??
            entity.metadata.annotations?.['idp.internal/legacy-system'] ??
            '',
        ),
      );
      if (sys) {
        const mapped = systemDomainMap.get(sys.toLowerCase());
        if (mapped) return mapped;
      }
      return entity.metadata.namespace ?? 'default';
    },
    [systemDomainMap],
  );

  const systemSummaries = useMemo<SystemSummaryCard[]>(() => {
    const map = new Map<string, SystemSummaryCard>();
    for (const entity of entities) {
      if (entity.kind.toLowerCase() === 'system') {
        const slug = entity.metadata.name;
        map.set(slug.toLowerCase(), {
          slug,
          title: entity.metadata.title || slug,
          description: entity.metadata.description ?? '',
          domain:
            stripRefPrefix(String(entity.spec?.domain ?? '')) || 'default',
          owner:
            stripRefPrefix(String(entity.spec?.owner ?? '')) || 'unassigned',
          componentCount: 0,
          apiCount: 0,
          resourceCount: 0,
        });
      }
    }
    for (const entity of entities) {
      const kind = entity.kind.toLowerCase();
      if (kind !== 'component' && kind !== 'api' && kind !== 'resource') {
        continue;
      }
      const sysSlug = stripRefPrefix(
        String(
          entity.spec?.system ??
            entity.metadata.annotations?.['idp.internal/legacy-system'] ??
            '',
        ),
      );
      if (!sysSlug) continue;
      const key = sysSlug.toLowerCase();
      let entry = map.get(key);
      if (!entry) {
        entry = {
          slug: sysSlug,
          title: sysSlug,
          description: '',
          domain: resolveEntityDomain(entity),
          owner:
            stripRefPrefix(String(entity.spec?.owner ?? '')) || 'unassigned',
          componentCount: 0,
          apiCount: 0,
          resourceCount: 0,
        };
        map.set(key, entry);
      }
      if (kind === 'component') entry.componentCount += 1;
      else if (kind === 'api') entry.apiCount += 1;
      else if (kind === 'resource') entry.resourceCount += 1;
    }

    const q = searchQuery.trim().toLowerCase();
    return Array.from(map.values())
      .filter(sys => {
        if (domainFilter !== 'all' && sys.domain !== domainFilter) return false;
        if (ownerFilter !== 'all' && sys.owner !== ownerFilter) return false;
        if (!q) return true;
        return `${sys.slug} ${sys.title} ${sys.description} ${sys.domain} ${sys.owner}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [entities, resolveEntityDomain, domainFilter, ownerFilter, searchQuery]);

  const kindMatchedEntities = useMemo(
    () =>
      entities.filter(e =>
        kindFilter === 'all'
          ? true
          : e.kind.toLowerCase() === kindFilter.toLowerCase(),
      ),
    [entities, kindFilter],
  );

  const availableDomains = useMemo(() => {
    const s = new Set<string>();
    for (const e of kindMatchedEntities) {
      const d = resolveEntityDomain(e);
      if (d) s.add(d);
    }
    return Array.from(s).sort();
  }, [kindMatchedEntities, resolveEntityDomain]);

  const availableSystems = useMemo(() => {
    const s = new Set<string>();
    for (const e of kindMatchedEntities) {
      const sys = stripRefPrefix(
        String(
          e.spec?.system ??
            e.metadata.annotations?.['idp.internal/legacy-system'] ??
            '',
        ),
      );
      if (sys) s.add(sys);
    }
    return Array.from(s).sort();
  }, [kindMatchedEntities]);

  const availableOwners = useMemo(() => {
    const s = new Set<string>();
    for (const e of kindMatchedEntities) {
      const owner = stripRefPrefix(String(e.spec?.owner ?? ''));
      if (owner) s.add(owner);
    }
    return Array.from(s).sort();
  }, [kindMatchedEntities]);

  const availableTypes = useMemo(() => {
    const s = new Set<string>();
    for (const e of kindMatchedEntities) {
      const t = String(
        e.spec?.type ??
          e.metadata.annotations?.['idp.internal/architecture-layer'] ??
          '',
      );
      if (t) s.add(t);
    }
    return Array.from(s).sort();
  }, [kindMatchedEntities]);

  const filteredEntities = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return kindMatchedEntities.filter(entity => {
      if (starredOnly && !isStarredEntity(entity)) return false;
      if (domainFilter !== 'all' && resolveEntityDomain(entity) !== domainFilter) {
        return false;
      }
      if (systemFilter !== 'all') {
        const sys = stripRefPrefix(
          String(
            entity.spec?.system ??
              entity.metadata.annotations?.['idp.internal/legacy-system'] ??
              '',
          ),
        );
        if (sys.toLowerCase() !== systemFilter.toLowerCase()) return false;
      }
      if (ownerFilter !== 'all') {
        const owner = stripRefPrefix(String(entity.spec?.owner ?? ''));
        if (owner !== ownerFilter) return false;
      }
      if (typeFilter !== 'all') {
        const t = String(
          entity.spec?.type ??
            entity.metadata.annotations?.['idp.internal/architecture-layer'] ??
            '',
        );
        if (t !== typeFilter) return false;
      }
      if (
        provenanceFilter !== 'all' &&
        getEntityProvenance(entity) !== provenanceFilter
      ) {
        return false;
      }
      if (q) {
        const haystack = [
          entity.metadata.name,
          entity.metadata.title ?? '',
          entity.metadata.description ?? '',
          String(entity.spec?.owner ?? ''),
          String(entity.spec?.system ?? ''),
          String(entity.spec?.type ?? ''),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [
    kindMatchedEntities,
    starredOnly,
    isStarredEntity,
    domainFilter,
    resolveEntityDomain,
    systemFilter,
    ownerFilter,
    typeFilter,
    provenanceFilter,
    searchQuery,
  ]);

  const pagedEntities = useMemo(
    () =>
      filteredEntities.slice(
        page * rowsPerPage,
        page * rowsPerPage + rowsPerPage,
      ),
    [filteredEntities, page, rowsPerPage],
  );

  const totalPages = Math.max(1, Math.ceil(filteredEntities.length / rowsPerPage));

  let headerCountLabel = `All Entities (${filteredEntities.length})`;
  if (viewMode === 'systems') {
    headerCountLabel = `Systems (${systemSummaries.length})`;
  } else if (kindFilter !== 'all') {
    headerCountLabel = `All ${kindFilter}s (${filteredEntities.length})`;
  }

  const switchMode = (next: 'list' | 'systems') => {
    setPreviewEntity(null);
    setViewMode(next);
    const params = new URLSearchParams(searchParams);
    if (next === 'systems') params.set('view', 'systems');
    else params.delete('view');
    setSearchParams(params, { replace: true });
  };

  const drillIntoSystem = (sysSlug: string) => {
    setKindFilter('Component');
    setSystemFilter(sysSlug);
    setViewMode('list');
    setPage(0);
    const params = new URLSearchParams(searchParams);
    params.delete('view');
    params.set('system', sysSlug);
    setSearchParams(params, { replace: true });
  };

  const clearFilters = () => {
    setDomainFilter('all');
    setSystemFilter('all');
    setOwnerFilter('all');
    setTypeFilter('all');
    setProvenanceFilter('all');
    setStarredOnly(false);
    setSearchQuery('');
    setPage(0);
  };

  const hasActiveFilters =
    domainFilter !== 'all' ||
    systemFilter !== 'all' ||
    ownerFilter !== 'all' ||
    typeFilter !== 'all' ||
    provenanceFilter !== 'all' ||
    starredOnly ||
    Boolean(searchQuery.trim());

  return (
    <div className="idp-page">
      <div className="idp-toolbar">
        <div className="idp-toolbar-left">
          <h1 className="idp-page-title">{headerCountLabel}</h1>
          <ButtonGroup size="small">
            <Button
              size="small"
              icon="th-list"
              active={viewMode === 'list'}
              intent={viewMode === 'list' ? 'primary' : 'none'}
              onClick={() => switchMode('list')}
            >
              Entities
            </Button>
            <Button
              size="small"
              icon="diagram-tree"
              active={viewMode === 'systems'}
              intent={viewMode === 'systems' ? 'primary' : 'none'}
              onClick={() => switchMode('systems')}
            >
              Systems ({systemSummaries.length})
            </Button>
          </ButtonGroup>
          {systemFilter !== 'all' && viewMode === 'list' && (
            <Tag
              intent="primary"
              minimal
              onRemove={() => {
                setSystemFilter('all');
                const params = new URLSearchParams(searchParams);
                params.delete('system');
                setSearchParams(params, { replace: true });
              }}
            >
              System: {systemFilter}
            </Tag>
          )}
        </div>

        <div className="idp-toolbar-right">
          {viewMode === 'list' && (
            <HTMLSelect
              aria-label="Filter by entity kind"
              value={kindFilter}
              onChange={e => {
                setKindFilter(e.target.value);
                setPage(0);
              }}
            >
              <option value="Component">Kind: Component</option>
              <option value="System">Kind: System</option>
              <option value="Domain">Kind: Domain</option>
              <option value="Resource">Kind: Resource</option>
              <option value="Group">Kind: Group</option>
              <option value="User">Kind: User</option>
              <option value="all">Kind: All</option>
            </HTMLSelect>
          )}

          <HTMLSelect
            aria-label="Filter by domain"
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

          {viewMode === 'list' && (
            <>
              <HTMLSelect
                aria-label="Filter by system"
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
                aria-label="Filter by owner"
                value={ownerFilter}
                onChange={e => {
                  setOwnerFilter(e.target.value);
                  setPage(0);
                }}
              >
                <option value="all">Owner: All</option>
                {availableOwners.map(o => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </HTMLSelect>

              <HTMLSelect
                aria-label="Filter by type"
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

              <HTMLSelect
                aria-label="Filter by provenance"
                value={provenanceFilter}
                onChange={e => {
                  setProvenanceFilter(e.target.value);
                  setPage(0);
                }}
              >
                <option value="all">Provenance: All</option>
                <option value="governed">governed</option>
                <option value="claimed">claimed</option>
                <option value="rule-matched">rule-matched</option>
                <option value="observed">observed</option>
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
            </>
          )}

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
                  aria-label="Clear search"
                  onClick={() => setSearchQuery('')}
                />
              ) : undefined
            }
          />

          {hasActiveFilters && (
            <Button
              size="small"
              variant="minimal"
              icon="filter-remove"
              onClick={clearFilters}
            >
              Reset
            </Button>
          )}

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
                onClick={() => loadCatalog()}
              >
                Retry
              </Button>
            </div>
          </div>
        </Callout>
      )}

      {viewMode === 'systems' ? (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
            gap: 10,
          }}
        >
          {systemSummaries.map(sys => (
            <Card
              key={sys.slug}
              interactive
              className="idp-kpi-card"
              onClick={() => drillIntoSystem(sys.slug)}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                }}
              >
                <strong style={{ fontSize: 13.5, color: 'var(--idp-accent-fg)' }}>
                  {sys.title}
                </strong>
                <Tag minimal>{sys.domain}</Tag>
              </div>
              {sys.description && (
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--idp-fg-secondary)',
                    marginTop: 4,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {sys.description}
                </div>
              )}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginTop: 10,
                  fontSize: 11.5,
                  color: 'var(--idp-fg-muted)',
                }}
              >
                <span>Owner: {sys.owner}</span>
                <div style={{ display: 'flex', gap: 4 }}>
                  <Tag minimal intent="primary">
                    {sys.componentCount} components
                  </Tag>
                  {sys.apiCount > 0 && <Tag minimal>{sys.apiCount} APIs</Tag>}
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <>
          <div className="idp-table-wrap">
            <HTMLTable compact interactive striped>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Description</th>
                  <th>Domain</th>
                  <th>System</th>
                  <th>Owner</th>
                  <th>Type / Layer</th>
                  <th>Provenance</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pagedEntities.map(entity => {
                  const ref = stringifyEntityRef(entity);
                  const entityPath = buildEntityPath(entity);
                  const sys = stripRefPrefix(
                    String(
                      entity.spec?.system ??
                        entity.metadata.annotations?.[
                          'idp.internal/legacy-system'
                        ] ??
                        '',
                    ),
                  );
                  const owner = stripRefPrefix(
                    String(entity.spec?.owner ?? ''),
                  );
                  const layer =
                    entity.metadata.annotations?.[
                      'idp.internal/architecture-layer'
                    ] || String(entity.spec?.type ?? entity.kind.toLowerCase());
                  const prov = getEntityProvenance(entity);
                  const starred = isStarredEntity(entity);
                  const isPreviewed =
                    previewEntity && stringifyEntityRef(previewEntity) === ref;

                  return (
                    <tr
                      key={ref}
                      className={isPreviewed ? 'idp-table-row--selected' : undefined}
                      onClick={() => setPreviewEntity(entity)}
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
                            icon="cube"
                            size={13}
                            style={{ color: 'var(--idp-fg-muted)' }}
                          />
                          <RouterLink
                            to={entityPath}
                            className="idp-link"
                            onClick={e => e.stopPropagation()}
                          >
                            {entity.metadata.title || entity.metadata.name}
                          </RouterLink>
                        </span>
                      </td>
                      <td
                        style={{
                          maxWidth: 280,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          color: 'var(--idp-fg-secondary)',
                        }}
                      >
                        {entity.metadata.description || '—'}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {resolveEntityDomain(entity)}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {sys ? (
                          <RouterLink
                            to={`/catalog/default/system/${encodeURIComponent(
                              sys,
                            )}`}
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
                        {owner ? (
                          <RouterLink
                            to={`/catalog/default/group/${encodeURIComponent(
                              owner,
                            )}`}
                            className="idp-link"
                            onClick={e => e.stopPropagation()}
                          >
                            {owner}
                          </RouterLink>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <Tag minimal className="idp-mono">
                          {layer}
                        </Tag>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <Tag minimal intent={getProvenanceIntent(prov)}>
                          {prov}
                        </Tag>
                      </td>
                      <td
                        style={{ textAlign: 'right', whiteSpace: 'nowrap' }}
                        onClick={e => e.stopPropagation()}
                      >
                        <Tooltip
                          content={
                            starred ? 'Remove from starred' : 'Star entity'
                          }
                        >
                          <Button
                            size="small"
                            variant="minimal"
                            icon={starred ? 'star' : 'star-empty'}
                            intent={starred ? 'warning' : 'none'}
                            aria-label={`Star ${entity.metadata.name}`}
                            onClick={() => toggleStarredEntity(entity)}
                          />
                        </Tooltip>
                        <Tooltip content="Quick inspect in drawer">
                          <Button
                            size="small"
                            variant="minimal"
                            icon="panel-stats"
                            aria-label={`Inspect ${entity.metadata.name}`}
                            onClick={() => setPreviewEntity(entity)}
                          />
                        </Tooltip>
                        <Tooltip content="Open entity workspace">
                          <Button
                            size="small"
                            variant="minimal"
                            icon="arrow-top-right"
                            aria-label={`Open ${entity.metadata.name}`}
                            onClick={() => navigate(entityPath)}
                          />
                        </Tooltip>
                      </td>
                    </tr>
                  );
                })}
                {!loading && pagedEntities.length === 0 && (
                  <tr>
                    <td colSpan={8} style={{ padding: 24 }}>
                      <NonIdealState
                        icon="search"
                        title="No matching catalog entities"
                        description="Adjust or clear your active toolbar filters."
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
              Showing{' '}
              {filteredEntities.length === 0 ? 0 : page * rowsPerPage + 1}–
              {Math.min((page + 1) * rowsPerPage, filteredEntities.length)} of{' '}
              {filteredEntities.length} (click any row for quick-preview drawer)
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <HTMLSelect
                aria-label="Rows per page"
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
        </>
      )}

      <Drawer
        isOpen={Boolean(previewEntity)}
        onClose={() => setPreviewEntity(null)}
        size="460px"
        title={
          previewEntity
            ? previewEntity.metadata.title || previewEntity.metadata.name
            : 'Entity Inspector'
        }
        icon="cube"
      >
        {previewEntity && (
          <div className="idp-drawer-body">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 6,
                marginBottom: 12,
              }}
            >
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                <Tag minimal intent="primary">
                  {previewEntity.kind}
                </Tag>
                <Tag
                  minimal
                  intent={getProvenanceIntent(
                    getEntityProvenance(previewEntity),
                  )}
                >
                  {getEntityProvenance(previewEntity)}
                </Tag>
                {Boolean(previewEntity.spec?.lifecycle) && (
                  <Tag minimal>{String(previewEntity.spec?.lifecycle)}</Tag>
                )}
              </div>
              <Button
                size="small"
                intent="primary"
                endIcon="arrow-right"
                onClick={() => {
                  const target = buildEntityPath(previewEntity);
                  setPreviewEntity(null);
                  navigate(target);
                }}
              >
                Open Full Entity
              </Button>
            </div>

            {previewEntity.metadata.description && (
              <p
                style={{
                  margin: '0 0 12px',
                  color: 'var(--idp-fg-secondary)',
                  lineHeight: 1.45,
                }}
              >
                {previewEntity.metadata.description}
              </p>
            )}

            <Section compact title="Ownership & Topology">
              <SectionCard padded>
                <div className="idp-kv-grid">
                  <div className="idp-kv-key">Entity Ref</div>
                  <div className="idp-kv-val idp-mono">
                    {stringifyEntityRef(previewEntity)}
                  </div>
                  <div className="idp-kv-key">Domain</div>
                  <div className="idp-kv-val">
                    {resolveEntityDomain(previewEntity)}
                  </div>
                  <div className="idp-kv-key">System</div>
                  <div className="idp-kv-val">
                    {stripRefPrefix(String(previewEntity.spec?.system ?? '')) ||
                      '—'}
                  </div>
                  <div className="idp-kv-key">Owner Squad</div>
                  <div className="idp-kv-val">
                    {stripRefPrefix(String(previewEntity.spec?.owner ?? '')) ||
                      'unassigned'}
                  </div>
                  <div className="idp-kv-key">Type / Layer</div>
                  <div className="idp-kv-val idp-mono">
                    {previewEntity.metadata.annotations?.[
                      'idp.internal/architecture-layer'
                    ] || String(previewEntity.spec?.type ?? '—')}
                  </div>
                </div>
              </SectionCard>
            </Section>

            {previewEntity.metadata.annotations &&
              Object.keys(previewEntity.metadata.annotations).length > 0 && (
                <>
                  <Divider style={{ margin: '12px 0' }} />
                  <Section compact title="Governance & Platform Annotations">
                    <SectionCard padded>
                      <div className="idp-kv-grid">
                        {Object.entries(previewEntity.metadata.annotations)
                          .slice(0, 10)
                          .map(([k, v]) => (
                            <div
                              key={k}
                              style={{ display: 'contents' }}
                            >
                              <div className="idp-kv-key idp-mono">{k}</div>
                              <div className="idp-kv-val idp-mono">{v}</div>
                            </div>
                          ))}
                      </div>
                    </SectionCard>
                  </Section>
                </>
              )}

            {previewEntity.relations && previewEntity.relations.length > 0 && (
              <>
                <Divider style={{ margin: '12px 0' }} />
                <Section
                  compact
                  title={`Relations (${previewEntity.relations.length})`}
                >
                  <SectionCard padded>
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: 4,
                      }}
                    >
                      {previewEntity.relations.slice(0, 16).map((rel, i) => (
                        <Tag key={`${rel.type}-${rel.targetRef}-${i}`} minimal>
                          {rel.type}: {stripRefPrefix(rel.targetRef)}
                        </Tag>
                      ))}
                    </div>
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
