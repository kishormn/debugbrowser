import http from 'http';
import fs from 'fs';
import path from 'path';
import type { AddressInfo } from 'net';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeVlqNumber(value: number): string {
  let vlq = value < 0 ? ((-value) << 1) | 1 : value << 1;
  let out = '';
  do {
    let digit = vlq & 31;
    vlq >>>= 5;
    if (vlq > 0) digit |= 32;
    out += B64[digit];
  } while (vlq > 0);
  return out;
}

function buildMinifiedBundleAndMap(): { js: string; map: string } {
  // Minified single-line JS bundle that intentionally throws inside a named function
  const js =
    'window.__triggerMinifiedCrash=function(){var e=null;return e.subtotal.toFixed(2)};\n//# sourceMappingURL=minified-cart.js.map\n';

  const originalTs = [
    'export interface Cart { subtotal: number; currency: string; }',
    '',
    'export function calculateCartTotal(cart: Cart | null): string {',
    '  const activeCart = cart;',
    '  return activeCart.subtotal.toFixed(2);',
    '}'
  ].join('\n');

  // Map generated col 0 -> orig line 2 col 0 (name 0: calculateCartTotal)
  // Map generated col 41 (`var e=null;`) -> orig line 3 col 2
  // Map generated col 52 (`return e.subtotal.toFixed(2)`) -> orig line 4 col 2 (name 0)
  const seg = (vals: number[]) => vals.map(encodeVlqNumber).join('');
  const mappings = [
    seg([0, 0, 2, 0, 0]),
    seg([41, 0, 1, 2]),
    seg([11, 0, 1, 0, 0])
  ].join(',');

  const map = JSON.stringify({
    version: 3,
    file: 'minified-cart.js',
    sources: ['src/checkout/cartCalculator.ts'],
    sourcesContent: [originalTs],
    names: ['calculateCartTotal'],
    mappings
  });

  return { js, map };
}

export class PlaygroundServer {
  private mainServer: http.Server | null = null;
  private corsServer: http.Server | null = null;
  private mainUrl = '';
  private corsOrigin = '';
  private readonly minifiedFixture = buildMinifiedBundleAndMap();

  public async start(): Promise<string> {
    if (this.mainUrl) return this.mainUrl;

    // 1. Secondary origin server that intentionally omits CORS headers
    this.corsServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ secret: 'cross-origin-without-cors-header' }));
    });

    await new Promise<void>((resolve) => {
      this.corsServer!.listen(0, '127.0.0.1', () => resolve());
    });
    const corsPort = (this.corsServer.address() as AddressInfo).port;
    this.corsOrigin = `http://127.0.0.1:${corsPort}`;

    // 2. Primary Playground server
    this.mainServer = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');

      if (reqUrl.pathname === '/' || reqUrl.pathname === '/index.html') {
        const html = this.loadPlaygroundHtml().replace('{{CORS_ORIGIN}}', this.corsOrigin);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      if (reqUrl.pathname === '/favicon.png') {
        const buf = this.loadAsset('assets/favicon.png');
        if (buf) {
          res.writeHead(200, { 'Content-Type': 'image/png' });
          res.end(buf);
          return;
        }
      }

      if (reqUrl.pathname === '/favicon.ico') {
        const buf = this.loadAsset('assets/favicon.ico');
        if (buf) {
          res.writeHead(200, { 'Content-Type': 'image/x-icon' });
          res.end(buf);
          return;
        }
      }

      if (reqUrl.pathname === '/assets/minified-cart.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(this.minifiedFixture.js);
        return;
      }

      if (reqUrl.pathname === '/assets/minified-cart.js.map') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(this.minifiedFixture.map);
        return;
      }

      if (reqUrl.pathname === '/api/error-500') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Internal Server Error: database pool exhausted' }));
        return;
      }

      if (reqUrl.pathname === '/api/missing-404') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Endpoint not found' }));
        return;
      }

      if (reqUrl.pathname === '/api/slow') {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok', delayedMs: 1800 }));
        }, 1800);
        return;
      }

      if (reqUrl.pathname === '/api/items') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ items: [{ id: 1, name: 'Widget' }] }));
        return;
      }

      if (reqUrl.pathname === '/api/large') {
        const payload = JSON.stringify({
          generatedAt: Date.now(),
          blob: 'X'.repeat(1_250_000)
        });
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload)
        });
        res.end(payload);
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    });

    await new Promise<void>((resolve) => {
      this.mainServer!.listen(0, '127.0.0.1', () => resolve());
    });
    const mainPort = (this.mainServer.address() as AddressInfo).port;
    this.mainUrl = `http://127.0.0.1:${mainPort}/`;
    return this.mainUrl;
  }

  public getUrl(): string {
    return this.mainUrl;
  }

  public stop(): void {
    this.mainServer?.close();
    this.corsServer?.close();
    this.mainServer = null;
    this.corsServer = null;
  }

  private loadAsset(relativePath: string): Buffer | null {
    const candidates = [
      path.resolve(process.cwd(), relativePath),
      path.resolve(__dirname, '../../', relativePath)
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return fs.readFileSync(candidate);
      }
    }
    return null;
  }

  private loadPlaygroundHtml(): string {
    const buf = this.loadAsset('fixtures/playground/index.html');
    if (buf) return buf.toString('utf-8');
    return '<!doctype html><html lang="en"><head><title>Sherlock Playground</title></head><body><h1>Playground fixture not found</h1></body></html>';
  }
}
