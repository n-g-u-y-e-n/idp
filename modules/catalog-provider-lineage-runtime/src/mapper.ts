import { Entity } from '@backstage/catalog-model';
import {
  canonicalizeExternalSystem,
  DirectionalRelationType,
  IDP_ANNOTATIONS,
  ObservedEdgeRecord,
  ObservedNodeRecord,
  sanitizeEntityName,
} from '@internal/shared-types';
import { assertNonProdTarget } from '@internal/integration-core';
import { RuntimeLineageSnapshot } from './types';

export interface MappedRuntimeLineage {
  entities: Entity[];
  nodes: ObservedNodeRecord[];
  edges: ObservedEdgeRecord[];
}

function inferServiceFromConsumerGroup(groupId: string): string {
  const cleaned = groupId
    .replace(/[-_.](cg|consumer[-_]?group|consumer|group|uat|sit|dev|v\d+)$/gi, '')
    .trim();
  return sanitizeEntityName(cleaned || groupId);
}

/**
 * Maps UAT Kafka Admin API metadata + OTel/DB runtime observations into Backstage Resource entities
 * and directional lineage edges (producesTo/consumesFrom, readsFrom/writesTo, callsExternal/dependsOn).
 */
export function mapRuntimeLineageSnapshot(
  snapshot: RuntimeLineageSnapshot,
): MappedRuntimeLineage {
  assertNonProdTarget(snapshot.clusterName, 'lineage-runtime-provider');

  const entityMap = new Map<string, Entity>();
  const nodeMap = new Map<string, ObservedNodeRecord>();
  const edges: ObservedEdgeRecord[] = [];
  const now = snapshot.collectedAt;

  const ensureTopic = (
    topicName: string,
    meta?: {
      partitions?: number;
      replicationFactor?: number;
      retentionMs?: string;
    },
  ): string => {
    const entityName = sanitizeEntityName(`kafka-${topicName}`);
    const ref = `resource:default/${entityName}`;
    if (!entityMap.has(ref)) {
      const annotations: Record<string, string> = {
        'backstage.io/managed-by-location': `lineage-runtime:${snapshot.clusterName}/kafka/${topicName}`,
        'backstage.io/managed-by-origin-location': `lineage-runtime:${snapshot.clusterName}`,
        [IDP_ANNOTATIONS.PROVENANCE]: 'observed',
        [IDP_ANNOTATIONS.ENVIRONMENT]: 'uat',
        [IDP_ANNOTATIONS.KAFKA_CLUSTER]: snapshot.clusterName,
        [IDP_ANNOTATIONS.LAST_OBSERVED_AT]: now,
      };
      if (meta?.partitions !== undefined) {
        annotations[IDP_ANNOTATIONS.KAFKA_PARTITIONS] = String(meta.partitions);
      }
      if (meta?.replicationFactor !== undefined) {
        annotations[IDP_ANNOTATIONS.KAFKA_REPLICATION] = String(
          meta.replicationFactor,
        );
      }
      if (meta?.retentionMs) {
        annotations[IDP_ANNOTATIONS.KAFKA_RETENTION_MS] = meta.retentionMs;
      }

      entityMap.set(ref, {
        apiVersion: 'backstage.io/v1alpha1',
        kind: 'Resource',
        metadata: {
          name: entityName,
          namespace: 'default',
          title: topicName,
          description: `Observed UAT Kafka topic (${topicName})`,
          annotations,
          tags: ['observed', 'uat', 'kafka-topic'],
        },
        spec: {
          type: 'kafka-topic',
          owner: 'group:default/platform-data',
        },
      });
    }

    nodeMap.set(ref, {
      entityRef: ref,
      kind: 'Resource',
      type: 'kafka-topic',
      name: entityName,
      title: topicName,
      provenance: 'observed',
      metadata: {
        kafkaCluster: snapshot.clusterName,
        partitions: meta?.partitions,
        replicationFactor: meta?.replicationFactor,
        retentionMs: meta?.retentionMs,
      },
      lastSeenAt: now,
    });
    return ref;
  };

  const ensureDbObject = (
    rawName: string,
    objectType: 'db-table' | 'db-view' | 'db-procedure',
    engine: 'oracle' | 'postgresql',
  ): string => {
    const normalizedTitle = rawName.trim();
    const entityName = sanitizeEntityName(`${engine}-${normalizedTitle}`);
    const ref = `resource:default/${entityName}`;
    const [schema] = normalizedTitle.includes('.')
      ? normalizedTitle.split('.')
      : ['default'];

    if (!entityMap.has(ref)) {
      entityMap.set(ref, {
        apiVersion: 'backstage.io/v1alpha1',
        kind: 'Resource',
        metadata: {
          name: entityName,
          namespace: 'default',
          title: normalizedTitle,
          description: `Observed ${engine} ${objectType} (${normalizedTitle})`,
          annotations: {
            'backstage.io/managed-by-location': `lineage-runtime:${snapshot.clusterName}/db/${engine}/${normalizedTitle}`,
            'backstage.io/managed-by-origin-location': `lineage-runtime:${snapshot.clusterName}`,
            [IDP_ANNOTATIONS.PROVENANCE]: 'observed',
            [IDP_ANNOTATIONS.ENVIRONMENT]: 'uat',
            [IDP_ANNOTATIONS.DB_ENGINE]: engine,
            [IDP_ANNOTATIONS.DB_SCHEMA]: schema,
            [IDP_ANNOTATIONS.LAST_OBSERVED_AT]: now,
          },
          tags: ['observed', 'uat', engine, objectType],
        },
        spec: {
          type: objectType,
          owner: 'group:default/platform-data',
        },
      });
    }

    nodeMap.set(ref, {
      entityRef: ref,
      kind: 'Resource',
      type: objectType,
      name: entityName,
      title: normalizedTitle,
      provenance: 'observed',
      metadata: { dbEngine: engine, schema },
      lastSeenAt: now,
    });
    return ref;
  };

  // 1. Process Kafka Admin API topics & consumer groups
  for (const topicMeta of snapshot.kafkaTopics) {
    if (topicMeta.topic.startsWith('__')) {
      continue;
    }
    const topicRef = ensureTopic(topicMeta.topic, {
      partitions: topicMeta.partitions,
      replicationFactor: topicMeta.replicationFactor,
      retentionMs: topicMeta.retentionMs,
    });

    for (const cg of topicMeta.consumerGroups) {
      const serviceName = cg.serviceNameHint
        ? sanitizeEntityName(cg.serviceNameHint)
        : inferServiceFromConsumerGroup(cg.groupId);
      const serviceRef = `component:default/${serviceName}`;

      edges.push({
        sourceEntityRef: serviceRef,
        targetEntityRef: topicRef,
        relationType: 'consumesFrom',
        provenance: 'observed',
        confidence: cg.serviceNameHint ? 'high' : 'medium',
        sources: ['kafka-admin'],
        evidence: [
          {
            source: 'kafka-admin',
            extractor: 'kafka-admin-consumer-group',
            detail: `Consumer group "${cg.groupId}" active on topic "${topicMeta.topic}"${
              cg.totalLag !== undefined ? ` (lag=${cg.totalLag})` : ''
            }`,
            observedAt: now,
          },
        ],
        lastSeenAt: now,
      });
    }
  }

  // 2. Process OTel & DB runtime observations
  for (const obs of snapshot.otelObservations) {
    const serviceName = sanitizeEntityName(obs.serviceName);
    const serviceRef = `component:default/${serviceName}`;

    if (!nodeMap.has(serviceRef)) {
      nodeMap.set(serviceRef, {
        entityRef: serviceRef,
        kind: 'Component',
        type: 'service',
        name: serviceName,
        title: obs.serviceName,
        gitlabGroup: obs.gitlabGroup,
        provenance: 'observed',
        lastSeenAt: now,
      });
    }

    if (obs.kind === 'kafka-produce' || obs.kind === 'kafka-consume') {
      const topicRef = ensureTopic(obs.target);
      const relationType: DirectionalRelationType =
        obs.kind === 'kafka-produce' ? 'producesTo' : 'consumesFrom';
      edges.push({
        sourceEntityRef: serviceRef,
        targetEntityRef: topicRef,
        relationType,
        provenance: 'observed',
        confidence: 'high',
        sources: ['otel-runtime'],
        evidence: [
          {
            source: 'otel-runtime',
            extractor: 'otel-kafka-span',
            detail: obs.detail ?? `${relationType} ${obs.target}`,
            observedAt: now,
          },
        ],
        lastSeenAt: now,
      });
    } else if (
      obs.kind === 'db-read' ||
      obs.kind === 'db-write' ||
      obs.kind === 'db-procedure'
    ) {
      const engine = obs.dbEngine ?? 'oracle';
      const objectType =
        obs.kind === 'db-procedure'
          ? 'db-procedure'
          : obs.target.toUpperCase().includes('OCBV_')
            ? 'db-view'
            : 'db-table';
      const dbRef = ensureDbObject(obs.target, objectType, engine);
      const relationType: DirectionalRelationType =
        obs.kind === 'db-write' ? 'writesTo' : 'readsFrom';

      edges.push({
        sourceEntityRef: serviceRef,
        targetEntityRef: dbRef,
        relationType,
        provenance: 'observed',
        confidence: 'high',
        sources: ['otel-runtime'],
        evidence: [
          {
            source: 'otel-runtime',
            extractor: 'otel-db-span',
            detail: obs.detail ?? `${relationType} ${obs.target} (${engine})`,
            observedAt: now,
          },
        ],
        lastSeenAt: now,
      });
    } else if (obs.kind === 'http-internal') {
      const targetServiceRef = `component:default/${sanitizeEntityName(obs.target)}`;
      edges.push({
        sourceEntityRef: serviceRef,
        targetEntityRef: targetServiceRef,
        relationType: 'dependsOn',
        provenance: 'observed',
        confidence: 'high',
        sources: ['otel-runtime'],
        evidence: [
          {
            source: 'otel-runtime',
            extractor: 'otel-service-graph',
            detail: obs.detail ?? `Runtime HTTP/gRPC call to ${obs.target}`,
            observedAt: now,
          },
        ],
        lastSeenAt: now,
      });
    } else if (obs.kind === 'http-external') {
      const ext = canonicalizeExternalSystem(obs.target);
      const extEntityName = sanitizeEntityName(`ext-${ext.canonicalName}`);
      if (!entityMap.has(ext.entityRef)) {
        entityMap.set(ext.entityRef, {
          apiVersion: 'backstage.io/v1alpha1',
          kind: 'Resource',
          metadata: {
            name: extEntityName,
            namespace: 'default',
            title: ext.title,
            description: `Observed external system (${ext.title})`,
            annotations: {
              'backstage.io/managed-by-location': `lineage-runtime:${snapshot.clusterName}/external/${ext.canonicalName}`,
              'backstage.io/managed-by-origin-location': `lineage-runtime:${snapshot.clusterName}`,
              [IDP_ANNOTATIONS.PROVENANCE]: 'observed',
              [IDP_ANNOTATIONS.LAST_OBSERVED_AT]: now,
            },
            tags: ['observed', 'external-system'],
          },
          spec: {
            type: 'external-system',
            owner: 'group:default/architecture',
          },
        });
      }
      nodeMap.set(ext.entityRef, {
        entityRef: ext.entityRef,
        kind: 'Resource',
        type: 'external-system',
        name: extEntityName,
        title: ext.title,
        provenance: 'observed',
        lastSeenAt: now,
      });

      edges.push({
        sourceEntityRef: serviceRef,
        targetEntityRef: ext.entityRef,
        relationType: 'callsExternal',
        provenance: 'observed',
        confidence: 'high',
        sources: ['otel-runtime'],
        evidence: [
          {
            source: 'otel-runtime',
            extractor: 'otel-external-span',
            detail: obs.detail ?? `Outbound call to ${obs.target} (${ext.title})`,
            observedAt: now,
          },
        ],
        lastSeenAt: now,
      });
    }
  }

  return {
    entities: Array.from(entityMap.values()),
    nodes: Array.from(nodeMap.values()),
    edges,
  };
}
