import { mapRuntimeLineageSnapshot } from './index';

describe('catalog-provider-lineage-runtime', () => {
  it('maps Kafka Admin topics, OTel DB spans, and canonical external systems into directional edges', () => {
    const mapped = mapRuntimeLineageSnapshot({
      clusterName: 'ocb-uat-kafka',
      collectedAt: '2026-12-20T04:00:00.000Z',
      kafkaTopics: [
        {
          topic: 'billing.provider.payment.resp',
          partitions: 6,
          replicationFactor: 3,
          retentionMs: '604800000',
          consumerGroups: [
            { groupId: 'billing-core-cg', serviceNameHint: 'billing-core', totalLag: 4 },
          ],
        },
        {
          topic: '__consumer_offsets',
          partitions: 50,
          replicationFactor: 3,
          consumerGroups: [],
        },
      ],
      otelObservations: [
        {
          serviceName: 'fund-transfer',
          gitlabGroup: 'composite-layer',
          kind: 'kafka-produce',
          target: 'billing.provider.payment.resp',
        },
        {
          serviceName: 'fund-transfer',
          gitlabGroup: 'composite-layer',
          kind: 'db-write',
          target: 'public.transaction_napas',
          dbEngine: 'postgresql',
        },
        {
          serviceName: 'fund-transfer',
          gitlabGroup: 'composite-layer',
          kind: 'db-procedure',
          target: 'ESBDATA.PKG_BILLING.SP_CHECK_DUP',
          dbEngine: 'oracle',
        },
        {
          serviceName: 'napas-gateway',
          gitlabGroup: 'atomic-layer',
          kind: 'http-external',
          target: 'https://ibft.napas.com.vn/v2/transfer',
        },
      ],
    });

    // Internal __consumer_offsets topic is skipped
    expect(
      mapped.entities.some(e => e.metadata.title === '__consumer_offsets'),
    ).toBe(false);

    expect(mapped.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceEntityRef: 'component:default/billing-core',
          targetEntityRef: 'resource:default/kafka-billing.provider.payment.resp',
          relationType: 'consumesFrom',
        }),
        expect.objectContaining({
          sourceEntityRef: 'component:default/fund-transfer',
          targetEntityRef: 'resource:default/kafka-billing.provider.payment.resp',
          relationType: 'producesTo',
        }),
        expect.objectContaining({
          sourceEntityRef: 'component:default/fund-transfer',
          targetEntityRef: 'resource:default/postgresql-public.transaction_napas',
          relationType: 'writesTo',
        }),
        expect.objectContaining({
          sourceEntityRef: 'component:default/fund-transfer',
          targetEntityRef: 'resource:default/oracle-esbdata.pkg_billing.sp_check_dup',
          relationType: 'readsFrom',
        }),
        expect.objectContaining({
          sourceEntityRef: 'component:default/napas-gateway',
          targetEntityRef: 'resource:default/ext-napas',
          relationType: 'callsExternal',
        }),
      ]),
    );
  });

  it('denies production kafka clusters', () => {
    expect(() =>
      mapRuntimeLineageSnapshot({
        clusterName: 'ocb-prod-kafka',
        collectedAt: '2026-12-20T04:00:00.000Z',
        kafkaTopics: [],
        otelObservations: [],
      }),
    ).toThrow(/Production target/);
  });
});
