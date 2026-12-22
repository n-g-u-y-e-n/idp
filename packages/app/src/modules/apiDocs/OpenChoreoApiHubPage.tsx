import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Box,
  Button,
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
import ClearIcon from '@material-ui/icons/Clear';
import DeveloperBoardIcon from '@material-ui/icons/DeveloperBoard';
import DomainIcon from '@material-ui/icons/Domain';
import ExtensionIcon from '@material-ui/icons/Extension';
import OpenInNewIcon from '@material-ui/icons/OpenInNew';
import SearchIcon from '@material-ui/icons/Search';
import StarIcon from '@material-ui/icons/Star';
import StarBorderIcon from '@material-ui/icons/StarBorder';
import {
  Entity,
  RELATION_API_PROVIDED_BY,
  stringifyEntityRef,
} from '@backstage/catalog-model';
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
  countTitle: {
    fontWeight: 700,
    fontSize: '1.05rem',
    color: theme.palette.text.primary,
    whiteSpace: 'nowrap',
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
    width: 220,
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
  apiLink: {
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
}));

function stripRefPrefix(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/^(group|user|system|domain|component):default\//i, '')
    .replace(/^(group|user|system|domain|component):/i, '');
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

export const OpenChoreoApiHubPage = () => {
  const classes = useStyles();
  const catalogApi = useApi(catalogApiRef);
  const { isStarredEntity, toggleStarredEntity } = useStarredEntities();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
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

  const loadApis = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [apiRes, sysRes] = await Promise.all([
        catalogApi.getEntities({ filter: { kind: 'API' } }),
        catalogApi.getEntities({ filter: { kind: 'System' } }),
      ]);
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

  const starredApiCount = useMemo(
    () => apis.filter(a => isStarredEntity(a)).length,
    [apis, isStarredEntity],
  );

  const filterOptions = useMemo(() => {
    const domains = new Set<string>();
    const systems = new Set<string>();
    const components = new Set<string>();
    const types = new Set<string>();

    for (const a of apis) {
      const dom = resolveDomain(a);
      if (dom) domains.add(dom);
      const sys = resolveSystem(a);
      if (sys) systems.add(sys);
      const comp = resolveSourceComponent(a);
      if (comp) components.add(comp);
      const t = String(a.spec?.type ?? 'openapi');
      if (t) types.add(t);
    }

    return {
      domains: Array.from(domains).sort(),
      systems: Array.from(systems).sort(),
      components: Array.from(components).sort(),
      types: Array.from(types).sort(),
    };
  }, [apis, resolveDomain, resolveSystem]);

  const filteredApis = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return apis
      .filter(apiEntity => {
        if (starredOnly && !isStarredEntity(apiEntity)) return false;

        const dom = resolveDomain(apiEntity);
        if (
          domainFilter !== 'all' &&
          dom.toLowerCase() !== domainFilter.toLowerCase()
        ) {
          return false;
        }

        const sys = resolveSystem(apiEntity);
        if (
          systemFilter !== 'all' &&
          sys.toLowerCase() !== systemFilter.toLowerCase()
        ) {
          return false;
        }

        const comp = resolveSourceComponent(apiEntity);
        if (
          componentFilter !== 'all' &&
          comp.toLowerCase() !== componentFilter.toLowerCase()
        ) {
          return false;
        }

        const type = String(apiEntity.spec?.type ?? 'openapi');
        if (
          typeFilter !== 'all' &&
          type.toLowerCase() !== typeFilter.toLowerCase()
        ) {
          return false;
        }

        if (q) {
          const hay = [
            apiEntity.metadata.name,
            apiEntity.metadata.title ?? '',
            apiEntity.metadata.description ?? '',
            dom,
            sys,
            comp,
            type,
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
    apis,
    starredOnly,
    isStarredEntity,
    domainFilter,
    systemFilter,
    componentFilter,
    typeFilter,
    searchQuery,
    resolveDomain,
    resolveSystem,
  ]);

  const pagedApis = useMemo(() => {
    const start = page * rowsPerPage;
    return filteredApis.slice(start, start + rowsPerPage);
  }, [filteredApis, page, rowsPerPage]);

  return (
    <Page themeId="apis">
      <Header title="APIs" />
      <Content>
        {loading && <Progress />}
        {error && (
          <Box mb={2}>
            <Typography color="error" variant="body2">
              Failed to load APIs: {error}
            </Typography>
          </Box>
        )}

        <div className={classes.toolbar}>
          <Typography className={classes.countTitle}>
            All APIs ({filteredApis.length})
          </Typography>

          <div className={classes.filtersRow}>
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

            <Select
              aria-label="Component filter"
              value={componentFilter}
              onChange={e => {
                setComponentFilter(String(e.target.value));
                setPage(0);
              }}
              className={`${classes.pillSelect} ${
                componentFilter !== 'all' ? classes.pillActive : ''
              }`}
            >
              <MenuItem value="all">Component</MenuItem>
              {filterOptions.components.map(c => (
                <MenuItem key={c} value={c}>
                  {c}
                </MenuItem>
              ))}
            </Select>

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
              Starred ({starredApiCount})
            </Button>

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

        <TableContainer style={{ overflowX: 'auto' }}>
          <Table aria-label="OpenChoreo API Hub table">
            <TableHead>
              <TableRow>
                <TableCell>Name</TableCell>
                <TableCell>Description</TableCell>
                <TableCell>Domain</TableCell>
                <TableCell>System</TableCell>
                <TableCell>Component</TableCell>
                <TableCell>Type</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pagedApis.map(apiEntity => {
                const ns = apiEntity.metadata.namespace ?? 'default';
                const apiUrl = `/catalog/${ns}/api/${apiEntity.metadata.name}`;
                const dom = resolveDomain(apiEntity);
                const sys = resolveSystem(apiEntity);
                const comp = resolveSourceComponent(apiEntity);
                const type = String(apiEntity.spec?.type ?? 'openapi');
                const starred = isStarredEntity(apiEntity);

                return (
                  <TableRow key={stringifyEntityRef(apiEntity)}>
                    <TableCell style={{ whiteSpace: 'nowrap' }}>
                      <Box
                        display="flex"
                        alignItems="center"
                        style={{ gap: 10 }}
                      >
                        <ExtensionIcon fontSize="small" color="action" />
                        <RouterLink to={apiUrl} className={classes.apiLink}>
                          {apiEntity.metadata.title ?? apiEntity.metadata.name}
                        </RouterLink>
                      </Box>
                    </TableCell>

                    <TableCell className={classes.descriptionCell}>
                      <Tooltip title={apiEntity.metadata.description ?? ''}>
                        <span>
                          {apiEntity.metadata.description ??
                            `${type.toUpperCase()} API specification`}
                        </span>
                      </Tooltip>
                    </TableCell>

                    <TableCell style={{ whiteSpace: 'nowrap' }}>
                      <Box
                        display="flex"
                        alignItems="center"
                        style={{ gap: 6 }}
                      >
                        <DomainIcon style={{ fontSize: 16, opacity: 0.7 }} />
                        <span>{dom}</span>
                      </Box>
                    </TableCell>

                    <TableCell style={{ whiteSpace: 'nowrap' }}>
                      {sys ? (
                        <Box
                          display="flex"
                          alignItems="center"
                          style={{ gap: 6 }}
                        >
                          <AccountTreeIcon
                            style={{ fontSize: 16, opacity: 0.7 }}
                          />
                          <RouterLink
                            to={`/catalog/default/system/${sys}`}
                            className={classes.subtleLink}
                          >
                            {sys}
                          </RouterLink>
                        </Box>
                      ) : (
                        '—'
                      )}
                    </TableCell>

                    <TableCell style={{ whiteSpace: 'nowrap' }}>
                      {comp ? (
                        <Box
                          display="flex"
                          alignItems="center"
                          style={{ gap: 6 }}
                        >
                          <DeveloperBoardIcon
                            style={{ fontSize: 16, opacity: 0.7 }}
                          />
                          <RouterLink
                            to={`/catalog/default/component/${comp}`}
                            className={classes.subtleLink}
                          >
                            {comp}
                          </RouterLink>
                        </Box>
                      ) : (
                        '—'
                      )}
                    </TableCell>

                    <TableCell style={{ whiteSpace: 'nowrap' }}>
                      <span className={classes.typeBadge}>{type}</span>
                    </TableCell>

                    <TableCell align="right" style={{ whiteSpace: 'nowrap' }}>
                      <IconButton
                        size="small"
                        aria-label={
                          starred
                            ? `Unstar ${apiEntity.metadata.name}`
                            : `Star ${apiEntity.metadata.name}`
                        }
                        onClick={() => toggleStarredEntity(apiEntity)}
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
                        to={`${apiUrl}/definition`}
                        aria-label={`Open ${apiEntity.metadata.name} definition`}
                      >
                        <OpenInNewIcon fontSize="small" />
                      </IconButton>
                    </TableCell>
                  </TableRow>
                );
              })}

              {!loading && pagedApis.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7}>
                    <Typography variant="body2" color="textSecondary">
                      No APIs match the active filters.
                    </Typography>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>

        <TablePagination
          component="div"
          count={filteredApis.length}
          page={page}
          onPageChange={(_e, nextPage) => setPage(nextPage)}
          rowsPerPage={rowsPerPage}
          onRowsPerPageChange={e => {
            setRowsPerPage(Number(e.target.value));
            setPage(0);
          }}
          rowsPerPageOptions={[10, 25, 50, 100]}
        />
      </Content>
    </Page>
  );
};
