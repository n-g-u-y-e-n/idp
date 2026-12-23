export const LOADING_DEADLINE_MS = 30_000;

export type LoadingDiagnosticKind =
  | 'timeout'
  | 'http-error'
  | 'network-error'
  | 'load-error';

export interface LoadingDiagnosticLogEntry {
  id: string;
  kind: LoadingDiagnosticKind;
  label: string;
  url?: string;
  method?: string;
  status?: number;
  statusText?: string;
  route: string;
  startedAt: string;
  failedAt: string;
  elapsedMs: number;
  deadlineMs?: number;
  message: string;
  responseBody?: string;
  stack?: string;
  details?: Record<string, unknown>;
}

function getCurrentRoute(): string {
  if (typeof window === 'undefined' || !window.location) {
    return 'unknown';
  }
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

let entryCounter = 0;

function nextEntryId(): string {
  entryCounter += 1;
  return `diag-${Date.now()}-${entryCounter}`;
}

export function formatLoadingDiagnosticLog(
  entry: LoadingDiagnosticLogEntry,
): string {
  const lines: string[] = [
    `[${entry.failedAt}] ${entry.kind.toUpperCase()} — ${entry.label}`,
    `Route      : ${entry.route}`,
    `Elapsed    : ${entry.elapsedMs}ms${entry.deadlineMs ? ` (deadline: ${entry.deadlineMs}ms)` : ''}`,
    `Started At : ${entry.startedAt}`,
  ];
  if (entry.method || entry.url) {
    lines.push(
      `Request    : ${entry.method ?? 'GET'} ${entry.url ?? '(unknown)'}`,
    );
  }
  if (typeof entry.status === 'number') {
    lines.push(
      `HTTP Status: ${entry.status}${entry.statusText ? ` ${entry.statusText}` : ''}`,
    );
  }
  lines.push(`Message    : ${entry.message}`);
  if (entry.responseBody) {
    lines.push(`Response   : ${entry.responseBody}`);
  }
  if (entry.details && Object.keys(entry.details).length > 0) {
    try {
      lines.push(`Details    : ${JSON.stringify(entry.details, null, 2)}`);
    } catch {
      lines.push('Details    : [unserializable]');
    }
  }
  if (entry.stack) {
    lines.push(`Stack      :\n${entry.stack}`);
  }
  return lines.join('\n');
}

export class LoadingDeadlineError extends Error {
  readonly entry: LoadingDiagnosticLogEntry;

  constructor(entry: LoadingDiagnosticLogEntry) {
    super(entry.message);
    this.name = 'LoadingDeadlineError';
    this.entry = entry;
  }

  formatDetailLog(): string {
    return formatLoadingDiagnosticLog(this.entry);
  }
}

export function formatUnknownErrorLog(
  err: unknown,
  context?: {
    label?: string;
    url?: string;
    method?: string;
    route?: string;
    elapsedMs?: number;
    deadlineMs?: number;
    details?: Record<string, unknown>;
  },
): string {
  if (err instanceof LoadingDeadlineError) {
    return err.formatDetailLog();
  }
  const now = new Date().toISOString();
  const errorObj = err instanceof Error ? err : undefined;
  const entry: LoadingDiagnosticLogEntry = {
    id: nextEntryId(),
    kind: 'load-error',
    label: context?.label ?? 'Operation failed',
    url: context?.url,
    method: context?.method,
    route: context?.route ?? getCurrentRoute(),
    startedAt: now,
    failedAt: now,
    elapsedMs: context?.elapsedMs ?? 0,
    deadlineMs: context?.deadlineMs,
    message: errorObj ? errorObj.message : String(err),
    stack: errorObj?.stack,
    details: context?.details,
  };
  return formatLoadingDiagnosticLog(entry);
}

type DiagnosticsListener = (entries: LoadingDiagnosticLogEntry[]) => void;

const MAX_DIAGNOSTIC_ENTRIES = 25;

class LoadingDiagnosticsBus {
  private entries: LoadingDiagnosticLogEntry[] = [];
  private listeners = new Set<DiagnosticsListener>();

  emit(
    input: Omit<LoadingDiagnosticLogEntry, 'id' | 'route' | 'failedAt'> & {
      id?: string;
      route?: string;
      failedAt?: string;
    },
  ): LoadingDiagnosticLogEntry {
    const entry: LoadingDiagnosticLogEntry = {
      ...input,
      id: input.id ?? nextEntryId(),
      route: input.route ?? getCurrentRoute(),
      failedAt: input.failedAt ?? new Date().toISOString(),
    };
    // Deduplicate rapid identical timeout/error bursts within 1s
    const last = this.entries[0];
    if (
      last &&
      last.kind === entry.kind &&
      last.label === entry.label &&
      last.url === entry.url &&
      last.message === entry.message &&
      Math.abs(
        new Date(entry.failedAt).getTime() - new Date(last.failedAt).getTime(),
      ) < 1000
    ) {
      return last;
    }
    this.entries = [entry, ...this.entries].slice(0, MAX_DIAGNOSTIC_ENTRIES);
    this.notify();
    return entry;
  }

  list(): LoadingDiagnosticLogEntry[] {
    return this.entries;
  }

  dismiss(id: string): void {
    const next = this.entries.filter(e => e.id !== id);
    if (next.length !== this.entries.length) {
      this.entries = next;
      this.notify();
    }
  }

  clear(): void {
    if (this.entries.length > 0) {
      this.entries = [];
      this.notify();
    }
  }

  subscribe(listener: DiagnosticsListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener(this.entries);
      } catch {
        // ignore listener errors
      }
    }
  }
}

export const loadingDiagnosticsBus = new LoadingDiagnosticsBus();

export interface LoadingDeadlineOptions {
  label: string;
  deadlineMs?: number;
  url?: string;
  method?: string;
  details?: Record<string, unknown>;
  onTimeout?: () => void;
  emitToDiagnostics?: boolean;
}

export function withLoadingDeadline<T>(
  promise: Promise<T>,
  options: LoadingDeadlineOptions,
): Promise<T> {
  const deadlineMs = options.deadlineMs ?? LOADING_DEADLINE_MS;
  const startedAtMs = Date.now();
  const startedAtIso = new Date(startedAtMs).toISOString();

  return new Promise<T>((resolve, reject) => {
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        options.onTimeout?.();
      } catch {
        // ignore abort hook errors
      }
      const elapsedMs = Date.now() - startedAtMs;
      const entry: LoadingDiagnosticLogEntry = {
        id: nextEntryId(),
        kind: 'timeout',
        label: options.label,
        url: options.url,
        method: options.method,
        route: getCurrentRoute(),
        startedAt: startedAtIso,
        failedAt: new Date().toISOString(),
        elapsedMs,
        deadlineMs,
        message: `Loading deadline of ${Math.round(deadlineMs / 1000)}s exceeded while waiting for "${options.label}"`,
        details: options.details,
        stack: new Error(`Loading deadline exceeded (${options.label})`).stack,
      };
      if (options.emitToDiagnostics !== false) {
        loadingDiagnosticsBus.emit(entry);
      }
      reject(new LoadingDeadlineError(entry));
    }, deadlineMs);

    promise.then(
      value => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      err => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}
