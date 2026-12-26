import express from 'express';
import Router from 'express-promise-router';
import { z } from 'zod';
import {
  AuthService,
  HttpAuthService,
  LoggerService,
  PermissionsService,
} from '@backstage/backend-plugin-api';
import { InputError, NotAllowedError } from '@backstage/errors';
import {
  AuthorizeResult,
  createPermission,
} from '@backstage/plugin-permission-common';
import { AuditClient } from '@internal/audit-client';
import { DefectDojoAdapter } from './adapters/DefectDojoAdapter';
import { JiraLinearBAdapter } from './adapters/JiraLinearBAdapter';
import { LokiObservabilityAdapter } from './adapters/LokiObservabilityAdapter';
import { UnifiedLogsAdapter } from './adapters/UnifiedLogsAdapter';
import { RedisMetricsAdapter } from './adapters/RedisMetricsAdapter';

export const opsIntegrationsReadPermission = createPermission({
  name: 'ops.integrations.read',
  attributes: { action: 'read' },
});

export const opsLogsReadPermission = createPermission({
  name: 'ops.logs.read',
  attributes: { action: 'read' },
});

export const opsRedisReadPermission = createPermission({
  name: 'ops.redis.read',
  attributes: { action: 'read' },
});

const logQuerySchema = z.object({
  source: z.enum(['loki', 'kibana-esb', 'splunk']).default('loki'),
  environment: z.enum(['dev', 'sit', 'uat']).default('uat'),
  service: z.string().min(1).max(128),
  query: z.string().max(256).optional(),
  correlationId: z.string().max(128).optional(),
  level: z.enum(['ERROR', 'WARN', 'INFO', 'DEBUG']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const lokiTraceSchema = z.object({
  requestId: z.string().min(4).max(128),
  lookbackMinutes: z.coerce.number().int().min(5).max(1440).default(60),
});

const lokiRecentTracesSchema = z.object({
  windowMinutes: z.coerce.number().int().min(5).max(360).default(30),
});

export interface OpsRouterOptions {
  httpAuth: HttpAuthService;
  auth: AuthService;
  permissions: PermissionsService;
  logger: LoggerService;
  audit: AuditClient;
  defectDojo: DefectDojoAdapter;
  jiraLinearB: JiraLinearBAdapter;
  logs: UnifiedLogsAdapter;
  loki: LokiObservabilityAdapter;
  redis: RedisMetricsAdapter;
}

export async function createOpsIntegrationsRouter(
  options: OpsRouterOptions,
): Promise<express.Router> {
  const {
    httpAuth,
    auth,
    permissions,
    audit,
    defectDojo,
    jiraLinearB,
    logs,
    loki,
    redis,
  } = options;

  const router = Router();
  router.use(express.json());

  async function requirePerm(
    req: express.Request,
    permission: typeof opsIntegrationsReadPermission,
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
    const actor = auth.isPrincipal(credentials, 'user')
      ? credentials.principal.userEntityRef
      : 'service';
    return { credentials, actor };
  }

  router.get('/health', async (_req, res) => {
    const checks = await Promise.all([
      defectDojo.healthCheck(),
      jiraLinearB.healthCheck(),
      logs.healthCheck(),
      loki.healthCheck(),
      redis.healthCheck(),
    ]);
    res.json({
      status: checks.every(c => c.ok) ? 'ok' : 'degraded',
      adapters: checks,
    });
  });

  router.get('/defectdojo/findings', async (req, res) => {
    await requirePerm(req, opsIntegrationsReadPermission);
    const product = req.query.product ? String(req.query.product) : undefined;
    const summary = await defectDojo.getFindings(product);
    res.json(summary);
  });

  router.get('/dora', async (req, res) => {
    await requirePerm(req, opsIntegrationsReadPermission);
    const scope = req.query.scope ? String(req.query.scope) : 'payment-platform';
    const windowDays = Math.min(Math.max(Number(req.query.windowDays ?? 30) || 30, 7), 180);
    const metrics = await jiraLinearB.getTeamDoraMetrics(scope, windowDays);
    res.json(metrics);
  });

  router.get('/jira/issues', async (req, res) => {
    await requirePerm(req, opsIntegrationsReadPermission);
    const project = req.query.project ? String(req.query.project) : undefined;
    const issues = await jiraLinearB.getJiraIssues(project);
    res.json({ items: issues });
  });

  router.get('/logs/search', async (req, res) => {
    const { actor } = await requirePerm(req, opsLogsReadPermission);
    const parsed = logQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new InputError(`Invalid log query: ${parsed.error.message}`);
    }
    const entries = await logs.searchLogs(parsed.data);
    await audit.emit({
      actor,
      action: 'ops.logs.search',
      resourceType: parsed.data.source,
      resourceId: parsed.data.service,
      environment: parsed.data.environment,
      result: 'SUCCESS',
      metadata: {
        limit: parsed.data.limit,
        correlationId: parsed.data.correlationId,
      },
    });
    res.json({ items: entries });
  });

  // Poor-Man's Distributed Tracing via Loki x-request-id
  router.get('/loki/trace', async (req, res) => {
    const { actor } = await requirePerm(req, opsLogsReadPermission);
    const parsed = lokiTraceSchema.safeParse(req.query);
    if (!parsed.success) {
      throw new InputError(`Invalid trace query: ${parsed.error.message}`);
    }
    const trace = await loki.traceByRequestId({
      requestId: parsed.data.requestId,
      lookbackMinutes: parsed.data.lookbackMinutes,
    });
    await audit.emit({
      actor,
      action: 'ops.loki.trace',
      resourceType: 'loki',
      resourceId: parsed.data.requestId,
      environment: 'uat',
      result: 'SUCCESS',
      metadata: {
        totalHops: trace.totalHops,
        lookbackMinutes: trace.lookbackMinutes,
      },
    });
    res.json(trace);
  });

  router.get('/loki/recent-traces', async (req, res) => {
    await requirePerm(req, opsLogsReadPermission);
    const parsed = lokiRecentTracesSchema.safeParse(req.query);
    if (!parsed.success) {
      throw new InputError(`Invalid recent traces query: ${parsed.error.message}`);
    }
    const items = await loki.listRecentRequestIds({
      windowMinutes: parsed.data.windowMinutes,
    });
    res.json({ items });
  });

  router.get('/redis/health', async (req, res) => {
    await requirePerm(req, opsRedisReadPermission);
    const health = await redis.getHealth();
    res.json(health);
  });

  return router;
}
