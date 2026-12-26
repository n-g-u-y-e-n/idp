import http from 'http';
import { ConfigReader } from '@backstage/config';
import {
  buildFrameAncestorsHeader,
  createKialiReverseProxy,
  KialiProxyRequest,
} from './kialiProxy';

async function listen(server: http.Server): Promise<number> {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral port');
  }
  return addr.port;
}

describe('createKialiReverseProxy', () => {
  let upstream: http.Server;
  let upstreamPort: number;
  let lastRequestUrl = '';
  let lastRequestMethod = '';

  beforeAll(async () => {
    upstream = http.createServer((req, res) => {
      lastRequestUrl = req.url ?? '';
      lastRequestMethod = req.method ?? '';
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'x-frame-options': 'DENY',
        'content-security-policy': "frame-ancestors 'none'",
      });
      res.end('<html><head><base href="/kiali/" /></head><body>Kiali</body></html>');
    });
    upstreamPort = await listen(upstream);
  });

  afterAll(async () => {
    await new Promise<void>(resolve => upstream.close(() => resolve()));
  });

  it('builds frame-ancestors from app.baseUrl, backend.baseUrl, and extra origins', () => {
    const config = new ConfigReader({
      app: { baseUrl: 'http://localhost:3000' },
      backend: { baseUrl: 'http://localhost:7007' },
      kiali: { frameAncestors: ['https://portal.org.vn'] },
    });

    expect(buildFrameAncestorsHeader(config)).toBe(
      "frame-ancestors 'self' http://localhost:3000 http://localhost:7007 https://portal.org.vn",
    );
  });

  it('strips X-Frame-Options: DENY, adds frame-ancestors CSP, and forwards Kiali paths & query params', async () => {
    const config = new ConfigReader({
      app: { baseUrl: 'http://localhost:3000' },
      backend: { baseUrl: 'http://localhost:7007' },
      kiali: {
        proxyTarget: `http://127.0.0.1:${upstreamPort}/kiali`,
      },
    });

    const middleware = createKialiReverseProxy({ config });
    expect(middleware).toBeDefined();

    const proxyServer = http.createServer((req, res) => {
      const originalUrl = req.url ?? '/';
      const proxyReq = req as KialiProxyRequest;
      proxyReq.originalUrl = originalUrl;
      proxyReq.baseUrl = '/kiali';
      proxyReq.url = originalUrl.replace(/^\/kiali(?=\/|\?|$)/, '') || '/';
      middleware!(proxyReq, res);
    });
    const proxyPort = await listen(proxyServer);

    try {
      const response = await fetch(
        `http://127.0.0.1:${proxyPort}/kiali/console/graph/namespaces?namespaces=support-tools&kiosk=true`,
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('x-frame-options')).toBeNull();
      expect(response.headers.get('content-security-policy')).toBe(
        "frame-ancestors 'self' http://localhost:3000 http://localhost:7007",
      );
      expect(lastRequestMethod).toBe('GET');
      expect(lastRequestUrl).toBe(
        '/kiali/console/graph/namespaces?namespaces=support-tools&kiosk=true',
      );
      expect(await response.text()).toContain('<base href="/kiali/" />');

      const redirectRes = await fetch(`http://127.0.0.1:${proxyPort}/kiali`, {
        redirect: 'manual',
      });
      expect(redirectRes.status).toBe(302);
      expect(redirectRes.headers.get('location')).toBe('/kiali/');

      const blockedMutation = await fetch(
        `http://127.0.0.1:${proxyPort}/kiali/api/namespaces/atomic-layer/istio`,
        { method: 'DELETE' },
      );
      expect(blockedMutation.status).toBe(405);
    } finally {
      await new Promise<void>(resolve => proxyServer.close(() => resolve()));
    }
  });
});
