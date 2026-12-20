import { IDP_ANNOTATIONS } from '@internal/shared-types';
import { mapUatClusterSnapshot, UatK8sEntityProvider } from './index';
import { UatClusterSnapshot } from './types';

describe('catalog-provider-uat-k8s', () => {
  const sampleSnapshot: UatClusterSnapshot = {
    clusterName: 'ocb-uat-k8s',
    collectedAt: '2026-12-20T04:00:00.000Z',
    deployments: [
      {
        name: 'current-account',
        namespace: 'integration-uat',
        labels: { 'argocd.argoproj.io/instance': 'current-account-uat' },
        annotations: {},
        image: 'registry.ocb.vn/composite/current-account:1.14.2-uat',
        replicas: 2,
        readyReplicas: 2,
        hasReadinessProbe: true,
        hasResourceLimits: true,
        envConfigMapRefs: ['current-account-config'],
      },
      {
        name: 't24-adapter',
        namespace: 'integration-uat',
        labels: { 'argocd.argoproj.io/instance': 't24-adapter-uat' },
        annotations: {},
        image: 'registry.ocb.vn/atomic/t24-adapter:2.3.0-uat',
        replicas: 2,
        readyReplicas: 2,
        hasReadinessProbe: true,
        hasResourceLimits: true,
        envConfigMapRefs: ['t24-adapter-config'],
      },
    ],
    services: [
      { name: 'current-account', namespace: 'integration-uat', selector: {}, ports: [8080] },
      { name: 't24-adapter', namespace: 'integration-uat', selector: {}, ports: [8080] },
    ],
    configMaps: [
      {
        name: 'current-account-config',
        namespace: 'integration-uat',
        data: {
          't24.adapter.url': 'http://t24-adapter.integration-uat.svc.cluster.local:8080',
          'db.password': 'MUST_BE_REDACTED',
        },
      },
      {
        name: 't24-adapter-config',
        namespace: 'integration-uat',
        data: {
          'temenos.t24.endpoint': 'https://t24-core.uat.ocb.vn/api',
        },
      },
    ],
    argoApplications: [
      {
        name: 'current-account-uat',
        namespace: 'argocd',
        destinationNamespace: 'integration-uat',
        repoUrl: 'https://gitlab.ocb.vn/ocb/ocb-integration-middleware/composite-layer/current-account.git',
        targetRevision: 'uat',
        path: 'deploy/uat',
        syncStatus: 'Synced',
        healthStatus: 'Healthy',
      },
      {
        name: 't24-adapter-uat',
        namespace: 'argocd',
        destinationNamespace: 'integration-uat',
        repoUrl: 'https://gitlab.ocb.vn/ocb/ocb-integration-middleware/atomic-layer/t24-adapter.git',
        targetRevision: 'uat',
        path: 'deploy/uat',
        syncStatus: 'Synced',
        healthStatus: 'Healthy',
      },
    ],
    virtualServices: [],
    serviceEntries: [
      {
        name: 't24-egress',
        namespace: 'integration-uat',
        hosts: ['t24-core.uat.ocb.vn'],
      },
    ],
    istioPolicies: [
      {
        kind: 'AuthorizationPolicy',
        name: 'allow-composite-to-atomic',
        namespace: 'integration-uat',
      },
    ],
  };

  it('discovers UAT deployments, links ArgoCD -> GitLab slugs, and emits directional edges', () => {
    const result = mapUatClusterSnapshot(sampleSnapshot);

    const currentAccount = result.entities.find(
      e => e.kind === 'Component' && e.metadata.name === 'current-account',
    );
    expect(currentAccount?.metadata.annotations?.['argocd/app-name']).toBe(
      'current-account-uat',
    );
    expect(
      currentAccount?.metadata.annotations?.['gitlab.com/project-slug'],
    ).toBe('ocb/ocb-integration-middleware/composite-layer/current-account');
    expect(
      currentAccount?.metadata.annotations?.[IDP_ANNOTATIONS.GITLAB_GROUP],
    ).toBe('composite-layer');
    expect(
      currentAccount?.metadata.annotations?.[IDP_ANNOTATIONS.ISTIO_POLICIES],
    ).toContain('AuthorizationPolicy:allow-composite-to-atomic');

    expect(result.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceEntityRef: 'component:default/current-account',
          targetEntityRef: 'component:default/t24-adapter',
          relationType: 'dependsOn',
        }),
        expect.objectContaining({
          sourceEntityRef: 'component:default/t24-adapter',
          targetEntityRef: 'resource:default/ext-t24',
          relationType: 'callsExternal',
        }),
      ]),
    );
  });

  it('rejects any production cluster name unconditionally (SRS NFR-SEC-021)', () => {
    expect(() =>
      mapUatClusterSnapshot({
        ...sampleSnapshot,
        clusterName: 'ocb-prd-k8s-01',
      }),
    ).toThrow(/Production target/);
  });

  it('does NOT call applyMutation when UAT cluster collection fails', async () => {
    const applyMutation = jest.fn();
    const provider = new UatK8sEntityProvider({
      clusterName: 'ocb-uat-k8s',
      collector: {
        collectSnapshot: jest.fn().mockRejectedValue(new Error('K8s API timeout')),
      } as never,
      excludedServices: [],
      lineageClient: { publishBatch: jest.fn() } as never,
      logger: { info: jest.fn(), warn: jest.fn() } as never,
      scheduler: { scheduleTask: jest.fn() } as never,
      frequencyMinutes: 15,
    });

    await provider.connect({ applyMutation, refresh: jest.fn() });
    await expect(provider.refresh()).rejects.toThrow('K8s API timeout');
    expect(applyMutation).not.toHaveBeenCalled();
  });
});
