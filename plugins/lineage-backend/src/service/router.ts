import express from 'express';
import Router from 'express-promise-router';
import { z } from 'zod';
import {
  AuthService,
  DiscoveryService,
  HttpAuthService,
  LoggerService,
  PermissionsService,
} from '@backstage/backend-plugin-api';
import { CatalogClient } from '@backstage/catalog-client';
import { InputError, NotAllowedError } from '@backstage/errors';
import {
  AuthorizeResult,
  createPermission,
} from '@backstage/plugin-permission-common';
import { AuditClient } from '@internal/audit-client';
import {
  canonicalizeExternalSystem,
  DirectionalRelationType,
  EdgeConfidence,
  ObservedEdgeRecord,
  ObservedNodeRecord,
  sanitizeEntityName,
} from '@internal/shared-types';
import {
  DeclaredEntitySnapshot,
  LineageDatabase,
} from '../database/LineageDatabase';

export const lineageReadPermission = createPermission({
  name: 'lineage.read',
  attributes: { action: 'read' },
});

export const lineageReconcilePermission = createPermission({
  name: 'lineage.reconcile',
  attributes: { action: 'update' },
});

const evidenceSchema = z.object({
  source: z.enum([
    'uat-k8s',
    'kafka-admin',
    'otel-runtime',
    'gitlab-ast',
    'catalog-info',
    'excel-inventory',
  ]),
  extractor: z.string().min(1),
  detail: z.string().min(1),
  location: z.string().optional(),
  observedAt: z.string().min(1),
});

const nodeSchema = z.object({
  entityRef: z.string().min(1),
  kind: z.enum(['Component', 'Resource', 'System', 'API']),
  type: z.string().min(1),
  name: z.string().min(1),
  title: z.string().optional(),
  gitlabGroup: z.string().optional(),
  provenance: z.enum(['observed', 'claimed', 'governed']),
  excluded: z.boolean().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  lastSeenAt: z.string().min(1),
});

const edgeSchema = z.object({
  sourceEntityRef: z.string().min(1),
  targetEntityRef: z.string().min(1),
  relationType: z.enum([
    'producesTo',
    'consumesFrom',
    'readsFrom',
    'writesTo',
    'callsExternal',
    'dependsOn',
  ]),
  provenance: z.enum(['observed', 'claimed', 'governed']),
  confidence: z.enum(['high', 'medium', 'low']),
  sources: z.array(
    z.enum([
      'uat-k8s',
      'kafka-admin',
      'otel-runtime',
      'gitlab-ast',
      'catalog-info',
      'excel-inventory',
    ]),
  ),
  evidence: z.array(evidenceSchema),
  lastSeenAt: z.string().min(1),
});

const batchIngestSchema = z.object({
  providerName: z.string().min(1),
  nodes: z.array(nodeSchema),
  edges: z.array(edgeSchema),
});

const otelSpanSummarySchema = z.object({
  spans: z.array(
    z.object({
      serviceName: z.string().min(1),
      gitlabGroup: z.string().optional(),
      messagingSystem: z.string().optional(),
      messagingDestination: z.string().optional(),
      messagingOperation: z.enum(['publish', 'receive', 'process']).optional(),
      dbSystem: z.enum(['oracle', 'postgresql', 'mysql', 'mssql']).optional(),
      dbTable: z.string().optional(),
      dbOperation: z.enum(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'CALL']).optional(),
      peerService: z.string().optional(),
      serverAddress: z.string().optional(),
      observedAt: z.string().optional(),
    }),
  ),
});

export interface LineageRouterOptions {
  database: LineageDatabase;
  logger: LoggerService;
  httpAuth: HttpAuthService;
  auth: AuthService;
  discovery: DiscoveryService;
  permissions: PermissionsService;
  audit: AuditClient;
}

function parseConfidenceParam(raw: unknown): EdgeConfidence | 'all' {
  if (raw === 'high' || raw === 'medium' || raw === 'low' || raw === 'all') {
    return raw;
  }
  return 'high';
}

export async function createLineageRouter(
  options: LineageRouterOptions,
): Promise<express.Router> {
  const { database, logger, httpAuth, auth, discovery, permissions, audit } =
    options;
  const router = Router();
  router.use(express.json({ limit: '5mb' }));

  const catalogClient = new CatalogClient({ discoveryApi: discovery });

  async function requirePermission(
    req: express.Request,
    permission: typeof lineageReadPermission,
  ) {
    const credentials = await httpAuth.credentials(req);
    const [decision] = await permissions.authorize([{ permission }], {
      credentials,
    });
    if (decision.result !== AuthorizeResult.ALLOW) {
      throw new NotAllowedError(
        `Denied permission "${permission.name}" by IDP permission policy`,
      );
    }
    return credentials;
  }

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', plugin: 'lineage' });
  });

  router.get('/summary', async (req, res) => {
    await requirePermission(req, lineageReadPermission);
    const summary = await database.getSummary();
    res.json(summary);
  });

  router.get('/rankings', async (req, res) => {
    await requirePermission(req, lineageReadPermission);
    const confidence = parseConfidenceParam(req.query.confidence);
    const limit = Math.min(Number(req.query.limit ?? 15) || 15, 50);
    const rankings = await database.getRankings(confidence, limit);
    res.json(rankings);
  });

  router.get('/groups', async (req, res) => {
    await requirePermission(req, lineageReadPermission);
    const confidence = parseConfidenceParam(req.query.confidence);
    const graph = await database.getGroupGraph(confidence);
    res.json(graph);
  });

  router.get('/search', async (req, res) => {
    await requirePermission(req, lineageReadPermission);
    const q = String(req.query.q ?? '');
    const limit = Math.min(Number(req.query.limit ?? 25) || 25, 100);
    const items = await database.searchNodes(q, limit);
    res.json({ items });
  });

  router.get('/impact', async (req, res) => {
    await requirePermission(req, lineageReadPermission);
    const entityRef = String(req.query.entityRef ?? '').trim();
    if (!entityRef) {
      throw new InputError('Query parameter "entityRef" is required');
    }
    const depth = Number(req.query.depth ?? 2) || 2;
    const rawDir = String(req.query.direction ?? 'both');
    const direction =
      rawDir === 'upstream' || rawDir === 'downstream' ? rawDir : 'both';
    const confidence = parseConfidenceParam(req.query.confidence ?? 'all');

    const result = await database.getImpactAnalysis({
      entityRef,
      depth,
      direction,
      confidenceFilter: confidence,
    });
    if (!result) {
      res.status(404).json({ error: `Entity "${entityRef}" not found in lineage store` });
      return;
    }
    res.json(result);
  });

  router.get('/drift', async (req, res) => {
    await requirePermission(req, lineageReadPermission);
    const { token } = await auth.getPluginRequestToken({
      onBehalfOf: await auth.getOwnServiceCredentials(),
      targetPluginId: 'catalog',
    });

    const response = await catalogClient.getEntities(
      { filter: { kind: ['Component'] } },
      { token },
    );

    const declared: DeclaredEntitySnapshot[] = response.items.map(entity => {
      const ns = entity.metadata.namespace ?? 'default';
      const ref = `${entity.kind.toLowerCase()}:${ns}/${entity.metadata.name}`;
      return {
        entityRef: ref,
        owner:
          typeof entity.spec?.owner === 'string'
            ? entity.spec.owner
            : undefined,
        relations: (entity.relations ?? []).map(r => ({
          type: r.type,
          targetRef: r.targetRef,
        })),
      };
    });

    const items = await database.computeDrift(declared);
    res.json({ items, total: items.length });
  });

  router.get('/runs', async (req, res) => {
    await requirePermission(req, lineageReadPermission);
    const limit = Math.min(Number(req.query.limit ?? 20) || 20, 100);
    const runs = await database.listRuns(limit);
    res.json({ runs });
  });

  router.post('/ingest/batch', async (req, res) => {
    const credentials = await httpAuth.credentials(req, {
      allow: ['service', 'user'],
    });
    if (auth.isPrincipal(credentials, 'user')) {
      const [decision] = await permissions.authorize(
        [{ permission: lineageReconcilePermission }],
        { credentials },
      );
      if (decision.result !== AuthorizeResult.ALLOW) {
        throw new NotAllowedError('User lacks lineage.reconcile permission');
      }
    }

    const parsed = batchIngestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(`Invalid lineage batch payload: ${parsed.error.message}`);
    }

    const run = await database.upsertBatch({
      providerName: parsed.data.providerName,
      nodes: parsed.data.nodes as ObservedNodeRecord[],
      edges: parsed.data.edges as ObservedEdgeRecord[],
    });

    await audit.emit({
      actor: auth.isPrincipal(credentials, 'service')
        ? credentials.principal.subject
        : credentials.principal.userEntityRef,
      action: 'lineage.ingest.batch',
      resourceType: 'lineage-provider',
      resourceId: parsed.data.providerName,
      environment: 'uat',
      result: 'SUCCESS',
      metadata: {
        runId: run.runId,
        nodesUpserted: run.nodesUpserted,
        edgesUpserted: run.edgesUpserted,
      },
    });

    logger.info(
      `Ingested lineage batch from ${parsed.data.providerName}: ${run.nodesUpserted} nodes, ${run.edgesUpserted} edges`,
    );
    res.status(200).json(run);
  });

  router.post('/ingest/otel', async (req, res) => {
    const credentials = await httpAuth.credentials(req, {
      allow: ['service', 'user'],
    });
    if (auth.isPrincipal(credentials, 'user')) {
      const [decision] = await permissions.authorize(
        [{ permission: lineageReconcilePermission }],
        { credentials },
      );
      if (decision.result !== AuthorizeResult.ALLOW) {
        throw new NotAllowedError('User lacks lineage.reconcile permission');
      }
    }

    const parsed = otelSpanSummarySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(`Invalid OTel summary payload: ${parsed.error.message}`);
    }

    const now = new Date().toISOString();
    const nodes: ObservedNodeRecord[] = [];
    const edges: ObservedEdgeRecord[] = [];

    for (const span of parsed.data.spans) {
      const observedAt = span.observedAt ?? now;
      const serviceName = sanitizeEntityName(span.serviceName);
      const serviceRef = `component:default/${serviceName}`;

      nodes.push({
        entityRef: serviceRef,
        kind: 'Component',
        type: 'service',
        name: serviceName,
        title: span.serviceName,
        gitlabGroup: span.gitlabGroup,
        provenance: 'observed',
        lastSeenAt: observedAt,
      });

      if (span.messagingSystem === 'kafka' && span.messagingDestination) {
        const topicEntityName = sanitizeEntityName(
          `kafka-${span.messagingDestination}`,
        );
        const topicRef = `resource:default/${topicEntityName}`;
        const relationType: DirectionalRelationType =
          span.messagingOperation === 'publish' ? 'producesTo' : 'consumesFrom';

        nodes.push({
          entityRef: topicRef,
          kind: 'Resource',
          type: 'kafka-topic',
          name: topicEntityName,
          title: span.messagingDestination,
          provenance: 'observed',
          lastSeenAt: observedAt,
        });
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
              extractor: 'otel-messaging-span',
              detail: `${span.messagingOperation ?? 'receive'} on topic ${span.messagingDestination}`,
              observedAt,
            },
          ],
          lastSeenAt: observedAt,
        });
      }

      if (span.dbSystem && span.dbTable) {
        const isProc = span.dbOperation === 'CALL';
        const objectType = isProc ? 'db-procedure' : 'db-table';
        const dbEntityName = sanitizeEntityName(
          `${span.dbSystem}-${span.dbTable}`,
        );
        const dbRef = `resource:default/${dbEntityName}`;
        const relationType: DirectionalRelationType =
          span.dbOperation === 'SELECT' ? 'readsFrom' : 'writesTo';

        nodes.push({
          entityRef: dbRef,
          kind: 'Resource',
          type: objectType,
          name: dbEntityName,
          title: span.dbTable,
          provenance: 'observed',
          metadata: { dbEngine: span.dbSystem },
          lastSeenAt: observedAt,
        });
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
              detail: `${span.dbOperation ?? 'SELECT'} ${span.dbTable} (${span.dbSystem})`,
              observedAt,
            },
          ],
          lastSeenAt: observedAt,
        });
      }

      if (span.peerService || span.serverAddress) {
        const rawTarget = span.peerService ?? span.serverAddress!;
        const ext = canonicalizeExternalSystem(rawTarget);
        nodes.push({
          entityRef: ext.entityRef,
          kind: 'Resource',
          type: 'external-system',
          name: sanitizeEntityName(`ext-${ext.canonicalName}`),
          title: ext.title,
          provenance: 'observed',
          lastSeenAt: observedAt,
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
              extractor: 'otel-client-span',
              detail: `Outbound call to ${rawTarget} (canonical: ${ext.title})`,
              observedAt,
            },
          ],
          lastSeenAt: observedAt,
        });
      }
    }

    const run = await database.upsertBatch({
      providerName: 'otel-runtime-push',
      nodes,
      edges,
    });
    res.status(200).json(run);
  });

  return router;
}
