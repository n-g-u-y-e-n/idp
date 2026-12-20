import { useEffect, useState } from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Grid,
  MenuItem,
  Paper,
  Select,
  Tab,
  Tabs,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@material-ui/core';
import { Content, Header, Page, Progress } from '@backstage/core-components';
import { useApi } from '@backstage/frontend-plugin-api';
import { NonProdEnvironment } from '@internal/shared-types';
import {
  DefectDojoSummary,
  DoraMetricsSnapshot,
  JiraIssueItem,
  LogEntry,
  opsIntegrationsApiRef,
  RedisInstanceHealth,
} from './api';

export const OperationsHubPage = () => {
  const api = useApi(opsIntegrationsApiRef);
  const [tab, setTab] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [dojo, setDojo] = useState<DefectDojoSummary | null>(null);
  const [dora, setDora] = useState<DoraMetricsSnapshot | null>(null);
  const [issues, setIssues] = useState<JiraIssueItem[]>([]);
  const [redis, setRedis] = useState<RedisInstanceHealth | null>(null);

  // Unified Non-Prod Logs state
  const [logSource, setLogSource] = useState<'loki' | 'kibana-esb' | 'splunk'>('loki');
  const [logEnv, setLogEnv] = useState<NonProdEnvironment>('uat');
  const [logService, setLogService] = useState('payment-process-api');
  const [logCorrelationId, setLogCorrelationId] = useState('');
  const [logResults, setLogResults] = useState<LogEntry[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      api.getDefectDojoFindings(),
      api.getDoraMetrics('payment-platform', 30),
      api.getJiraIssues(),
      api.getRedisHealth(),
    ])
      .then(([d, m, j, r]) => {
        if (cancelled) return;
        setDojo(d);
        setDora(m);
        setIssues(j);
        setRedis(r);
      })
      .catch(err => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  const handleLogSearch = async () => {
    setError(null);
    try {
      const entries = await api.searchLogs({
        source: logSource,
        environment: logEnv,
        service: logService,
        correlationId: logCorrelationId || undefined,
      });
      setLogResults(entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <Page themeId="tool">
      <Header
        title="Operations"
        subtitle="DORA metrics, security findings, logs, and Redis"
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

        <Tabs
          value={tab}
          onChange={(_e, v) => setTab(v)}
          indicatorColor="primary"
          textColor="primary"
          style={{ marginBottom: 16 }}
        >
          <Tab label="DORA & Jira" />
          <Tab label="Security" />
          <Tab label="Logs" />
          <Tab label="Redis" />
        </Tabs>

        {tab === 0 && dora && (
          <Box display="flex" flexDirection="column" style={{ gap: 16 }}>
            <Grid container spacing={2}>
              {[
                { label: 'Deploy Frequency', value: `${dora.deploymentFrequencyPerWeek}/wk` },
                { label: 'Lead Time', value: `${dora.leadTimeHours}h` },
                { label: 'Change Failure Rate', value: `${dora.changeFailureRatePct}%` },
                { label: 'MTTR', value: `${dora.mttrMinutes} min` },
              ].map(card => (
                <Grid item xs={6} md={3} key={card.label}>
                  <Card variant="outlined">
                    <CardContent>
                      <Typography variant="h5" color="primary">
                        {card.value}
                      </Typography>
                      <Typography variant="caption" color="textSecondary">
                        {card.label}
                      </Typography>
                    </CardContent>
                  </Card>
                </Grid>
              ))}
            </Grid>

            <Paper variant="outlined" style={{ padding: 16 }}>
              <Typography variant="h6" gutterBottom>
                Jira Issues
              </Typography>
              <TableContainer style={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Key</TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Summary</TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Status</TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Priority</TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Project</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {issues.map(issue => (
                      <TableRow key={issue.key}>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          <strong>{issue.key}</strong>
                        </TableCell>
                        <TableCell>{issue.summary}</TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          <Chip size="small" label={issue.status} />
                        </TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          {issue.priority}
                        </TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          {issue.project}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>
          </Box>
        )}

        {tab === 1 && dojo && (
          <Box display="flex" flexDirection="column" style={{ gap: 16 }}>
            <Grid container spacing={2}>
              {[
                { label: 'Critical', value: dojo.counts.critical },
                { label: 'High', value: dojo.counts.high },
                { label: 'Medium', value: dojo.counts.medium },
                { label: 'Overdue SLA', value: dojo.overdueCount },
              ].map(c => (
                <Grid item xs={6} md={3} key={c.label}>
                  <Card variant="outlined">
                    <CardContent>
                      <Typography variant="h5">{c.value}</Typography>
                      <Typography variant="caption" color="textSecondary">
                        {c.label}
                      </Typography>
                    </CardContent>
                  </Card>
                </Grid>
              ))}
            </Grid>

            <Paper variant="outlined" style={{ padding: 16 }}>
              <Typography variant="h6" gutterBottom>
                Findings
              </Typography>
              <TableContainer style={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Severity</TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Product</TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Title</TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>CVE</TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>Age</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {dojo.findings.map(f => (
                      <TableRow key={f.id}>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          <Chip size="small" label={f.severity} />
                        </TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          {f.product}
                        </TableCell>
                        <TableCell>{f.title}</TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          {f.cve ?? '—'}
                        </TableCell>
                        <TableCell style={{ whiteSpace: 'nowrap' }}>
                          {f.ageDays}d {f.overdue ? '(Overdue)' : ''}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>
          </Box>
        )}

        {tab === 2 && (
          <Paper variant="outlined" style={{ padding: 16 }}>
            <Box display="flex" flexWrap="wrap" alignItems="center" style={{ gap: 12 }} mb={2}>
              <Select
                variant="outlined"
                margin="dense"
                value={logSource}
                onChange={e =>
                  setLogSource(e.target.value as 'loki' | 'kibana-esb' | 'splunk')
                }
              >
                <MenuItem value="loki">Loki</MenuItem>
                <MenuItem value="kibana-esb">Kibana</MenuItem>
                <MenuItem value="splunk">Splunk</MenuItem>
              </Select>
              <Select
                variant="outlined"
                margin="dense"
                value={logEnv}
                onChange={e => setLogEnv(e.target.value as NonProdEnvironment)}
              >
                <MenuItem value="dev">DEV</MenuItem>
                <MenuItem value="sit">SIT</MenuItem>
                <MenuItem value="uat">UAT</MenuItem>
              </Select>
              <TextField
                size="small"
                variant="outlined"
                label="Service"
                value={logService}
                onChange={e => setLogService(e.target.value)}
              />
              <TextField
                size="small"
                variant="outlined"
                label="Correlation ID"
                value={logCorrelationId}
                onChange={e => setLogCorrelationId(e.target.value)}
              />
              <Button variant="contained" color="primary" onClick={handleLogSearch}>
                Search
              </Button>
            </Box>

            <TableContainer style={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell style={{ whiteSpace: 'nowrap' }}>Timestamp</TableCell>
                    <TableCell style={{ whiteSpace: 'nowrap' }}>Level</TableCell>
                    <TableCell style={{ whiteSpace: 'nowrap' }}>
                      Correlation ID
                    </TableCell>
                    <TableCell style={{ whiteSpace: 'nowrap' }}>Message</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {logResults.map((entry, idx) => (
                    <TableRow key={`${entry.timestamp}-${idx}`}>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>
                        {entry.timestamp}
                      </TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>
                        <Chip size="small" label={entry.level} />
                      </TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>
                        {entry.correlationId ?? '—'}
                      </TableCell>
                      <TableCell>{entry.message}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        )}

        {tab === 3 && redis && (
          <Paper variant="outlined" style={{ padding: 16 }}>
            <Typography variant="h6" gutterBottom>
              {redis.instance} ({redis.environment.toUpperCase()})
            </Typography>
            <Grid container spacing={2}>
              {[
                { label: 'Status', value: redis.connected ? 'Connected' : 'Disconnected' },
                { label: 'Used Memory', value: `${redis.usedMemoryMb} MB` },
                { label: 'Connected Clients', value: String(redis.connectedClients) },
                { label: 'Cache Hit Rate', value: `${redis.hitRatePct}%` },
                { label: 'Evicted Keys', value: String(redis.evictedKeys) },
                { label: 'Role', value: redis.role },
              ].map(stat => (
                <Grid item xs={6} sm={4} md={2} key={stat.label}>
                  <Card variant="outlined" style={{ height: '100%' }}>
                    <CardContent>
                      <Typography variant="h6" color="primary">
                        {stat.value}
                      </Typography>
                      <Typography variant="caption" color="textSecondary">
                        {stat.label}
                      </Typography>
                    </CardContent>
                  </Card>
                </Grid>
              ))}
            </Grid>
          </Paper>
        )}
      </Content>
    </Page>
  );
};
