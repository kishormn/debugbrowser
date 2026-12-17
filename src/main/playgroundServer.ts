import http from 'http';
import fs from 'fs';
import path from 'path';
import type { AddressInfo } from 'net';

export class PlaygroundServer {
  private mainServer: http.Server | null = null;
  private corsServer: http.Server | null = null;
  private mainUrl = '';
  private corsOrigin = '';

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
        // ~1.25 MB uncompressed JSON payload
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

  private loadPlaygroundHtml(): string {
    const candidates = [
      path.resolve(process.cwd(), 'fixtures/playground/index.html'),
      path.resolve(__dirname, '../../fixtures/playground/index.html')
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return fs.readFileSync(candidate, 'utf-8');
      }
    }
    return '<!doctype html><html lang="en"><head><title>DebugBrowser Playground</title></head><body><h1>Playground fixture not found</h1></body></html>';
  }
}
