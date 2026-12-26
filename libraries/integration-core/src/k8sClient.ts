import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';
import { IdpIntegrationError } from './errors';
import { assertNonProdTarget } from './nonProdGuard';

export interface NonProdK8sClusterConfig {
  name: string;
  title?: string;
  url: string;
  serviceAccountToken?: string;
  clientCert?: string;
  clientKey?: string;
  caData?: string;
  skipTLSVerify?: boolean;
  environment?: 'dev' | 'sit' | 'uat';
}

export interface K8sObjectMeta {
  name: string;
  namespace?: string;
  uid?: string;
  creationTimestamp?: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
}

export interface K8sDeploymentItem {
  metadata: K8sObjectMeta;
  spec?: {
    replicas?: number;
    template?: {
      spec?: {
        containers?: Array<{
          name: string;
          image?: string;
          ports?: Array<{ containerPort: number; name?: string }>;
        }>;
      };
    };
  };
  status?: {
    replicas?: number;
    readyReplicas?: number;
    availableReplicas?: number;
    updatedReplicas?: number;
  };
}

export interface K8sPodItem {
  metadata: K8sObjectMeta;
  spec?: {
    nodeName?: string;
    containers?: Array<{ name: string; image?: string }>;
  };
  status?: {
    phase?: string;
    podIP?: string;
    containerStatuses?: Array<{
      name: string;
      ready: boolean;
      restartCount: number;
      image?: string;
    }>;
  };
}

export interface K8sServiceItem {
  metadata: K8sObjectMeta;
  spec?: {
    type?: string;
    clusterIP?: string;
    selector?: Record<string, string>;
    ports?: Array<{
      name?: string;
      port: number;
      targetPort?: number | string;
      protocol?: string;
    }>;
  };
}

export interface K8sConfigMapItem {
  metadata: K8sObjectMeta;
  data?: Record<string, string>;
}

export interface K8sNamespaceItem {
  metadata: K8sObjectMeta;
  status?: { phase?: string };
}

export interface ArgoCdApplicationCrd {
  metadata: K8sObjectMeta;
  spec?: {
    project?: string;
    source?: {
      repoURL?: string;
      targetRevision?: string;
      path?: string;
    };
    destination?: {
      server?: string;
      namespace?: string;
    };
    syncPolicy?: {
      automated?: {
        prune?: boolean;
        selfHeal?: boolean;
      };
    };
  };
  status?: {
    sync?: {
      status?: string;
      revision?: string;
    };
    health?: {
      status?: string;
      message?: string;
    };
    reconciledAt?: string;
    summary?: {
      images?: string[];
    };
  };
}

export interface IstioVirtualServiceCrd {
  metadata: K8sObjectMeta;
  spec?: {
    hosts?: string[];
    gateways?: string[];
    http?: Array<{
      match?: Array<{ uri?: { prefix?: string; exact?: string } }>;
      route?: Array<{
        destination?: { host?: string; port?: { number?: number } };
      }>;
    }>;
  };
}

export interface IstioGatewayCrd {
  metadata: K8sObjectMeta;
  spec?: {
    servers?: Array<{
      port?: { number?: number; name?: string; protocol?: string };
      hosts?: string[];
    }>;
  };
}

export interface K8sGatewayApiGatewayCrd {
  metadata: K8sObjectMeta;
  spec?: {
    gatewayClassName?: string;
    listeners?: Array<{
      name?: string;
      port?: number;
      protocol?: string;
    }>;
  };
  status?: {
    conditions?: Array<{
      type?: string;
      status?: string;
      reason?: string;
    }>;
  };
}

export interface IstioAuthorizationPolicyCrd {
  metadata: K8sObjectMeta;
  spec?: {
    action?: string;
    targetRefs?: Array<{
      kind?: string;
      group?: string;
      name?: string;
    }>;
    rules?: Array<{
      from?: Array<{
        source?: {
          namespaces?: string[];
          principals?: string[];
        };
      }>;
      to?: Array<{
        operation?: {
          ports?: string[];
          methods?: string[];
          hosts?: string[];
        };
      }>;
    }>;
  };
}

export interface IstioPeerAuthenticationCrd {
  metadata: K8sObjectMeta;
  spec?: {
    mtls?: {
      mode?: string;
    };
  };
}

export interface IstioServiceEntryCrd {
  metadata: K8sObjectMeta;
  spec?: {
    hosts?: string[];
    location?: string;
    resolution?: string;
    exportTo?: string[];
    ports?: Array<{
      number?: number;
      name?: string;
      protocol?: string;
    }>;
  };
}

export function isIstioWaypointDeployment(dep: K8sDeploymentItem): boolean {
  const labels = dep.metadata.labels ?? {};
  return (
    labels['gateway.networking.k8s.io/gateway-class-name'] ===
      'istio-waypoint' ||
    Boolean(labels['gateway.networking.k8s.io/gateway-name']) ||
    Boolean(labels['istio.io/gateway-name'])
  );
}

export interface K8sClusterSnapshot {
  cluster: {
    name: string;
    title: string;
    url: string;
    environment: 'dev' | 'sit' | 'uat';
    gitVersion?: string;
    healthy: boolean;
    error?: string;
  };
  namespaces: K8sNamespaceItem[];
  deployments: K8sDeploymentItem[];
  pods: K8sPodItem[];
  services: K8sServiceItem[];
  configMaps: K8sConfigMapItem[];
  argoCdApplications: ArgoCdApplicationCrd[];
  istioVirtualServices: IstioVirtualServiceCrd[];
  istioGateways: IstioGatewayCrd[];
  gatewayApiGateways?: K8sGatewayApiGatewayCrd[];
  istioAuthorizationPolicies?: IstioAuthorizationPolicyCrd[];
  istioPeerAuthentications?: IstioPeerAuthenticationCrd[];
  istioServiceEntries?: IstioServiceEntryCrd[];
  observedAt: string;
}

interface K8sListResponse<T> {
  items?: T[];
}

export const DEFAULT_EXCLUDED_NAMESPACES = new Set([
  'kube-system',
  'kube-public',
  'kube-node-lease',
  'default',
  'idp-system',
  'argocd',
  'istio-system',
  'istio-ingress',
  'external-sim',
]);

/**
 * Strict read-only, non-production Kubernetes REST client.
 * - Enforces SRS NFR-SEC-021 (blocks PROD targets).
 * - Enforces SRS FR-RT-017 (blocks any request to /secrets).
 * - GET-only (zero write verbs).
 */
export class ReadOnlyNonProdK8sClient {
  private readonly baseUrl: URL;
  private readonly caPem?: Buffer;
  private readonly clientCertPem?: Buffer;
  private readonly clientKeyPem?: Buffer;

  constructor(private readonly cluster: NonProdK8sClusterConfig) {
    assertNonProdTarget(cluster.name, 'kubernetes-cluster-name');
    assertNonProdTarget(cluster.url, 'kubernetes-cluster-url');
    this.baseUrl = new URL(cluster.url);
    if (cluster.caData) {
      this.caPem = cluster.caData.includes('-----BEGIN')
        ? Buffer.from(cluster.caData, 'utf8')
        : Buffer.from(cluster.caData, 'base64');
    }
    if (cluster.clientCert && cluster.clientKey) {
      this.clientCertPem = cluster.clientCert.includes('-----BEGIN')
        ? Buffer.from(cluster.clientCert, 'utf8')
        : Buffer.from(cluster.clientCert, 'base64');
      this.clientKeyPem = cluster.clientKey.includes('-----BEGIN')
        ? Buffer.from(cluster.clientKey, 'utf8')
        : Buffer.from(cluster.clientKey, 'base64');
    }
  }

  async getJson<T>(apiPath: string, timeoutMs = 8000): Promise<T> {
    const normalizedPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;

    // Hard guardrail: never access Kubernetes Secrets (SRS FR-RT-017)
    if (/(^|\/)secrets(\/|\?|$)/i.test(normalizedPath)) {
      throw new IdpIntegrationError({
        code: 'POLICY_VIOLATION',
        message: `Access to Kubernetes Secrets is forbidden by SRS FR-RT-017 (${normalizedPath})`,
        upstream: this.cluster.name,
        retryable: false,
      });
    }

    const targetUrl = new URL(normalizedPath, this.baseUrl);
    const isHttps = targetUrl.protocol === 'https:';

    return new Promise<T>((resolve, reject) => {
      const headers: Record<string, string> = {
        Accept: 'application/json',
      };
      if (this.cluster.serviceAccountToken) {
        headers.Authorization = `Bearer ${this.cluster.serviceAccountToken}`;
      }

      const reqOptions: https.RequestOptions = {
        protocol: targetUrl.protocol,
        hostname: targetUrl.hostname,
        port: targetUrl.port || (isHttps ? 443 : 80),
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method: 'GET',
        headers,
        timeout: timeoutMs,
        ...(isHttps
          ? {
              ca: this.caPem,
              cert: this.clientCertPem,
              key: this.clientKeyPem,
              rejectUnauthorized: !this.cluster.skipTLSVerify,
            }
          : {}),
      };

      const transport = isHttps ? https : http;
      const req = transport.request(reqOptions, res => {
        const chunks: Buffer[] = [];
        res.on('data', chunk => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          const status = res.statusCode ?? 0;
          if (status >= 200 && status < 300) {
            try {
              resolve(JSON.parse(raw) as T);
            } catch (err) {
              reject(
                new IdpIntegrationError({
                  code: 'UPSTREAM_UNAVAILABLE',
                  message: `Invalid JSON from K8s ${normalizedPath}: ${err instanceof Error ? err.message : String(err)}`,
                  upstream: this.cluster.name,
                  retryable: false,
                }),
              );
            }
            return;
          }

          reject(
            new IdpIntegrationError({
              code:
                status === 404
                  ? 'RESOURCE_NOT_FOUND'
                  : status === 403
                    ? 'UPSTREAM_ACCESS_DENIED'
                    : 'UPSTREAM_UNAVAILABLE',
              message: `K8s API ${normalizedPath} returned HTTP ${status}: ${raw.slice(0, 240)}`,
              upstream: this.cluster.name,
              retryable: status >= 500,
            }),
          );
        });
      });

      req.on('timeout', () => {
        req.destroy(
          new IdpIntegrationError({
            code: 'UPSTREAM_TIMEOUT',
            message: `K8s API ${normalizedPath} timed out after ${timeoutMs}ms`,
            upstream: this.cluster.name,
            retryable: true,
          }),
        );
      });

      req.on('error', err => {
        reject(
          err instanceof IdpIntegrationError
            ? err
            : new IdpIntegrationError({
                code: 'UPSTREAM_UNAVAILABLE',
                message: `Failed to reach K8s API ${this.cluster.url}${normalizedPath}: ${err.message}`,
                upstream: this.cluster.name,
                retryable: true,
              }),
        );
      });

      req.end();
    });
  }

  private async listOptionalCrd<T>(apiPath: string): Promise<T[]> {
    try {
      const result = await this.getJson<K8sListResponse<T>>(apiPath);
      return result.items ?? [];
    } catch (err) {
      if (
        err instanceof IdpIntegrationError &&
        (err.code === 'RESOURCE_NOT_FOUND' ||
          err.code === 'UPSTREAM_ACCESS_DENIED')
      ) {
        return [];
      }
      throw err;
    }
  }

  async getSnapshot(
    excludedNamespaces: Set<string> = DEFAULT_EXCLUDED_NAMESPACES,
  ): Promise<K8sClusterSnapshot> {
    const observedAt = new Date().toISOString();
    const env = this.cluster.environment ?? 'uat';
    const baseMeta = {
      name: this.cluster.name,
      title: this.cluster.title ?? this.cluster.name,
      url: this.cluster.url,
      environment: env,
    };

    try {
      const [
        versionRes,
        nsRes,
        depRes,
        podRes,
        svcRes,
        cmRes,
        argoApps,
        istioVs,
        istioGw,
        gatewayApiGws,
        istioAuthzPolicies,
        istioPeerAuths,
        istioServiceEntries,
      ] = await Promise.all([
        this.getJson<{ gitVersion?: string }>('/version').catch(() => ({
          gitVersion: undefined,
        })),
        this.getJson<K8sListResponse<K8sNamespaceItem>>('/api/v1/namespaces'),
        this.getJson<K8sListResponse<K8sDeploymentItem>>(
          '/apis/apps/v1/deployments',
        ),
        this.getJson<K8sListResponse<K8sPodItem>>('/api/v1/pods'),
        this.getJson<K8sListResponse<K8sServiceItem>>('/api/v1/services'),
        this.getJson<K8sListResponse<K8sConfigMapItem>>('/api/v1/configmaps'),
        this.listOptionalCrd<ArgoCdApplicationCrd>(
          '/apis/argoproj.io/v1alpha1/applications',
        ),
        this.listOptionalCrd<IstioVirtualServiceCrd>(
          '/apis/networking.istio.io/v1/virtualservices',
        ),
        this.listOptionalCrd<IstioGatewayCrd>(
          '/apis/networking.istio.io/v1/gateways',
        ),
        this.listOptionalCrd<K8sGatewayApiGatewayCrd>(
          '/apis/gateway.networking.k8s.io/v1/gateways',
        ),
        this.listOptionalCrd<IstioAuthorizationPolicyCrd>(
          '/apis/security.istio.io/v1/authorizationpolicies',
        ),
        this.listOptionalCrd<IstioPeerAuthenticationCrd>(
          '/apis/security.istio.io/v1/peerauthentications',
        ),
        this.listOptionalCrd<IstioServiceEntryCrd>(
          '/apis/networking.istio.io/v1/serviceentries',
        ),
      ]);

      const keepNs = (ns?: string) => !!ns && !excludedNamespaces.has(ns);

      return {
        cluster: {
          ...baseMeta,
          gitVersion: versionRes.gitVersion,
          healthy: true,
        },
        namespaces: (nsRes.items ?? []).filter(n => keepNs(n.metadata.name)),
        deployments: (depRes.items ?? []).filter(d =>
          keepNs(d.metadata.namespace),
        ),
        pods: (podRes.items ?? []).filter(p => keepNs(p.metadata.namespace)),
        services: (svcRes.items ?? []).filter(s =>
          keepNs(s.metadata.namespace),
        ),
        configMaps: (cmRes.items ?? []).filter(cm =>
          keepNs(cm.metadata.namespace),
        ),
        argoCdApplications: argoApps,
        istioVirtualServices: istioVs,
        istioGateways: istioGw,
        gatewayApiGateways: gatewayApiGws,
        istioAuthorizationPolicies: istioAuthzPolicies,
        istioPeerAuthentications: istioPeerAuths,
        istioServiceEntries: istioServiceEntries,
        observedAt,
      };
    } catch (err) {
      return {
        cluster: {
          ...baseMeta,
          healthy: false,
          error: err instanceof Error ? err.message : String(err),
        },
        namespaces: [],
        deployments: [],
        pods: [],
        services: [],
        configMaps: [],
        argoCdApplications: [],
        istioVirtualServices: [],
        istioGateways: [],
        observedAt,
      };
    }
  }
}

export function extractGitLabProjectSlug(repoUrl?: string): string | undefined {
  if (!repoUrl) {
    return undefined;
  }
  const cleaned = repoUrl.trim().replace(/\.git$/i, '');
  const httpMatch = /^https?:\/\/[^/]+\/(.+)$/i.exec(cleaned);
  if (httpMatch?.[1]) {
    return httpMatch[1].replace(/^\/+/, '');
  }
  const sshMatch = /^git@[^:]+:(.+)$/i.exec(cleaned);
  if (sshMatch?.[1]) {
    return sshMatch[1].replace(/^\/+/, '');
  }
  return undefined;
}
