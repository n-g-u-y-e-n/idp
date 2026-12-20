import fs from 'fs/promises';
import path from 'path';
import { Kafka, logLevel } from 'kafkajs';
import { LoggerService } from '@backstage/backend-plugin-api';
import {
  AdapterHealthStatus,
  AdapterMode,
  assertNonProdTarget,
  IntegrationAdapter,
  ResilientExecutor,
} from '@internal/integration-core';
import {
  KafkaTopicMetadataSnapshot,
  OtelRuntimeEdgeSnapshot,
  RuntimeLineageSnapshot,
} from './types';

export interface RuntimeLineageCollectorOptions {
  clusterName: string;
  mode: AdapterMode;
  kafkaBrokers: string[];
  kafkaClientId?: string;
  kafkaUsername?: string;
  kafkaPassword?: string;
  otelSummaryEndpoint?: string;
  fixturePath?: string;
  logger: LoggerService;
}

/**
 * Read-only UAT Kafka Admin API + OTel/DB runtime summary collector.
 * Strictly read-only: NEVER executes deleteTopics, resetOffsets, or purge commands (SRS FR-RT-059).
 */
export class RuntimeLineageCollector implements IntegrationAdapter {
  readonly name = 'lineage-runtime-collector';
  readonly mode: AdapterMode;
  private readonly executor: ResilientExecutor;

  constructor(private readonly options: RuntimeLineageCollectorOptions) {
    assertNonProdTarget(options.clusterName, this.name);
    if (options.otelSummaryEndpoint) {
      assertNonProdTarget(options.otelSummaryEndpoint, this.name);
    }
    this.mode = options.mode;
    this.executor = new ResilientExecutor({
      upstream: `runtime:${options.clusterName}`,
      timeoutMs: 10_000,
      maxRetries: 2,
    });
  }

  async healthCheck(): Promise<AdapterHealthStatus> {
    const start = Date.now();
    try {
      await this.collectSnapshot();
      return {
        adapter: this.name,
        mode: this.mode,
        ok: true,
        checkedAt: new Date().toISOString(),
        latencyMs: Date.now() - start,
      };
    } catch (error) {
      return {
        adapter: this.name,
        mode: this.mode,
        ok: false,
        checkedAt: new Date().toISOString(),
        latencyMs: Date.now() - start,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async collectSnapshot(): Promise<RuntimeLineageSnapshot> {
    assertNonProdTarget(this.options.clusterName, this.name);

    if (this.mode === 'fixture') {
      const fixtureFile =
        this.options.fixturePath ??
        path.resolve(process.cwd(), 'catalog/fixtures/uat-runtime-lineage.json');
      const raw = await fs.readFile(fixtureFile, 'utf8');
      const parsed = JSON.parse(raw) as RuntimeLineageSnapshot;
      return {
        ...parsed,
        clusterName: this.options.clusterName,
        collectedAt: new Date().toISOString(),
      };
    }

    const kafkaTopics =
      this.options.kafkaBrokers.length > 0
        ? await this.executor.executeRead(() => this.collectKafkaMetadata())
        : [];
    const otelObservations = this.options.otelSummaryEndpoint
      ? await this.executor.executeRead(signal =>
          this.collectOtelObservations(signal),
        )
      : [];

    return {
      clusterName: this.options.clusterName,
      collectedAt: new Date().toISOString(),
      kafkaTopics,
      otelObservations,
    };
  }

  private async collectKafkaMetadata(): Promise<KafkaTopicMetadataSnapshot[]> {
    const sasl =
      this.options.kafkaUsername && this.options.kafkaPassword
        ? {
            mechanism: 'scram-sha-256' as const,
            username: this.options.kafkaUsername,
            password: this.options.kafkaPassword,
          }
        : undefined;

    const kafka = new Kafka({
      clientId: this.options.kafkaClientId ?? 'idp-uat-lineage-reader',
      brokers: this.options.kafkaBrokers,
      sasl,
      logLevel: logLevel.WARN,
    });

    const admin = kafka.admin();
    await admin.connect();
    try {
      const allTopics = (await admin.listTopics()).filter(
        t => !t.startsWith('__'),
      );
      if (allTopics.length === 0) {
        return [];
      }

      const metadata = await admin.fetchTopicMetadata({ topics: allTopics });
      const groupsResult = await admin.listGroups();

      const topicConsumerGroups = new Map<
        string,
        Array<{ groupId: string; totalLag?: number }>
      >();

      for (const group of groupsResult.groups) {
        try {
          const offsets = await admin.fetchOffsets({
            groupId: group.groupId,
          });
          for (const topicOffset of offsets) {
            if (topicOffset.topic.startsWith('__')) {
              continue;
            }
            const arr = topicConsumerGroups.get(topicOffset.topic) ?? [];
            arr.push({ groupId: group.groupId });
            topicConsumerGroups.set(topicOffset.topic, arr);
          }
        } catch {
          // Skip groups without readable offsets
        }
      }

      return metadata.topics.map(t => ({
        topic: t.name,
        partitions: t.partitions.length,
        replicationFactor: t.partitions[0]?.replicas?.length ?? 1,
        consumerGroups: topicConsumerGroups.get(t.name) ?? [],
      }));
    } finally {
      await admin.disconnect();
    }
  }

  private async collectOtelObservations(
    signal: AbortSignal,
  ): Promise<OtelRuntimeEdgeSnapshot[]> {
    const res = await fetch(this.options.otelSummaryEndpoint!, { signal });
    if (!res.ok) {
      throw new Error(`OTel summary endpoint returned HTTP ${res.status}`);
    }
    const body = (await res.json()) as {
      observations?: OtelRuntimeEdgeSnapshot[];
    };
    return body.observations ?? [];
  }
}
