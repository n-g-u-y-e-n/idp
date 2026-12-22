import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  IconButton,
  InputAdornment,
  makeStyles,
  MenuItem,
  Select,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@material-ui/core';
import AccountTreeIcon from '@material-ui/icons/AccountTree';
import AppsIcon from '@material-ui/icons/Apps';
import ClearIcon from '@material-ui/icons/Clear';
import DeveloperBoardIcon from '@material-ui/icons/DeveloperBoard';
import DomainIcon from '@material-ui/icons/Domain';
import GroupIcon from '@material-ui/icons/Group';
import ListIcon from '@material-ui/icons/List';
import OpenInNewIcon from '@material-ui/icons/OpenInNew';
import SearchIcon from '@material-ui/icons/Search';
import StarIcon from '@material-ui/icons/Star';
import StarBorderIcon from '@material-ui/icons/StarBorder';
import StorageIcon from '@material-ui/icons/Storage';
import { Entity, stringifyEntityRef } from '@backstage/catalog-model';
import { Content, Header, Page, Progress } from '@backstage/core-components';
import { useApi } from '@backstage/frontend-plugin-api';
import {
  catalogApiRef,
  useStarredEntities,
} from '@backstage/plugin-catalog-react';

const useStyles = makeStyles(theme => ({
  toolbar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 16,
  },
  titleBlock: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
  },
  countTitle: {
    fontWeight: 700,
    fontSize: '1.05rem',
    color: theme.palette.text.primary,
    whiteSpace: 'nowrap',
  },
  viewToggleGroup: {
    display: 'inline-flex',
    backgroundColor: theme.palette.background.paper,
    border: `1px solid ${theme.palette.divider}`,
    borderRadius: 999,
    padding: 2,
  },
  viewToggleBtn: {
    borderRadius: 999,
    padding: '4px 12px',
    fontSize: '0.78rem',
    fontWeight: 600,
    minWidth: 0,
    textTransform: 'none',
  },
  viewToggleActive: {
    backgroundColor: '#EEF2FF',
    color: '#4F46E5',
  },
  filtersRow: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  pillSelect: {
    backgroundColor: theme.palette.background.paper,
    border: `1px solid ${theme.palette.divider}`,
    borderRadius: 999,
    padding: '3px 12px',
    fontSize: '0.8rem',
    fontWeight: 500,
    minHeight: 32,
    '&:before, &:after': {
      display: 'none',
    },
    '& .MuiSelect-select': {
      paddingTop: 2,
      paddingBottom: 2,
      paddingRight: 22,
    },
  },
  pillActive: {
    backgroundColor: '#EEF2FF',
    borderColor: '#4F46E5',
    color: '#4F46E5',
    fontWeight: 600,
  },
  starredPill: {
    borderRadius: 999,
    height: 32,
    padding: '0 12px',
    fontSize: '0.8rem',
    fontWeight: 500,
    border: `1px solid ${theme.palette.divider}`,
    backgroundColor: theme.palette.background.paper,
  },
  searchField: {
    width: 210,
    '& .MuiOutlinedInput-root': {
      borderRadius: 999,
      backgroundColor: theme.palette.background.paper,
      height: 32,
      fontSize: '0.82rem',
    },
  },
  registerBtn: {
    borderRadius: 8,
    height: 32,
    padding: '0 16px',
    fontWeight: 600,
  },
  entityLink: {
    color: theme.palette.primary.main,
    fontWeight: 600,
    textDecoration: 'none',
    '&:hover': {
      textDecoration: 'underline',
    },
  },
  subtleLink: {
    color: theme.palette.text.primary,
    textDecoration: 'none',
    fontWeight: 500,
    '&:hover': {
      color: theme.palette.primary.main,
      textDecoration: 'underline',
    },
  },
  descriptionCell: {
    maxWidth: 320,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    color: theme.palette.text.secondary,
  },
  typeBadge: {
    display: 'inline-block',
    padding: '2px 8px',
    borderRadius: 6,
    border: `1px solid ${theme.palette.divider}`,
    backgroundColor:
      theme.palette.type === 'dark' ? '#1F2937' : '#F9FAFB',
    fontFamily: 'monospace',
    fontSize: '0.73rem',
    fontWeight: 600,
  },
  systemGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(275px, 1fr))',
    gap: 14,
    marginTop: 8,
  },
  systemCard: {
    cursor: 'pointer',
    border: `1px solid ${theme.palette.divider}`,
    borderRadius: 10,
    transition: 'border-color 140ms ease, transform 140ms ease',
    '&:hover': {
      borderColor: '#4F46E5',
      transform: 'translateY(-1px)',
    },
  },
}));

function stripRefPrefix(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/^(group|user|system|domain|component):default\//i, '')
    .replace(/^(group|user|system|domain|component):/i, '');
}

function getEntityProvenance(entity: Entity): string {
  const ann = entity.metadata.annotations ?? {};
  const explicit = ann['idp.internal/provenance'];
  if (explicit) return explicit;
  const status = ann['idp.internal/reconciliation-status'];
  if (status === 'unmatched') return 'observed';
  return 'governed';
}

function getProvenanceColors(provenance: string): {
  bg: string;
  fg: string;
  border: string;
} {
  switch (provenance) {
    case 'governed':
      return { bg: '#ECFDF5', fg: '#047857', border: '#A7F3D0' };
    case 'claimed':
      return { bg: '#EEF2FF', fg: '#4338CA', border: '#C7D2FE' };
    case 'rule-matched':
      return { bg: '#EFF6FF', fg: '#1D4ED8', border: '#BFDBFE' };
    case 'observed':
    default:
      return { bg: '#FEF3C7', fg: '#B45309', border: '#FDE68A' };
  }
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

export const OpenChoreoCatalogPage = () => {
  const classes = useStyles();
  const catalogApi = useApi(catalogApiRef);
  const { isStarredEntity, toggleStarredEntity, starredEntities } =
    useStarredEntities();
  const [searchParams, setSearchParams] = useSearchParams();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [entities, setEntities] = useState<Entity[]>([]);

  const [viewMode, setViewMode] = useState<'list' | 'systems'>(
    searchParams.get('view') === 'systems' ? 'systems' : 'list',
  );
  const [kindFilter, setKindFilter] = useState<string>(
    searchParams.get('kind') ?? 'Component',
  );
  const [domainFilter, setDomainFilter] = useState<string>(
    searchParams.get('domain') ?? 'all',
  );
  const [systemFilter, setSystemFilter] = useState<string>(
    searchParams.get('system') ?? 'all',
  );
  const [ownerFilter, setOwnerFilter] = useState<string>(
    searchParams.get('owner') ?? 'all',
  );
  const [typeFilter, setTypeFilter] = useState<string>(
    searchParams.get('type') ?? 'all',
  );
  const [provenanceFilter, setProvenanceFilter] = useState<string>(
    searchParams.get('provenance') ?? 'all',
  );
  const [starredOnly, setStarredOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState<string>(
    searchParams.get('q') ?? '',
  );
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(25);

  const loadEntities = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await catalogApi.getEntities({
        filter: [
          {
            kind: ['Component', 'System', 'Domain', 'Resource', 'API', 'Group'],
          },
        ],
      });
      setEntities(response.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [catalogApi]);

  useEffect(() => {
    loadEntities();
  }, [loadEntities]);

  const systemDomainMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of entities) {
      if (e.kind.toLowerCase() === 'system') {
        const domain = stripRefPrefix(
          String(
            e.spec?.domain ??
              e.metadata.annotations?.['idp.internal/domain'] ??
              '',
          ),
        );
        if (domain) {
          map.set(e.metadata.name.toLowerCase(), domain);
        }
      }
    }
    return map;
  }, [entities]);

  const resolveDomain = useCallback(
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
        return systemDomainMap.get(sys.toLowerCase()) ?? '';
      }
      return '';
    },
    [systemDomainMap],
  );

  const resolveSystem = useCallback((entity: Entity): string => {
    if (entity.kind.toLowerCase() === 'system') {
      return entity.metadata.name;
    }
    return stripRefPrefix(
      String(
        entity.spec?.system ??
          entity.metadata.annotations?.['idp.internal/legacy-system'] ??
          '',
      ),
    );
  }, []);

  const resolveOwner = useCallback((entity: Entity): string => {
    return stripRefPrefix(String(entity.spec?.owner ?? ''));
  }, []);

  const resolveType = useCallback((entity: Entity): string => {
    return String(
      entity.metadata.annotations?.['idp.internal/architecture-layer'] ??
        entity.spec?.type ??
        entity.kind.toLowerCase(),
    );
  }, []);

  const systemCards = useMemo<SystemSummaryCard[]>(() => {
    const bySlug = new Map<string, SystemSummaryCard>();

    for (const entity of entities) {
      if (entity.kind.toLowerCase() === 'system') {
        const slug = entity.metadata.name;
        bySlug.set(slug.toLowerCase(), {
          slug,
          title: entity.metadata.title ?? slug,
          description:
            entity.metadata.description ??
            'Architecture system grouping components and APIs',
          domain: resolveDomain(entity),
          owner: resolveOwner(entity),
          componentCount: 0,
          apiCount: 0,
          resourceCount: 0,
        });
      }
    }

    for (const entity of entities) {
      const kind = entity.kind.toLowerCase();
      if (kind === 'system' || kind === 'domain' || kind === 'group') continue;
      const sys = resolveSystem(entity);
      if (!sys) continue;
      const key = sys.toLowerCase();
      let card = bySlug.get(key);
      if (!card) {
        card = {
          slug: sys,
          title: sys,
          description: 'Discovered brownfield system inventory',
          domain: resolveDomain(entity),
          owner: resolveOwner(entity),
          componentCount: 0,
          apiCount: 0,
          resourceCount: 0,
        };
        bySlug.set(key, card);
      }
      if (kind === 'component') card.componentCount += 1;
      else if (kind === 'api') card.apiCount += 1;
      else if (kind === 'resource') card.resourceCount += 1;
    }

    const q = searchQuery.trim().toLowerCase();
    return Array.from(bySlug.values())
      .filter(card => {
        if (
          domainFilter !== 'all' &&
          card.domain.toLowerCase() !== domainFilter.toLowerCase()
        ) {
          return false;
        }
        if (
          ownerFilter !== 'all' &&
          card.owner.toLowerCase() !== ownerFilter.toLowerCase()
        ) {
          return false;
        }
        if (q) {
          const hay =
            `${card.slug} ${card.title} ${card.description} ${card.domain} ${card.owner}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          b.componentCount - a.componentCount || a.slug.localeCompare(b.slug),
      );
  }, [
    entities,
    resolveDomain,
    resolveOwner,
    resolveSystem,
    domainFilter,
    ownerFilter,
    searchQuery,
  ]);

  const filterOptions = useMemo(() => {
    const domains = new Set<string>();
    const systems = new Set<string>();
    const owners = new Set<string>();
    const types = new Set<string>();

    for (const entity of entities) {
      if (
        kindFilter !== 'all' &&
        entity.kind.toLowerCase() !== kindFilter.toLowerCase()
      ) {
        continue;
      }
      const d = resolveDomain(entity);
      if (d) domains.add(d);
      const s = resolveSystem(entity);
      if (s) systems.add(s);
      const o = resolveOwner(entity);
      if (o) owners.add(o);
      const t = resolveType(entity);
      if (t) types.add(t);
    }

    return {
      domains: Array.from(domains).sort(),
      systems: Array.from(systems).sort(),
      owners: Array.from(owners).sort(),
      types: Array.from(types).sort(),
    };
  }, [
    entities,
    kindFilter,
    resolveDomain,
    resolveSystem,
    resolveOwner,
    resolveType,
  ]);

  const filteredEntities = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entities
      .filter(entity => {
        if (
          kindFilter !== 'all' &&
          entity.kind.toLowerCase() !== kindFilter.toLowerCase()
        ) {
          return false;
        }
        if (starredOnly && !isStarredEntity(entity)) {
          return false;
        }
        const domain = resolveDomain(entity);
        if (
          domainFilter !== 'all' &&
          domain.toLowerCase() !== domainFilter.toLowerCase()
        ) {
          return false;
        }
        const system = resolveSystem(entity);
        if (
          systemFilter !== 'all' &&
          system.toLowerCase() !== systemFilter.toLowerCase()
        ) {
          return false;
        }
        const owner = resolveOwner(entity);
        if (
          ownerFilter !== 'all' &&
          owner.toLowerCase() !== ownerFilter.toLowerCase()
        ) {
          return false;
        }
        const type = resolveType(entity);
        if (
          typeFilter !== 'all' &&
          type.toLowerCase() !== typeFilter.toLowerCase()
        ) {
          return false;
        }
        const provenance = getEntityProvenance(entity);
        if (
          provenanceFilter !== 'all' &&
          provenance.toLowerCase() !== provenanceFilter.toLowerCase()
        ) {
          return false;
        }
        if (q) {
          const hay = [
            entity.metadata.name,
            entity.metadata.title ?? '',
            entity.metadata.description ?? '',
            domain,
            system,
            owner,
            type,
            provenance,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) =>
        (a.metadata.title ?? a.metadata.name).localeCompare(
          b.metadata.title ?? b.metadata.name,
        ),
      );
  }, [
    entities,
    kindFilter,
    starredOnly,
    isStarredEntity,
    domainFilter,
    systemFilter,
    ownerFilter,
    typeFilter,
    provenanceFilter,
    searchQuery,
    resolveDomain,
    resolveSystem,
    resolveOwner,
    resolveType,
  ]);

  const pagedEntities = useMemo(() => {
    const start = page * rowsPerPage;
    return filteredEntities.slice(start, start + rowsPerPage);
  }, [filteredEntities, page, rowsPerPage]);

  const handleDrillIntoSystem = (systemSlug: string) => {
    setSystemFilter(systemSlug);
    setKindFilter('Component');
    setViewMode('list');
    setPage(0);
    const next = new URLSearchParams(searchParams);
    next.set('system', systemSlug);
    next.set('view', 'list');
    setSearchParams(next, { replace: true });
  };

  const resetFilters = () => {
    setDomainFilter('all');
    setSystemFilter('all');
    setOwnerFilter('all');
    setTypeFilter('all');
    setProvenanceFilter('all');
    setStarredOnly(false);
    setSearchQuery('');
    setPage(0);
    setSearchParams({}, { replace: true });
  };

  const hasActiveFilters =
    domainFilter !== 'all' ||
    systemFilter !== 'all' ||
    ownerFilter !== 'all' ||
    typeFilter !== 'all' ||
    provenanceFilter !== 'all' ||
    starredOnly ||
    Boolean(searchQuery.trim());

  let headerCountLabel = `All ${kindFilter}s (${filteredEntities.length})`;
  if (viewMode === 'systems') {
    headerCountLabel = `All Systems (${systemCards.length})`;
  } else if (kindFilter === 'all') {
    headerCountLabel = `All Entities (${filteredEntities.length})`;
  }

  return (
    <Page themeId="home">
      <Header title="Catalog" />
      <Content>
        {loading && <Progress />}
        {error && (
          <Box mb={2}>
            <Typography color="error" variant="body2">
              Failed to load catalog entities: {error}
            </Typography>
          </Box>
        )}

        <div className={classes.toolbar}>
          <div className={classes.titleBlock}>
            <Typography className={classes.countTitle}>
              {headerCountLabel}
            </Typography>

            <div
              className={classes.viewToggleGroup}
              role="group"
              aria-label="Catalog view mode"
            >
              <Button
                size="small"
                startIcon={<ListIcon fontSize="small" />}
                className={`${classes.viewToggleBtn} ${
                  viewMode === 'list' ? classes.viewToggleActive : ''
                }`}
                onClick={() => setViewMode('list')}
              >
                Entities
              </Button>
              <Button
                size="small"
                startIcon={<AppsIcon fontSize="small" />}
                className={`${classes.viewToggleBtn} ${
                  viewMode === 'systems' ? classes.viewToggleActive : ''
                }`}
                onClick={() => setViewMode('systems')}
              >
                Systems ({systemCards.length})
              </Button>
            </div>

            {systemFilter !== 'all' && viewMode === 'list' && (
              <Chip
                size="small"
                color="primary"
                label={`System: ${systemFilter}`}
                onDelete={() => {
                  setSystemFilter('all');
                  setPage(0);
                }}
              />
            )}
          </div>

          <div className={classes.filtersRow}>
            {viewMode === 'list' && (
              <Select
                aria-label="Kind filter"
                value={kindFilter}
                onChange={e => {
                  setKindFilter(String(e.target.value));
                  setPage(0);
                }}
                className={`${classes.pillSelect} ${
                  kindFilter !== 'Component' ? classes.pillActive : ''
                }`}
              >
                <MenuItem value="all">Kind: All</MenuItem>
                <MenuItem value="Component">Kind: Component</MenuItem>
                <MenuItem value="System">Kind: System</MenuItem>
                <MenuItem value="Domain">Kind: Domain</MenuItem>
                <MenuItem value="Resource">Kind: Resource</MenuItem>
                <MenuItem value="Group">Kind: Squad / Group</MenuItem>
              </Select>
            )}

            <Select
              aria-label="Domain filter"
              value={domainFilter}
              onChange={e => {
                setDomainFilter(String(e.target.value));
                setPage(0);
              }}
              className={`${classes.pillSelect} ${
                domainFilter !== 'all' ? classes.pillActive : ''
              }`}
            >
              <MenuItem value="all">Domain</MenuItem>
              {filterOptions.domains.map(d => (
                <MenuItem key={d} value={d}>
                  {d}
                </MenuItem>
              ))}
            </Select>

            {viewMode === 'list' && (
              <Select
                aria-label="System filter"
                value={systemFilter}
                onChange={e => {
                  setSystemFilter(String(e.target.value));
                  setPage(0);
                }}
                className={`${classes.pillSelect} ${
                  systemFilter !== 'all' ? classes.pillActive : ''
                }`}
              >
                <MenuItem value="all">System</MenuItem>
                {filterOptions.systems.map(s => (
                  <MenuItem key={s} value={s}>
                    {s}
                  </MenuItem>
                ))}
              </Select>
            )}

            <Select
              aria-label="Squad filter"
              value={ownerFilter}
              onChange={e => {
                setOwnerFilter(String(e.target.value));
                setPage(0);
              }}
              className={`${classes.pillSelect} ${
                ownerFilter !== 'all' ? classes.pillActive : ''
              }`}
            >
              <MenuItem value="all">Squad</MenuItem>
              {filterOptions.owners.map(o => (
                <MenuItem key={o} value={o}>
                  {o}
                </MenuItem>
              ))}
            </Select>

            {viewMode === 'list' && (
              <>
                <Select
                  aria-label="Type filter"
                  value={typeFilter}
                  onChange={e => {
                    setTypeFilter(String(e.target.value));
                    setPage(0);
                  }}
                  className={`${classes.pillSelect} ${
                    typeFilter !== 'all' ? classes.pillActive : ''
                  }`}
                >
                  <MenuItem value="all">Type</MenuItem>
                  {filterOptions.types.map(t => (
                    <MenuItem key={t} value={t}>
                      {t}
                    </MenuItem>
                  ))}
                </Select>

                <Select
                  aria-label="Provenance filter"
                  value={provenanceFilter}
                  onChange={e => {
                    setProvenanceFilter(String(e.target.value));
                    setPage(0);
                  }}
                  className={`${classes.pillSelect} ${
                    provenanceFilter !== 'all' ? classes.pillActive : ''
                  }`}
                >
                  <MenuItem value="all">Provenance</MenuItem>
                  <MenuItem value="governed">governed</MenuItem>
                  <MenuItem value="claimed">claimed</MenuItem>
                  <MenuItem value="rule-matched">rule-matched</MenuItem>
                  <MenuItem value="observed">observed (unclaimed)</MenuItem>
                </Select>

                <Button
                  size="small"
                  onClick={() => {
                    setStarredOnly(prev => !prev);
                    setPage(0);
                  }}
                  startIcon={
                    starredOnly ? (
                      <StarIcon style={{ color: '#F59E0B', fontSize: 16 }} />
                    ) : (
                      <StarBorderIcon style={{ fontSize: 16 }} />
                    )
                  }
                  className={`${classes.starredPill} ${
                    starredOnly ? classes.pillActive : ''
                  }`}
                >
                  Starred ({starredEntities.size})
                </Button>
              </>
            )}

            <TextField
              variant="outlined"
              size="small"
              placeholder="Search"
              value={searchQuery}
              onChange={e => {
                setSearchQuery(e.target.value);
                setPage(0);
              }}
              className={classes.searchField}
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon fontSize="small" color="action" />
                  </InputAdornment>
                ),
                endAdornment: searchQuery ? (
                  <InputAdornment position="end">
                    <IconButton
                      size="small"
                      aria-label="Clear search"
                      onClick={() => {
                        setSearchQuery('');
                        setPage(0);
                      }}
                    >
                      <ClearIcon style={{ fontSize: 15 }} />
                    </IconButton>
                  </InputAdornment>
                ) : undefined,
              }}
            />

            {hasActiveFilters && (
              <Button size="small" onClick={resetFilters}>
                Reset
              </Button>
            )}

            <Button
              variant="contained"
              color="primary"
              component={RouterLink}
              to="/catalog-import"
              className={classes.registerBtn}
            >
              Register
            </Button>
          </div>
        </div>

        {viewMode === 'systems' ? (
          <div className={classes.systemGrid}>
            {systemCards.map(sys => (
              <Card
                key={sys.slug}
                variant="outlined"
                className={classes.systemCard}
                onClick={() => handleDrillIntoSystem(sys.slug)}
              >
                <CardContent>
                  <Box
                    display="flex"
                    justifyContent="space-between"
                    alignItems="flex-start"
                    mb={1}
                    style={{ gap: 8 }}
                  >
                    <Box display="flex" alignItems="center" style={{ gap: 8 }}>
                      <AccountTreeIcon color="primary" fontSize="small" />
                      <Typography
                        variant="subtitle1"
                        style={{ fontWeight: 700, lineHeight: 1.25 }}
                      >
                        {sys.title}
                      </Typography>
                    </Box>
                    {sys.domain && (
                      <Chip
                        size="small"
                        variant="outlined"
                        label={sys.domain}
                      />
                    )}
                  </Box>

                  <Typography
                    variant="body2"
                    color="textSecondary"
                    style={{
                      marginBottom: 12,
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                      minHeight: 38,
                    }}
                  >
                    {sys.description}
                  </Typography>

                  <Box
                    display="flex"
                    justifyContent="space-between"
                    alignItems="center"
                    flexWrap="wrap"
                    style={{ gap: 6 }}
                  >
                    <Box display="flex" style={{ gap: 6 }}>
                      <Chip
                        size="small"
                        label={`${sys.componentCount} components`}
                        style={{
                          backgroundColor: '#EEF2FF',
                          color: '#4F46E5',
                          fontWeight: 600,
                        }}
                      />
                      {sys.apiCount > 0 && (
                        <Chip
                          size="small"
                          variant="outlined"
                          label={`${sys.apiCount} APIs`}
                        />
                      )}
                    </Box>
                    {sys.owner && (
                      <Typography variant="caption" color="textSecondary">
                        {sys.owner}
                      </Typography>
                    )}
                  </Box>
                </CardContent>
              </Card>
            ))}
            {!loading && systemCards.length === 0 && (
              <Typography variant="body2" color="textSecondary">
                No systems match the current filters.
              </Typography>
            )}
          </div>
        ) : (
          <>
            <TableContainer style={{ overflowX: 'auto' }}>
              <Table aria-label="OpenChoreo software catalog table">
                <TableHead>
                  <TableRow>
                    <TableCell>Name</TableCell>
                    <TableCell>Description</TableCell>
                    <TableCell>Domain</TableCell>
                    <TableCell>System</TableCell>
                    <TableCell>Squad</TableCell>
                    <TableCell>Type</TableCell>
                    <TableCell>Provenance</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {pagedEntities.map(entity => {
                    const ns = entity.metadata.namespace ?? 'default';
                    const kindLower = entity.kind.toLowerCase();
                    const entityUrl = `/catalog/${ns}/${kindLower}/${entity.metadata.name}`;
                    const domain = resolveDomain(entity);
                    const system = resolveSystem(entity);
                    const owner = resolveOwner(entity);
                    const type = resolveType(entity);
                    const provenance = getEntityProvenance(entity);
                    const provColors = getProvenanceColors(provenance);
                    const starred = isStarredEntity(entity);

                    return (
                      <TableRow key={stringifyEntityRef(entity)}>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          <Box
                            display="flex"
                            alignItems="center"
                            style={{ gap: 10 }}
                          >
                            {kindLower === 'resource' ? (
                              <StorageIcon fontSize="small" color="action" />
                            ) : (
                              <DeveloperBoardIcon
                                fontSize="small"
                                color="action"
                              />
                            )}
                            <RouterLink
                              to={entityUrl}
                              className={classes.entityLink}
                            >
                              {entity.metadata.title ?? entity.metadata.name}
                            </RouterLink>
                          </Box>
                        </TableCell>

                        <TableCell className={classes.descriptionCell}>
                          <Tooltip title={entity.metadata.description ?? ''}>
                            <span>
                              {entity.metadata.description ?? '—'}
                            </span>
                          </Tooltip>
                        </TableCell>

                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          {domain ? (
                            <Box
                              display="flex"
                              alignItems="center"
                              style={{ gap: 6 }}
                            >
                              <DomainIcon
                                style={{ fontSize: 16, opacity: 0.7 }}
                              />
                              <RouterLink
                                to={`/catalog/default/domain/${domain}`}
                                className={classes.subtleLink}
                              >
                                {domain}
                              </RouterLink>
                            </Box>
                          ) : (
                            '—'
                          )}
                        </TableCell>

                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          {system ? (
                            <Box
                              display="flex"
                              alignItems="center"
                              style={{ gap: 6 }}
                            >
                              <AccountTreeIcon
                                style={{ fontSize: 16, opacity: 0.7 }}
                              />
                              <RouterLink
                                to={`/catalog/default/system/${system}`}
                                className={classes.subtleLink}
                              >
                                {system}
                              </RouterLink>
                            </Box>
                          ) : (
                            '—'
                          )}
                        </TableCell>

                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          {owner ? (
                            <Box
                              display="flex"
                              alignItems="center"
                              style={{ gap: 6 }}
                            >
                              <GroupIcon
                                style={{ fontSize: 16, opacity: 0.7 }}
                              />
                              <RouterLink
                                to={`/catalog/default/group/${owner}`}
                                className={classes.subtleLink}
                              >
                                {owner}
                              </RouterLink>
                            </Box>
                          ) : (
                            <Typography variant="caption" color="textSecondary">
                              unassigned
                            </Typography>
                          )}
                        </TableCell>

                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          <span className={classes.typeBadge}>{type}</span>
                        </TableCell>

                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          <span
                            style={{
                              display: 'inline-block',
                              padding: '2px 8px',
                              borderRadius: 999,
                              fontSize: '0.73rem',
                              fontWeight: 600,
                              backgroundColor: provColors.bg,
                              color: provColors.fg,
                              border: `1px solid ${provColors.border}`,
                            }}
                          >
                            {provenance}
                          </span>
                        </TableCell>

                        <TableCell
                          align="right"
                          style={{ whiteSpace: 'nowrap' }}
                        >
                          <IconButton
                            size="small"
                            aria-label={
                              starred
                                ? `Unstar ${entity.metadata.name}`
                                : `Star ${entity.metadata.name}`
                            }
                            onClick={() => toggleStarredEntity(entity)}
                          >
                            {starred ? (
                              <StarIcon
                                fontSize="small"
                                style={{ color: '#F59E0B' }}
                              />
                            ) : (
                              <StarBorderIcon fontSize="small" />
                            )}
                          </IconButton>
                          <IconButton
                            size="small"
                            component={RouterLink}
                            to={entityUrl}
                            aria-label={`Open ${entity.metadata.name}`}
                          >
                            <OpenInNewIcon fontSize="small" />
                          </IconButton>
                        </TableCell>
                      </TableRow>
                    );
                  })}

                  {!loading && pagedEntities.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={8}>
                        <Typography variant="body2" color="textSecondary">
                          No catalog entities match the active filters.
                        </Typography>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>

            <TablePagination
              component="div"
              count={filteredEntities.length}
              page={page}
              onPageChange={(_e, nextPage) => setPage(nextPage)}
              rowsPerPage={rowsPerPage}
              onRowsPerPageChange={e => {
                setRowsPerPage(Number(e.target.value));
                setPage(0);
              }}
              rowsPerPageOptions={[10, 25, 50, 100]}
            />
          </>
        )}
      </Content>
    </Page>
  );
};
