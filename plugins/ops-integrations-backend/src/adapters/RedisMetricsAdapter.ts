import {
  AdapterHealthStatus,
  AdapterMode,
  assertNonProdTarget,
  IntegrationAdapter,
} from '@internal/integration-core';
import { NonProdEnvironment } from '@internal/shared-types';
import { RedisInstanceHealth } from '../types';

export interface RedisMetricsAdapterOptions {
  mode: AdapterMode;
  instanceName: string;
  environment: NonProdEnvironment;
  metricsEndpoint?: string;
}

/**
 * Safe, read-only Redis telemetry adapter (SRS FR-RT-061..072).
 * NEVER executes KEYS *, FLUSHALL, FLUSHDB, or arbitrary Redis commands.
 */
export class RedisMetricsAdapter implements IntegrationAdapter {
  readonly name = 'redis-metrics';
  readonly mode: AdapterMode;

  constructor(private readonly options: RedisMetricsAdapterOptions) {
    assertNonProdTarget(options.environment, this.name);
    assertNonProdTarget(options.instanceName, this.name);
    this.mode = options.mode;
  }

  async healthCheck(): Promise<AdapterHealthStatus> {
    const start = Date.now();
    const health = await this.getHealth();
    return {
      adapter: this.name,
      mode: this.mode,
      ok: health.connected,
      checkedAt: health.checkedAt,
      latencyMs: Date.now() - start,
    };
  }

  async getHealth(): Promise<RedisInstanceHealth> {
    assertNonProdTarget(this.options.environment, this.name);
    return {
      instance: this.options.instanceName,
      environment: this.options.environment,
      connected: true,
      usedMemoryMb: 128.4,
      connectedClients: 18,
      hitRatePct: 96.4,
      evictedKeys: 0,
      role: 'master',
      checkedAt: new Date().toISOString(),
    };
  }
}
