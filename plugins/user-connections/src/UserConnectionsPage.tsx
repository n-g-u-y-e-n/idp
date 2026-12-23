import { useCallback, useEffect, useState } from 'react';
import {
  Button,
  Callout,
  FormGroup,
  InputGroup,
  Intent,
  Pre,
  ProgressBar,
  Section,
  SectionCard,
  Tag,
} from '@blueprintjs/core';
import { useApi } from '@backstage/frontend-plugin-api';
import {
  ConnectionStatus,
  formatUnknownErrorLog,
  LOADING_DEADLINE_MS,
  withLoadingDeadline,
} from '@internal/shared-types';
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

function statusIntent(status: ConnectionStatus): Intent {
  if (status === 'CONNECTED') return Intent.SUCCESS;
  if (status === 'NOT_CONFIGURED') return Intent.NONE;
  if (status === 'UNAVAILABLE') return Intent.WARNING;
  return Intent.DANGER;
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
  const [globalErrorLog, setGlobalErrorLog] = useState<string | null>(null);

  const load = useCallback(async () => {
    const startedAt = Date.now();
    setLoading(true);
    setGlobalError(null);
    setGlobalErrorLog(null);
    try {
      const data = await withLoadingDeadline(api.listConnections(), {
        label: 'Connections · Load Integration Credentials',
        deadlineMs: LOADING_DEADLINE_MS,
      });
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
      setGlobalErrorLog(
        formatUnknownErrorLog(err, {
          label: 'Connections · Load Integration Credentials',
          elapsedMs: Date.now() - startedAt,
          deadlineMs: LOADING_DEADLINE_MS,
        }),
      );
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
    <div>
      {loading && <ProgressBar intent="primary" />}
      {globalError && (
        <Callout
          intent="danger"
          icon="error"
          title={globalError}
          style={{ marginBottom: 12 }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {globalErrorLog && (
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
                {globalErrorLog}
              </Pre>
            )}
            <div>
              <Button
                size="small"
                variant="outlined"
                icon="refresh"
                onClick={() => load()}
              >
                Retry
              </Button>
            </div>
          </div>
        </Callout>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
          gap: 12,
        }}
      >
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
            <Section
              key={item.provider}
              compact
              title={item.label}
              subtitle={item.description}
              style={
                isHighlighted
                  ? { border: '2px solid var(--idp-accent)' }
                  : undefined
              }
              rightElement={
                <Tag minimal intent={statusIntent(item.status)}>
                  {item.status}
                </Tag>
              }
            >
              <SectionCard padded>
                {item.configured && (
                  <Callout
                    intent="none"
                    style={{ marginBottom: 10, fontSize: 12 }}
                  >
                    <div>
                      Stored Token: <code>{item.maskedToken}</code>
                    </div>
                    {item.updatedAt && (
                      <div style={{ color: 'var(--idp-fg-muted)' }}>
                        Updated: {new Date(item.updatedAt).toLocaleString()}
                      </div>
                    )}
                  </Callout>
                )}

                <FormGroup label="Base URL">
                  <InputGroup
                    value={draft.baseUrl}
                    onChange={e =>
                      updateDraft(item.provider, 'baseUrl', e.target.value)
                    }
                  />
                </FormGroup>

                {item.requiresUsername && (
                  <FormGroup label="Username or Email">
                    <InputGroup
                      placeholder="user@example.com"
                      value={draft.username}
                      onChange={e =>
                        updateDraft(item.provider, 'username', e.target.value)
                      }
                    />
                  </FormGroup>
                )}

                <FormGroup
                  label={item.configured ? 'Replace Token' : 'Access Token'}
                >
                  <InputGroup
                    type="password"
                    placeholder={
                      item.provider === 'gitlab'
                        ? 'glpat-xxxxxxxxxxxxxxxxxxxx'
                        : 'Enter API token'
                    }
                    value={draft.token}
                    onChange={e =>
                      updateDraft(item.provider, 'token', e.target.value)
                    }
                  />
                </FormGroup>

                {(msg || item.lastError) && (
                  <Callout
                    intent={
                      msg?.type === 'error' || (!msg && item.lastError)
                        ? 'danger'
                        : 'primary'
                    }
                    style={{ marginBottom: 10, fontSize: 12 }}
                  >
                    {msg?.text ?? item.lastError}
                  </Callout>
                )}

                <div style={{ display: 'flex', gap: 6 }}>
                  <Button
                    size="small"
                    intent="primary"
                    icon="floppy-disk"
                    disabled={isBusy}
                    onClick={() => handleSave(item)}
                  >
                    Save
                  </Button>
                  <Button
                    size="small"
                    variant="outlined"
                    icon="play"
                    disabled={isBusy || !item.configured}
                    onClick={() => handleTest(item)}
                  >
                    Test
                  </Button>
                  {item.configured && (
                    <Button
                      size="small"
                      variant="minimal"
                      intent="danger"
                      icon="trash"
                      disabled={isBusy}
                      onClick={() => handleDelete(item)}
                    >
                      Remove
                    </Button>
                  )}
                </div>
              </SectionCard>
            </Section>
          );
        })}
      </div>
    </div>
  );
};

export const UserConnectionsSettingsTab = () => (
  <div style={{ padding: 14 }}>
    <UserConnectionsPanel />
  </div>
);

export const UserConnectionsPage = () => (
  <div className="idp-page">
    <UserConnectionsPanel />
  </div>
);
