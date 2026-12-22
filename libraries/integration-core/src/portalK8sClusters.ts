import type { Knex } from 'knex';
import { parse as parseYaml } from 'yaml';
import type { DecryptedGovernedK8sCluster } from '@internal/shared-types';
import type { NonProdK8sClusterConfig } from './k8sClient';
import { isProdIdentifier } from './nonProdGuard';

export interface PortalK8sLogger {
  debug?(message: string): void;
  info?(message: string): void;
  warn(message: string): void;
}

export interface PortalK8sClusterRow {
  cluster_key: string;
  display_name?: string | null;
  api_server?: string | null;
  auth_type?: string | null;
  default_namespace?: string | null;
  skip_tls_verify?: boolean | null;
  ca_cert?: string | null;
  token?: string | null;
  client_cert?: string | null;
  client_key?: string | null;
  kubeconfig?: string | null;
  mesh_namespaces?: unknown;
  metadata?: unknown;
  context_name?: string | null;
  namespace?: string | null;
  kube_user?: string | null;
  is_default?: boolean | null;
}

export interface PortalK8sCluster {
  name: string;
  title: string;
  url: string;
  authType: string;
  serviceAccountToken?: string;
  clientCert?: string;
  clientKey?: string;
  caData?: string;
  skipTLSVerify: boolean;
  defaultNamespace?: string;
  environment?: 'dev' | 'sit' | 'uat' | 'prod';
  meshNamespaces?: string[];
  source: 'portal-db' | 'governed-db' | 'config';
}

interface ParsedKubeconfig {
  'current-context'?: string;
  contexts?: Array<{
    name?: string;
    context?: {
      cluster?: string;
      user?: string;
      namespace?: string;
    };
  }>;
  clusters?: Array<{
    name?: string;
    cluster?: {
      server?: string;
      'certificate-authority-data'?: string;
      'insecure-skip-tls-verify'?: boolean;
    };
  }>;
  users?: Array<{
    name?: string;
    user?: {
      token?: string;
      'client-certificate-data'?: string;
      'client-key-data'?: string;
      'auth-provider'?: {
        config?: {
          'access-token'?: string;
        };
      };
    };
  }>;
}

function cleanString(value: unknown): string {
  return String(value ?? '').trim();
}

export function decodeMaybeBase64Pem(value: unknown): string | undefined {
  const raw = cleanString(value).replace(/\\r?\\n/g, '\n');
  if (!raw) {
    return undefined;
  }
  if (raw.includes('-----BEGIN')) {
    return raw;
  }
  try {
    const decoded = Buffer.from(raw, 'base64').toString('utf8').trim();
    return decoded || raw;
  } catch {
    return raw;
  }
}

export function encodeBase64Pem(value: unknown): string | undefined {
  const raw = cleanString(value).replace(/\\r?\\n/g, '\n');
  if (!raw) {
    return undefined;
  }
  if (raw.includes('-----BEGIN')) {
    return Buffer.from(raw, 'utf8').toString('base64');
  }
  return raw.replace(/\s+/g, '');
}

function parseJsonObject(value: unknown): Record<string, unknown> {
  if (!value) return {};
  if (typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function parseMeshNamespaces(value: unknown): string[] | undefined {
  let list: unknown = value;
  if (typeof value === 'string') {
    try {
      list = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  if (!Array.isArray(list)) {
    return undefined;
  }
  const normalized = list
    .map(item => cleanString(item))
    .filter(Boolean);
  return normalized.length > 0 ? normalized : undefined;
}

function inferEnvironment(
  name: string,
  title: string,
  url: string,
  metadata: Record<string, unknown>,
): 'dev' | 'sit' | 'uat' | 'prod' {
  const metaEnv = cleanString(metadata.environment).toLowerCase();
  if (metaEnv === 'prod' || metaEnv === 'production' || metaEnv === 'prd') {
    return 'prod';
  }
  if (metaEnv === 'dev' || metaEnv === 'sit' || metaEnv === 'uat') {
    return metaEnv;
  }
  if (isProdIdentifier(name) || isProdIdentifier(url) || isProdIdentifier(title)) {
    return 'prod';
  }
  const lower = `${name} ${title}`.toLowerCase();
  if (/(^|[-_.\s])sit($|[-_.\s])/.test(lower)) {
    return 'sit';
  }
  if (/(^|[-_.\s])dev($|[-_.\s])/.test(lower)) {
    return 'dev';
  }
  return 'uat';
}

function extractFromKubeconfig(row: PortalK8sClusterRow): {
  server?: string;
  token?: string;
  clientCert?: string;
  clientKey?: string;
  caData?: string;
  namespace?: string;
  skipTLSVerify?: boolean;
} {
  const raw = cleanString(row.kubeconfig);
  if (!raw) {
    return {};
  }
  let doc: ParsedKubeconfig | undefined;
  try {
    doc = (parseYaml(raw) ?? {}) as ParsedKubeconfig;
  } catch {
    return {};
  }
  const contexts = Array.isArray(doc.contexts) ? doc.contexts : [];
  const clusters = Array.isArray(doc.clusters) ? doc.clusters : [];
  const users = Array.isArray(doc.users) ? doc.users : [];

  const desiredContext = cleanString(row.context_name) || cleanString(doc['current-context']);
  const contextEntry =
    contexts.find(item => item?.name === desiredContext)?.context ??
    contexts[0]?.context ??
    {};
  const clusterName = contextEntry.cluster || clusters[0]?.name || '';
  const userName =
    contextEntry.user || cleanString(row.kube_user) || users[0]?.name || '';

  const cluster =
    clusters.find(item => item?.name === clusterName)?.cluster ??
    clusters[0]?.cluster ??
    {};
  const user =
    users.find(item => item?.name === userName)?.user ??
    users[0]?.user ??
    {};

  return {
    server: cleanString(cluster.server) || undefined,
    token:
      cleanString(user.token) ||
      cleanString(user['auth-provider']?.config?.['access-token']) ||
      undefined,
    clientCert: decodeMaybeBase64Pem(user['client-certificate-data']),
    clientKey: decodeMaybeBase64Pem(user['client-key-data']),
    caData: encodeBase64Pem(cluster['certificate-authority-data']),
    namespace: cleanString(contextEntry.namespace) || undefined,
    skipTLSVerify: Boolean(cluster['insecure-skip-tls-verify']),
  };
}

export function parsePortalK8sClusterRow(
  row: PortalK8sClusterRow,
  logger?: PortalK8sLogger,
): PortalK8sCluster | undefined {
  const name = cleanString(row.cluster_key);
  if (!name) {
    return undefined;
  }

  const fromKubeconfig = extractFromKubeconfig(row);
  const rawUrl = (fromKubeconfig.server || cleanString(row.api_server)).replace(
    /\/+$/,
    '',
  );
  if (!rawUrl) {
    logger?.warn(
      `Skipping portal_k8s_clusters entry "${name}": missing api_server/kubeconfig server URL`,
    );
    return undefined;
  }

  try {
    const parsedUrl = new URL(rawUrl);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      logger?.warn(
        `Skipping portal_k8s_clusters entry "${name}": unsupported URL protocol "${parsedUrl.protocol}"`,
      );
      return undefined;
    }
  } catch {
    logger?.warn(
      `Skipping portal_k8s_clusters entry "${name}": invalid server URL "${rawUrl}"`,
    );
    return undefined;
  }

  const title = cleanString(row.display_name) || name;
  const serviceAccountToken =
    fromKubeconfig.token || cleanString(row.token) || undefined;
  const clientCert =
    fromKubeconfig.clientCert || decodeMaybeBase64Pem(row.client_cert);
  const clientKey =
    fromKubeconfig.clientKey || decodeMaybeBase64Pem(row.client_key);
  const caData = fromKubeconfig.caData || encodeBase64Pem(row.ca_cert);
  const skipTLSVerify = Boolean(
    row.skip_tls_verify || fromKubeconfig.skipTLSVerify,
  );
  const defaultNamespace =
    cleanString(row.namespace) ||
    fromKubeconfig.namespace ||
    cleanString(row.default_namespace) ||
    undefined;
  const metadata = parseJsonObject(row.metadata);
  const environment = inferEnvironment(name, title, rawUrl, metadata);

  return {
    name,
    title,
    url: rawUrl,
    authType: cleanString(row.auth_type) || 'service_account',
    serviceAccountToken,
    clientCert,
    clientKey,
    caData,
    skipTLSVerify,
    defaultNamespace,
    environment,
    meshNamespaces: parseMeshNamespaces(row.mesh_namespaces),
    source: 'portal-db',
  };
}

function isMissingTableError(error: unknown): boolean {
  const err = error as { code?: string; message?: string } | undefined;
  if (err?.code === '42P01') {
    return true;
  }
  const msg = String(err?.message ?? '');
  return /no such table|does not exist|relation .* does not exist/i.test(msg);
}

function isPostgresClient(db: Knex): boolean {
  const client = String(
    (db as unknown as { client?: { config?: { client?: string } } })?.client
      ?.config?.client ?? '',
  ).toLowerCase();
  return client.includes('pg') || client.includes('postgres');
}

export async function loadPortalK8sClustersFromDb(
  db: Knex,
  logger?: PortalK8sLogger,
): Promise<PortalK8sCluster[]> {
  try {
    const baseQuery = isPostgresClient(db)
      ? db.withSchema('public').from('portal_k8s_clusters as c')
      : db.from('portal_k8s_clusters as c');

    const rows = (await baseQuery
      .leftJoin('portal_k8s_contexts as x', function joinContexts() {
        this.on('x.cluster_key', '=', 'c.cluster_key').andOnVal(
          'x.enabled',
          '=',
          true,
        );
      })
      .where('c.enabled', true)
      .orderBy([
        { column: 'c.display_name', order: 'asc' },
        { column: 'x.context_name', order: 'asc' },
      ])
      .select(
        'c.cluster_key',
        'c.display_name',
        'c.api_server',
        'c.auth_type',
        'c.default_namespace',
        'c.skip_tls_verify',
        'c.mesh_namespaces',
        'c.metadata',
        'c.ca_cert',
        'c.token',
        'c.client_cert',
        'c.client_key',
        'c.kubeconfig',
        'x.context_name',
        'x.namespace',
        'x.kube_user',
        'x.is_default',
      )) as PortalK8sClusterRow[];

    // Deduplicate rows by cluster_key, preferring the default context row when multiple contexts exist.
    const bestRowByKey = new Map<string, PortalK8sClusterRow>();
    for (const row of rows) {
      const key = cleanString(row.cluster_key);
      if (!key) continue;
      const existing = bestRowByKey.get(key);
      if (!existing || (!existing.is_default && Boolean(row.is_default))) {
        bestRowByKey.set(key, row);
      }
    }

    const clusters: PortalK8sCluster[] = [];
    for (const row of bestRowByKey.values()) {
      const parsed = parsePortalK8sClusterRow(row, logger);
      if (parsed) {
        clusters.push(parsed);
      }
    }
    return clusters;
  } catch (error) {
    if (isMissingTableError(error)) {
      logger?.debug?.(
        'public.portal_k8s_clusters table not found; skipping DB cluster lookup',
      );
      return [];
    }
    logger?.warn(
      `Failed to read Kubernetes clusters from public.portal_k8s_clusters: ${error instanceof Error ? error.message : String(error)}`,
    );
    return [];
  }
}

export function parseGovernedK8sCluster(
  cluster: DecryptedGovernedK8sCluster,
  logger?: PortalK8sLogger,
): PortalK8sCluster | undefined {
  const defaultCtx =
    cluster.contexts?.find(c => c.enabled && c.isDefault) ??
    cluster.contexts?.find(c => c.enabled);
  const parsed = parsePortalK8sClusterRow(
    {
      cluster_key: cluster.clusterKey,
      display_name: cluster.displayName,
      api_server: cluster.apiServer,
      auth_type: cluster.authType,
      default_namespace: cluster.defaultNamespace,
      skip_tls_verify: cluster.skipTlsVerify,
      ca_cert: cluster.caCert,
      token: cluster.token,
      client_cert: cluster.clientCert,
      client_key: cluster.clientKey,
      kubeconfig: cluster.kubeconfig,
      mesh_namespaces: cluster.meshNamespaces,
      metadata: cluster.metadata,
      context_name: defaultCtx?.contextName ?? null,
      namespace: defaultCtx?.namespace ?? null,
      kube_user: defaultCtx?.kubeUser ?? null,
      is_default: defaultCtx?.isDefault ?? null,
    },
    logger,
  );
  if (!parsed) {
    return undefined;
  }
  return {
    ...parsed,
    source: 'governed-db',
  };
}

export interface GovernedClusterServiceDeps {
  discovery?: { getBaseUrl(pluginId: string): Promise<string> };
  auth?: {
    getOwnServiceCredentials(): Promise<unknown>;
    getPluginRequestToken(options: {
      onBehalfOf: any;
      targetPluginId: string;
    }): Promise<{ token: string }>;
  };
  db?: Knex;
  logger?: PortalK8sLogger;
}

export async function loadGovernedK8sClustersFromService(
  deps: Pick<GovernedClusterServiceDeps, 'discovery' | 'auth' | 'logger'>,
): Promise<PortalK8sCluster[]> {
  if (!deps.discovery || !deps.auth) {
    return [];
  }
  try {
    const baseUrl = await deps.discovery.getBaseUrl('org-governance');
    const ownCredentials = await deps.auth.getOwnServiceCredentials();
    const { token } = await deps.auth.getPluginRequestToken({
      onBehalfOf: ownCredentials,
      targetPluginId: 'org-governance',
    });
    const res = await fetch(`${baseUrl}/internal/k8s-clusters`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      return [];
    }
    const body = (await res.json()) as {
      items?: DecryptedGovernedK8sCluster[];
    };
    const items = Array.isArray(body.items) ? body.items : [];
    const parsed: PortalK8sCluster[] = [];
    for (const item of items) {
      if (!item.enabled) continue;
      const mapped = parseGovernedK8sCluster(item, deps.logger);
      if (mapped) {
        parsed.push(mapped);
      }
    }
    return parsed;
  } catch (err) {
    deps.logger?.debug?.(
      `Governed K8s cluster fetch skipped: ${err instanceof Error ? err.message : String(err)}`,
    );
    return [];
  }
}

export async function resolvePortalOrGovernedK8sClusters(
  deps: GovernedClusterServiceDeps,
): Promise<PortalK8sCluster[]> {
  const governed = await loadGovernedK8sClustersFromService(deps);
  if (governed.length > 0) {
    return governed;
  }
  if (deps.db) {
    return loadPortalK8sClustersFromDb(deps.db, deps.logger);
  }
  return [];
}

export function mergeNonProdClusters(
  configClusters: NonProdK8sClusterConfig[],
  dbClusters: PortalK8sCluster[],
  logger?: PortalK8sLogger,
): NonProdK8sClusterConfig[] {
  const byName = new Map<string, NonProdK8sClusterConfig>();
  for (const cfg of configClusters) {
    byName.set(cfg.name, cfg);
  }
  for (const cluster of dbClusters) {
    if (byName.has(cluster.name)) {
      continue;
    }
    if (
      cluster.environment === 'prod' ||
      isProdIdentifier(cluster.name) ||
      isProdIdentifier(cluster.url)
    ) {
      logger?.debug?.(
        `Skipping production cluster "${cluster.name}" from non-prod K8s loader`,
      );
      continue;
    }
    byName.set(cluster.name, {
      name: cluster.name,
      title: cluster.title,
      url: cluster.url,
      serviceAccountToken: cluster.serviceAccountToken,
      clientCert: cluster.clientCert,
      clientKey: cluster.clientKey,
      caData: cluster.caData,
      skipTLSVerify: cluster.skipTLSVerify,
      environment:
        cluster.environment === 'dev' || cluster.environment === 'sit'
          ? cluster.environment
          : 'uat',
    });
  }
  return Array.from(byName.values());
}
