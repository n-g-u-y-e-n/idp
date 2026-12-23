import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  LOADING_DEADLINE_MS,
  LoadingDeadlineError,
  loadingDiagnosticsBus,
  withLoadingDeadline,
} from '@internal/shared-types';
import { wrapFetchApiWithDeadline } from './deadlineFetchApi';
import { LoadingDiagnosticsBanner } from './LoadingDiagnosticsBanner';

describe('30s loading deadline & UI diagnostics log', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    loadingDiagnosticsBus.clear();
  });

  afterEach(() => {
    jest.useRealTimers();
    loadingDiagnosticsBus.clear();
  });

  it('uses a 30s default loading deadline constant', () => {
    expect(LOADING_DEADLINE_MS).toBe(30_000);
  });

  it('aborts hung fetchApi requests at the 30s deadline and outputs detail log on the UI', async () => {
    let aborted = false;
    const hangingFetch = {
      fetch: jest.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            aborted = true;
            reject(new Error('Aborted'));
          });
        });
      }),
    };

    const fetchApi = wrapFetchApiWithDeadline(hangingFetch);
    render(<LoadingDiagnosticsBanner />);
    expect(
      screen.queryByTestId('loading-diagnostics-banner'),
    ).not.toBeInTheDocument();

    const pending = fetchApi.fetch('http://localhost:7007/api/catalog/entities');
    const caught = pending.catch(err => err);

    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });

    const err = await caught;
    expect(aborted).toBe(true);
    expect(err).toBeInstanceOf(LoadingDeadlineError);

    const banner = screen.getByTestId('loading-diagnostics-banner');
    expect(banner).toBeInTheDocument();
    expect(banner).toHaveTextContent(/Loading deadline exceeded \(30s\)/i);
    expect(banner).toHaveTextContent(
      /GET http:\/\/localhost:7007\/api\/catalog\/entities/,
    );
    expect(banner).toHaveTextContent(/deadline: 30000ms/);

    fireEvent.click(screen.getByLabelText('Clear diagnostic logs'));
    expect(
      screen.queryByTestId('loading-diagnostics-banner'),
    ).not.toBeInTheDocument();
  });

  it('rejects hanging promises via withLoadingDeadline and emits diagnostics', async () => {
    const neverResolving = new Promise<string>(() => undefined);
    const pending = withLoadingDeadline(neverResolving, {
      label: 'Home · Jira Worklog Stats (7d)',
      deadlineMs: 30_000,
    });
    const caught = pending.catch(err => err);

    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });

    const err = await caught;
    expect(err).toBeInstanceOf(LoadingDeadlineError);
    expect(loadingDiagnosticsBus.list()).toHaveLength(1);
    expect(loadingDiagnosticsBus.list()[0].label).toBe(
      'Home · Jira Worklog Stats (7d)',
    );
  });
});
