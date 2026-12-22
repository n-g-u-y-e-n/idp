import {
  buildRoutes,
  normalizeHeaders,
  rewriteNodeRequest,
} from './microsoftProxyDispatcher';

describe('microsoftProxyDispatcher', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('builds no routes when env is unset', () => {
    delete process.env.MICROSOFT_AUTH_PROXY_URL;
    delete process.env.MICROSOFT_GRAPH_PROXY_URL;
    expect(buildRoutes().size).toBe(0);
  });

  it('builds routes from env and ignores invalid URLs', () => {
    process.env.MICROSOFT_AUTH_PROXY_URL = 'http://198.51.100.10:8081';
    process.env.MICROSOFT_GRAPH_PROXY_URL = 'not a url';
    const routes = buildRoutes();
    expect([...routes.keys()]).toEqual(['login.microsoftonline.com']);
  });

  it('builds routes from explicit (config) URLs instead of env', () => {
    delete process.env.MICROSOFT_AUTH_PROXY_URL;
    delete process.env.MICROSOFT_GRAPH_PROXY_URL;
    const routes = buildRoutes({
      authUrl: 'http://198.51.100.10:8081',
      graphUrl: 'http://198.51.100.10:8082',
    });
    expect(routes.get('login.microsoftonline.com')?.port).toBe('8081');
    expect(routes.get('graph.microsoft.com')?.port).toBe('8082');
    expect(buildRoutes({}).size).toBe(0);
  });

  it('rewrites Microsoft requests to the proxy, keeping the Host header', () => {
    process.env.MICROSOFT_AUTH_PROXY_URL = 'http://198.51.100.10:8081';
    const out = rewriteNodeRequest(buildRoutes(), true, [
      {
        hostname: 'Login.MicrosoftOnline.com',
        path: '/t/oauth2/v2.0/token',
        servername: 'login.microsoftonline.com',
        rejectUnauthorized: true,
        headers: { HOST: 'x' },
      },
      () => {},
    ])!;
    const [opts, cb] = out;
    expect(opts.hostname).toBe('198.51.100.10');
    expect(opts.port).toBe('8081');
    expect(opts.protocol).toBe('http:');
    expect(opts.headers.host).toBe('x');
    expect(opts.headers.HOST).toBeUndefined();
    expect(opts.servername).toBeUndefined();
    expect(opts.rejectUnauthorized).toBeUndefined();
    expect(typeof cb).toBe('function');
  });

  it('rewrites URL-string Microsoft requests and preserves path and host', () => {
    process.env.MICROSOFT_GRAPH_PROXY_URL = 'http://198.51.100.10:8082';
    const out = rewriteNodeRequest(buildRoutes(), true, [
      'https://graph.microsoft.com/v1.0/me?%24select=mail',
    ])!;
    const [opts] = out;
    expect(opts.hostname).toBe('198.51.100.10');
    expect(opts.port).toBe('8082');
    expect(opts.path).toBe('/v1.0/me?%24select=mail');
    expect(opts.headers.host).toBe('graph.microsoft.com');
  });

  it('passes through non-Microsoft hosts', () => {
    process.env.MICROSOFT_AUTH_PROXY_URL = 'http://198.51.100.10:8081';
    expect(
      rewriteNodeRequest(buildRoutes(), true, [{ hostname: 'example.com' }]),
    ).toBeUndefined();
  });

  it('normalizes Headers, Map, flat arrays, and plain objects without dropping entries', () => {
    expect(
      normalizeHeaders(new Headers({ Authorization: 'Bearer tok', Accept: 'application/json' }) as any),
    ).toEqual({
      authorization: 'Bearer tok',
      accept: 'application/json',
    });
    expect(
      normalizeHeaders(new Map([['X-Test', '1']]) as any),
    ).toEqual({ 'x-test': '1' });
    expect(
      normalizeHeaders(['Content-Type', 'application/json', 'X-A', 'b']),
    ).toEqual({
      'content-type': 'application/json',
      'x-a': 'b',
    });
    expect(
      normalizeHeaders({ Accept: ['a', 'b'], 'X-One': '1' }),
    ).toEqual({
      accept: 'a, b',
      'x-one': '1',
    });
  });
});
