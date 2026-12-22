import { ANNOTATION_KUBERNETES_AUTH_PROVIDER } from '@backstage/plugin-kubernetes-common';
import type {
  ClusterDetails,
  KubernetesClustersSupplier,
} from '@backstage/plugin-kubernetes-node';
import {
  PORTAL_DB_X509_AUTH_PROVIDER,
  PortalDbClusterSupplier,
  PortalDbX509AuthStrategy,
  toBackstageClusterDetails,
} from './index';

function createMockLogger() {
  return {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    child: jest.fn().mockReturnThis(),
  } as any;
}

function createFakeKnex(rows: any[]) {
  const chain: Record<string, jest.Mock> = {
    from: jest.fn(),
    leftJoin: jest.fn(),
    where: jest.fn(),
    orderBy: jest.fn(),
    select: jest.fn().mockResolvedValue(rows),
  };
  chain.from.mockReturnValue(chain);
  chain.leftJoin.mockReturnValue(chain);
  chain.where.mockReturnValue(chain);
  chain.orderBy.mockReturnValue(chain);

  return {
    db: {
      client: { config: { client: 'pg' } },
      withSchema: jest.fn().mockReturnValue(chain),
    } as any,
    select: chain.select,
  };
}

describe('kubernetes-backend-module-portal-db', () => {
  describe('PortalDbX509AuthStrategy', () => {
    const strategy = new PortalDbX509AuthStrategy();

    it('returns x509 credentials and never leaks keys in presentAuthMetadata', async () => {
      const authMetadata = {
        [ANNOTATION_KUBERNETES_AUTH_PROVIDER]: PORTAL_DB_X509_AUTH_PROVIDER,
        clientCert: '-----BEGIN CERTIFICATE-----\nCERT\n-----END CERTIFICATE-----',
        clientKey: '-----BEGIN PRIVATE KEY-----\nKEY\n-----END PRIVATE KEY-----',
      };

      expect(strategy.validateCluster(authMetadata)).toEqual([]);
      expect(strategy.presentAuthMetadata(authMetadata)).toEqual({});

      const cred = await strategy.getCredential({
        name: 'cluster-x509',
        url: 'https://k8s.internal:6443',
        authMetadata,
      });

      expect(cred).toEqual({
        type: 'x509 client certificate',
        cert: authMetadata.clientCert,
        key: authMetadata.clientKey,
      });
    });

    it('reports validation errors when cert or key is missing', () => {
      expect(strategy.validateCluster({})).toHaveLength(2);
    });
  });

  describe('toBackstageClusterDetails', () => {
    it('maps service account token clusters', () => {
      const details = toBackstageClusterDetails({
        name: 'k8s-uat-1',
        title: 'UAT 1',
        url: 'https://uat1.internal:6443',
        authType: 'service_account',
        serviceAccountToken: 'sa-token',
        caData: 'Q0FEQVRB',
        skipTLSVerify: false,
        source: 'portal-db',
      });

      expect(details).toEqual({
        name: 'k8s-uat-1',
        title: 'UAT 1',
        url: 'https://uat1.internal:6443',
        caData: 'Q0FEQVRB',
        skipTLSVerify: false,
        authMetadata: {
          [ANNOTATION_KUBERNETES_AUTH_PROVIDER]: 'serviceAccount',
          serviceAccountToken: 'sa-token',
        },
      });
    });

    it('maps x509 client cert clusters', () => {
      const details = toBackstageClusterDetails({
        name: 'k8s-prod-1',
        title: 'Prod 1',
        url: 'https://prod1.internal:6443',
        authType: 'kubeconfig',
        clientCert: 'CERT-PEM',
        clientKey: 'KEY-PEM',
        skipTLSVerify: true,
        source: 'portal-db',
      });

      expect(details.authMetadata).toEqual({
        [ANNOTATION_KUBERNETES_AUTH_PROVIDER]: 'x509',
        clientCert: 'CERT-PEM',
        clientKey: 'KEY-PEM',
      });
      expect(details.skipTLSVerify).toBe(true);
    });
  });

  describe('PortalDbClusterSupplier', () => {
    it('merges config and DB clusters with config precedence and TTL caching', async () => {
      let currentTime = 1_000;
      const yamlCluster: ClusterDetails = {
        name: 'k8s-uat-1',
        title: 'YAML Override UAT 1',
        url: 'https://override.internal:6443',
        authMetadata: {
          [ANNOTATION_KUBERNETES_AUTH_PROVIDER]: 'serviceAccount',
          serviceAccountToken: 'yaml-token',
        },
      };
      const defaultSupplier: KubernetesClustersSupplier = {
        getClusters: jest.fn().mockResolvedValue([yamlCluster]),
      };

      const { db, select } = createFakeKnex([
        {
          cluster_key: 'k8s-uat-1',
          display_name: 'DB UAT 1',
          api_server: 'https://db-uat1.internal:6443',
          token: 'db-token-1',
        },
        {
          cluster_key: 'k8s-uat-2',
          display_name: 'DB UAT 2',
          api_server: 'https://db-uat2.internal:6443',
          token: 'db-token-2',
        },
      ]);

      const supplier = new PortalDbClusterSupplier({
        defaultSupplier,
        getDb: jest.fn().mockResolvedValue(db),
        logger: createMockLogger(),
        refreshIntervalMs: 30_000,
        now: () => currentTime,
      });

      const creds = {} as any;
      const first = await supplier.getClusters({ credentials: creds });
      expect(first.map(c => c.name)).toEqual(['k8s-uat-1', 'k8s-uat-2']);
      expect(first[0].url).toBe('https://override.internal:6443');
      expect(select).toHaveBeenCalledTimes(1);

      // Within TTL: served from cache
      currentTime += 10_000;
      await supplier.getClusters({ credentials: creds });
      expect(select).toHaveBeenCalledTimes(1);

      // Past TTL: refreshes from DB
      currentTime += 25_000;
      await supplier.getClusters({ credentials: creds });
      expect(select).toHaveBeenCalledTimes(2);
    });
  });
});
