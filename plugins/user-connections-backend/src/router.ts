import express from 'express';
import Router from 'express-promise-router';
import { z } from 'zod';
import {
  AuthService,
  HttpAuthService,
  LoggerService,
  PermissionsService,
  RootConfigService,
} from '@backstage/backend-plugin-api';
import {
  AuthenticationError,
  InputError,
  NotAllowedError,
} from '@backstage/errors';
import {
  AuthorizeResult,
  createPermission,
} from '@backstage/plugin-permission-common';
import { AuditClient } from '@internal/audit-client';
import { ConnectionStatus } from '@internal/shared-types';
import {
  ConnectionProviderId,
  StoredConnectionRow,
  UserConnectionsStore,
  UserConnectionSummary,
} from './store';
import {
  buildEmptyJiraWorklogStats,
  fetchUserJiraWorklogStats,
} from './jiraWorklogService';

export const userConnectionsReadPermission = createPermission({
  name: 'user.connections.read',
  attributes: { action: 'read' },
});

export const userConnectionsWritePermission = createPermission({
  name: 'user.connections.write',
  attributes: { action: 'update' },
});

const providerIdSchema = z.enum([
  'gitlab',
  'jira',
  'argocd',
  'jenkins',
  'linearb',
  'splunk',
]);

const upsertConnectionSchema = z.object({
  baseUrl: z.url().max(512).optional().or(z.literal('')),
  username: z.string().max(256).optional(),
  token: z.string().min(4).max(4096),
  configJson: z.record(z.string(), z.unknown()).optional(),
});

const legacyImportBatchSchema = z.object({
  items: z.array(
    z.object({
      userEntityRef: z.string().min(1).max(256),
      provider: providerIdSchema,
      baseUrl: z.string().max(512).optional(),
      username: z.string().max(256).optional(),
      token: z.string().max(4096).optional(),
      configJson: z.record(z.string(), z.unknown()).optional(),
      status: z
        .enum([
          'NOT_CONFIGURED',
          'CONNECTED',
          'EXPIRED',
          'INVALID',
          'UNAVAILABLE',
        ])
        .optional(),
      lastError: z.string().max(512).optional(),
    }),
  ),
});

interface ProviderMetadata {
  provider: ConnectionProviderId;
  label: string;
  description: string;
  defaultBaseUrl: string;
  requiresUsername: boolean;
}

function getProviderCatalog(config: RootConfigService): ProviderMetadata[] {
  const gitlabHost =
    config.getOptionalConfigArray('integrations.gitlab')?.[0]?.getOptionalString('host') ??
    'gitlab.example.com';
  const gitlabBase = gitlabHost.startsWith('http')
    ? gitlabHost
    : `https://${gitlabHost}`;

  return [
    {
      provider: 'gitlab',
      label: 'GitLab',
      description: 'Merge requests, repository access, and scaffolding.',
      defaultBaseUrl: gitlabBase,
      requiresUsername: false,
    },
    {
      provider: 'jira',
      label: 'Jira',
      description: 'Sprint issues and team backlog queries.',
      defaultBaseUrl:
        config.getOptionalString('opsIntegrations.jira.url') ??
        config.getOptionalString('opsIntegrations.jira.baseUrl') ??
        'https://jira.example.com',
      requiresUsername: true,
    },
    {
      provider: 'argocd',
      label: 'Argo CD',
      description: 'Non-prod GitOps sync and application status.',
      defaultBaseUrl:
        config.getOptionalConfigArray('argocd.appLocatorMethods')?.[0]
          ?.getOptionalConfigArray('instances')?.[0]
          ?.getOptionalString('url') ?? 'https://argocd-uat.example.com',
      requiresUsername: false,
    },
    {
      provider: 'jenkins',
      label: 'Jenkins',
      description: 'Non-prod build jobs and pipeline history.',
      defaultBaseUrl:
        config.getOptionalString('jenkins.baseUrl') ?? 'https://jenkins.example.com',
      requiresUsername: true,
    },
    {
      provider: 'linearb',
      label: 'LinearB',
      description: 'Team DORA delivery metrics and cycle-time analytics.',
      defaultBaseUrl:
        config.getOptionalString('opsIntegrations.linearB.url') ??
        'https://public-api.linearb.io',
      requiresUsername: false,
    },
    {
      provider: 'splunk',
      label: 'Splunk',
      description: 'Non-production application log search and correlation.',
      defaultBaseUrl:
        config.getOptionalString('opsIntegrations.logs.splunkUrl') ??
        'https://splunk-uat.example.com',
      requiresUsername: false,
    },
  ];
}

async function testUpstreamConnection(
  params: {
    provider: ConnectionProviderId;
    baseUrl: string;
    username?: string;
    token: string;
  },
  logger: LoggerService,
): Promise<{ status: ConnectionStatus; message: string }> {
  const base = params.baseUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  const startedAt = Date.now();
  let url = '';
  let authScheme = 'none';

  try {
    const headers: Record<string, string> = { Accept: 'application/json' };

    if (params.provider === 'gitlab') {
      url = `${base}/api/v4/user`;
      headers['PRIVATE-TOKEN'] = params.token;
    } else if (params.provider === 'jira') {
      url = `${base}/rest/api/3/myself`;
      if (params.username) {
        const basic = Buffer.from(
          `${params.username}:${params.token}`,
          'utf8',
        ).toString('base64');
        headers.Authorization = `Basic ${basic}`;
      } else {
        headers.Authorization = `Bearer ${params.token}`;
      }
    } else if (params.provider === 'argocd') {
      url = `${base}/api/v1/session/userinfo`;
      headers.Authorization = `Bearer ${params.token}`;
    } else if (params.provider === 'linearb') {
      url = `${base}/api/v1/health`;
      headers['x-api-key'] = params.token;
    } else if (params.provider === 'splunk') {
      url = `${base}/services/authentication/current-context?output_mode=json`;
      headers.Authorization = `Bearer ${params.token}`;
    } else {
      url = `${base}/me/api/json`;
      if (params.username) {
        const basic = Buffer.from(
          `${params.username}:${params.token}`,
          'utf8',
        ).toString('base64');
        headers.Authorization = `Basic ${basic}`;
      } else {
        headers.Authorization = `Bearer ${params.token}`;
      }
    }

    authScheme = headers.Authorization?.split(' ')[0] ?? 'none';
    const proxyEnv = {
      httpsProxy: process.env.HTTPS_PROXY ?? process.env.https_proxy,
      noProxy: process.env.NO_PROXY ?? process.env.no_proxy,
    };
    logger.info(`Testing ${params.provider} connection: GET ${url}`, {
      provider: params.provider,
      url,
      authScheme,
      hasUsername: Boolean(params.username),
      tokenLength: params.token.length,
      timeoutMs: 5000,
      ...proxyEnv,
    });

    const res = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });

    const elapsedMs = Date.now() - startedAt;
    const logFields = {
      provider: params.provider,
      url,
      status: res.status,
      elapsedMs,
      redirected: res.redirected,
      finalUrl: res.url,
      contentType: res.headers.get('content-type'),
      wwwAuthenticate: res.headers.get('www-authenticate'),
      loginReason: res.headers.get('x-seraph-loginreason'),
      authDeniedReason: res.headers.get('x-authentication-denied-reason'),
      requestId: res.headers.get('x-arequestid'),
    };
    const bodySnippet = (await res.text().catch(() => '')).slice(0, 1000);
    const level = res.ok ? 'info' : 'warn';
    logger[level](
      `${params.provider} connection test ${res.ok ? 'succeeded' : 'got non-2xx'}`,
      {
        ...logFields,
        statusText: res.statusText,
        responseHeaders: Object.fromEntries(res.headers.entries()),
        bodySnippet,
      },
    );

    if (res.ok) {
      return { status: 'CONNECTED', message: `Verified (${res.status} OK)` };
    }
    if (res.status === 401) {
      return {
        status: 'INVALID',
        message: 'Upstream rejected token (HTTP 401 Unauthorized)',
      };
    }
    if (res.status === 403) {
      return {
        status: 'INSUFFICIENT_PERMISSION',
        message: 'Token valid but lacks required scope (HTTP 403 Forbidden)',
      };
    }
    return {
      status: 'UNAVAILABLE',
      message: `Upstream returned HTTP ${res.status}`,
    };
  } catch (err) {
    const cause = err instanceof Error ? (err.cause as any) : undefined;
    logger.error(`${params.provider} connection test failed`, {
      provider: params.provider,
      url,
      authScheme,
      elapsedMs: Date.now() - startedAt,
      aborted: controller.signal.aborted,
      errorName: err instanceof Error ? err.name : undefined,
      errorMessage: err instanceof Error ? err.message : String(err),
      causeCode: cause?.code,
      causeMessage: cause?.message,
      causeHostname: cause?.hostname,
    });
    return {
      status: 'UNAVAILABLE',
      message: `Saved locally, but upstream ${base} is unreachable from this network (${err instanceof Error ? err.message : String(err)})`,
    };
  } finally {
    clearTimeout(timer);
  }
}

function toIso(value: Date | string | null | undefined): string | undefined {
  if (!value) return undefined;
  return value instanceof Date ? value.toISOString() : String(value);
}

function toSummary(
  meta: ProviderMetadata,
  row?: StoredConnectionRow,
): UserConnectionSummary {
  if (!row) {
    return {
      ...meta,
      configured: false,
      status: 'NOT_CONFIGURED',
      baseUrl: meta.defaultBaseUrl,
    };
  }
  let parsedConfig: Record<string, unknown> | undefined;
  if (row.config_json) {
    try {
      parsedConfig = JSON.parse(row.config_json) as Record<string, unknown>;
    } catch {
      parsedConfig = undefined;
    }
  }
  return {
    ...meta,
    configured: row.status !== 'NOT_CONFIGURED',
    status: row.status,
    baseUrl: row.base_url || meta.defaultBaseUrl,
    username: row.username ?? undefined,
    maskedToken: row.token_hint,
    configJson: parsedConfig,
    lastError: row.last_error ?? undefined,
    lastVerifiedAt: toIso(row.last_verified_at),
    updatedAt: toIso(row.updated_at),
  };
}

export interface UserConnectionsRouterOptions {
  config: RootConfigService;
  httpAuth: HttpAuthService;
  auth: AuthService;
  permissions: PermissionsService;
  audit: AuditClient;
  store: UserConnectionsStore;
  logger: LoggerService;
}

export async function createUserConnectionsRouter(
  options: UserConnectionsRouterOptions,
): Promise<express.Router> {
  const { config, httpAuth, auth, permissions, audit, store, logger } =
    options;
  const router = Router();
  router.use(express.json());

  const providers = getProviderCatalog(config);
  const providerMap = new Map(providers.map(p => [p.provider, p]));

  async function requireUser(
    req: express.Request,
    permission: typeof userConnectionsReadPermission,
  ): Promise<string> {
    const credentials = await httpAuth.credentials(req);
    if (!auth.isPrincipal(credentials, 'user')) {
      throw new AuthenticationError(
        'Personal connections require an authenticated user session (Entra ID or portal account)',
      );
    }
    const [decision] = await permissions.authorize([{ permission }], {
      credentials,
    });
    if (decision.result !== AuthorizeResult.ALLOW) {
      throw new NotAllowedError(
        `Denied permission "${permission.name}" by IDP permission policy`,
      );
    }
    return credentials.principal.userEntityRef;
  }

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', encryption: 'aes-256-gcm' });
  });

  router.get('/connections', async (req, res) => {
    const userEntityRef = await requireUser(req, userConnectionsReadPermission);
    const rows = await store.listForUser(userEntityRef);
    const byProvider = new Map(rows.map(r => [r.provider, r]));

    res.json({
      userEntityRef,
      items: providers.map(meta => toSummary(meta, byProvider.get(meta.provider))),
    });
  });

  router.put('/connections/:provider', async (req, res) => {
    const userEntityRef = await requireUser(
      req,
      userConnectionsWritePermission,
    );
    const providerParsed = providerIdSchema.safeParse(req.params.provider);
    if (!providerParsed.success) {
      throw new InputError(`Unsupported provider "${req.params.provider}"`);
    }
    const bodyParsed = upsertConnectionSchema.safeParse(req.body);
    if (!bodyParsed.success) {
      throw new InputError(
        `Invalid connection payload: ${bodyParsed.error.message}`,
      );
    }

    const meta = providerMap.get(providerParsed.data)!;
    const baseUrl = bodyParsed.data.baseUrl || meta.defaultBaseUrl;
    const saved = await store.upsert({
      userEntityRef,
      provider: providerParsed.data,
      baseUrl,
      username: bodyParsed.data.username,
      token: bodyParsed.data.token,
      configJson: bodyParsed.data.configJson,
      status: 'CONNECTED',
      lastError: null,
    });

    await audit.emit({
      actor: userEntityRef,
      action: 'user.connections.upsert',
      resourceType: 'user-connection',
      resourceId: providerParsed.data,
      environment: 'uat',
      result: 'SUCCESS',
      metadata: { baseUrl, hasUsername: Boolean(bodyParsed.data.username) },
    });

    res.json(toSummary(meta, saved));
  });

  router.post('/connections/:provider/test', async (req, res) => {
    const userEntityRef = await requireUser(
      req,
      userConnectionsWritePermission,
    );
    const providerParsed = providerIdSchema.safeParse(req.params.provider);
    if (!providerParsed.success) {
      throw new InputError(`Unsupported provider "${req.params.provider}"`);
    }
    const meta = providerMap.get(providerParsed.data)!;
    const decrypted = await store.getDecrypted(
      userEntityRef,
      providerParsed.data,
      meta.defaultBaseUrl,
    );
    if (!decrypted) {
      throw new InputError(
        `No saved token configured for "${providerParsed.data}". Save a token first.`,
      );
    }

    const result = await testUpstreamConnection(decrypted, logger);
    await store.updateStatus({
      userEntityRef,
      provider: providerParsed.data,
      status: result.status,
      lastError: result.status === 'CONNECTED' ? null : result.message,
    });

    const rows = await store.listForUser(userEntityRef);
    const updatedRow = rows.find(r => r.provider === providerParsed.data);

    res.json({
      ...toSummary(meta, updatedRow),
      testMessage: result.message,
    });
  });

  router.delete('/connections/:provider', async (req, res) => {
    const userEntityRef = await requireUser(
      req,
      userConnectionsWritePermission,
    );
    const providerParsed = providerIdSchema.safeParse(req.params.provider);
    if (!providerParsed.success) {
      throw new InputError(`Unsupported provider "${req.params.provider}"`);
    }
    const meta = providerMap.get(providerParsed.data)!;
    await store.delete(userEntityRef, providerParsed.data);

    await audit.emit({
      actor: userEntityRef,
      action: 'user.connections.delete',
      resourceType: 'user-connection',
      resourceId: providerParsed.data,
      environment: 'uat',
      result: 'SUCCESS',
    });

    res.json(toSummary(meta));
  });

  router.get('/jira/worklog-stats', async (req, res) => {
    const userEntityRef = await requireUser(req, userConnectionsReadPermission);
    const parsedDays = Number(req.query.days ?? 7);
    const windowDays = Number.isFinite(parsedDays)
      ? Math.min(Math.max(Math.trunc(parsedDays), 1), 90)
      : 7;

    const jiraMeta = providerMap.get('jira')!;
    const decrypted = await store.getDecrypted(
      userEntityRef,
      'jira',
      jiraMeta.defaultBaseUrl,
    );

    if (!decrypted) {
      res.json(buildEmptyJiraWorklogStats(windowDays, 'NOT_CONFIGURED'));
      return;
    }

    const stats = await fetchUserJiraWorklogStats(decrypted, windowDays);
    if (stats.status !== decrypted.status) {
      await store.updateStatus({
        userEntityRef,
        provider: 'jira',
        status: stats.status,
        lastError: stats.error ?? null,
      });
    }

    res.json(stats);
  });

  // Service-to-service endpoint used by org-governance-backend migrate:legacy-portal
  router.post('/internal/import-legacy', async (req, res) => {
    const credentials = await httpAuth.credentials(req);
    if (!auth.isPrincipal(credentials, 'service')) {
      throw new NotAllowedError(
        'Only authenticated backend services may call /internal/import-legacy',
      );
    }
    const parsed = legacyImportBatchSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(
        `Invalid legacy import batch: ${parsed.error.message}`,
      );
    }
    let importedCount = 0;
    for (const item of parsed.data.items) {
      if (item.token) {
        await store.upsert({
          userEntityRef: item.userEntityRef,
          provider: item.provider,
          baseUrl: item.baseUrl,
          username: item.username,
          token: item.token,
          configJson: item.configJson,
          status: item.status ?? 'CONNECTED',
          lastError: item.lastError ?? null,
        });
      } else if (item.status === 'EXPIRED') {
        await store.upsert({
          userEntityRef: item.userEntityRef,
          provider: item.provider,
          baseUrl: item.baseUrl,
          username: item.username,
          token: '',
          configJson: item.configJson,
          status: 'EXPIRED',
          lastError:
            item.lastError ??
            'Legacy encrypted token requires one-time refresh',
        });
      } else if (item.configJson) {
        await store.upsertConfigOnly({
          userEntityRef: item.userEntityRef,
          provider: item.provider,
          configJson: item.configJson,
        });
      }
      importedCount += 1;
    }
    res.json({ importedCount });
  });

  return router;
}
