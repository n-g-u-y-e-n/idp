import http from 'http';
import https from 'https';
import type { Config } from '@backstage/config';
import type { LoggerService } from '@backstage/backend-plugin-api';

export interface KialiProxyRequest extends http.IncomingMessage {
  originalUrl?: string;
  baseUrl?: string;
  protocol?: string;
}

export type KialiProxyHandler = (
  req: KialiProxyRequest,
  res: http.ServerResponse,
) => void;

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
]);

const STRIPPED_RESPONSE_HEADERS = new Set([
  ...HOP_BY_HOP_HEADERS,
  'x-frame-options',
  'content-security-policy',
  'content-security-policy-report-only',
]);

function extractOrigin(urlStr: string | undefined): string | undefined {
  if (!urlStr) return undefined;
  try {
    return new URL(urlStr).origin;
  } catch {
    return undefined;
  }
}

export function buildFrameAncestorsHeader(config: Config): string {
  const ancestors = new Set<string>(["'self'"]);

  for (const key of ['app.baseUrl', 'backend.baseUrl']) {
    const origin = extractOrigin(config.getOptionalString(key));
    if (origin) {
      ancestors.add(origin);
    }
  }

  const extra = config.getOptionalStringArray('kiali.frameAncestors') ?? [];
  for (const entry of extra) {
    const trimmed = entry.trim();
    if (trimmed) {
      ancestors.add(trimmed);
    }
  }

  return `frame-ancestors ${Array.from(ancestors).join(' ')}`;
}

export interface KialiReverseProxyOptions {
  config: Config;
  logger?: LoggerService;
}

/**
 * Reverse-proxies `/kiali/*` from the Backstage backend directly to an in-cluster
 * Kiali ClusterIP Service (e.g. `http://kiali.support-tools.svc.cluster.local:20001/kiali`)
 * over same-namespace Istio mTLS, stripping Kiali's hardcoded `X-Frame-Options: DENY`
 * and replacing it with an allowlisted `Content-Security-Policy: frame-ancestors` header.
 *
 * This lets Backstage embed Kiali with ZERO modifications to existing Istio ingress routing.
 */
export function createKialiReverseProxy({
  config,
  logger,
}: KialiReverseProxyOptions): KialiProxyHandler | undefined {
  const rawTarget = config.getOptionalString('kiali.proxyTarget')?.trim();
  if (!rawTarget) {
    return undefined;
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL(rawTarget);
  } catch (err) {
    logger?.warn(
      `Invalid kiali.proxyTarget "${rawTarget}": ${err instanceof Error ? err.message : String(err)}`,
    );
    return undefined;
  }

  const allowWriteProxy =
    config.getOptionalBoolean('kiali.allowWriteProxy') ?? false;
  const allowedMethods = new Set(
    allowWriteProxy
      ? ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE']
      : ['GET', 'HEAD', 'OPTIONS'],
  );

  const targetBasePath = targetUrl.pathname.replace(/\/+$/, '');
  const cspHeader = buildFrameAncestorsHeader(config);
  const client = targetUrl.protocol === 'https:' ? https : http;
  const upstreamOrigin = targetUrl.origin;

  logger?.info(
    `Mounted Backstage Kiali reverse proxy at /kiali -> ${targetUrl.toString()} (${cspHeader})`,
  );

  return (req, res) => {
    const method = (req.method || 'GET').toUpperCase();
    if (!allowedMethods.has(method)) {
      res.writeHead(405, { 'content-type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          error: 'Method Not Allowed',
          message:
            'Backstage Kiali reverse proxy is read-only by default (set kiali.allowWriteProxy: true to permit mutations).',
        }),
      );
      return;
    }

    // Ensure `/kiali` redirects to `/kiali/` so Kiali's `<base href="/kiali/" />` resolves relative assets cleanly.
    const originalUrl = req.originalUrl ?? req.url ?? '/';
    const originalPathOnly = originalUrl.split('?')[0];
    const reqUrl = req.url ?? '/';
    if (reqUrl === '/' && !originalPathOnly.endsWith('/')) {
      const qs = originalUrl.includes('?')
        ? originalUrl.slice(originalUrl.indexOf('?'))
        : '';
      const base = req.baseUrl ?? '/kiali';
      res.writeHead(302, { location: `${base}/${qs}` });
      res.end();
      return;
    }

    const relativeUrl = reqUrl.startsWith('/') ? reqUrl : `/${reqUrl}`;
    const upstreamPath = `${targetBasePath}${relativeUrl}`;

    const outboundHeaders: http.OutgoingHttpHeaders = {};
    for (const [key, value] of Object.entries(req.headers)) {
      const lower = key.toLowerCase();
      if (
        value === undefined ||
        HOP_BY_HOP_HEADERS.has(lower) ||
        lower === 'host'
      ) {
        continue;
      }
      outboundHeaders[lower] = value;
    }
    outboundHeaders.host = targetUrl.host;
    if (req.headers.host) {
      outboundHeaders['x-forwarded-host'] = req.headers.host;
    }
    outboundHeaders['x-forwarded-proto'] = req.protocol || 'http';

    const proxyReq = client.request(
      {
        protocol: targetUrl.protocol,
        hostname: targetUrl.hostname,
        port: targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80),
        method,
        path: upstreamPath,
        headers: outboundHeaders,
        timeout: 15_000,
      },
      proxyRes => {
        const statusCode = proxyRes.statusCode ?? 502;
        const responseHeaders: http.OutgoingHttpHeaders = {};

        for (const [key, value] of Object.entries(proxyRes.headers)) {
          const lower = key.toLowerCase();
          if (value === undefined || STRIPPED_RESPONSE_HEADERS.has(lower)) {
            continue;
          }
          if (
            lower === 'location' &&
            typeof value === 'string' &&
            value.startsWith(upstreamOrigin)
          ) {
            responseHeaders[lower] = value.slice(upstreamOrigin.length) || '/';
            continue;
          }
          responseHeaders[lower] = value;
        }

        responseHeaders['content-security-policy'] = cspHeader;
        res.writeHead(statusCode, responseHeaders);
        proxyRes.pipe(res);
      },
    );

    proxyReq.on('timeout', () => {
      proxyReq.destroy(new Error('Upstream Kiali request timed out'));
    });

    proxyReq.on('error', err => {
      logger?.warn(
        `Kiali reverse proxy error for ${upstreamPath}: ${err.message}`,
      );
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
        res.end(
          JSON.stringify({
            error: 'Bad Gateway',
            message: `Failed to reach upstream Kiali at ${targetUrl.origin}: ${err.message}`,
          }),
        );
      } else {
        res.end();
      }
    });

    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      proxyReq.end();
    } else {
      req.pipe(proxyReq);
    }
  };
}
