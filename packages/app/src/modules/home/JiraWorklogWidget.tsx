import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Box,
  Button,
  Chip,
  Grid,
  IconButton,
  LinearProgress,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
} from '@material-ui/core';
import RefreshIcon from '@material-ui/icons/Refresh';
import VpnKeyIcon from '@material-ui/icons/VpnKey';
import OpenInNewIcon from '@material-ui/icons/OpenInNew';
import WarningIcon from '@material-ui/icons/Warning';
import { Link } from '@backstage/core-components';
import { useApi } from '@backstage/frontend-plugin-api';
import {
  JiraWorklogStatsResponse,
  userConnectionsApiRef,
} from '@internal/plugin-user-connections';

const WINDOW_OPTIONS = [7, 14, 30] as const;

function buildPlaceholderDays(days: number) {
  const labels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const now = new Date();
  const out = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const d = new Date(now.getTime() - offset * 86_400_000);
    out.push({
      date: d.toISOString().slice(0, 10),
      label: days <= 7 ? labels[d.getDay()] : `${d.getMonth() + 1}/${d.getDate()}`,
      hours: 0,
      entries: 0,
    });
  }
  return out;
}

function statusChipStyle(status: string) {
  if (status === 'CONNECTED') {
    return {
      backgroundColor: 'rgba(46, 125, 50, 0.16)',
      color: '#66bb6a',
      fontWeight: 600,
    };
  }
  if (status === 'NOT_CONFIGURED') {
    return {
      backgroundColor: 'rgba(120, 120, 120, 0.16)',
      color: '#bdbdbd',
      fontWeight: 600,
    };
  }
  if (status === 'UNAVAILABLE') {
    return {
      backgroundColor: 'rgba(237, 108, 2, 0.18)',
      color: '#ffa726',
      fontWeight: 600,
    };
  }
  return {
    backgroundColor: 'rgba(211, 47, 47, 0.18)',
    color: '#ef5350',
    fontWeight: 600,
  };
}

function issueCategoryChipStyle(category: string) {
  if (category === 'Done') {
    return {
      backgroundColor: 'rgba(46, 125, 50, 0.16)',
      color: '#66bb6a',
    };
  }
  if (category === 'In Progress') {
    return {
      backgroundColor: 'rgba(25, 118, 210, 0.18)',
      color: '#64b5f6',
    };
  }
  return {
    backgroundColor: 'rgba(120, 120, 120, 0.16)',
    color: '#bdbdbd',
  };
}

export const JiraWorklogWidget = () => {
  const connectionsApi = useApi(userConnectionsApiRef);

  const [days, setDays] = useState<number>(7);
  const [loading, setLoading] = useState<boolean>(true);
  const [stats, setStats] = useState<JiraWorklogStatsResponse | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);

  const loadStats = useCallback(
    async (windowDays: number) => {
      setLoading(true);
      setRequestError(null);
      try {
        const result = await connectionsApi.getJiraWorklogStats(windowDays);
        setStats(result);
      } catch (err) {
        setRequestError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [connectionsApi],
  );

  useEffect(() => {
    loadStats(days);
  }, [days, loadStats]);

  const isConnected = Boolean(stats?.configured && stats.status === 'CONNECTED');
  const isUnconfigured = !stats || !stats.configured;
  const hasConnectionIssue = Boolean(
    stats?.configured && stats.status !== 'CONNECTED',
  );

  const dailyHours = stats?.dailyHours ?? buildPlaceholderDays(days);
  const maxDailyHours = Math.max(8, ...dailyHours.map(d => d.hours));

  const targetHours = stats?.summary.targetHours ?? 40;
  const loggedPct =
    isConnected && targetHours > 0
      ? Math.min(100, Math.round((stats!.summary.totalHoursLogged / targetHours) * 100))
      : 0;

  const totalAssigned = stats?.summary.assignedTotal ?? 0;
  const breakdownRows = [
    {
      label: 'In Progress',
      count: isConnected ? stats!.summary.inProgressCount : null,
      color: '#42a5f5',
    },
    {
      label: 'To Do',
      count: isConnected ? stats!.summary.toDoCount : null,
      color: '#9e9e9e',
    },
    {
      label: `Done (${days}d)`,
      count: isConnected ? stats!.summary.doneInWindowCount : null,
      color: '#66bb6a',
    },
  ];

  const statTiles = [
    {
      label: `Hours Logged (${days}d)`,
      value: isConnected ? `${stats!.summary.totalHoursLogged}h` : '—',
      sub: isConnected
        ? `${loggedPct}% of ${targetHours}h target`
        : 'Jira API key not configured',
    },
    {
      label: 'Worklog Entries',
      value: isConnected ? String(stats!.summary.worklogCount) : '—',
      sub: isConnected ? `Logged over last ${days} days` : '—',
    },
    {
      label: 'In Progress',
      value: isConnected ? String(stats!.summary.inProgressCount) : '—',
      sub: isConnected ? `${stats!.summary.toDoCount} queued in To Do` : '—',
    },
    {
      label: 'Assigned Issues',
      value: isConnected ? String(stats!.summary.assignedTotal) : '—',
      sub: isConnected ? `${stats!.summary.doneInWindowCount} completed (${days}d)` : '—',
    },
  ];

  return (
    <Box display="flex" flexDirection="column" style={{ gap: 16 }}>
      {/* Top Toolbar */}
      <Box
        display="flex"
        alignItems="center"
        justifyContent="space-between"
        flexWrap="wrap"
        style={{ gap: 8 }}
      >
        <Box display="flex" alignItems="center" style={{ gap: 10 }}>
          <Chip
            size="small"
            label={
              stats?.status === 'CONNECTED'
                ? 'CONNECTED'
                : stats?.status ?? 'NOT_CONFIGURED'
            }
            style={statusChipStyle(stats?.status ?? 'NOT_CONFIGURED')}
          />
          {stats?.accountName ? (
            <Typography variant="body2" color="textSecondary">
              {stats.accountName}
              {stats.baseUrl ? ` · ${stats.baseUrl}` : ''}
            </Typography>
          ) : (
            <Typography variant="body2" color="textSecondary">
              Personal Jira worklog hours, daily activity, and assigned issues
            </Typography>
          )}
        </Box>

        <Box display="flex" alignItems="center" style={{ gap: 6 }}>
          {WINDOW_OPTIONS.map(opt => (
            <Button
              key={opt}
              size="small"
              variant={days === opt ? 'contained' : 'outlined'}
              color={days === opt ? 'primary' : 'default'}
              style={{ minWidth: 44, padding: '2px 10px' }}
              onClick={() => setDays(opt)}
              disabled={loading}
            >
              {opt}d
            </Button>
          ))}
          <Tooltip title="Refresh Jira worklog & stats">
            <span>
              <IconButton
                size="small"
                aria-label="Refresh Jira worklog stats"
                onClick={() => loadStats(days)}
                disabled={loading}
              >
                <RefreshIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
          {isConnected && (
            <Button
              size="small"
              variant="outlined"
              component={RouterLink}
              to="/connections?provider=jira"
            >
              Manage Key
            </Button>
          )}
        </Box>
      </Box>

      {loading && <LinearProgress />}

      {requestError && (
        <Paper
          variant="outlined"
          style={{
            padding: 12,
            borderColor: 'rgba(211, 47, 47, 0.45)',
            backgroundColor: 'rgba(211, 47, 47, 0.06)',
          }}
        >
          <Typography variant="body2" color="error">
            Failed to load Jira stats: {requestError}
          </Typography>
        </Paper>
      )}

      {/* CTA Banner when API key is not configured or needs attention */}
      {isUnconfigured && !loading && (
        <Paper
          variant="outlined"
          style={{
            padding: 16,
            borderStyle: 'dashed',
            borderColor: 'rgba(100, 181, 246, 0.5)',
            backgroundColor: 'rgba(25, 118, 210, 0.08)',
          }}
        >
          <Box
            display="flex"
            alignItems="center"
            justifyContent="space-between"
            flexWrap="wrap"
            style={{ gap: 12 }}
          >
            <Box
              display="flex"
              alignItems="flex-start"
              style={{ gap: 12, flex: 1, minWidth: 260 }}
            >
              <VpnKeyIcon color="primary" style={{ marginTop: 2 }} />
              <Box>
                <Typography variant="subtitle1" style={{ fontWeight: 600 }}>
                  Configure your Jira API key to load personal worklogs &amp; stats
                </Typography>
                <Typography variant="body2" color="textSecondary">
                  Add your personal Jira token in Connections. Credentials are
                  encrypted per user (AES-256-GCM) and never shared.
                </Typography>
              </Box>
            </Box>

            <Button
              variant="contained"
              color="primary"
              component={RouterLink}
              to="/connections?provider=jira"
              startIcon={<VpnKeyIcon />}
            >
              Configure Jira API Key
            </Button>
          </Box>
        </Paper>
      )}

      {hasConnectionIssue && !loading && (
        <Paper
          variant="outlined"
          style={{
            padding: 16,
            borderColor: 'rgba(237, 108, 2, 0.5)',
            backgroundColor: 'rgba(237, 108, 2, 0.08)',
          }}
        >
          <Box
            display="flex"
            alignItems="center"
            justifyContent="space-between"
            flexWrap="wrap"
            style={{ gap: 12 }}
          >
            <Box
              display="flex"
              alignItems="flex-start"
              style={{ gap: 10, flex: 1, minWidth: 260 }}
            >
              <WarningIcon style={{ color: '#ffa726', marginTop: 2 }} />
              <Box>
                <Typography variant="subtitle1" style={{ fontWeight: 600 }}>
                  Jira connection needs attention ({stats?.status})
                </Typography>
                <Typography variant="body2" color="textSecondary">
                  {stats?.error ??
                    'Unable to fetch Jira worklogs with the saved credential.'}
                </Typography>
              </Box>
            </Box>
            <Box display="flex" style={{ gap: 8 }}>
              <Button variant="outlined" onClick={() => loadStats(days)}>
                Retry
              </Button>
              <Button
                variant="contained"
                color="primary"
                component={RouterLink}
                to="/connections?provider=jira"
              >
                Update Jira Key
              </Button>
            </Box>
          </Box>
        </Paper>
      )}

      {/* KPI Summary Tiles */}
      <Grid container spacing={2}>
        {statTiles.map(tile => (
          <Grid item xs={6} md={3} key={tile.label}>
            <Paper
              variant="outlined"
              style={{
                padding: '14px 16px',
                height: '100%',
                opacity: isConnected ? 1 : 0.78,
              }}
            >
              <Typography
                variant="caption"
                color="textSecondary"
                display="block"
                noWrap
              >
                {tile.label}
              </Typography>
              <Typography variant="h4" style={{ fontWeight: 700, marginTop: 4 }}>
                {tile.value}
              </Typography>
              <Typography
                variant="caption"
                color="textSecondary"
                display="block"
                style={{ marginTop: 4 }}
                noWrap
              >
                {tile.sub}
              </Typography>
            </Paper>
          </Grid>
        ))}
      </Grid>

      {/* Middle Row: Daily Worklog Chart + Workload Breakdown */}
      <Grid container spacing={2}>
        <Grid item xs={12} md={8}>
          <Paper variant="outlined" style={{ padding: 16, height: '100%' }}>
            <Box
              display="flex"
              justifyContent="space-between"
              alignItems="center"
              mb={1.5}
            >
              <Typography variant="subtitle2" style={{ fontWeight: 600 }}>
                Daily Worklog Hours (Last {days} days)
              </Typography>
              <Typography variant="caption" color="textSecondary">
                {isConnected
                  ? `${stats!.summary.totalHoursLogged}h / ${targetHours}h target`
                  : '—'}
              </Typography>
            </Box>

            <Box
              display="flex"
              alignItems="flex-end"
              justifyContent="space-between"
              style={{
                height: 150,
                gap: dailyHours.length > 14 ? 3 : 8,
                paddingTop: 12,
                borderBottom: '1px dashed rgba(128,128,128,0.35)',
              }}
            >
              {dailyHours.map(point => {
                const pct =
                  isConnected && point.hours > 0
                    ? Math.max(8, Math.round((point.hours / maxDailyHours) * 100))
                    : 0;
                return (
                  <Tooltip
                    key={point.date}
                    title={
                      isConnected
                        ? `${point.date}: ${point.hours}h (${point.entries} log${point.entries === 1 ? '' : 's'})`
                        : `${point.date}: —`
                    }
                  >
                    <Box
                      display="flex"
                      flexDirection="column"
                      alignItems="center"
                      justifyContent="flex-end"
                      style={{ flex: 1, height: '100%' }}
                    >
                      {isConnected && point.hours > 0 && dailyHours.length <= 14 && (
                        <Typography
                          variant="caption"
                          style={{ fontSize: 11, lineHeight: 1.2, marginBottom: 4 }}
                        >
                          {point.hours}h
                        </Typography>
                      )}
                      <Box
                        style={{
                          width: '100%',
                          maxWidth: 36,
                          height: pct > 0 ? `${pct}%` : 5,
                          borderRadius: '4px 4px 0 0',
                          backgroundColor:
                            pct > 0 ? '#42a5f5' : 'rgba(128, 128, 128, 0.22)',
                          transition: 'height 200ms ease',
                        }}
                      />
                    </Box>
                  </Tooltip>
                );
              })}
            </Box>

            <Box
              display="flex"
              justifyContent="space-between"
              mt={1}
              style={{ gap: dailyHours.length > 14 ? 3 : 8 }}
            >
              {dailyHours.map((point, idx) => {
                const showLabel =
                  dailyHours.length <= 7 ||
                  (dailyHours.length <= 14 && idx % 2 === 0) ||
                  idx % 5 === 0 ||
                  idx === dailyHours.length - 1;
                return (
                  <Typography
                    key={point.date}
                    variant="caption"
                    color="textSecondary"
                    align="center"
                    style={{ flex: 1, fontSize: 11 }}
                  >
                    {showLabel ? point.label : ''}
                  </Typography>
                );
              })}
            </Box>
          </Paper>
        </Grid>

        <Grid item xs={12} md={4}>
          <Paper
            variant="outlined"
            style={{
              padding: 16,
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 14,
            }}
          >
            <Box>
              <Typography variant="subtitle2" style={{ fontWeight: 600 }} gutterBottom>
                Capacity &amp; Issue Breakdown
              </Typography>
              <Box mt={1.5}>
                <Box display="flex" justifyContent="space-between" mb={0.5}>
                  <Typography variant="caption" color="textSecondary">
                    Logged vs Target ({targetHours}h)
                  </Typography>
                  <Typography variant="caption" style={{ fontWeight: 600 }}>
                    {isConnected ? `${loggedPct}%` : '—'}
                  </Typography>
                </Box>
                <LinearProgress
                  variant="determinate"
                  value={loggedPct}
                  style={{ height: 8, borderRadius: 4 }}
                />
              </Box>
            </Box>

            <Box display="flex" flexDirection="column" style={{ gap: 10 }}>
              {breakdownRows.map(row => {
                const pct =
                  isConnected && totalAssigned > 0 && row.count !== null
                    ? Math.round((row.count / totalAssigned) * 100)
                    : 0;
                return (
                  <Box key={row.label}>
                    <Box display="flex" justifyContent="space-between" mb={0.5}>
                      <Typography variant="caption" color="textSecondary">
                        {row.label}
                      </Typography>
                      <Typography variant="caption" style={{ fontWeight: 600 }}>
                        {row.count !== null ? row.count : '—'}
                      </Typography>
                    </Box>
                    <Box
                      style={{
                        height: 6,
                        borderRadius: 3,
                        backgroundColor: 'rgba(128,128,128,0.18)',
                        overflow: 'hidden',
                      }}
                    >
                      <Box
                        style={{
                          width: `${pct}%`,
                          height: '100%',
                          backgroundColor: row.color,
                          transition: 'width 200ms ease',
                        }}
                      />
                    </Box>
                  </Box>
                );
              })}
            </Box>
          </Paper>
        </Grid>
      </Grid>

      {/* Bottom Row: Recent Worklogs & Assigned Issues Tables */}
      <Grid container spacing={2}>
        <Grid item xs={12} md={6} style={{ minWidth: 0 }}>
          <Paper variant="outlined" style={{ padding: 16, height: '100%', overflow: 'hidden' }}>
            <Box
              display="flex"
              justifyContent="space-between"
              alignItems="center"
              mb={1}
            >
              <Typography variant="subtitle2" style={{ fontWeight: 600 }}>
                Recent Worklogs
              </Typography>
              <Typography variant="caption" color="textSecondary">
                {isConnected ? `${stats!.recentWorklogs.length} entries` : '—'}
              </Typography>
            </Box>

            <Box style={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Issue</TableCell>
                  <TableCell>Summary</TableCell>
                  <TableCell align="right">Logged</TableCell>
                  <TableCell align="right">Date</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {isConnected && stats!.recentWorklogs.length > 0 ? (
                  stats!.recentWorklogs.slice(0, 8).map((entry, idx) => (
                    <TableRow key={`${entry.issueKey}-${entry.started}-${idx}`}>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>
                        <Box display="flex" alignItems="center" style={{ gap: 4 }}>
                          <Link to={entry.issueUrl}>
                            <strong>{entry.issueKey}</strong>
                          </Link>
                          <OpenInNewIcon style={{ fontSize: 12, opacity: 0.6 }} />
                        </Box>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2" noWrap style={{ maxWidth: 260 }}>
                          {entry.issueSummary}
                        </Typography>
                        {entry.comment && (
                          <Typography
                            variant="caption"
                            color="textSecondary"
                            noWrap
                            display="block"
                            style={{ maxWidth: 260 }}
                          >
                            {entry.comment}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell align="right" style={{ whiteSpace: 'nowrap' }}>
                        <Chip
                          size="small"
                          label={`${entry.timeSpentHours}h`}
                          color="primary"
                          variant="outlined"
                        />
                      </TableCell>
                      <TableCell align="right" style={{ whiteSpace: 'nowrap' }}>
                        <Typography variant="caption" color="textSecondary">
                          {new Date(entry.started).toLocaleDateString()}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={4} align="center" style={{ padding: '28px 16px' }}>
                      <Typography variant="body2" color="textSecondary">
                        {isConnected
                          ? `No Jira worklogs recorded in the last ${days} days.`
                          : 'No worklog data — configure your Jira API key to populate.'}
                      </Typography>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
            </Box>
          </Paper>
        </Grid>

        <Grid item xs={12} md={6} style={{ minWidth: 0 }}>
          <Paper variant="outlined" style={{ padding: 16, height: '100%', overflow: 'hidden' }}>
            <Box
              display="flex"
              justifyContent="space-between"
              alignItems="center"
              mb={1}
            >
              <Typography variant="subtitle2" style={{ fontWeight: 600 }}>
                Assigned Issues
              </Typography>
              <Typography variant="caption" color="textSecondary">
                {isConnected ? `${stats!.assignedIssues.length} issues` : '—'}
              </Typography>
            </Box>

            <Box style={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Issue</TableCell>
                  <TableCell>Summary</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell align="right">Priority</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {isConnected && stats!.assignedIssues.length > 0 ? (
                  stats!.assignedIssues.slice(0, 8).map(issue => (
                    <TableRow key={issue.key}>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>
                        <Link to={issue.url}>
                          <strong>{issue.key}</strong>
                        </Link>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2" noWrap style={{ maxWidth: 260 }}>
                          {issue.summary}
                        </Typography>
                      </TableCell>
                      <TableCell style={{ whiteSpace: 'nowrap' }}>
                        <Chip
                          size="small"
                          label={issue.status}
                          style={issueCategoryChipStyle(issue.statusCategory)}
                        />
                      </TableCell>
                      <TableCell align="right" style={{ whiteSpace: 'nowrap' }}>
                        <Typography variant="caption" color="textSecondary">
                          {issue.priority}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={4} align="center" style={{ padding: '28px 16px' }}>
                      <Typography variant="body2" color="textSecondary">
                        {isConnected
                          ? 'No Jira issues currently assigned to your account.'
                          : 'No assigned issues — configure your Jira API key to populate.'}
                      </Typography>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
            </Box>
          </Paper>
        </Grid>
      </Grid>
    </Box>
  );
};
