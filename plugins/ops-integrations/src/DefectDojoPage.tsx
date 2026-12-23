import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AnchorButton,
  Button,
  Callout,
  Card,
  HTMLSelect,
  HTMLTable,
  InputGroup,
  Intent,
  Pre,
  ProgressBar,
  Switch,
  Tag,
} from '@blueprintjs/core';
import { useApi } from '@backstage/frontend-plugin-api';
import {
  formatUnknownErrorLog,
  LOADING_DEADLINE_MS,
  withLoadingDeadline,
} from '@internal/shared-types';
import {
  DefectDojoFinding,
  DefectDojoSummary,
  opsIntegrationsApiRef,
} from './api';

const SEVERITY_OPTIONS = ['All', 'Critical', 'High', 'Medium', 'Low'] as const;

function severityIntent(severity: string): Intent {
  const s = severity.toLowerCase();
  if (s === 'critical' || s === 'high') return Intent.DANGER;
  if (s === 'medium') return Intent.WARNING;
  if (s === 'low') return Intent.SUCCESS;
  return Intent.NONE;
}

export const DefectDojoPage = () => {
  const api = useApi(opsIntegrationsApiRef);

  const [summary, setSummary] = useState<DefectDojoSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorLog, setErrorLog] = useState<string | null>(null);

  const [searchText, setSearchText] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<string>('All');
  const [selectedSeverity, setSelectedSeverity] = useState<string>('All');
  const [overdueOnly, setOverdueOnly] = useState(false);

  const loadFindings = useCallback(async () => {
    const startedAt = Date.now();
    setLoading(true);
    setError(null);
    setErrorLog(null);
    try {
      const data = await withLoadingDeadline(api.getDefectDojoFindings(), {
        label: 'DefectDojo · Load Security Findings',
        deadlineMs: LOADING_DEADLINE_MS,
      });
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setErrorLog(
        formatUnknownErrorLog(err, {
          label: 'DefectDojo · Load Security Findings',
          elapsedMs: Date.now() - startedAt,
          deadlineMs: LOADING_DEADLINE_MS,
        }),
      );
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
      severity: 'Critical',
    },
    {
      label: 'High',
      value: summary?.counts.high ?? 0,
      severity: 'High',
    },
    {
      label: 'Medium',
      value: summary?.counts.medium ?? 0,
      severity: 'Medium',
    },
    {
      label: 'Low',
      value: summary?.counts.low ?? 0,
      severity: 'Low',
    },
    {
      label: 'Overdue SLA',
      value: summary?.overdueCount ?? 0,
      severity: null,
    },
  ];

  return (
    <div className="idp-page">
      <div className="idp-toolbar">
        <div className="idp-toolbar-left">
          <h1 className="idp-page-title">
            DefectDojo Findings ({filteredFindings.length})
          </h1>
        </div>

        <div className="idp-toolbar-right">
          <HTMLSelect
            aria-label="Filter by product"
            value={selectedProduct}
            onChange={e => setSelectedProduct(e.target.value)}
          >
            <option value="All">Product: All</option>
            {products.map(p => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </HTMLSelect>

          <HTMLSelect
            aria-label="Filter by severity"
            value={selectedSeverity}
            onChange={e => setSelectedSeverity(e.target.value)}
          >
            {SEVERITY_OPTIONS.map(opt => (
              <option key={opt} value={opt}>
                Severity: {opt}
              </option>
            ))}
          </HTMLSelect>

          <Switch
            style={{ marginBottom: 0 }}
            label="Overdue SLA only"
            checked={overdueOnly}
            onChange={e => setOverdueOnly(e.currentTarget.checked)}
          />

          <InputGroup
            size="small"
            leftIcon="search"
            placeholder="Search CVE, title, product..."
            value={searchText}
            onChange={e => setSearchText(e.target.value)}
          />

          <Button
            size="small"
            variant="outlined"
            icon="refresh"
            disabled={loading}
            onClick={loadFindings}
          >
            Refresh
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
                onClick={() => loadFindings()}
              >
                Retry
              </Button>
            </div>
          </div>
        </Callout>
      )}

      <div className="idp-kpi-grid">
        {kpiCards.map(card => {
          const isSelected =
            (card.severity !== null && selectedSeverity === card.severity) ||
            (card.severity === null && overdueOnly);
          return (
            <Card
              key={card.label}
              interactive
              className="idp-kpi-card"
              style={
                isSelected
                  ? { borderColor: 'var(--idp-accent)' }
                  : undefined
              }
              onClick={() => {
                if (card.severity) {
                  setSelectedSeverity(prev =>
                    prev === card.severity ? 'All' : card.severity!,
                  );
                } else {
                  setOverdueOnly(prev => !prev);
                }
              }}
            >
              <div className="idp-kpi-label">{card.label}</div>
              <div className="idp-kpi-value">{card.value}</div>
            </Card>
          );
        })}
      </div>

      <div className="idp-table-wrap">
        <HTMLTable compact striped>
          <thead>
            <tr>
              <th>Severity</th>
              <th>Product</th>
              <th>Title</th>
              <th>CVE</th>
              <th>Status</th>
              <th>Age</th>
              <th style={{ textAlign: 'right' }}>Link</th>
            </tr>
          </thead>
          <tbody>
            {filteredFindings.map(finding => (
              <tr key={finding.id}>
                <td>
                  <Tag minimal intent={severityIntent(finding.severity)}>
                    {finding.severity}
                  </Tag>
                </td>
                <td className="idp-mono">{finding.product}</td>
                <td>{finding.title}</td>
                <td className="idp-mono">{finding.cve ?? '—'}</td>
                <td>
                  <Tag minimal>{finding.status}</Tag>
                </td>
                <td>
                  {finding.ageDays}d{' '}
                  {finding.overdue && (
                    <Tag minimal intent="danger">
                      Overdue
                    </Tag>
                  )}
                </td>
                <td style={{ textAlign: 'right' }}>
                  {finding.url ? (
                    <AnchorButton
                      size="small"
                      variant="minimal"
                      icon="share"
                      href={finding.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    />
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            ))}
            {!loading && filteredFindings.length === 0 && (
              <tr>
                <td
                  colSpan={7}
                  style={{
                    textAlign: 'center',
                    padding: 18,
                    color: 'var(--idp-fg-muted)',
                  }}
                >
                  No DefectDojo findings matched the active filters.
                </td>
              </tr>
            )}
          </tbody>
        </HTMLTable>
      </div>
    </div>
  );
};
