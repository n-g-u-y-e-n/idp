import { FetchApi } from '@backstage/frontend-plugin-api';
import {
  LOADING_DEADLINE_MS,
  LoadingDeadlineError,
  LoadingDiagnosticLogEntry,
  loadingDiagnosticsBus,
} from '@internal/shared-types';

function resolveRequestMeta(
  input: RequestInfo | URL,
  init?: RequestInit,
): { url: string; method: string } {
  if (typeof input === 'string') {
    return {
      url: input,
      method: (init?.method ?? 'GET').toUpperCase(),
    };
  }
  if (input instanceof URL) {
    return {
      url: input.toString(),
      method: (init?.method ?? 'GET').toUpperCase(),
    };
  }
  return {
    url: input.url,
    method: (init?.method ?? input.method ?? 'GET').toUpperCase(),
  };
}

function getRoute(): string {
  if (typeof window === 'undefined' || !window.location) {
    return 'unknown';
  }
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

export function wrapFetchApiWithDeadline(
  inner: FetchApi,
  deadlineMs = LOADING_DEADLINE_MS,
): FetchApi {
  return {
    async fetch(
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> {
      const { url, method } = resolveRequestMeta(input, init);
      const startedAtMs = Date.now();
      const startedAt = new Date(startedAtMs).toISOString();
      const controller = new AbortController();
      let timedOut = false;

      const callerSignal = init?.signal;
      const onCallerAbort = () => {
        if (!controller.signal.aborted) {
          controller.abort(callerSignal?.reason);
        }
      };

      if (callerSignal) {
        if (callerSignal.aborted) {
          controller.abort(callerSignal.reason);
        } else {
          callerSignal.addEventListener('abort', onCallerAbort, { once: true });
        }
      }

      const timer = setTimeout(() => {
        timedOut = true;
        if (!controller.signal.aborted) {
          controller.abort(
            new Error(`Request timed out after ${deadlineMs}ms`),
          );
        }
      }, deadlineMs);

      try {
        const res = await inner.fetch(input, {
          ...init,
          signal: controller.signal,
        });

        if (res.status >= 500) {
          const elapsedMs = Date.now() - startedAtMs;
          let responseBody: string | undefined;
          try {
            responseBody = (await res.clone().text()).slice(0, 1200) || undefined;
          } catch {
            // ignore clone read errors
          }
          loadingDiagnosticsBus.emit({
            kind: 'http-error',
            label: `${method} ${url}`,
            url,
            method,
            status: res.status,
            statusText: res.statusText,
            startedAt,
            elapsedMs,
            deadlineMs,
            message: `Backend returned HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`,
            responseBody,
          });
        }

        return res;
      } catch (err) {
        const elapsedMs = Date.now() - startedAtMs;
        if (timedOut) {
          const entry: LoadingDiagnosticLogEntry = loadingDiagnosticsBus.emit({
            kind: 'timeout',
            label: `${method} ${url}`,
            url,
            method,
            route: getRoute(),
            startedAt,
            failedAt: new Date().toISOString(),
            elapsedMs,
            deadlineMs,
            message: `Request exceeded ${Math.round(deadlineMs / 1000)}s loading deadline: ${method} ${url}`,
            stack: err instanceof Error ? err.stack : undefined,
          });
          throw new LoadingDeadlineError(entry);
        }

        const isCallerAbort = Boolean(callerSignal?.aborted);
        if (!isCallerAbort) {
          const errorObj = err instanceof Error ? err : undefined;
          loadingDiagnosticsBus.emit({
            kind: 'network-error',
            label: `${method} ${url}`,
            url,
            method,
            startedAt,
            elapsedMs,
            deadlineMs,
            message: errorObj ? errorObj.message : String(err),
            stack: errorObj?.stack,
          });
        }

        throw err;
      } finally {
        clearTimeout(timer);
        if (callerSignal) {
          callerSignal.removeEventListener('abort', onCallerAbort);
        }
      }
    },
  };
}
