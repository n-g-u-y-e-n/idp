import {
  decodeMaybeBase64Pem,
  encodeBase64Pem,
  loadPortalK8sClustersFromDb,
  mergeNonProdClusters,
  parsePortalK8sClusterRow,
} from './portalK8sClusters';

describe('portalK8sClusters', () => {
  const samplePem =
    '-----BEGIN CERTIFICATE-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A\n-----END CERTIFICATE-----';
  const samplePemBase64 = Buffer.from(samplePem, 'utf8').toString('base64');

  it('normalizes raw PEM and base64 PEM consistently', () => {
    expect(decodeMaybeBase64Pem(samplePem)).toBe(samplePem);
    expect(decodeMaybeBase64Pem(samplePemBase64)).toBe(samplePem);
    expect(encodeBase64Pem(samplePem)).toBe(samplePemBase64);
    expect(encodeBase64Pem(samplePemBase64)).toBe(samplePemBase64);
  });

  it('parses direct service account cluster rows', () => {
    const parsed = parsePortalK8sClusterRow({
      cluster_key: 'k8s-uat-primary',
      display_name: 'UAT Primary Cluster',
      api_server: 'https://198.51.100.20:6443/',
      auth_type: 'service_account',
      token: 'eyJhbGciOiJSUzI1NiJ9.token',
      ca_cert: samplePem,
      skip_tls_verify: false,
      default_namespace: 'middleware',
    });

    expect(parsed).toEqual({
      name: 'k8s-uat-primary',
      title: 'UAT Primary Cluster',
      url: 'https://198.51.100.20:6443',
      authType: 'service_account',
      serviceAccountToken: 'eyJhbGciOiJSUzI1NiJ9.token',
      clientCert: undefined,
      clientKey: undefined,
      caData: samplePemBase64,
      skipTLSVerify: false,
      defaultNamespace: 'middleware',
      environment: 'uat',
      meshNamespaces: undefined,
      source: 'portal-db',
    });
  });

  it('parses kubeconfig YAML with x509 client certs and context selection', () => {
    const clientCertPem =
      '-----BEGIN CERTIFICATE-----\nCLIENTCERT\n-----END CERTIFICATE-----';
    const clientKeyPem =
      '-----BEGIN PRIVATE KEY-----\nCLIENTKEY\n-----END PRIVATE KEY-----';

    const kubeconfig = [
      'apiVersion: v1',
      'kind: Config',
      'current-context: dev-ctx',
      'clusters:',
      '  - name: dev-cluster',
      '    cluster:',
      '      server: https://k8s-dev.example.com:6443',
      `      certificate-authority-data: ${samplePemBase64}`,
      '  - name: sit-cluster',
      '    cluster:',
      '      server: https://k8s-sit.example.com:6443',
      '      insecure-skip-tls-verify: true',
      'contexts:',
      '  - name: dev-ctx',
      '    context:',
      '      cluster: dev-cluster',
      '      user: dev-user',
      '      namespace: dev-ns',
      '  - name: sit-ctx',
      '    context:',
      '      cluster: sit-cluster',
      '      user: sit-user',
      '      namespace: sit-ns',
      'users:',
      '  - name: dev-user',
      '    user:',
      '      token: dev-token',
      '  - name: sit-user',
      '    user:',
      `      client-certificate-data: ${Buffer.from(clientCertPem).toString('base64')}`,
      `      client-key-data: ${Buffer.from(clientKeyPem).toString('base64')}`,
    ].join('\n');

    const parsed = parsePortalK8sClusterRow({
      cluster_key: 'k8s-sit-01',
      display_name: 'SIT Cluster',
      context_name: 'sit-ctx',
      kubeconfig,
    });

    expect(parsed).toMatchObject({
      name: 'k8s-sit-01',
      title: 'SIT Cluster',
      url: 'https://k8s-sit.example.com:6443',
      clientCert: clientCertPem,
      clientKey: clientKeyPem,
      skipTLSVerify: true,
      defaultNamespace: 'sit-ns',
      environment: 'sit',
    });
  });

  it('skips rows with missing or invalid URLs', () => {
    const warn = jest.fn();
    expect(
      parsePortalK8sClusterRow(
        { cluster_key: 'broken', display_name: 'Broken', api_server: 'not-a-url' },
        { warn },
      ),
    ).toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });

  it('deduplicates multiple contexts per cluster preferring is_default', async () => {
    const rows = [
      {
        cluster_key: 'k8s-uat-1',
        display_name: 'UAT 1',
        api_server: 'https://uat1.internal:6443',
        token: 'tok-1',
        context_name: 'ctx-a',
        namespace: 'ns-a',
        is_default: false,
      },
      {
        cluster_key: 'k8s-uat-1',
        display_name: 'UAT 1',
        api_server: 'https://uat1.internal:6443',
        token: 'tok-1',
        context_name: 'ctx-b',
        namespace: 'ns-b',
        is_default: true,
      },
      {
        cluster_key: 'k8s-prod-1',
        display_name: 'Prod 1',
        api_server: 'https://prod1.internal:6443',
        token: 'tok-prod',
        context_name: null,
        namespace: null,
        is_default: null,
      },
    ];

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

    const fakeDb = {
      client: { config: { client: 'pg' } },
      withSchema: jest.fn().mockReturnValue(chain),
    } as any;

    const clusters = await loadPortalK8sClustersFromDb(fakeDb);
    expect(fakeDb.withSchema).toHaveBeenCalledWith('public');
    expect(clusters).toHaveLength(2);
    expect(clusters[0]).toMatchObject({
      name: 'k8s-uat-1',
      defaultNamespace: 'ns-b',
      environment: 'uat',
    });
    expect(clusters[1]).toMatchObject({
      name: 'k8s-prod-1',
      environment: 'prod',
    });

    const nonProd = mergeNonProdClusters([], clusters);
    expect(nonProd).toHaveLength(1);
    expect(nonProd[0].name).toBe('k8s-uat-1');
  });

  it('returns empty list gracefully when table does not exist (42P01)', async () => {
    const chain: Record<string, jest.Mock> = {
      from: jest.fn(),
      leftJoin: jest.fn(),
      where: jest.fn(),
      orderBy: jest.fn(),
      select: jest.fn().mockRejectedValue(
        Object.assign(new Error('relation "public.portal_k8s_clusters" does not exist'), {
          code: '42P01',
        }),
      ),
    };
    chain.from.mockReturnValue(chain);
    chain.leftJoin.mockReturnValue(chain);
    chain.where.mockReturnValue(chain);
    chain.orderBy.mockReturnValue(chain);

    const fakeDb = {
      client: { config: { client: 'pg' } },
      withSchema: jest.fn().mockReturnValue(chain),
    } as any;

    const warn = jest.fn();
    const clusters = await loadPortalK8sClustersFromDb(fakeDb, { warn });
    expect(clusters).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });
});
