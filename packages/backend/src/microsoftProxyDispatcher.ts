/*
 * Microsoft egress proxy.
 *
 * In UAT the pod cannot reach login.microsoftonline.com / graph.microsoft.com
 * directly (egress TLS is reset -> ECONNRESET). An internal reverse proxy
 * forwards to Microsoft based on the Host header:
 *   - auth proxy endpoint  -> login.microsoftonline.com (MICROSOFT_AUTH_PROXY_URL)
 *   - graph proxy endpoint -> graph.microsoft.com       (MICROSOFT_GRAPH_PROXY_URL)
 *
 * The proxy speaks plain HTTP and routes by the incoming Host header.
 *
 * Two client stacks make outbound Microsoft calls in this backend:
 *   1. Global fetch (undici) - used by some Backstage internals.
 *   2. node:https / node:http - used by passport-oauth2 (`oauth` package) which
 *      performs the OAuth token exchange and userinfo/refresh calls. This is the
 *      one that was failing at /microsoft/refresh.
 *
 * We patch BOTH so every Microsoft-bound request is transparently redirected to
 * the internal proxy over plain HTTP, while the original Host header is kept so
 * the proxy can route correctly. It is a no-op when the proxy env vars are not
 * set, so local/dev keep talking to Microsoft directly.
 */
import http from 'node:http';
import https from 'node:https';
import { Agent, setGlobalDispatcher, type Dispatcher } from 'undici';

export type ProxyRoutes = Map<string, URL>; // upstream host -> proxy origin URL

function parseOrigin(raw: string | undefined): URL | undefined {
  if (!raw) return undefined;
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
}

export interface MicrosoftProxyUrls {
  authUrl?: string;
  graphUrl?: string;
}

/**
 * Builds host -> proxy routes. Defaults to the MICROSOFT_AUTH_PROXY_URL /
 * MICROSOFT_GRAPH_PROXY_URL env vars; pass explicit URLs (e.g. from app config
 * `microsoftProxy.authUrl` / `microsoftProxy.graphUrl`) to override.
 */
export function buildRoutes(
  urls: MicrosoftProxyUrls = {
    authUrl: process.env.MICROSOFT_AUTH_PROXY_URL,
    graphUrl: process.env.MICROSOFT_GRAPH_PROXY_URL,
  },
): ProxyRoutes {
  const routes: ProxyRoutes = new Map();
  const auth = parseOrigin(urls.authUrl);
  const graph = parseOrigin(urls.graphUrl);
  if (auth) routes.set('login.microsoftonline.com', auth);
  if (graph) routes.set('graph.microsoft.com', graph);
  return routes;
}

let installed = false;

export function installMicrosoftProxyDispatcher(
  urls?: MicrosoftProxyUrls,
): void {
  if (installed) return;
  const routes = buildRoutes(urls);
  if (routes.size === 0) {
    return; // nothing configured
  }
  installed = true;

  patchUndici(routes);
  patchNodeHttp(routes);

  // eslint-disable-next-line no-console
  console.log(
    `[microsoft-proxy] enabled routes=${Array.from(routes.keys()).join(',')}`,
  );
}

// --- undici (global fetch) ---------------------------------------------------

function patchUndici(routes: ProxyRoutes): void {
  const baseAgent = new Agent();
  const proxyDispatcher: Dispatcher = new Proxy(baseAgent, {
    get(target, prop, receiver) {
      if (prop !== 'dispatch') {
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      }
      return (
        opts: Dispatcher.DispatchOptions,
        handler: Dispatcher.DispatchHandler,
      ) => {
        try {
          const originValue =
            typeof opts.origin === 'string'
              ? opts.origin
              : opts.origin?.toString();
          if (originValue) {
            const upstream = new URL(originValue);
            const proxy = routes.get(upstream.hostname);
            if (proxy) {
              const headers = normalizeHeaders(opts.headers);
              headers.host = upstream.host;
              return target.dispatch(
                { ...opts, origin: proxy.origin, headers },
                handler,
              );
            }
          }
        } catch {
          // fall through
        }
        return target.dispatch(opts, handler);
      };
    },
  }) as unknown as Dispatcher;

  setGlobalDispatcher(proxyDispatcher);
}

// --- node:http / node:https --------------------------------------------------

type RequestArgs = any[];

/** Test-only: allow re-installation. */
export function resetMicrosoftProxyForTest(): void {
  installed = false;
}

function patchNodeHttp(routes: ProxyRoutes): void {
  const originalHttpsRequest = https.request.bind(https) as (
    ...args: any[]
  ) => http.ClientRequest;
  const originalHttpRequest = http.request.bind(http) as (
    ...args: any[]
  ) => http.ClientRequest;

  // The `oauth` library calls https.request(options, callback) with an options
  // object (not a URL string). We inspect the target host and, if it matches a
  // Microsoft host, rewrite the call to a plain-HTTP request against the proxy.
  const makePatched =
    (isHttps: boolean) =>
    (...args: RequestArgs) => {
      try {
        const rewritten = rewriteNodeRequest(routes, isHttps, args);
        if (rewritten) {
          // Always go out over plain HTTP to the proxy.
          return originalHttpRequest(...rewritten);
        }
      } catch {
        // fall through to original behaviour on any error
      }
      return isHttps
        ? originalHttpsRequest(...args)
        : originalHttpRequest(...args);
    };

  (https as any).request = makePatched(true);
  (http as any).request = makePatched(false);

  // `get` is a thin wrapper that calls request(...).end(); re-point it so it
  // uses the patched request.
  (https as any).get = (...args: RequestArgs) => {
    const req = (https as any).request(...args);
    req.end();
    return req;
  };
  (http as any).get = (...args: RequestArgs) => {
    const req = (http as any).request(...args);
    req.end();
    return req;
  };
}

// Returns rewritten args for http.request when the target is a Microsoft host,
// or undefined when the request should be left untouched.
export function rewriteNodeRequest(
  routes: ProxyRoutes,
  isHttps: boolean,
  args: RequestArgs,
): RequestArgs | undefined {
  let options: any;
  let callback: any;
  let urlHost: string | undefined;
  let urlPort: string | undefined;
  let urlPath: string | undefined;

  const [first, second, third] = args;

  if (typeof first === 'string' || first instanceof URL) {
    const url = new URL(first.toString());
    urlHost = url.hostname;
    urlPort = url.port || undefined;
    urlPath = url.pathname + url.search;
    if (typeof second === 'object' && second !== null) {
      options = { ...second };
      callback = third;
    } else {
      options = {};
      callback = second;
    }
  } else if (typeof first === 'object' && first !== null) {
    options = { ...first };
    urlHost = options.hostname || options.host;
    callback = second;
  } else {
    return undefined;
  }

  if (!urlHost) return undefined;
  // host may include a port; strip it and lowercase for lookup.
  const hostOnly = String(urlHost).split(':')[0].toLowerCase();
  const proxy = routes.get(hostOnly);
  if (!proxy) return undefined;

  const headers = { ...(options.headers || {}) };
  let existingHostHeader: string | undefined;
  // Remove any casing variant of host, capturing the original if supplied.
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === 'host') {
      if (existingHostHeader === undefined && headers[key] !== undefined) {
        existingHostHeader = String(headers[key]);
      }
      delete headers[key];
    }
  }

  const originalPort = Number(options.port || urlPort || (isHttps ? 443 : 80));
  const originalHostHeader =
    existingHostHeader ||
    `${hostOnly}${
      (isHttps && originalPort === 443) || (!isHttps && originalPort === 80)
        ? ''
        : `:${originalPort}`
    }`;
  headers.host = originalHostHeader;

  const rewrittenOptions: any = {
    ...options,
    protocol: 'http:',
    host: proxy.hostname,
    hostname: proxy.hostname,
    port: proxy.port || 80,
    headers,
  };
  // path: prefer explicit options.path, else the one parsed from the URL form.
  if (urlPath && !rewrittenOptions.path) {
    rewrittenOptions.path = urlPath;
  }
  // Drop TLS-only options that are meaningless / harmful over plain HTTP.
  delete rewrittenOptions.servername;
  delete rewrittenOptions.ca;
  delete rewrittenOptions.cert;
  delete rewrittenOptions.key;
  delete rewrittenOptions.rejectUnauthorized;
  delete rewrittenOptions.agent; // let http use its default agent

  return callback ? [rewrittenOptions, callback] : [rewrittenOptions];
}

// --- helpers -----------------------------------------------------------------

export function normalizeHeaders(
  headers: Dispatcher.DispatchOptions['headers'],
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headers) return result;

  if (Array.isArray(headers)) {
    for (let i = 0; i < headers.length; i += 2) {
      result[String(headers[i]).toLowerCase()] = String(headers[i + 1]);
    }
    return result;
  }

  if (
    typeof headers !== 'string' &&
    typeof (headers as Iterable<unknown>)[Symbol.iterator] === 'function'
  ) {
    for (const [key, value] of headers as Iterable<[string, string]>) {
      result[String(key).toLowerCase()] = String(value);
    }
    return result;
  }

  for (const [key, value] of Object.entries(
    headers as Record<string, unknown>,
  )) {
    if (value !== undefined && value !== null) {
      result[key.toLowerCase()] = Array.isArray(value)
        ? value.map(String).join(', ')
        : String(value);
    }
  }
  return result;
}
