import crypto from 'crypto';
import path from 'path';
import { Knex } from 'knex';
import {
  DirectionalRelationType,
  DriftItem,
  EdgeConfidence,
  EvidenceItem,
  GroupGraphEdge,
  GroupGraphNode,
  GroupGraphResponse,
  ImpactAnalysisResponse,
  ImpactEdge,
  ImpactNode,
  LineageRankingsResponse,
  LineageSource,
  LineageSummaryResponse,
  ObservedEdgeRecord,
  ObservedNodeRecord,
  RankedDbObjectItem,
  RankedExternalSystemItem,
  RankedKafkaTopicItem,
  RankedServiceItem,
} from '@internal/shared-types';

const MIGRATIONS_DIR = path.resolve(__dirname, '../../migrations');

const CONFIDENCE_RANK: Record<EdgeConfidence, number> = {
  low: 1,
  medium: 2,
  high: 3,
};

const RUNTIME_SOURCES = new Set<LineageSource>([
  'uat-k8s',
  'kafka-admin',
  'otel-runtime',
]);
const STATIC_SOURCES = new Set<LineageSource>([
  'gitlab-ast',
  'catalog-info',
]);

export interface IngestionRunRecord {
  runId: string;
  providerName: string;
  startedAt: string;
  finishedAt: string | null;
  status: 'running' | 'completed' | 'failed';
  nodesUpserted: number;
  edgesUpserted: number;
  errorSummary: string | null;
}

export interface DeclaredEntitySnapshot {
  entityRef: string;
  owner?: string;
  relations: Array<{ type: string; targetRef: string }>;
}

function buildEdgeKey(
  sourceEntityRef: string,
  relationType: DirectionalRelationType,
  targetEntityRef: string,
): string {
  return `${sourceEntityRef}::${relationType}::${targetEntityRef}`;
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) {
    return fallback;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mergeConfidence(
  existing: EdgeConfidence,
  incoming: EdgeConfidence,
  mergedSources: LineageSource[],
): EdgeConfidence {
  const hasRuntime = mergedSources.some(s => RUNTIME_SOURCES.has(s));
  const hasStatic = mergedSources.some(s => STATIC_SOURCES.has(s));
  // Cross-corroboration between runtime telemetry and static AST upgrades confidence to high
  if (hasRuntime && hasStatic) {
    return 'high';
  }
  return CONFIDENCE_RANK[incoming] > CONFIDENCE_RANK[existing]
    ? incoming
    : existing;
}

export class LineageDatabase {
  constructor(private readonly db: Knex) {}

  async applyMigrations(): Promise<void> {
    await this.db.migrate.latest({
      directory: MIGRATIONS_DIR,
    });
  }

  async upsertBatch(options: {
    providerName: string;
    nodes: ObservedNodeRecord[];
    edges: ObservedEdgeRecord[];
  }): Promise<IngestionRunRecord> {
    const runId = crypto.randomUUID();
    const startedAt = new Date().toISOString();

    await this.db('observed_ingestion_runs').insert({
      run_id: runId,
      provider_name: options.providerName,
      started_at: startedAt,
      finished_at: null,
      status: 'running',
      nodes_upserted: 0,
      edges_upserted: 0,
      error_summary: null,
    });

    try {
      await this.db.transaction(async trx => {
        for (const node of options.nodes) {
          const existing = await trx('observed_nodes')
            .where({ entity_ref: node.entityRef })
            .first();

          if (existing) {
            const existingMeta = parseJsonSafe<Record<string, unknown>>(
              existing.metadata_json,
              {},
            );
            const mergedMeta = {
              ...existingMeta,
              ...(node.metadata ?? {}),
            };
            // Never downgrade claimed/governed provenance back to observed
            const provenance =
              existing.provenance === 'governed' ||
              existing.provenance === 'claimed'
                ? existing.provenance
                : node.provenance;

            await trx('observed_nodes')
              .where({ entity_ref: node.entityRef })
              .update({
                kind: node.kind,
                type: node.type,
                name: node.name,
                title: node.title ?? existing.title,
                gitlab_group: node.gitlabGroup ?? existing.gitlab_group,
                provenance,
                excluded:
                  node.excluded !== undefined
                    ? Boolean(node.excluded)
                    : Boolean(existing.excluded),
                metadata_json: JSON.stringify(mergedMeta),
                last_seen_at: node.lastSeenAt,
                active: true,
              });
          } else {
            await trx('observed_nodes').insert({
              entity_ref: node.entityRef,
              kind: node.kind,
              type: node.type,
              name: node.name,
              title: node.title ?? null,
              gitlab_group: node.gitlabGroup ?? null,
              provenance: node.provenance,
              excluded: Boolean(node.excluded ?? false),
              metadata_json: JSON.stringify(node.metadata ?? {}),
              first_seen_at: node.lastSeenAt,
              last_seen_at: node.lastSeenAt,
              active: true,
            });
          }
        }

        for (const edge of options.edges) {
          const edgeKey = buildEdgeKey(
            edge.sourceEntityRef,
            edge.relationType,
            edge.targetEntityRef,
          );
          const existing = await trx('observed_edges')
            .where({ edge_key: edgeKey })
            .first();

          if (existing) {
            const existingSources = parseJsonSafe<LineageSource[]>(
              existing.sources_json,
              [],
            );
            const existingEvidence = parseJsonSafe<EvidenceItem[]>(
              existing.evidence_json,
              [],
            );

            const mergedSources = Array.from(
              new Set<LineageSource>([...existingSources, ...edge.sources]),
            );
            const evidenceMap = new Map<string, EvidenceItem>();
            for (const ev of [...existingEvidence, ...edge.evidence]) {
              const evKey = `${ev.source}|${ev.extractor}|${ev.location ?? ''}|${ev.detail}`;
              evidenceMap.set(evKey, ev);
            }
            const mergedEvidence = Array.from(evidenceMap.values()).slice(-25);
            const mergedConf = mergeConfidence(
              existing.confidence as EdgeConfidence,
              edge.confidence,
              mergedSources,
            );

            await trx('observed_edges')
              .where({ edge_key: edgeKey })
              .update({
                confidence: mergedConf,
                sources_json: JSON.stringify(mergedSources),
                evidence_json: JSON.stringify(mergedEvidence),
                last_seen_at: edge.lastSeenAt,
                active: true,
              });
          } else {
            await trx('observed_edges').insert({
              edge_key: edgeKey,
              source_entity_ref: edge.sourceEntityRef,
              target_entity_ref: edge.targetEntityRef,
              relation_type: edge.relationType,
              provenance: edge.provenance,
              confidence: edge.confidence,
              sources_json: JSON.stringify(Array.from(new Set(edge.sources))),
              evidence_json: JSON.stringify(edge.evidence.slice(-25)),
              first_seen_at: edge.lastSeenAt,
              last_seen_at: edge.lastSeenAt,
              active: true,
            });
          }
        }
      });

      const finishedAt = new Date().toISOString();
      await this.db('observed_ingestion_runs')
        .where({ run_id: runId })
        .update({
          finished_at: finishedAt,
          status: 'completed',
          nodes_upserted: options.nodes.length,
          edges_upserted: options.edges.length,
        });

      return {
        runId,
        providerName: options.providerName,
        startedAt,
        finishedAt,
        status: 'completed',
        nodesUpserted: options.nodes.length,
        edgesUpserted: options.edges.length,
        errorSummary: null,
      };
    } catch (error) {
      const finishedAt = new Date().toISOString();
      const message = error instanceof Error ? error.message : String(error);
      await this.db('observed_ingestion_runs')
        .where({ run_id: runId })
        .update({
          finished_at: finishedAt,
          status: 'failed',
          error_summary: message,
        });
      throw error;
    }
  }

  private async loadActiveGraph(confidenceFilter: EdgeConfidence | 'all') {
    const rawNodes = await this.db('observed_nodes').where({ active: true });
    const rawEdges = await this.db('observed_edges').where({ active: true });

    const excludedRefs = new Set<string>();
    const nodeByRef = new Map<
      string,
      ObservedNodeRecord & { metadata: Record<string, unknown> }
    >();

    for (const row of rawNodes) {
      const isExcluded = Boolean(row.excluded);
      if (isExcluded) {
        excludedRefs.add(row.entity_ref);
      }
      nodeByRef.set(row.entity_ref, {
        entityRef: row.entity_ref,
        kind: row.kind,
        type: row.type,
        name: row.name,
        title: row.title ?? undefined,
        gitlabGroup: row.gitlab_group ?? undefined,
        provenance: row.provenance,
        excluded: isExcluded,
        metadata: parseJsonSafe<Record<string, unknown>>(row.metadata_json, {}),
        lastSeenAt: String(row.last_seen_at),
      });
    }

    const minRank =
      confidenceFilter === 'all' ? 0 : CONFIDENCE_RANK[confidenceFilter];

    const edges: ObservedEdgeRecord[] = [];
    for (const row of rawEdges) {
      if (
        excludedRefs.has(row.source_entity_ref) ||
        excludedRefs.has(row.target_entity_ref)
      ) {
        continue;
      }
      const conf = row.confidence as EdgeConfidence;
      if (CONFIDENCE_RANK[conf] < minRank) {
        continue;
      }
      edges.push({
        sourceEntityRef: row.source_entity_ref,
        targetEntityRef: row.target_entity_ref,
        relationType: row.relation_type as DirectionalRelationType,
        provenance: row.provenance,
        confidence: conf,
        sources: parseJsonSafe<LineageSource[]>(row.sources_json, []),
        evidence: parseJsonSafe<EvidenceItem[]>(row.evidence_json, []),
        lastSeenAt: String(row.last_seen_at),
      });
    }

    return { nodeByRef, excludedRefs, edges };
  }

  async getSummary(): Promise<LineageSummaryResponse> {
    const { nodeByRef, excludedRefs, edges } =
      await this.loadActiveGraph('all');

    let serviceCount = 0;
    let externalSystemCount = 0;
    let kafkaTopicCount = 0;
    let dbObjectCount = 0;
    const gitlabGroups = new Set<string>();
    let lastSyncedAt: string | null = null;

    for (const node of nodeByRef.values()) {
      if (node.excluded) {
        continue;
      }
      if (!lastSyncedAt || node.lastSeenAt > lastSyncedAt) {
        lastSyncedAt = node.lastSeenAt;
      }
      if (node.kind === 'Component') {
        serviceCount += 1;
        if (node.gitlabGroup) {
          gitlabGroups.add(node.gitlabGroup);
        }
      } else if (node.kind === 'Resource') {
        if (node.type === 'external-system') {
          externalSystemCount += 1;
        } else if (node.type === 'kafka-topic') {
          kafkaTopicCount += 1;
        } else if (
          node.type === 'db-table' ||
          node.type === 'db-view' ||
          node.type === 'db-procedure'
        ) {
          dbObjectCount += 1;
        }
      }
    }

    return {
      serviceCount,
      gitlabGroupCount: gitlabGroups.size,
      externalSystemCount,
      kafkaTopicCount,
      dbObjectCount,
      edgeCount: edges.length,
      excludedServiceCount: excludedRefs.size,
      lastSyncedAt,
    };
  }

  async getRankings(
    confidenceFilter: EdgeConfidence | 'all' = 'high',
    limit = 15,
  ): Promise<LineageRankingsResponse> {
    const { nodeByRef, edges } = await this.loadActiveGraph(confidenceFilter);

    // Track Kafka topic producers & consumers so we can also compute Kafka-mediated service dependencies
    const topicProducers = new Map<string, Set<string>>();
    const topicConsumers = new Map<string, Set<string>>();
    const serviceDependents = new Map<string, Set<string>>();
    const externalCallers = new Map<string, Set<string>>();
    const dbReaders = new Map<string, Set<string>>();
    const dbWriters = new Map<string, Set<string>>();

    for (const edge of edges) {
      if (edge.relationType === 'dependsOn') {
        const set = serviceDependents.get(edge.targetEntityRef) ?? new Set();
        set.add(edge.sourceEntityRef);
        serviceDependents.set(edge.targetEntityRef, set);
      } else if (edge.relationType === 'callsExternal') {
        const set = externalCallers.get(edge.targetEntityRef) ?? new Set();
        set.add(edge.sourceEntityRef);
        externalCallers.set(edge.targetEntityRef, set);
      } else if (edge.relationType === 'producesTo') {
        const set = topicProducers.get(edge.targetEntityRef) ?? new Set();
        set.add(edge.sourceEntityRef);
        topicProducers.set(edge.targetEntityRef, set);
      } else if (edge.relationType === 'consumesFrom') {
        const set = topicConsumers.get(edge.targetEntityRef) ?? new Set();
        set.add(edge.sourceEntityRef);
        topicConsumers.set(edge.targetEntityRef, set);
      } else if (edge.relationType === 'readsFrom') {
        const set = dbReaders.get(edge.targetEntityRef) ?? new Set();
        set.add(edge.sourceEntityRef);
        dbReaders.set(edge.targetEntityRef, set);
      } else if (edge.relationType === 'writesTo') {
        const set = dbWriters.get(edge.targetEntityRef) ?? new Set();
        set.add(edge.sourceEntityRef);
        dbWriters.set(edge.targetEntityRef, set);
      }
    }

    // Add Kafka-mediated dependents: consumer depends on producer via shared topic
    for (const [topicRef, producers] of topicProducers.entries()) {
      const consumers = topicConsumers.get(topicRef);
      if (!consumers) {
        continue;
      }
      for (const producer of producers) {
        const set = serviceDependents.get(producer) ?? new Set();
        for (const consumer of consumers) {
          if (consumer !== producer) {
            set.add(consumer);
          }
        }
        serviceDependents.set(producer, set);
      }
    }

    const topDependedServices: RankedServiceItem[] = Array.from(
      serviceDependents.entries(),
    )
      .map(([ref, deps]) => {
        const node = nodeByRef.get(ref);
        return {
          entityRef: ref,
          name: node?.name ?? ref,
          gitlabGroup: node?.gitlabGroup ?? 'unassigned',
          dependentCount: deps.size,
        };
      })
      .filter(item => item.dependentCount > 0)
      .sort((a, b) => b.dependentCount - a.dependentCount)
      .slice(0, limit);

    const topExternalSystems: RankedExternalSystemItem[] = Array.from(
      externalCallers.entries(),
    )
      .map(([ref, callers]) => {
        const node = nodeByRef.get(ref);
        return {
          entityRef: ref,
          name: node?.name ?? ref,
          title: node?.title ?? node?.name ?? ref,
          callerCount: callers.size,
        };
      })
      .sort((a, b) => b.callerCount - a.callerCount)
      .slice(0, limit);

    const allDbRefs = new Set<string>([
      ...dbReaders.keys(),
      ...dbWriters.keys(),
    ]);
    const topDbObjects: RankedDbObjectItem[] = Array.from(allDbRefs)
      .map(ref => {
        const node = nodeByRef.get(ref);
        const readers = dbReaders.get(ref) ?? new Set();
        const writers = dbWriters.get(ref) ?? new Set();
        const combined = new Set([...readers, ...writers]);
        const engineRaw = String(node?.metadata?.dbEngine ?? 'unknown');
        const engine: RankedDbObjectItem['engine'] =
          engineRaw === 'oracle' || engineRaw === 'postgresql'
            ? engineRaw
            : 'unknown';
        const objectType: RankedDbObjectItem['objectType'] =
          node?.type === 'db-view' || node?.type === 'db-procedure'
            ? node.type
            : 'db-table';
        return {
          entityRef: ref,
          name: node?.name ?? ref,
          title: node?.title ?? node?.name ?? ref,
          objectType,
          engine,
          serviceCount: combined.size,
          writerCount: writers.size,
          readerCount: readers.size,
        };
      })
      .sort(
        (a, b) =>
          b.serviceCount - a.serviceCount || b.writerCount - a.writerCount,
      )
      .slice(0, limit);

    const allTopicRefs = new Set<string>([
      ...topicProducers.keys(),
      ...topicConsumers.keys(),
    ]);
    const topKafkaTopics: RankedKafkaTopicItem[] = Array.from(allTopicRefs)
      .map(ref => {
        const node = nodeByRef.get(ref);
        const producers = topicProducers.get(ref) ?? new Set();
        const consumers = topicConsumers.get(ref) ?? new Set();
        const combined = new Set([...producers, ...consumers]);
        return {
          entityRef: ref,
          name: node?.name ?? ref,
          title: node?.title ?? node?.name ?? ref,
          serviceCount: combined.size,
          producerCount: producers.size,
          consumerCount: consumers.size,
        };
      })
      .sort((a, b) => b.serviceCount - a.serviceCount)
      .slice(0, limit);

    return {
      confidenceFilter,
      topDependedServices,
      topExternalSystems,
      topDbObjects,
      topKafkaTopics,
    };
  }

  async getGroupGraph(
    confidenceFilter: EdgeConfidence | 'all' = 'high',
  ): Promise<GroupGraphResponse> {
    const { nodeByRef, edges } = await this.loadActiveGraph(confidenceFilter);

    const groupMap = new Map<string, GroupGraphNode>();
    let lastSyncedAt: string | null = null;

    for (const node of nodeByRef.values()) {
      if (node.excluded || node.kind !== 'Component') {
        continue;
      }
      if (!lastSyncedAt || node.lastSeenAt > lastSyncedAt) {
        lastSyncedAt = node.lastSeenAt;
      }
      const groupName = node.gitlabGroup ?? 'unassigned';
      const entry = groupMap.get(groupName) ?? {
        group: groupName,
        serviceCount: 0,
        services: [],
      };
      entry.serviceCount += 1;
      entry.services.push({
        entityRef: node.entityRef,
        name: node.name,
        title: node.title,
      });
      groupMap.set(groupName, entry);
    }

    const groupEdgeMap = new Map<string, GroupGraphEdge>();

    const recordGroupPair = (
      srcRef: string,
      dstRef: string,
      relationType: DirectionalRelationType,
      confidence: EdgeConfidence,
      via?: string,
    ) => {
      const srcNode = nodeByRef.get(srcRef);
      const dstNode = nodeByRef.get(dstRef);
      if (
        !srcNode ||
        !dstNode ||
        srcNode.kind !== 'Component' ||
        dstNode.kind !== 'Component'
      ) {
        return;
      }
      const srcGroup = srcNode.gitlabGroup ?? 'unassigned';
      const dstGroup = dstNode.gitlabGroup ?? 'unassigned';
      if (srcGroup === dstGroup) {
        return;
      }
      const key = `${srcGroup}->${dstGroup}`;
      const existing = groupEdgeMap.get(key) ?? {
        sourceGroup: srcGroup,
        targetGroup: dstGroup,
        edgeCount: 0,
        pairs: [],
      };
      existing.edgeCount += 1;
      existing.pairs.push({
        sourceEntityRef: srcRef,
        targetEntityRef: dstRef,
        relationType,
        via,
        confidence,
      });
      groupEdgeMap.set(key, existing);
    };

    const topicProducers = new Map<string, ObservedEdgeRecord[]>();
    const topicConsumers = new Map<string, ObservedEdgeRecord[]>();

    for (const edge of edges) {
      if (edge.relationType === 'dependsOn') {
        recordGroupPair(
          edge.sourceEntityRef,
          edge.targetEntityRef,
          'dependsOn',
          edge.confidence,
        );
      } else if (edge.relationType === 'producesTo') {
        const arr = topicProducers.get(edge.targetEntityRef) ?? [];
        arr.push(edge);
        topicProducers.set(edge.targetEntityRef, arr);
      } else if (edge.relationType === 'consumesFrom') {
        const arr = topicConsumers.get(edge.targetEntityRef) ?? [];
        arr.push(edge);
        topicConsumers.set(edge.targetEntityRef, arr);
      }
    }

    // Inter-group Kafka-mediated edges
    for (const [topicRef, producers] of topicProducers.entries()) {
      const consumers = topicConsumers.get(topicRef) ?? [];
      const topicTitle = nodeByRef.get(topicRef)?.title ?? topicRef;
      for (const prod of producers) {
        for (const cons of consumers) {
          if (prod.sourceEntityRef !== cons.sourceEntityRef) {
            recordGroupPair(
              cons.sourceEntityRef,
              prod.sourceEntityRef,
              'consumesFrom',
              CONFIDENCE_RANK[prod.confidence] <
                CONFIDENCE_RANK[cons.confidence]
                ? prod.confidence
                : cons.confidence,
              topicTitle,
            );
          }
        }
      }
    }

    return {
      groups: Array.from(groupMap.values()).sort(
        (a, b) => b.serviceCount - a.serviceCount,
      ),
      edges: Array.from(groupEdgeMap.values()).sort(
        (a, b) => b.edgeCount - a.edgeCount,
      ),
      lastSyncedAt,
    };
  }

  async getImpactAnalysis(options: {
    entityRef: string;
    depth?: number;
    direction?: 'upstream' | 'downstream' | 'both';
    confidenceFilter?: EdgeConfidence | 'all';
  }): Promise<ImpactAnalysisResponse | null> {
    const maxDepth = Math.min(Math.max(options.depth ?? 2, 1), 4);
    const direction = options.direction ?? 'both';
    const { nodeByRef, edges } = await this.loadActiveGraph(
      options.confidenceFilter ?? 'all',
    );

    const rootNode = nodeByRef.get(options.entityRef);
    if (!rootNode) {
      return null;
    }

    const outgoing = new Map<string, ObservedEdgeRecord[]>();
    const incoming = new Map<string, ObservedEdgeRecord[]>();

    for (const edge of edges) {
      const outArr = outgoing.get(edge.sourceEntityRef) ?? [];
      outArr.push(edge);
      outgoing.set(edge.sourceEntityRef, outArr);

      const inArr = incoming.get(edge.targetEntityRef) ?? [];
      inArr.push(edge);
      incoming.set(edge.targetEntityRef, inArr);
    }

    const visited = new Map<string, ImpactNode>();
    const collectedEdges = new Map<string, ImpactEdge>();

    const rootImpactNode: ImpactNode = {
      entityRef: rootNode.entityRef,
      kind: rootNode.kind,
      type: rootNode.type,
      name: rootNode.name,
      title: rootNode.title,
      gitlabGroup: rootNode.gitlabGroup,
      depth: 0,
      direction: 'root',
    };
    visited.set(rootNode.entityRef, rootImpactNode);

    const queue: Array<{
      ref: string;
      depth: number;
      dir: 'upstream' | 'downstream';
    }> = [];

    if (direction === 'downstream' || direction === 'both') {
      queue.push({ ref: rootNode.entityRef, depth: 0, dir: 'downstream' });
    }
    if (direction === 'upstream' || direction === 'both') {
      queue.push({ ref: rootNode.entityRef, depth: 0, dir: 'upstream' });
    }

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (current.depth >= maxDepth) {
        continue;
      }

      const relevantEdges =
        current.dir === 'downstream'
          ? outgoing.get(current.ref) ?? []
          : incoming.get(current.ref) ?? [];

      for (const edge of relevantEdges) {
        const nextRef =
          current.dir === 'downstream'
            ? edge.targetEntityRef
            : edge.sourceEntityRef;
        const edgeKey = buildEdgeKey(
          edge.sourceEntityRef,
          edge.relationType,
          edge.targetEntityRef,
        );
        collectedEdges.set(edgeKey, {
          sourceEntityRef: edge.sourceEntityRef,
          targetEntityRef: edge.targetEntityRef,
          relationType: edge.relationType,
          confidence: edge.confidence,
          sources: edge.sources,
          evidence: edge.evidence,
        });

        if (!visited.has(nextRef)) {
          const targetNode = nodeByRef.get(nextRef);
          visited.set(nextRef, {
            entityRef: nextRef,
            kind: targetNode?.kind ?? 'Resource',
            type: targetNode?.type ?? 'unknown',
            name: targetNode?.name ?? nextRef,
            title: targetNode?.title,
            gitlabGroup: targetNode?.gitlabGroup,
            depth: current.depth + 1,
            direction: current.dir,
          });
          queue.push({
            ref: nextRef,
            depth: current.depth + 1,
            dir: current.dir,
          });
        }
      }
    }

    const nodes = Array.from(visited.values());
    const affectedServiceCount = nodes.filter(
      n => n.entityRef !== rootNode.entityRef && n.kind === 'Component',
    ).length;

    return {
      root: rootImpactNode,
      nodes,
      edges: Array.from(collectedEdges.values()),
      affectedServiceCount,
    };
  }

  async searchNodes(query: string, limit = 25): Promise<ObservedNodeRecord[]> {
    const q = query.trim().toLowerCase();
    const { nodeByRef } = await this.loadActiveGraph('all');
    const matches: ObservedNodeRecord[] = [];
    for (const node of nodeByRef.values()) {
      if (node.excluded) {
        continue;
      }
      if (
        !q ||
        node.name.toLowerCase().includes(q) ||
        (node.title && node.title.toLowerCase().includes(q)) ||
        node.entityRef.toLowerCase().includes(q) ||
        (node.gitlabGroup && node.gitlabGroup.toLowerCase().includes(q))
      ) {
        matches.push(node);
      }
      if (matches.length >= limit) {
        break;
      }
    }
    return matches;
  }

  async computeDrift(
    declaredEntities: DeclaredEntitySnapshot[],
  ): Promise<DriftItem[]> {
    const { nodeByRef, edges } = await this.loadActiveGraph('high');
    const drift: DriftItem[] = [];

    const declaredByRef = new Map<string, DeclaredEntitySnapshot>();
    const declaredEdgeSet = new Set<string>();
    for (const ent of declaredEntities) {
      declaredByRef.set(ent.entityRef.toLowerCase(), ent);
      for (const rel of ent.relations) {
        declaredEdgeSet.add(
          `${ent.entityRef.toLowerCase()}::${rel.type}::${rel.targetRef.toLowerCase()}`,
        );
      }
    }

    // 1. Observed services missing a claimed owner in catalog-info.yaml
    for (const node of nodeByRef.values()) {
      if (node.excluded || node.kind !== 'Component') {
        continue;
      }
      const declared = declaredByRef.get(node.entityRef.toLowerCase());
      if (
        !declared?.owner ||
        declared.owner.includes('unclaimed') ||
        declared.owner.includes('observed-unowned')
      ) {
        drift.push({
          entityRef: node.entityRef,
          targetEntityRef: node.entityRef,
          relationType: 'ownedBy',
          driftType: 'unowned_service',
          detail: `Live UAT service "${node.name}" has no claimed squad owner yet (Stage 1 Observed).`,
        });
      }
    }

    // 2. High-confidence observed edges not declared in catalog-info.yaml
    for (const edge of edges) {
      const key = `${edge.sourceEntityRef.toLowerCase()}::${edge.relationType}::${edge.targetEntityRef.toLowerCase()}`;
      if (!declaredEdgeSet.has(key)) {
        drift.push({
          entityRef: edge.sourceEntityRef,
          targetEntityRef: edge.targetEntityRef,
          relationType: edge.relationType,
          driftType: 'undeclared_observed',
          confidence: edge.confidence,
          detail: `Observed ${edge.relationType} -> ${edge.targetEntityRef} via [${edge.sources.join(', ')}] is not yet declared in catalog-info.yaml.`,
        });
      }
    }

    return drift;
  }

  async listRuns(limit = 20): Promise<IngestionRunRecord[]> {
    const rows = await this.db('observed_ingestion_runs')
      .orderBy('started_at', 'desc')
      .limit(limit);
    return rows.map(row => ({
      runId: row.run_id,
      providerName: row.provider_name,
      startedAt: String(row.started_at),
      finishedAt: row.finished_at ? String(row.finished_at) : null,
      status: row.status,
      nodesUpserted: Number(row.nodes_upserted),
      edgesUpserted: Number(row.edges_upserted),
      errorSummary: row.error_summary ?? null,
    }));
  }
}
