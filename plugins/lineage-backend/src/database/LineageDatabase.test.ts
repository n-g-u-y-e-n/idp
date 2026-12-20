import knex, { Knex } from 'knex';
import { LineageDatabase } from './LineageDatabase';

describe('LineageDatabase', () => {
  let db: Knex;
  let store: LineageDatabase;

  beforeEach(async () => {
    db = knex({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
    });
    store = new LineageDatabase(db);
    await store.applyMigrations();
  });

  afterEach(async () => {
    await db.destroy();
  });

  it('merges multi-source edges, elevates confidence, and computes rankings & impact', async () => {
    const now = '2026-12-20T04:00:00.000Z';

    // Batch 1: Static AST finds medium-confidence write + Kafka producer
    await store.upsertBatch({
      providerName: 'gitlab-ast',
      nodes: [
        {
          entityRef: 'component:default/current-account',
          kind: 'Component',
          type: 'service',
          name: 'current-account',
          gitlabGroup: 'composite-layer',
          provenance: 'observed',
          lastSeenAt: now,
        },
        {
          entityRef: 'component:default/t24-adapter',
          kind: 'Component',
          type: 'adapter',
          name: 't24-adapter',
          gitlabGroup: 'atomic-layer',
          provenance: 'observed',
          lastSeenAt: now,
        },
        {
          entityRef: 'component:default/excluded-legacy',
          kind: 'Component',
          type: 'service',
          name: 'excluded-legacy',
          gitlabGroup: 'legacy',
          provenance: 'observed',
          excluded: true,
          lastSeenAt: now,
        },
        {
          entityRef: 'resource:default/oracle-esbdata.eb_users',
          kind: 'Resource',
          type: 'db-table',
          name: 'oracle-esbdata.eb_users',
          title: 'ESBDATA.EB_USERS',
          provenance: 'observed',
          metadata: { dbEngine: 'oracle' },
          lastSeenAt: now,
        },
        {
          entityRef: 'resource:default/kafka-billing.provider.payment.resp',
          kind: 'Resource',
          type: 'kafka-topic',
          name: 'kafka-billing.provider.payment.resp',
          title: 'billing.provider.payment.resp',
          provenance: 'observed',
          lastSeenAt: now,
        },
        {
          entityRef: 'resource:default/ext-t24',
          kind: 'Resource',
          type: 'external-system',
          name: 'ext-t24',
          title: 'T24',
          provenance: 'observed',
          lastSeenAt: now,
        },
      ],
      edges: [
        {
          sourceEntityRef: 'component:default/current-account',
          targetEntityRef: 'component:default/t24-adapter',
          relationType: 'dependsOn',
          provenance: 'observed',
          confidence: 'medium',
          sources: ['gitlab-ast'],
          evidence: [
            {
              source: 'gitlab-ast',
              extractor: 'java-ast',
              detail: '@FeignClient("t24-adapter")',
              location: 'src/main/java/T24Client.java:14',
              observedAt: now,
            },
          ],
          lastSeenAt: now,
        },
        {
          sourceEntityRef: 'component:default/current-account',
          targetEntityRef: 'resource:default/oracle-esbdata.eb_users',
          relationType: 'writesTo',
          provenance: 'observed',
          confidence: 'high',
          sources: ['gitlab-ast'],
          evidence: [
            {
              source: 'gitlab-ast',
              extractor: 'sql-ast',
              detail: 'UPDATE ESBDATA.EB_USERS',
              observedAt: now,
            },
          ],
          lastSeenAt: now,
        },
        {
          sourceEntityRef: 'component:default/t24-adapter',
          targetEntityRef: 'resource:default/ext-t24',
          relationType: 'callsExternal',
          provenance: 'observed',
          confidence: 'high',
          sources: ['uat-k8s'],
          evidence: [
            {
              source: 'uat-k8s',
              extractor: 'istio-service-entry',
              detail: 'ServiceEntry t24.core.internal',
              observedAt: now,
            },
          ],
          lastSeenAt: now,
        },
        {
          sourceEntityRef: 'component:default/t24-adapter',
          targetEntityRef: 'resource:default/kafka-billing.provider.payment.resp',
          relationType: 'producesTo',
          provenance: 'observed',
          confidence: 'high',
          sources: ['gitlab-ast'],
          evidence: [
            {
              source: 'gitlab-ast',
              extractor: 'java-ast',
              detail: 'kafkaTemplate.send("billing.provider.payment.resp")',
              observedAt: now,
            },
          ],
          lastSeenAt: now,
        },
      ],
    });

    // Batch 2: Runtime corroborates current-account -> t24-adapter (medium + runtime => high!)
    // and adds Kafka consumer
    await store.upsertBatch({
      providerName: 'lineage-runtime',
      nodes: [],
      edges: [
        {
          sourceEntityRef: 'component:default/current-account',
          targetEntityRef: 'component:default/t24-adapter',
          relationType: 'dependsOn',
          provenance: 'observed',
          confidence: 'medium',
          sources: ['otel-runtime'],
          evidence: [
            {
              source: 'otel-runtime',
              extractor: 'otel-http-span',
              detail: 'HTTP POST http://t24-adapter.uat.svc',
              observedAt: now,
            },
          ],
          lastSeenAt: now,
        },
        {
          sourceEntityRef: 'component:default/current-account',
          targetEntityRef: 'resource:default/kafka-billing.provider.payment.resp',
          relationType: 'consumesFrom',
          provenance: 'observed',
          confidence: 'high',
          sources: ['kafka-admin'],
          evidence: [
            {
              source: 'kafka-admin',
              extractor: 'kafka-consumer-group',
              detail: 'Group current-account-cg subscribed',
              observedAt: now,
            },
          ],
          lastSeenAt: now,
        },
      ],
    });

    const summary = await store.getSummary();
    expect(summary.serviceCount).toBe(2);
    expect(summary.excludedServiceCount).toBe(1);
    expect(summary.gitlabGroupCount).toBe(2);
    expect(summary.kafkaTopicCount).toBe(1);
    expect(summary.dbObjectCount).toBe(1);
    expect(summary.externalSystemCount).toBe(1);

    const rankings = await store.getRankings('high');
    // Corroborated edge elevated to high!
    expect(rankings.topDependedServices[0].name).toBe('t24-adapter');
    expect(rankings.topExternalSystems[0].title).toBe('T24');
    expect(rankings.topDbObjects[0]).toMatchObject({
      title: 'ESBDATA.EB_USERS',
      engine: 'oracle',
      writerCount: 1,
    });
    expect(rankings.topKafkaTopics[0]).toMatchObject({
      title: 'billing.provider.payment.resp',
      producerCount: 1,
      consumerCount: 1,
    });

    const impact = await store.getImpactAnalysis({
      entityRef: 'resource:default/ext-t24',
      depth: 2,
      direction: 'upstream',
    });
    expect(impact).not.toBeNull();
    expect(impact!.affectedServiceCount).toBe(2);

    const drift = await store.computeDrift([
      {
        entityRef: 'component:default/current-account',
        owner: 'group:default/observed-unowned',
        relations: [],
      },
    ]);
    expect(drift.some(d => d.driftType === 'unowned_service')).toBe(true);
    expect(drift.some(d => d.driftType === 'undeclared_observed')).toBe(true);
  });
});
