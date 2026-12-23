export type ObservedProvenance =
  | 'observed'
  | 'rule-matched'
  | 'claimed'
  | 'governed';

export type EdgeConfidence = 'high' | 'medium' | 'low';

export type LineageSource =
  | 'uat-k8s'
  | 'kafka-admin'
  | 'otel-runtime'
  | 'gitlab-ast'
  | 'catalog-info'
  | 'excel-inventory';

export type ObservedResourceType =
  | 'kafka-topic'
  | 'db-table'
  | 'db-view'
  | 'db-procedure'
  | 'external-system';

export type ObservedComponentType =
  | 'service'
  | 'worker'
  | 'batch'
  | 'adapter'
  | 'website'
  | 'library';

export type DirectionalRelationType =
  | 'producesTo'
  | 'consumesFrom'
  | 'readsFrom'
  | 'writesTo'
  | 'callsExternal'
  | 'dependsOn';

export type InverseRelationType =
  | 'producedBy'
  | 'consumedBy'
  | 'readBy'
  | 'writtenBy'
  | 'calledBy'
  | 'dependencyOf';

export const INVERSE_RELATION_MAP: Record<
  DirectionalRelationType,
  InverseRelationType
> = {
  producesTo: 'producedBy',
  consumesFrom: 'consumedBy',
  readsFrom: 'readBy',
  writesTo: 'writtenBy',
  callsExternal: 'calledBy',
  dependsOn: 'dependencyOf',
};

export const ALL_LINEAGE_RELATIONS: readonly string[] = [
  'producesTo',
  'producedBy',
  'consumesFrom',
  'consumedBy',
  'readsFrom',
  'readBy',
  'writesTo',
  'writtenBy',
  'callsExternal',
  'calledBy',
  'dependsOn',
  'dependencyOf',
];

export const IDP_ANNOTATIONS = {
  PROVENANCE: 'idp.internal/provenance',
  ENVIRONMENT: 'idp.internal/environment',
  GITLAB_GROUP: 'idp.internal/gitlab-group',
  ARCHITECTURE_LAYER: 'idp.internal/architecture-layer',
  CRITICALITY: 'idp.internal/criticality',
  DATA_CLASSIFICATION: 'idp.internal/data-classification',
  EXCLUDED: 'idp.internal/excluded',
  DEPLOYED_IMAGE: 'idp.internal/deployed-image',
  K8S_NAMESPACE: 'idp.internal/k8s-namespace',
  ISTIO_POLICIES: 'idp.internal/istio-policies',
  RECONCILIATION_STATUS: 'idp.internal/reconciliation-status',
  KAFKA_CLUSTER: 'idp.internal/kafka-cluster',
  KAFKA_PARTITIONS: 'idp.internal/kafka-partitions',
  KAFKA_REPLICATION: 'idp.internal/kafka-replication-factor',
  KAFKA_RETENTION_MS: 'idp.internal/kafka-retention-ms',
  DB_ENGINE: 'idp.internal/db-engine',
  DB_SCHEMA: 'idp.internal/db-schema',
  DB_PACKAGE: 'idp.internal/db-package',
  LAST_OBSERVED_AT: 'idp.internal/last-observed-at',
  CONTRIBUTORS: 'idp.internal/contributors',
  LEGACY_RAW_NAME: 'idp.internal/legacy-raw-name',
  ORG_UNIT_TYPE: 'idp.internal/org-unit-type',
  FUNCTIONAL_DIVISION: 'idp.internal/functional-division',
  LEGACY_SECRET_FLAGGED: 'idp.internal/legacy-secret-flagged',
  LATEST_PUSH_BY: 'idp.internal/latest-push-by',
  LATEST_PUSH_AT: 'idp.internal/latest-push-at',
  VERSION_TAG: 'idp.internal/version-tag',
  CATALOG_BRANCH: 'idp.internal/catalog-branch',
  ENDPOINT_URL: 'idp.internal/endpoint-url',
} as const;

export interface EvidenceItem {
  source: LineageSource;
  extractor: string;
  detail: string;
  location?: string;
  observedAt: string;
}

export interface ObservedNodeRecord {
  entityRef: string;
  kind: 'Component' | 'Resource' | 'System' | 'API';
  type: string;
  name: string;
  title?: string;
  gitlabGroup?: string;
  provenance: ObservedProvenance;
  excluded?: boolean;
  metadata?: Record<string, unknown>;
  lastSeenAt: string;
}

export interface ObservedEdgeRecord {
  sourceEntityRef: string;
  targetEntityRef: string;
  relationType: DirectionalRelationType;
  provenance: ObservedProvenance;
  confidence: EdgeConfidence;
  sources: LineageSource[];
  evidence: EvidenceItem[];
  lastSeenAt: string;
}

export interface LineageSummaryResponse {
  serviceCount: number;
  gitlabGroupCount: number;
  externalSystemCount: number;
  kafkaTopicCount: number;
  dbObjectCount: number;
  edgeCount: number;
  excludedServiceCount: number;
  lastSyncedAt: string | null;
}

export interface RankedServiceItem {
  entityRef: string;
  name: string;
  gitlabGroup: string;
  dependentCount: number;
}

export interface RankedExternalSystemItem {
  entityRef: string;
  name: string;
  title: string;
  callerCount: number;
}

export interface RankedDbObjectItem {
  entityRef: string;
  name: string;
  title: string;
  objectType: 'db-table' | 'db-view' | 'db-procedure';
  engine: 'oracle' | 'postgresql' | 'unknown';
  serviceCount: number;
  writerCount: number;
  readerCount: number;
}

export interface RankedKafkaTopicItem {
  entityRef: string;
  name: string;
  title: string;
  serviceCount: number;
  producerCount: number;
  consumerCount: number;
}

export interface LineageRankingsResponse {
  confidenceFilter: EdgeConfidence | 'all';
  topDependedServices: RankedServiceItem[];
  topExternalSystems: RankedExternalSystemItem[];
  topDbObjects: RankedDbObjectItem[];
  topKafkaTopics: RankedKafkaTopicItem[];
}

export interface GroupGraphNode {
  group: string;
  serviceCount: number;
  services: Array<{ entityRef: string; name: string; title?: string }>;
}

export interface GroupGraphEdge {
  sourceGroup: string;
  targetGroup: string;
  edgeCount: number;
  pairs: Array<{
    sourceEntityRef: string;
    targetEntityRef: string;
    relationType: DirectionalRelationType;
    via?: string;
    confidence: EdgeConfidence;
  }>;
}

export interface GroupGraphResponse {
  groups: GroupGraphNode[];
  edges: GroupGraphEdge[];
  lastSyncedAt: string | null;
}

export interface ImpactNode {
  entityRef: string;
  kind: string;
  type: string;
  name: string;
  title?: string;
  gitlabGroup?: string;
  depth: number;
  direction: 'root' | 'upstream' | 'downstream';
}

export interface ImpactEdge {
  sourceEntityRef: string;
  targetEntityRef: string;
  relationType: DirectionalRelationType;
  confidence: EdgeConfidence;
  sources: LineageSource[];
  evidence: EvidenceItem[];
}

export interface ImpactAnalysisResponse {
  root: ImpactNode;
  nodes: ImpactNode[];
  edges: ImpactEdge[];
  affectedServiceCount: number;
}

export interface DriftItem {
  entityRef: string;
  targetEntityRef: string;
  relationType: string;
  driftType: 'undeclared_observed' | 'unobserved_declared' | 'unowned_service';
  confidence?: EdgeConfidence;
  detail: string;
}

/**
 * Normalizes arbitrary names (Oracle SCHEMA.TABLE, Kafka topics, K8s names) into
 * valid Backstage metadata.name strings ([a-zA-Z0-9._-], max 63 chars).
 */
export function sanitizeEntityName(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
  if (!cleaned) {
    return 'unknown';
  }
  if (cleaned.length <= 63) {
    return cleaned;
  }
  // Deterministic 8-char FNV-1a suffix to prevent collisions when truncating >63 chars
  let hash = 0x811c9dc5;
  for (let i = 0; i < cleaned.length; i += 1) {
    hash ^= cleaned.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const suffix = (hash >>> 0).toString(16).padStart(8, '0');
  return `${cleaned.slice(0, 54).replace(/[^a-z0-9]+$/g, '')}-${suffix}`;
}
