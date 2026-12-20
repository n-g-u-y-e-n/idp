import { Entity } from '@backstage/catalog-model';
import { IDP_ANNOTATIONS } from '@internal/shared-types';
import {
  DataFlowRelationProcessor,
  ObservedClaimedReconcilerProcessor,
} from './index';

describe('catalog-processors', () => {
  it('emits directional forward and inverse dataflow relations', async () => {
    const processor = new DataFlowRelationProcessor();
    const emitted: unknown[] = [];

    const entity: Entity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'Component',
      metadata: { name: 'fund-transfer', namespace: 'default' },
      spec: {
        type: 'service',
        producesTo: ['resource:default/kafka-billing.ft.debit.req'],
        consumesFrom: ['resource:default/kafka-billing.provider.payment.resp'],
        readsFrom: ['resource:default/oracle-ocbv_account'],
        writesTo: ['resource:default/postgresql-public.transaction_napas'],
        callsExternal: ['resource:default/ext-napas'],
      },
    };

    await processor.postProcessEntity(
      entity,
      { type: 'url', target: 'https://gitlab.ocb.vn/repo' },
      item => emitted.push(item),
    );

    // 5 forward + 5 inverse relations = 10 emitted items
    expect(emitted).toHaveLength(10);
    expect(emitted).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'relation',
          relation: expect.objectContaining({
            type: 'producesTo',
            source: { kind: 'Component', namespace: 'default', name: 'fund-transfer' },
            target: {
              kind: 'resource',
              namespace: 'default',
              name: 'kafka-billing.ft.debit.req',
            },
          }),
        }),
        expect.objectContaining({
          type: 'relation',
          relation: expect.objectContaining({
            type: 'producedBy',
            source: {
              kind: 'resource',
              namespace: 'default',
              name: 'kafka-billing.ft.debit.req',
            },
            target: { kind: 'Component', namespace: 'default', name: 'fund-transfer' },
          }),
        }),
        expect.objectContaining({
          type: 'relation',
          relation: expect.objectContaining({
            type: 'writesTo',
            target: {
              kind: 'resource',
              namespace: 'default',
              name: 'postgresql-public.transaction_napas',
            },
          }),
        }),
        expect.objectContaining({
          type: 'relation',
          relation: expect.objectContaining({
            type: 'callsExternal',
            target: {
              kind: 'resource',
              namespace: 'default',
              name: 'ext-napas',
            },
          }),
        }),
      ]),
    );
  });

  it('stamps provenance and reconciliation status for observed vs claimed entities', async () => {
    const reconciler = new ObservedClaimedReconcilerProcessor();

    const observed = await reconciler.preProcessEntity(
      {
        apiVersion: 'backstage.io/v1alpha1',
        kind: 'Component',
        metadata: { name: 'svc-a' },
        spec: { owner: 'group:default/observed-unowned' },
      },
      { type: 'uat-k8s:ocb-uat', target: 'svc-a' },
    );
    expect(observed.metadata.annotations?.[IDP_ANNOTATIONS.PROVENANCE]).toBe(
      'observed',
    );
    expect(
      observed.metadata.annotations?.[IDP_ANNOTATIONS.RECONCILIATION_STATUS],
    ).toBe('needs-owner');

    const claimed = await reconciler.preProcessEntity(
      {
        apiVersion: 'backstage.io/v1alpha1',
        kind: 'Component',
        metadata: { name: 'svc-b' },
        spec: { owner: 'group:default/payment-squad' },
      },
      { type: 'url', target: 'https://gitlab.ocb.vn/svc-b/catalog-info.yaml' },
    );
    expect(claimed.metadata.annotations?.[IDP_ANNOTATIONS.PROVENANCE]).toBe(
      'claimed',
    );
    expect(
      claimed.metadata.annotations?.[IDP_ANNOTATIONS.RECONCILIATION_STATUS],
    ).toBe('claimed-ok');
  });
});
