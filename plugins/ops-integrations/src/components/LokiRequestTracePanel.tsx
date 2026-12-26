import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  AnchorButton,
  Button,
  Callout,
  HTMLSelect,
  HTMLTable,
  InputGroup,
  Intent,
  ProgressBar,
  Section,
  SectionCard,
  Tag,
} from '@blueprintjs/core';
import { useApi } from '@backstage/frontend-plugin-api';
import {
  LokiEnterpriseLayer,
  LokiRecentRequestSummary,
  LokiRequestTraceResult,
  opsIntegrationsApiRef,
} from '../api';

export interface LokiRequestTracePanelProps {
  initialRequestId?: string;
}

function layerIntent(layer: LokiEnterpriseLayer): Intent {
  if (layer === 'L1 Edge' || layer === 'L2 Channel') return Intent.PRIMARY;
  if (layer === 'L3 Composite' || layer === 'L4 Atomic') return Intent.SUCCESS;
  if (layer === 'L6 DevEx / AI') return Intent.WARNING;
  return Intent.NONE;
}

function statusIntent(status?: number): Intent {
  if (!status) return Intent.NONE;
  if (status >= 500) return Intent.DANGER;
  if (status >= 400) return Intent.WARNING;
  return Intent.SUCCESS;
}

export const LokiRequestTracePanel = ({
  initialRequestId = '',
}: LokiRequestTracePanelProps) => {
  const api = useApi(opsIntegrationsApiRef);
  const [requestIdInput, setRequestIdInput] = useState(initialRequestId);
  const [lookbackMinutes, setLookbackMinutes] = useState(60);
  const [recentIds, setRecentIds] = useState<LokiRecentRequestSummary[]>([]);
  const [loadingRecent, setLoadingRecent] = useState(false);

  const [trace, setTrace] = useState<LokiRequestTraceResult | null>(null);
  const [loadingTrace, setLoadingTrace] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runTrace = useCallback(
    async (idToTrace: string, minutes = lookbackMinutes) => {
      const cleaned = idToTrace.trim();
      if (!cleaned) return;
      setRequestIdInput(cleaned);
      setLoadingTrace(true);
      setError(null);
      try {
        const result = await api.traceByRequestId({
          requestId: cleaned,
          lookbackMinutes: minutes,
        });
        setTrace(result);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingTrace(false);
      }
    },
    [api, lookbackMinutes],
  );

  const loadRecent = useCallback(async () => {
    setLoadingRecent(true);
    try {
      const items = await api.listRecentRequestIds({ windowMinutes: 30 });
      setRecentIds(items);
    } catch {
      setRecentIds([]);
    } finally {
      setLoadingRecent(false);
    }
  }, [api]);

  useEffect(() => {
    loadRecent();
  }, [loadRecent]);

  useEffect(() => {
    if (initialRequestId) {
      runTrace(initialRequestId);
    }
  }, [initialRequestId, runTrace]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    runTrace(requestIdInput);
  };

  return (
    <Section
      compact
      title="Trace by x-request-id"
      rightElement={
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {trace?.grafanaExploreUrl && (
            <AnchorButton
              size="small"
              variant="minimal"
              icon="share"
              href={trace.grafanaExploreUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Grafana Explore
            </AnchorButton>
          )}
          <Button
            size="small"
            variant="minimal"
            icon="refresh"
            loading={loadingRecent}
            onClick={() => loadRecent()}
          />
        </div>
      }
    >
      <SectionCard padded>
        <form
          onSubmit={handleSubmit}
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            marginBottom: recentIds.length > 0 || trace ? 10 : 0,
          }}
        >
          <InputGroup
            leftIcon="search"
            placeholder="Paste x-request-id..."
            value={requestIdInput}
            onChange={e => setRequestIdInput(e.target.value)}
            style={{ minWidth: 280, flex: 1 }}
          />
          <HTMLSelect
            aria-label="Trace lookback window"
            value={lookbackMinutes}
            onChange={e => setLookbackMinutes(Number(e.target.value))}
          >
            <option value={15}>15m</option>
            <option value={60}>1h</option>
            <option value={360}>6h</option>
            <option value={1440}>24h</option>
          </HTMLSelect>
          <Button
            type="submit"
            intent="primary"
            icon="path-search"
            loading={loadingTrace}
            disabled={!requestIdInput.trim()}
          >
            Trace
          </Button>
        </form>

        {recentIds.length > 0 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 6,
              marginBottom: 10,
            }}
          >
            <span style={{ fontSize: 11, color: 'var(--idp-fg-muted)' }}>
              Recent:
            </span>
            {recentIds.slice(0, 6).map(item => (
              <Tag
                key={item.requestId}
                interactive
                minimal
                intent={statusIntent(item.statusCode)}
                onClick={() => runTrace(item.requestId)}
              >
                <span className="idp-mono">{item.requestId}</span>
                {item.statusCode ? ` · ${item.statusCode}` : ''}
              </Tag>
            ))}
          </div>
        )}

        {loadingTrace && <ProgressBar intent="primary" />}

        {error && (
          <Callout intent="danger" icon="error" style={{ marginTop: 8 }}>
            {error}
          </Callout>
        )}

        {trace?.warning && (
          <Callout intent="warning" icon="warning-sign" style={{ marginTop: 8 }}>
            {trace.warning}
          </Callout>
        )}

        {trace && !loadingTrace && (
          <div style={{ marginTop: 10 }}>
            {trace.layersTouched.length > 0 && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 8,
                  marginBottom: 8,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {trace.layersTouched.map((layer, idx) => (
                    <span
                      key={layer}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    >
                      {idx > 0 && <span>➔</span>}
                      <Tag minimal intent={layerIntent(layer)}>
                        {layer}
                      </Tag>
                    </span>
                  ))}
                </div>
                <span className="idp-mono" style={{ fontSize: 11.5, color: 'var(--idp-fg-secondary)' }}>
                  {trace.totalHops} hop{trace.totalHops === 1 ? '' : 's'}
                </span>
              </div>
            )}

            <div className="idp-table-wrap">
              <HTMLTable compact striped>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Time</th>
                    <th>Layer</th>
                    <th>Service / Pod</th>
                    <th>Status</th>
                    <th>Latency</th>
                    <th>Log</th>
                  </tr>
                </thead>
                <tbody>
                  {trace.hops.map((hop, idx) => (
                    <tr key={`${hop.timestamp}-${hop.pod}-${idx}`}>
                      <td className="idp-mono">{idx + 1}</td>
                      <td className="idp-mono" style={{ whiteSpace: 'nowrap' }}>
                        {hop.timestamp.slice(11, 23)}
                      </td>
                      <td>
                        <Tag minimal intent={layerIntent(hop.layer)}>
                          {hop.layer}
                        </Tag>
                      </td>
                      <td className="idp-mono">
                        <div>
                          <strong>{hop.namespace}</strong>/{hop.app}
                        </div>
                        <div style={{ fontSize: 10.5, color: 'var(--idp-fg-muted)' }}>
                          {hop.pod} ({hop.container})
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          {hop.statusCode !== undefined && (
                            <Tag minimal intent={statusIntent(hop.statusCode)}>
                              {hop.method ? `${hop.method} ` : ''}
                              {hop.statusCode}
                            </Tag>
                          )}
                          {hop.responseFlags && (
                            <Tag minimal intent="warning">
                              {hop.responseFlags}
                            </Tag>
                          )}
                        </div>
                      </td>
                      <td className="idp-mono" style={{ whiteSpace: 'nowrap' }}>
                        {hop.durationMs !== undefined ? `${hop.durationMs}ms` : '—'}
                      </td>
                      <td
                        className="idp-mono"
                        style={{
                          fontSize: 11,
                          maxWidth: 460,
                          wordBreak: 'break-word',
                        }}
                      >
                        {hop.message}
                      </td>
                    </tr>
                  ))}
                  {trace.hops.length === 0 && (
                    <tr>
                      <td
                        colSpan={7}
                        style={{
                          textAlign: 'center',
                          padding: 16,
                          color: 'var(--idp-fg-muted)',
                        }}
                      >
                        No hops found for <code>{trace.requestId}</code> in the
                        last {trace.lookbackMinutes}m.
                      </td>
                    </tr>
                  )}
                </tbody>
              </HTMLTable>
            </div>
          </div>
        )}
      </SectionCard>
    </Section>
  );
};
