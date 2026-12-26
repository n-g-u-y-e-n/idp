import {
  assertNonProdTarget,
  CircuitBreaker,
  DEFAULT_EXCLUDED_NAMESPACES,
  IdpIntegrationError,
  isIstioWaypointDeployment,
  isProdIdentifier,
  REDACTED_VALUE,
  redactRecord,
  redactUrl,
  ResilientExecutor,
  resolveAdapterMode,
} from './index';

describe('integration-core', () => {
  describe('Istio mesh brownfield filters', () => {
    it('excludes istio-system, istio-ingress, and external-sim from brownfield discovery', () => {
      expect(DEFAULT_EXCLUDED_NAMESPACES.has('istio-system')).toBe(true);
      expect(DEFAULT_EXCLUDED_NAMESPACES.has('istio-ingress')).toBe(true);
      expect(DEFAULT_EXCLUDED_NAMESPACES.has('external-sim')).toBe(true);
    });

    it('detects auto-provisioned Istio Waypoint deployments accurately', () => {
      expect(
        isIstioWaypointDeployment({
          metadata: {
            name: 'waypoint',
            namespace: 'atomic-layer',
            labels: {
              'gateway.networking.k8s.io/gateway-class-name': 'istio-waypoint',
              'gateway.networking.k8s.io/gateway-name': 'waypoint',
            },
          },
        }),
      ).toBe(true);

      expect(
        isIstioWaypointDeployment({
          metadata: {
            name: 'core-ledger-atomic',
            namespace: 'atomic-layer',
            labels: { app: 'core-ledger-atomic' },
          },
        }),
      ).toBe(false);
    });
  });

  describe('NonProdGuard', () => {
    it('identifies production identifiers accurately', () => {
      expect(isProdIdentifier('aks-sea-pta-prd-01')).toBe(true);
      expect(isProdIdentifier('app-prod-k8s')).toBe(true);
      expect(isProdIdentifier('production')).toBe(true);
      expect(isProdIdentifier('app-uat-k8s')).toBe(false);
      expect(isProdIdentifier('sit-payment')).toBe(false);
      expect(isProdIdentifier('dev-cluster')).toBe(false);
    });

    it('throws POLICY_VIOLATION for production targets', () => {
      expect(() =>
        assertNonProdTarget('app-prd-cluster', 'uat-k8s'),
      ).toThrow(IdpIntegrationError);
      expect(() =>
        assertNonProdTarget('app-uat-cluster', 'uat-k8s'),
      ).not.toThrow();
    });
  });

  describe('SecretRedactor', () => {
    it('redacts sensitive keys and inline credentials in URLs', () => {
      const redacted = redactRecord({
        'spring.datasource.url': 'postgresql://appuser:s3cr3t@db.uat.internal:5432/billing',
        'spring.datasource.password': 'super-secret-password',
        'kafka.bootstrap.servers': 'kafka-uat-01:9092',
        't24.api_key': 'tok_12345',
      });

      expect(redacted['spring.datasource.password']).toBe(REDACTED_VALUE);
      expect(redacted['t24.api_key']).toBe(REDACTED_VALUE);
      expect(redacted['spring.datasource.url']).toBe(
        `postgresql://appuser:${REDACTED_VALUE}@db.uat.internal:5432/billing`,
      );
      expect(redacted['kafka.bootstrap.servers']).toBe('kafka-uat-01:9092');
      expect(redactUrl('https://user:pass@gitlab.example.com/repo.git')).toContain(
        REDACTED_VALUE,
      );
    });
  });

  describe('ResilientExecutor & CircuitBreaker', () => {
    it('retries transient failures and opens circuit after threshold', async () => {
      const breaker = new CircuitBreaker({
        name: 'test-upstream',
        failureThreshold: 1,
        resetTimeoutMs: 60_000,
      });
      const exec = new ResilientExecutor({
        upstream: 'test-upstream',
        maxRetries: 1,
        baseDelayMs: 5,
        timeoutMs: 100,
        circuitBreaker: breaker,
      });

      let calls = 0;
      await expect(
        exec.executeRead(async () => {
          calls += 1;
          throw new Error('boom');
        }),
      ).rejects.toThrow(IdpIntegrationError);

      expect(calls).toBe(2);
      expect(breaker.getState()).toBe('open');
      await expect(exec.executeRead(async () => 'ok')).rejects.toThrow(
        /Circuit breaker is open/,
      );
    });
  });

  describe('resolveAdapterMode', () => {
    const prevEnv = process.env.NODE_ENV;
    afterEach(() => {
      process.env.NODE_ENV = prevEnv;
    });

    it('rejects fixture mode in production', () => {
      process.env.NODE_ENV = 'production';
      expect(() => resolveAdapterMode('fixture')).toThrow(/prohibited/);
    });
  });
});
