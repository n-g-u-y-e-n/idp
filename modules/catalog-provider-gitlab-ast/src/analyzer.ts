import { Entity } from '@backstage/catalog-model';
import {
  canonicalizeExternalSystem,
  IDP_ANNOTATIONS,
  ObservedEdgeRecord,
  ObservedNodeRecord,
  sanitizeEntityName,
} from '@internal/shared-types';
import { extractJavaLineage } from './extractors/javaAstExtractor';
import { extractApiEntities } from './extractors/openApiExtractor';
import {
  extractSpringConfig,
  RepoFileInput,
} from './extractors/springConfigExtractor';
import {
  extractMyBatisXmlLineage,
  extractSqlLineage,
} from './extractors/sqlAstExtractor';

export interface GitLabRepoSnapshot {
  projectId: number;
  projectSlug: string;
  serviceName: string;
  gitlabGroup: string;
  branch: string;
  commitSha: string;
  files: RepoFileInput[];
}

export interface AnalyzedRepoResult {
  entities: Entity[];
  nodes: ObservedNodeRecord[];
  edges: ObservedEdgeRecord[];
}

/**
 * Runs the full SQL/Java/Spring/MyBatis/OpenAPI AST extraction pipeline on a GitLab repo snapshot.
 */
export function analyzeGitLabRepository(
  repo: GitLabRepoSnapshot,
  observedAt = new Date().toISOString(),
  knownServiceNames: Set<string> = new Set(),
): AnalyzedRepoResult {
  const serviceName = sanitizeEntityName(repo.serviceName);
  const serviceRef = `component:default/${serviceName}`;

  const springConfig = extractSpringConfig(repo.files);
  const entityMap = new Map<string, Entity>();
  const nodeMap = new Map<string, ObservedNodeRecord>();
  const edgeMap = new Map<string, ObservedEdgeRecord>();

  const producesTo = new Set<string>();
  const consumesFrom = new Set<string>();
  const readsFrom = new Set<string>();
  const writesTo = new Set<string>();
  const callsExternal = new Set<string>();
  const dependsOn = new Set<string>();

  const addEdge = (edge: ObservedEdgeRecord) => {
    const key = `${edge.sourceEntityRef}::${edge.relationType}::${edge.targetEntityRef}`;
    const existing = edgeMap.get(key);
    if (existing) {
      existing.evidence.push(...edge.evidence);
      if (edge.confidence === 'high') {
        existing.confidence = 'high';
      }
      return;
    }
    edgeMap.set(key, edge);
  };

  const ensureKafkaTopic = (topicName: string): string => {
    const entityName = sanitizeEntityName(`kafka-${topicName}`);
    const ref = `resource:default/${entityName}`;
    if (!entityMap.has(ref)) {
      entityMap.set(ref, {
        apiVersion: 'backstage.io/v1alpha1',
        kind: 'Resource',
        metadata: {
          name: entityName,
          namespace: 'default',
          title: topicName,
          description: `Kafka topic discovered via GitLab AST (${repo.projectSlug})`,
          annotations: {
            'backstage.io/managed-by-location': `gitlab-ast:${repo.projectSlug}/kafka/${topicName}`,
            'backstage.io/managed-by-origin-location': `gitlab-ast:${repo.projectSlug}`,
            [IDP_ANNOTATIONS.PROVENANCE]: 'observed',
            [IDP_ANNOTATIONS.LAST_OBSERVED_AT]: observedAt,
          },
          tags: ['observed', 'kafka-topic'],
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
      lastSeenAt: observedAt,
    });
    return ref;
  };

  const ensureDbObject = (
    name: string,
    objectType: 'db-table' | 'db-view' | 'db-procedure',
    engine: 'oracle' | 'postgresql' | 'unknown',
  ): string => {
    const normalizedEngine = engine === 'unknown' ? 'oracle' : engine;
    const entityName = sanitizeEntityName(`${normalizedEngine}-${name}`);
    const ref = `resource:default/${entityName}`;
    if (!entityMap.has(ref)) {
      entityMap.set(ref, {
        apiVersion: 'backstage.io/v1alpha1',
        kind: 'Resource',
        metadata: {
          name: entityName,
          namespace: 'default',
          title: name,
          description: `${normalizedEngine} ${objectType} discovered via GitLab AST`,
          annotations: {
            'backstage.io/managed-by-location': `gitlab-ast:${repo.projectSlug}/db/${normalizedEngine}/${name}`,
            'backstage.io/managed-by-origin-location': `gitlab-ast:${repo.projectSlug}`,
            [IDP_ANNOTATIONS.PROVENANCE]: 'observed',
            [IDP_ANNOTATIONS.DB_ENGINE]: normalizedEngine,
            [IDP_ANNOTATIONS.LAST_OBSERVED_AT]: observedAt,
          },
          tags: ['observed', normalizedEngine, objectType],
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
      title: name,
      provenance: 'observed',
      metadata: { dbEngine: normalizedEngine },
      lastSeenAt: observedAt,
    });
    return ref;
  };

  const ensureExternalSystem = (rawTarget: string): string => {
    const ext = canonicalizeExternalSystem(rawTarget);
    const entityName = sanitizeEntityName(`ext-${ext.canonicalName}`);
    if (!entityMap.has(ext.entityRef)) {
      entityMap.set(ext.entityRef, {
        apiVersion: 'backstage.io/v1alpha1',
        kind: 'Resource',
        metadata: {
          name: entityName,
          namespace: 'default',
          title: ext.title,
          description: `External system (${ext.title}) discovered via GitLab AST`,
          annotations: {
            'backstage.io/managed-by-location': `gitlab-ast:${repo.projectSlug}/external/${ext.canonicalName}`,
            'backstage.io/managed-by-origin-location': `gitlab-ast:${repo.projectSlug}`,
            [IDP_ANNOTATIONS.PROVENANCE]: 'observed',
            [IDP_ANNOTATIONS.LAST_OBSERVED_AT]: observedAt,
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
      name: entityName,
      title: ext.title,
      provenance: 'observed',
      lastSeenAt: observedAt,
    });
    return ext.entityRef;
  };

  // 1. Analyze every Java, SQL, and MyBatis XML file
  for (const file of repo.files) {
    const lower = file.path.toLowerCase();

    if (lower.endsWith('.java')) {
      const javaRes = extractJavaLineage(
        file.content,
        file.path,
        springConfig.properties,
        springConfig.dbEngine,
      );

      for (const k of javaRes.kafka) {
        const topicRef = ensureKafkaTopic(k.topic);
        if (k.direction === 'producesTo') {
          producesTo.add(topicRef);
        } else {
          consumesFrom.add(topicRef);
        }
        addEdge({
          sourceEntityRef: serviceRef,
          targetEntityRef: topicRef,
          relationType: k.direction,
          provenance: 'observed',
          confidence: k.confidence,
          sources: ['gitlab-ast'],
          evidence: [
            {
              source: 'gitlab-ast',
              extractor: 'java-ast',
              detail: k.detail,
              location: `${repo.projectSlug}/${k.filePath}${k.line ? `:${k.line}` : ''}`,
              observedAt,
            },
          ],
          lastSeenAt: observedAt,
        });
      }

      for (const s of javaRes.sql) {
        const dbRef = ensureDbObject(s.objectName, s.objectType, s.engine);
        if (s.operation === 'readsFrom') {
          readsFrom.add(dbRef);
        } else {
          writesTo.add(dbRef);
        }
        addEdge({
          sourceEntityRef: serviceRef,
          targetEntityRef: dbRef,
          relationType: s.operation,
          provenance: 'observed',
          confidence: 'high',
          sources: ['gitlab-ast'],
          evidence: [
            {
              source: 'gitlab-ast',
              extractor: s.extractor,
              detail: s.detail,
              location: `${repo.projectSlug}/${s.filePath}`,
              observedAt,
            },
          ],
          lastSeenAt: observedAt,
        });
      }

      for (const h of javaRes.http) {
        const normalizedName = sanitizeEntityName(h.target);
        if (!h.isUrl && (knownServiceNames.size === 0 || knownServiceNames.has(normalizedName))) {
          const targetRef = `component:default/${normalizedName}`;
          dependsOn.add(targetRef);
          addEdge({
            sourceEntityRef: serviceRef,
            targetEntityRef: targetRef,
            relationType: 'dependsOn',
            provenance: 'observed',
            confidence: 'high',
            sources: ['gitlab-ast'],
            evidence: [
              {
                source: 'gitlab-ast',
                extractor: 'java-ast',
                detail: h.detail,
                location: `${repo.projectSlug}/${h.filePath}${h.line ? `:${h.line}` : ''}`,
                observedAt,
              },
            ],
            lastSeenAt: observedAt,
          });
        } else {
          const extRef = ensureExternalSystem(h.target);
          callsExternal.add(extRef);
          addEdge({
            sourceEntityRef: serviceRef,
            targetEntityRef: extRef,
            relationType: 'callsExternal',
            provenance: 'observed',
            confidence: 'high',
            sources: ['gitlab-ast'],
            evidence: [
              {
                source: 'gitlab-ast',
                extractor: 'java-ast',
                detail: h.detail,
                location: `${repo.projectSlug}/${h.filePath}${h.line ? `:${h.line}` : ''}`,
                observedAt,
              },
            ],
            lastSeenAt: observedAt,
          });
        }
      }
    } else if (lower.endsWith('.sql')) {
      const sqlItems = extractSqlLineage(
        file.content,
        file.path,
        springConfig.dbEngine,
      );
      for (const s of sqlItems) {
        const dbRef = ensureDbObject(s.objectName, s.objectType, s.engine);
        if (s.operation === 'readsFrom') {
          readsFrom.add(dbRef);
        } else {
          writesTo.add(dbRef);
        }
        addEdge({
          sourceEntityRef: serviceRef,
          targetEntityRef: dbRef,
          relationType: s.operation,
          provenance: 'observed',
          confidence: 'high',
          sources: ['gitlab-ast'],
          evidence: [
            {
              source: 'gitlab-ast',
              extractor: s.extractor,
              detail: s.detail,
              location: `${repo.projectSlug}/${s.filePath}`,
              observedAt,
            },
          ],
          lastSeenAt: observedAt,
        });
      }
    } else if (lower.endsWith('.xml') && file.content.includes('<mapper')) {
      const mbItems = extractMyBatisXmlLineage(
        file.content,
        file.path,
        springConfig.dbEngine,
      );
      for (const s of mbItems) {
        const dbRef = ensureDbObject(s.objectName, s.objectType, s.engine);
        if (s.operation === 'readsFrom') {
          readsFrom.add(dbRef);
        } else {
          writesTo.add(dbRef);
        }
        addEdge({
          sourceEntityRef: serviceRef,
          targetEntityRef: dbRef,
          relationType: s.operation,
          provenance: 'observed',
          confidence: 'high',
          sources: ['gitlab-ast'],
          evidence: [
            {
              source: 'gitlab-ast',
              extractor: 'mybatis-xml',
              detail: s.detail,
              location: `${repo.projectSlug}/${s.filePath}`,
              observedAt,
            },
          ],
          lastSeenAt: observedAt,
        });
      }
    }
  }

  // 2. External endpoints declared in Spring application*.yml
  for (const extUrl of springConfig.externalUrls) {
    const extRef = ensureExternalSystem(extUrl.url);
    callsExternal.add(extRef);
    addEdge({
      sourceEntityRef: serviceRef,
      targetEntityRef: extRef,
      relationType: 'callsExternal',
      provenance: 'observed',
      confidence: 'medium',
      sources: ['gitlab-ast'],
      evidence: [
        {
          source: 'gitlab-ast',
          extractor: 'spring-config',
          detail: `Property ${extUrl.key} -> ${extUrl.url}`,
          location: `${repo.projectSlug}/${extUrl.filePath}`,
          observedAt,
        },
      ],
      lastSeenAt: observedAt,
    });
  }

  // 3. Extract real OpenAPI / AsyncAPI specs
  const apiEntities = extractApiEntities({
    serviceName,
    projectSlug: repo.projectSlug,
    gitlabGroup: repo.gitlabGroup,
    branch: repo.branch,
    files: repo.files,
    observedAt,
  });
  const providesApis: string[] = [];
  for (const api of apiEntities) {
    const apiRef = `api:default/${api.metadata.name}`;
    providesApis.push(apiRef);
    entityMap.set(apiRef, api);
  }

  // 4. Emit the enriched Component descriptor carrying directional lineage spec fields
  // (processed into native Backstage relations by DataFlowRelationProcessor)
  entityMap.set(serviceRef, {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'Component',
    metadata: {
      name: serviceName,
      namespace: 'default',
      title: repo.serviceName,
      description: `Observed service analyzed via GitLab AST (${repo.projectSlug}@${repo.branch})`,
      annotations: {
        'backstage.io/managed-by-location': `gitlab-ast:${repo.projectSlug}`,
        'backstage.io/managed-by-origin-location': `gitlab-ast:${repo.projectSlug}`,
        'gitlab.com/project-slug': repo.projectSlug,
        [IDP_ANNOTATIONS.PROVENANCE]: 'observed',
        [IDP_ANNOTATIONS.GITLAB_GROUP]: repo.gitlabGroup,
        [IDP_ANNOTATIONS.LAST_OBSERVED_AT]: observedAt,
        'idp.ocb.vn/git-branch': repo.branch,
        'idp.ocb.vn/git-commit': repo.commitSha,
      },
      tags: ['observed', 'gitlab-ast', sanitizeEntityName(repo.gitlabGroup)],
    },
    spec: {
      type: serviceName.includes('adapter') ? 'adapter' : 'service',
      lifecycle: 'experimental',
      owner: 'group:default/observed-unowned',
      system: `system:default/${sanitizeEntityName(`grp-${repo.gitlabGroup}`)}`,
      providesApis,
      dependsOn: Array.from(dependsOn),
      producesTo: Array.from(producesTo),
      consumesFrom: Array.from(consumesFrom),
      readsFrom: Array.from(readsFrom),
      writesTo: Array.from(writesTo),
      callsExternal: Array.from(callsExternal),
    },
  });

  nodeMap.set(serviceRef, {
    entityRef: serviceRef,
    kind: 'Component',
    type: serviceName.includes('adapter') ? 'adapter' : 'service',
    name: serviceName,
    title: repo.serviceName,
    gitlabGroup: repo.gitlabGroup,
    provenance: 'observed',
    metadata: {
      projectSlug: repo.projectSlug,
      branch: repo.branch,
      commitSha: repo.commitSha,
      dbEngine: springConfig.dbEngine,
      apiCount: providesApis.length,
    },
    lastSeenAt: observedAt,
  });

  return {
    entities: Array.from(entityMap.values()),
    nodes: Array.from(nodeMap.values()),
    edges: Array.from(edgeMap.values()),
  };
}
