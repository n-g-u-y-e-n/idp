import { IdpIntegrationError } from './errors';

export type CircuitState = 'closed' | 'open' | 'half-open';

export interface CircuitBreakerOptions {
  name: string;
  failureThreshold?: number;
  resetTimeoutMs?: number;
}

export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private failures = 0;
  private openedAt = 0;
  private readonly failureThreshold: number;
  private readonly resetTimeoutMs: number;
  readonly name: string;

  constructor(options: CircuitBreakerOptions) {
    this.name = options.name;
    this.failureThreshold = options.failureThreshold ?? 5;
    this.resetTimeoutMs = options.resetTimeoutMs ?? 30_000;
  }

  getState(): CircuitState {
    if (
      this.state === 'open' &&
      Date.now() - this.openedAt >= this.resetTimeoutMs
    ) {
      this.state = 'half-open';
    }
    return this.state;
  }

  canExecute(): boolean {
    const current = this.getState();
    return current === 'closed' || current === 'half-open';
  }

  recordSuccess(): void {
    this.failures = 0;
    this.state = 'closed';
  }

  recordFailure(): void {
    this.failures += 1;
    if (this.failures >= this.failureThreshold) {
      this.state = 'open';
      this.openedAt = Date.now();
    }
  }
}

export interface ResilientExecutorOptions {
  upstream: string;
  timeoutMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  circuitBreaker?: CircuitBreaker;
}

/**
 * Executes read-only upstream calls with timeout (NFR-PER-010), bounded exponential retry
 * (NFR-HA-011), and circuit breaking (NFR-HA-010).
 */
export class ResilientExecutor {
  private readonly upstream: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly breaker: CircuitBreaker;

  constructor(options: ResilientExecutorOptions) {
    this.upstream = options.upstream;
    this.timeoutMs = options.timeoutMs ?? 5_000;
    this.maxRetries = options.maxRetries ?? 2;
    this.baseDelayMs = options.baseDelayMs ?? 150;
    this.breaker =
      options.circuitBreaker ?? new CircuitBreaker({ name: options.upstream });
  }

  async executeRead<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (!this.breaker.canExecute()) {
      throw new IdpIntegrationError({
        code: 'UPSTREAM_UNAVAILABLE',
        message: `Circuit breaker is open for upstream "${this.upstream}"`,
        upstream: this.upstream,
        retryable: true,
      });
    }

    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const result = await fn(controller.signal);
        clearTimeout(timer);
        this.breaker.recordSuccess();
        return result;
      } catch (err) {
        clearTimeout(timer);
        lastError = err;
        const isTimeout = controller.signal.aborted;
        const normalized =
          err instanceof IdpIntegrationError
            ? err
            : new IdpIntegrationError({
                code: isTimeout ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
                message: isTimeout
                  ? `Upstream "${this.upstream}" timed out after ${this.timeoutMs}ms`
                  : `Upstream "${this.upstream}" request failed: ${
                      err instanceof Error ? err.message : String(err)
                    }`,
                upstream: this.upstream,
                retryable: true,
                cause: err,
              });

        if (!normalized.retryable || attempt === this.maxRetries) {
          this.breaker.recordFailure();
          throw normalized;
        }
        const delayMs = this.baseDelayMs * Math.pow(2, attempt);
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
    }

    this.breaker.recordFailure();
    throw lastError;
  }
}
