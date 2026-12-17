import fs from 'fs';
import path from 'path';
import type { RouteBaseline } from '../../shared/types';

export interface RouteVisitSample {
  avgRequestLatencyMs: number;
  totalTransferBytes: number;
  domNodeCount: number;
  lcpMs: number | null;
}

export function normalizeRouteKey(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return '';
  }
}

const EWMA_ALPHA = 0.35;
const MAX_STORED_ROUTES = 300;

export class BaselineStore {
  private readonly filePath: string | null;
  private baselines = new Map<string, RouteBaseline>();

  constructor(filePath: string | null = null) {
    this.filePath = filePath;
    this.load();
  }

  private load(): void {
    if (!this.filePath) return;
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Record<string, RouteBaseline>;
      if (raw && typeof raw === 'object') {
        for (const [key, value] of Object.entries(raw)) {
          if (value && typeof value.visitCount === 'number') {
            this.baselines.set(key, value);
          }
        }
      }
    } catch {
      // Start fresh on corrupted store
    }
  }

  private save(): void {
    if (!this.filePath) return;
    try {
      // Prune least recently visited routes if exceeding cap
      if (this.baselines.size > MAX_STORED_ROUTES) {
        const sorted = Array.from(this.baselines.values()).sort(
          (a, b) => b.lastVisitedAt - a.lastVisitedAt
        );
        this.baselines = new Map(sorted.slice(0, MAX_STORED_ROUTES).map((b) => [b.routeKey, b]));
      }
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const obj = Object.fromEntries(this.baselines.entries());
      fs.writeFileSync(this.filePath, JSON.stringify(obj, null, 2), 'utf-8');
    } catch (err) {
      console.warn('[BaselineStore] Failed to persist baselines:', err);
    }
  }

  public getBaseline(routeKey: string): RouteBaseline | null {
    if (!routeKey) return null;
    const found = this.baselines.get(routeKey);
    return found ? { ...found } : null;
  }

  public recordVisit(routeKey: string, sample: RouteVisitSample, now = Date.now()): RouteBaseline {
    const existing = this.baselines.get(routeKey);
    if (!existing) {
      const created: RouteBaseline = {
        routeKey,
        visitCount: 1,
        lastVisitedAt: now,
        avgRequestLatencyMs: Math.round(sample.avgRequestLatencyMs),
        totalTransferBytes: Math.round(sample.totalTransferBytes),
        domNodeCount: Math.round(sample.domNodeCount),
        lcpMs: sample.lcpMs !== null ? Math.round(sample.lcpMs) : null
      };
      this.baselines.set(routeKey, created);
      this.save();
      return { ...created };
    }

    const blend = (prev: number, next: number): number =>
      Math.round(prev * (1 - EWMA_ALPHA) + next * EWMA_ALPHA);

    const updated: RouteBaseline = {
      routeKey,
      visitCount: existing.visitCount + 1,
      lastVisitedAt: now,
      avgRequestLatencyMs:
        sample.avgRequestLatencyMs > 0
          ? blend(existing.avgRequestLatencyMs, sample.avgRequestLatencyMs)
          : existing.avgRequestLatencyMs,
      totalTransferBytes:
        sample.totalTransferBytes > 0
          ? blend(existing.totalTransferBytes, sample.totalTransferBytes)
          : existing.totalTransferBytes,
      domNodeCount:
        sample.domNodeCount > 0
          ? blend(existing.domNodeCount, sample.domNodeCount)
          : existing.domNodeCount,
      lcpMs:
        sample.lcpMs !== null
          ? existing.lcpMs !== null
            ? blend(existing.lcpMs, sample.lcpMs)
            : Math.round(sample.lcpMs)
          : existing.lcpMs
    };

    this.baselines.set(routeKey, updated);
    this.save();
    return { ...updated };
  }

  public resetRoute(routeKey: string): void {
    if (this.baselines.delete(routeKey)) {
      this.save();
    }
  }
}
