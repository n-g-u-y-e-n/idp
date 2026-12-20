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
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@material-ui/core';
import { Content, Header, HeaderLabel, Page, Progress } from '@backstage/core-components';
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
        title="Platform Operations & Delivery Hub"
        subtitle="DefectDojo · Jira & LinearB DORA · Unified Non-Prod Logs (Loki/Kibana/Splunk) · Redis"
      >
        <HeaderLabel label="Runtime Policy" value="Non-Prod Only (PROD Denied)" />
        <HeaderLabel label="Auth" value="Backstage Default-Deny RBAC" />
      </Header>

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
          <Tab label="Jira & LinearB DORA" />
          <Tab label="DefectDojo Security" />
          <Tab label="Unified Non-Prod Logs" />
          <Tab label="Redis Health" />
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
                        {card.label} (Team-level · {dora.scope})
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
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Key</TableCell>
                    <TableCell>Summary</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell>Priority</TableCell>
                    <TableCell>Project</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {issues.map(issue => (
                    <TableRow key={issue.key}>
                      <TableCell>
                        <strong>{issue.key}</strong>
                      </TableCell>
                      <TableCell>{issue.summary}</TableCell>
                      <TableCell>
                        <Chip size="small" label={issue.status} />
                      </TableCell>
                      <TableCell>{issue.priority}</TableCell>
                      <TableCell>{issue.project}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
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
                Active DefectDojo Findings
              </Typography>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Severity</TableCell>
                    <TableCell>Product</TableCell>
                    <TableCell>Title</TableCell>
                    <TableCell>CVE</TableCell>
                    <TableCell>Age</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {dojo.findings.map(f => (
                    <TableRow key={f.id}>
                      <TableCell>
                        <Chip size="small" label={f.severity} />
                      </TableCell>
                      <TableCell>{f.product}</TableCell>
                      <TableCell>{f.title}</TableCell>
                      <TableCell>{f.cve ?? '—'}</TableCell>
                      <TableCell>
                        {f.ageDays}d {f.overdue ? '(Overdue)' : ''}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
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
                <MenuItem value="kibana-esb">Kibana (ESB)</MenuItem>
                <MenuItem value="splunk">Splunk (MTR/Omni)</MenuItem>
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
                Search Logs
              </Button>
            </Box>

            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Timestamp</TableCell>
                  <TableCell>Level</TableCell>
                  <TableCell>Correlation ID</TableCell>
                  <TableCell>Message</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {logResults.map((entry, idx) => (
                  <TableRow key={`${entry.timestamp}-${idx}`}>
                    <TableCell>{entry.timestamp}</TableCell>
                    <TableCell>
                      <Chip size="small" label={entry.level} />
                    </TableCell>
                    <TableCell>{entry.correlationId ?? '—'}</TableCell>
                    <TableCell>{entry.message}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Paper>
        )}

        {tab === 3 && redis && (
          <Paper variant="outlined" style={{ padding: 16 }}>
            <Typography variant="h6" gutterBottom>
              Redis Instance Health — {redis.instance} ({redis.environment.toUpperCase()})
            </Typography>
            <Typography variant="caption" color="textSecondary" paragraph>
              Read-only telemetry (SRS FR-RT-071/072: KEYS * and FLUSHALL/FLUSHDB disabled).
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
                <Grid item xs={6} md={2} key={stat.label}>
                  <Card variant="outlined">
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
