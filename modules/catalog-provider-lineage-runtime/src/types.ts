export interface KafkaTopicMetadataSnapshot {
  topic: string;
  partitions: number;
  replicationFactor: number;
  retentionMs?: string;
  consumerGroups: Array<{
    groupId: string;
    serviceNameHint?: string;
    totalLag?: number;
  }>;
}

export interface OtelRuntimeEdgeSnapshot {
  serviceName: string;
  gitlabGroup?: string;
  kind: 'kafka-produce' | 'kafka-consume' | 'db-read' | 'db-write' | 'db-procedure' | 'http-internal' | 'http-external';
  target: string;
  dbEngine?: 'oracle' | 'postgresql';
  detail?: string;
}

export interface RuntimeLineageSnapshot {
  clusterName: string;
  collectedAt: string;
  kafkaTopics: KafkaTopicMetadataSnapshot[];
  otelObservations: OtelRuntimeEdgeSnapshot[];
}
