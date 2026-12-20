import { useCallback, useEffect, useState } from 'react';
import {
  Box,
  Button,
  Card,
  CardActions,
  CardContent,
  Chip,
  Grid,
  Paper,
  TextField,
  Typography,
} from '@material-ui/core';
import DeleteOutlineIcon from '@material-ui/icons/DeleteOutline';
import PlayArrowIcon from '@material-ui/icons/PlayArrow';
import SaveIcon from '@material-ui/icons/Save';
import {
  Content,
  Header,
  Page,
  Progress,
} from '@backstage/core-components';
import { useApi } from '@backstage/frontend-plugin-api';
import { ConnectionStatus } from '@internal/shared-types';
import {
  ConnectionProviderId,
  UserConnectionItem,
  userConnectionsApiRef,
} from './api';

interface FormDraft {
  baseUrl: string;
  username: string;
  token: string;
}

function statusChipStyle(status: ConnectionStatus) {
  if (status === 'CONNECTED') {
    return {
      backgroundColor: 'var(--bui-bg-success, rgba(46, 125, 50, 0.2))',
      color: 'var(--bui-fg-success, #4caf50)',
      fontWeight: 600,
    };
  }
  if (status === 'NOT_CONFIGURED') {
    return {
      backgroundColor: 'var(--bui-bg-neutral-2, rgba(160, 160, 160, 0.2))',
      color: 'var(--bui-fg-secondary, #b0b0b0)',
      fontWeight: 600,
    };
  }
  if (status === 'UNAVAILABLE') {
    return {
      backgroundColor: 'var(--bui-bg-warning, rgba(237, 108, 2, 0.2))',
      color: 'var(--bui-fg-warning, #ff9800)',
      fontWeight: 600,
    };
  }
  return {
    backgroundColor: 'var(--bui-bg-danger, rgba(211, 47, 47, 0.2))',
    color: 'var(--bui-fg-danger, #f44336)',
    fontWeight: 600,
  };
}

export const UserConnectionsPanel = () => {
  const api = useApi(userConnectionsApiRef);
  const highlightedProvider =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('provider')
      : null;

  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<UserConnectionItem[]>([]);
  const [drafts, setDrafts] = useState<Record<string, FormDraft>>({});
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<
    Record<string, { type: 'info' | 'error'; text: string }>
  >({});
  const [globalError, setGlobalError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setGlobalError(null);
    try {
      const data = await api.listConnections();
      setItems(data.items);
      setDrafts(prev => {
        const next: Record<string, FormDraft> = { ...prev };
        for (const item of data.items) {
          next[item.provider] = {
            baseUrl: prev[item.provider]?.baseUrl ?? item.baseUrl,
            username: prev[item.provider]?.username ?? item.username ?? '',
            token: '',
          };
        }
        return next;
      });
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    load();
  }, [load]);

  const updateDraft = (
    provider: ConnectionProviderId,
    field: keyof FormDraft,
    value: string,
  ) => {
    setDrafts(prev => ({
      ...prev,
      [provider]: {
        baseUrl: prev[provider]?.baseUrl ?? '',
        username: prev[provider]?.username ?? '',
        token: prev[provider]?.token ?? '',
        [field]: value,
      },
    }));
  };

  const handleSave = async (item: UserConnectionItem) => {
    const draft = drafts[item.provider];
    if (!draft?.token.trim()) {
      setFeedback(prev => ({
        ...prev,
        [item.provider]: {
          type: 'error',
          text: 'Enter an access token before saving.',
        },
      }));
      return;
    }

    setBusyProvider(item.provider);
    try {
      const updated = await api.saveConnection(item.provider, {
        baseUrl: draft.baseUrl || item.defaultBaseUrl,
        username: draft.username || undefined,
        token: draft.token.trim(),
      });
      setItems(prev =>
        prev.map(x => (x.provider === item.provider ? updated : x)),
      );
      updateDraft(item.provider, 'token', '');
      setFeedback(prev => ({
        ...prev,
        [item.provider]: {
          type: 'info',
          text: `Saved (${updated.maskedToken}).`,
        },
      }));
    } catch (err) {
      setFeedback(prev => ({
        ...prev,
        [item.provider]: {
          type: 'error',
          text: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      setBusyProvider(null);
    }
  };

  const handleTest = async (item: UserConnectionItem) => {
    setBusyProvider(item.provider);
    try {
      const updated = await api.testConnection(item.provider);
      setItems(prev =>
        prev.map(x => (x.provider === item.provider ? updated : x)),
      );
      setFeedback(prev => ({
        ...prev,
        [item.provider]: {
          type: updated.status === 'CONNECTED' ? 'info' : 'error',
          text: updated.testMessage ?? `Status: ${updated.status}`,
        },
      }));
    } catch (err) {
      setFeedback(prev => ({
        ...prev,
        [item.provider]: {
          type: 'error',
          text: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      setBusyProvider(null);
    }
  };

  const handleDelete = async (item: UserConnectionItem) => {
    setBusyProvider(item.provider);
    try {
      const updated = await api.deleteConnection(item.provider);
      setItems(prev =>
        prev.map(x => (x.provider === item.provider ? updated : x)),
      );
      setFeedback(prev => ({
        ...prev,
        [item.provider]: {
          type: 'info',
          text: 'Token removed.',
        },
      }));
    } catch (err) {
      setFeedback(prev => ({
        ...prev,
        [item.provider]: {
          type: 'error',
          text: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      setBusyProvider(null);
    }
  };

  return (
    <Box>
      {loading && <Progress />}

      {globalError && (
        <Paper variant="outlined" style={{ padding: 12, marginBottom: 16 }}>
          <Typography color="error" variant="body2">
            {globalError}
          </Typography>
        </Paper>
      )}

      <Grid container spacing={2}>
        {items.map(item => {
          const draft = drafts[item.provider] ?? {
            baseUrl: item.baseUrl,
            username: item.username ?? '',
            token: '',
          };
          const isBusy = busyProvider === item.provider;
          const msg = feedback[item.provider];
          const isHighlighted = highlightedProvider === item.provider;

          return (
            <Grid item xs={12} md={6} key={item.provider}>
              <Card
                variant="outlined"
                style={{
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  borderColor: isHighlighted ? '#1976d2' : undefined,
                  borderWidth: isHighlighted ? 2 : 1,
                }}
              >
                <CardContent style={{ flexGrow: 1, paddingBottom: 16 }}>
                  <Box
                    display="flex"
                    justifyContent="space-between"
                    alignItems="center"
                    style={{ gap: 8 }}
                    mb={1}
                  >
                    <Typography variant="h6">{item.label}</Typography>
                    <Chip
                      size="small"
                      label={item.status}
                      style={{ ...statusChipStyle(item.status), flexShrink: 0 }}
                    />
                  </Box>
                  <Typography
                    variant="body2"
                    color="textSecondary"
                    style={{ marginBottom: 16 }}
                  >
                    {item.description}
                  </Typography>

                  {item.configured && (
                    <Box
                      mb={2}
                      p={1.25}
                      style={{
                        borderRadius: 6,
                        backgroundColor:
                          'var(--bui-bg-neutral-1-hover, rgba(255, 255, 255, 0.05))',
                      }}
                    >
                      <Typography variant="caption" display="block">
                        Stored Token: <code>{item.maskedToken}</code>
                      </Typography>
                      {item.updatedAt && (
                        <Typography
                          variant="caption"
                          color="textSecondary"
                          display="block"
                        >
                          Updated: {new Date(item.updatedAt).toLocaleString()}
                          {item.lastVerifiedAt
                            ? ` · Last Verified: ${new Date(item.lastVerifiedAt).toLocaleString()}`
                            : ''}
                        </Typography>
                      )}
                    </Box>
                  )}

                  <Box display="flex" flexDirection="column" style={{ gap: 14 }}>
                    <TextField
                      size="small"
                      variant="outlined"
                      label="Base URL"
                      fullWidth
                      value={draft.baseUrl}
                      onChange={e =>
                        updateDraft(item.provider, 'baseUrl', e.target.value)
                      }
                    />
                    {item.requiresUsername && (
                      <TextField
                        size="small"
                        variant="outlined"
                        label="Username or Email"
                        placeholder="user@example.com"
                        fullWidth
                        value={draft.username}
                        onChange={e =>
                          updateDraft(item.provider, 'username', e.target.value)
                        }
                      />
                    )}
                    <TextField
                      size="small"
                      variant="outlined"
                      type="password"
                      label={item.configured ? 'Replace Token' : 'Access Token'}
                      placeholder={
                        item.provider === 'gitlab'
                          ? 'glpat-xxxxxxxxxxxxxxxxxxxx'
                          : 'Enter API token'
                      }
                      fullWidth
                      value={draft.token}
                      onChange={e =>
                        updateDraft(item.provider, 'token', e.target.value)
                      }
                    />
                  </Box>

                  {(msg || item.lastError) && (
                    <Box mt={1.5}>
                      <Typography
                        variant="caption"
                        color={
                          msg?.type === 'error' || (!msg && item.lastError)
                            ? 'error'
                            : 'primary'
                        }
                      >
                        {msg?.text ?? item.lastError}
                      </Typography>
                    </Box>
                  )}
                </CardContent>

                <CardActions
                  style={{
                    padding: '12px 16px',
                    gap: 8,
                    borderTop:
                      '1px solid var(--bui-border-1, rgba(255, 255, 255, 0.1))',
                  }}
                >
                  <Button
                    size="small"
                    variant="contained"
                    color="primary"
                    startIcon={<SaveIcon />}
                    disabled={isBusy}
                    onClick={() => handleSave(item)}
                  >
                    Save
                  </Button>
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={<PlayArrowIcon />}
                    disabled={isBusy || !item.configured}
                    onClick={() => handleTest(item)}
                  >
                    Test
                  </Button>
                  {item.configured && (
                    <Button
                      size="small"
                      color="secondary"
                      startIcon={<DeleteOutlineIcon />}
                      disabled={isBusy}
                      onClick={() => handleDelete(item)}
                    >
                      Remove
                    </Button>
                  )}
                </CardActions>
              </Card>
            </Grid>
          );
        })}
      </Grid>
    </Box>
  );
};

export const UserConnectionsSettingsTab = () => (
  <Box p={3} style={{ boxSizing: 'border-box', width: '100%' }}>
    <UserConnectionsPanel />
  </Box>
);

export const UserConnectionsPage = () => (
  <Page themeId="tool">
    <Header
      title="Connections"
      subtitle="Personal access tokens for external tools"
    />
    <Content>
      <UserConnectionsPanel />
    </Content>
  </Page>
);
