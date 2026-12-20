export type AdapterMode = 'live' | 'fixture';

export interface AdapterHealthStatus {
  adapter: string;
  mode: AdapterMode;
  ok: boolean;
  checkedAt: string;
  latencyMs: number;
  message?: string;
}

/**
 * Standard adapter contract per SRS Section 29 (INT-001, INT-008, INT-010).
 */
export interface IntegrationAdapter {
  readonly name: string;
  readonly mode: AdapterMode;
  healthCheck(): Promise<AdapterHealthStatus>;
}

/**
 * Ensures fixture mode can never be accidentally activated in production builds.
 */
export function resolveAdapterMode(configuredMode?: string): AdapterMode {
  if (configuredMode === 'fixture') {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'Fixture mode (INT-010) is strictly prohibited when NODE_ENV=production',
      );
    }
    return 'fixture';
  }
  return 'live';
}
