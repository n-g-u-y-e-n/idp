import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  FormControlLabel,
  Grid,
  Link,
  MenuItem,
  Paper,
  Select,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@material-ui/core';
import OpenInNewIcon from '@material-ui/icons/OpenInNew';
import RefreshIcon from '@material-ui/icons/Refresh';
import { Content, Header, Page, Progress } from '@backstage/core-components';
import { useApi } from '@backstage/frontend-plugin-api';
import {
  DefectDojoFinding,
  DefectDojoSummary,
  opsIntegrationsApiRef,
} from './api';

const SEVERITY_COLORS: Record<string, { bg: string; fg: string }> = {
  Critical: { bg: '#b71c1c', fg: '#ffffff' },
  High: { bg: '#e65100', fg: '#ffffff' },
  Medium: { bg: '#f9a825', fg: '#1a1a1a' },
  Low: { bg: '#2e7d32', fg: '#ffffff' },
};

const SEVERITY_OPTIONS = ['All', 'Critical', 'High', 'Medium', 'Low'] as const;

export const DefectDojoPage = () => {
  const api = useApi(opsIntegrationsApiRef);

  const [summary, setSummary] = useState<DefectDojoSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchText, setSearchText] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<string>('All');
  const [selectedSeverity, setSelectedSeverity] = useState<string>('All');
  const [overdueOnly, setOverdueOnly] = useState(false);

  const loadFindings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getDefectDojoFindings();
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    loadFindings();
  }, [loadFindings]);

  const products = useMemo(() => {
    const names = new Set<string>();
    for (const f of summary?.findings ?? []) {
      if (f.product) names.add(f.product);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [summary]);

  const filteredFindings = useMemo<DefectDojoFinding[]>(() => {
    const query = searchText.trim().toLowerCase();
    return (summary?.findings ?? []).filter(finding => {
      if (selectedProduct !== 'All' && finding.product !== selectedProduct) {
        return false;
      }
      if (
        selectedSeverity !== 'All' &&
        finding.severity.toLowerCase() !== selectedSeverity.toLowerCase()
      ) {
        return false;
      }
      if (overdueOnly && !finding.overdue) {
        return false;
      }
      if (query) {
        const haystack = [
          finding.title,
          finding.product,
          finding.cve ?? '',
          finding.status,
          finding.severity,
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(query);
      }
      return true;
    });
  }, [summary, searchText, selectedProduct, selectedSeverity, overdueOnly]);

  const kpiCards = [
    {
      label: 'Critical',
      value: summary?.counts.critical ?? 0,
      color: SEVERITY_COLORS.Critical.bg,
      severity: 'Critical',
    },
    {
      label: 'High',
      value: summary?.counts.high ?? 0,
      color: SEVERITY_COLORS.High.bg,
      severity: 'High',
    },
    {
      label: 'Medium',
      value: summary?.counts.medium ?? 0,
      color: SEVERITY_COLORS.Medium.bg,
      severity: 'Medium',
    },
    {
      label: 'Low',
      value: summary?.counts.low ?? 0,
      color: SEVERITY_COLORS.Low.bg,
      severity: 'Low',
    },
    {
      label: 'Overdue SLA',
      value: summary?.overdueCount ?? 0,
      color: '#c62828',
      severity: null,
    },
  ];

  return (
    <Page themeId="tool">
      <Header
        title="DefectDojo"
        subtitle="Vulnerability findings, severity breakdown, and remediation SLAs"
      />
      <Content>
        {loading && <Progress />}
        {error && (
          <Paper variant="outlined" style={{ padding: 12, marginBottom: 16 }}>
            <Typography color="error" variant="body2">
              {error}
            </Typography>
          </Paper>
        )}

        <Box display="flex" flexDirection="column" style={{ gap: 16 }}>
          <Grid container spacing={2}>
            {kpiCards.map(card => {
              const isSelected =
                card.severity !== null && selectedSeverity === card.severity;
              return (
                <Grid item xs={6} sm={4} md key={card.label}>
                  <Card
                    variant="outlined"
                    onClick={() => {
                      if (card.severity) {
                        setSelectedSeverity(prev =>
                          prev === card.severity ? 'All' : card.severity!,
                        );
                      } else {
                        setOverdueOnly(prev => !prev);
                      }
                    }}
                    style={{
                      cursor: 'pointer',
                      borderTop: `3px solid ${card.color}`,
                      outline: isSelected
                        ? `2px solid ${card.color}`
                        : undefined,
                    }}
                  >
                    <CardContent>
                      <Typography variant="h4">{card.value}</Typography>
                      <Typography variant="caption" color="textSecondary">
                        {card.label}
                      </Typography>
                    </CardContent>
                  </Card>
                </Grid>
              );
            })}
          </Grid>

          <Paper variant="outlined" style={{ padding: 16 }}>
            <Box
              display="flex"
              flexWrap="wrap"
              alignItems="center"
              justifyContent="space-between"
              style={{ gap: 12 }}
              mb={2}
            >
              <Box
                display="flex"
                flexWrap="wrap"
                alignItems="center"
                style={{ gap: 12 }}
              >
                <TextField
                  size="small"
                  variant="outlined"
                  label="Search findings"
                  placeholder="Title, CVE, product..."
                  value={searchText}
                  onChange={e => setSearchText(e.target.value)}
                />
                <Select
                  variant="outlined"
                  margin="dense"
                  value={selectedProduct}
                  onChange={e => setSelectedProduct(String(e.target.value))}
                  aria-label="Product filter"
                >
                  <MenuItem value="All">All Products</MenuItem>
                  {products.map(product => (
                    <MenuItem key={product} value={product}>
                      {product}
                    </MenuItem>
                  ))}
                </Select>
                <Select
                  variant="outlined"
                  margin="dense"
                  value={selectedSeverity}
                  onChange={e => setSelectedSeverity(String(e.target.value))}
                  aria-label="Severity filter"
                >
                  {SEVERITY_OPTIONS.map(sev => (
                    <MenuItem key={sev} value={sev}>
                      {sev === 'All' ? 'All Severities' : sev}
                    </MenuItem>
                  ))}
                </Select>
                <FormControlLabel
                  control={
                    <Switch
                      color="primary"
                      size="small"
                      checked={overdueOnly}
                      onChange={e => setOverdueOnly(e.target.checked)}
                    />
                  }
                  label="Overdue SLA only"
                />
              </Box>

              <Button
                variant="outlined"
                size="small"
                startIcon={<RefreshIcon />}
                onClick={loadFindings}
                disabled={loading}
              >
                Refresh
              </Button>
            </Box>

            <Typography
              variant="body2"
              color="textSecondary"
              style={{ marginBottom: 8 }}
            >
              Showing {filteredFindings.length} of{' '}
              {summary?.findings.length ?? 0} findings
            </Typography>

            <TableContainer style={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell style={{ whiteSpace: 'nowrap' }}>
                      Severity
                    </TableCell>
                    <TableCell style={{ whiteSpace: 'nowrap' }}>
                      Product
                    </TableCell>
                    <TableCell style={{ whiteSpace: 'nowrap' }}>
                      Finding
                    </TableCell>
                    <TableCell style={{ whiteSpace: 'nowrap' }}>CVE</TableCell>
                    <TableCell style={{ whiteSpace: 'nowrap' }}>
                      Status
                    </TableCell>
                    <TableCell style={{ whiteSpace: 'nowrap' }}>Age</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {filteredFindings.map(finding => {
                    const palette = SEVERITY_COLORS[finding.severity];
                    return (
                      <TableRow key={finding.id}>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          <Chip
                            size="small"
                            label={finding.severity}
                            style={
                              palette
                                ? {
                                    backgroundColor: palette.bg,
                                    color: palette.fg,
                                    fontWeight: 600,
                                  }
                                : undefined
                            }
                          />
                        </TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          <strong>{finding.product}</strong>
                        </TableCell>
                        <TableCell>
                          {finding.url ? (
                            <Link
                              href={finding.url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {finding.title}{' '}
                              <OpenInNewIcon
                                style={{
                                  fontSize: 14,
                                  verticalAlign: 'middle',
                                }}
                              />
                            </Link>
                          ) : (
                            finding.title
                          )}
                        </TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          {finding.cve ?? '—'}
                        </TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          <Chip
                            size="small"
                            variant="outlined"
                            label={finding.status}
                          />
                        </TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          <Box
                            display="flex"
                            alignItems="center"
                            style={{ gap: 6 }}
                          >
                            <span>{finding.ageDays}d</span>
                            {finding.overdue && (
                              <Chip
                                size="small"
                                label="Overdue"
                                style={{
                                  backgroundColor: '#c62828',
                                  color: '#ffffff',
                                }}
                              />
                            )}
                          </Box>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {!loading && filteredFindings.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6} align="center">
                        <Typography
                          variant="body2"
                          color="textSecondary"
                          style={{ padding: 16 }}
                        >
                          No DefectDojo findings match the current filters.
                        </Typography>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        </Box>
      </Content>
    </Page>
  );
};
