import { useEffect, useState } from 'react';
import { Button, Callout, Pre, Tag } from '@blueprintjs/core';
import {
  formatLoadingDiagnosticLog,
  LoadingDiagnosticLogEntry,
  loadingDiagnosticsBus,
} from '@internal/shared-types';

function resolveTitlePrefix(entry: LoadingDiagnosticLogEntry): string {
  if (entry.kind === 'timeout') {
    return `Loading deadline exceeded (${Math.round((entry.deadlineMs ?? 30_000) / 1000)}s)`;
  }
  if (entry.kind === 'http-error') {
    return `Backend error (HTTP ${entry.status ?? '5xx'})`;
  }
  return 'Loading / network error';
}

export const LoadingDiagnosticsBanner = () => {
  const [entries, setEntries] = useState<LoadingDiagnosticLogEntry[]>(() =>
    loadingDiagnosticsBus.list(),
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    setEntries(loadingDiagnosticsBus.list());
    return loadingDiagnosticsBus.subscribe(next => {
      setEntries([...next]);
    });
  }, []);

  if (entries.length === 0) {
    return null;
  }

  const latest = entries[0];
  const fullLog = entries.map(formatLoadingDiagnosticLog).join('\n\n---\n\n');

  const handleCopy = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(fullLog)
        .then(() => {
          setCopiedId(latest.id);
          setTimeout(() => setCopiedId(null), 2000);
        })
        .catch(() => undefined);
    }
  };

  const titlePrefix = resolveTitlePrefix(latest);

  return (
    <div
      data-testid="loading-diagnostics-banner"
      style={{ padding: '10px 18px 0' }}
    >
      <Callout intent="danger" icon="error" title={titlePrefix}>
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
          <Tag minimal intent="danger">
            {entries.length} {entries.length === 1 ? 'event' : 'events'}
          </Tag>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Button
              size="small"
              variant="outlined"
              icon={copiedId === latest.id ? 'tick' : 'clipboard'}
              onClick={handleCopy}
            >
              {copiedId === latest.id ? 'Copied' : 'Copy Log'}
            </Button>
            <Button
              size="small"
              variant="outlined"
              icon="refresh"
              onClick={() => window.location.reload()}
            >
              Reload
            </Button>
            <Button
              size="small"
              variant="minimal"
              icon="cross"
              aria-label="Clear diagnostic logs"
              onClick={() => loadingDiagnosticsBus.clear()}
            >
              Clear
            </Button>
          </span>
        </div>
        <Pre
          style={{
            margin: 0,
            maxHeight: 240,
            overflow: 'auto',
            fontSize: 11.5,
            lineHeight: 1.45,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
        >
          {fullLog}
        </Pre>
      </Callout>
    </div>
  );
};
