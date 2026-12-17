export interface RawSourceMapV3 {
  version: number;
  sources: string[];
  sourcesContent?: Array<string | null>;
  names?: string[];
  mappings: string;
  sourceRoot?: string;
}

interface DecodedSegment {
  genCol: number;
  sourceIdx: number;
  origLine: number; // 0-based
  origCol: number; // 0-based
  nameIdx?: number;
}

interface ParsedSourceMap {
  sources: string[];
  sourcesContent: Array<string | null>;
  names: string[];
  lines: DecodedSegment[][];
}

export interface CdpCallFrame {
  functionName?: string;
  url?: string;
  lineNumber?: number; // 0-based from CDP
  columnNumber?: number; // 0-based from CDP
}

export interface ResolvedPosition {
  source: string;
  line: number; // 1-based
  column: number; // 1-based
  name?: string;
  snippet?: string;
}

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const CHAR_TO_INT = new Map<string, number>();
for (let i = 0; i < BASE64_CHARS.length; i += 1) {
  CHAR_TO_INT.set(BASE64_CHARS[i], i);
}

function decodeVlqSegment(segment: string): number[] {
  const values: number[] = [];
  let idx = 0;

  while (idx < segment.length) {
    let result = 0;
    let shift = 0;
    let continuation = true;

    while (continuation && idx < segment.length) {
      const digit = CHAR_TO_INT.get(segment[idx]);
      idx += 1;
      if (digit === undefined) return values;
      continuation = (digit & 32) !== 0;
      result += (digit & 31) << shift;
      shift += 5;
    }

    const isNegative = (result & 1) === 1;
    const magnitude = result >> 1;
    values.push(isNegative ? -magnitude : magnitude);
  }

  return values;
}

export function parseSourceMapV3(raw: RawSourceMapV3): ParsedSourceMap {
  const lines: DecodedSegment[][] = [];
  const rawLines = (raw.mappings || '').split(';');

  let sourceIdx = 0;
  let origLine = 0;
  let origCol = 0;
  let nameIdx = 0;

  for (const rawLine of rawLines) {
    const segments: DecodedSegment[] = [];
    let genCol = 0;

    if (rawLine.length > 0) {
      for (const rawSeg of rawLine.split(',')) {
        if (!rawSeg) continue;
        const fields = decodeVlqSegment(rawSeg);
        if (fields.length === 0) continue;

        genCol += fields[0];
        if (fields.length >= 4) {
          sourceIdx += fields[1];
          origLine += fields[2];
          origCol += fields[3];
          let resolvedNameIdx: number | undefined;
          if (fields.length >= 5) {
            nameIdx += fields[4];
            resolvedNameIdx = nameIdx;
          }
          segments.push({
            genCol,
            sourceIdx,
            origLine,
            origCol,
            nameIdx: resolvedNameIdx
          });
        }
      }
    }

    lines.push(segments);
  }

  const root = raw.sourceRoot ?? '';
  const sources = (raw.sources ?? []).map((src) => (root ? `${root}${src}` : src));

  return {
    sources,
    sourcesContent: raw.sourcesContent ?? [],
    names: raw.names ?? [],
    lines
  };
}

function buildSourceSnippet(sourceContent: string | null | undefined, line1Based: number): string | undefined {
  if (!sourceContent) return undefined;
  const allLines = sourceContent.split(/\r?\n/);
  const start = Math.max(1, line1Based - 2);
  const end = Math.min(allLines.length, line1Based + 2);
  if (start > allLines.length) return undefined;

  const out: string[] = [];
  for (let ln = start; ln <= end; ln += 1) {
    const marker = ln === line1Based ? '>' : ' ';
    const num = String(ln).padStart(4, ' ');
    out.push(`${marker} ${num} | ${allLines[ln - 1]}`);
  }
  return out.join('\n');
}

export function lookupOriginalPosition(
  parsed: ParsedSourceMap,
  generatedLine0Based: number,
  generatedColumn0Based: number
): ResolvedPosition | null {
  const lineSegments = parsed.lines[generatedLine0Based];
  if (!lineSegments || lineSegments.length === 0) return null;

  // Binary search for greatest segment with genCol <= generatedColumn0Based
  let lo = 0;
  let hi = lineSegments.length - 1;
  let best: DecodedSegment | null = null;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineSegments[mid].genCol <= generatedColumn0Based) {
      best = lineSegments[mid];
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  const target = best ?? lineSegments[0];
  const source = parsed.sources[target.sourceIdx];
  if (!source) return null;

  const origLine1Based = target.origLine + 1;
  return {
    source,
    line: origLine1Based,
    column: target.origCol + 1,
    name: target.nameIdx !== undefined ? parsed.names[target.nameIdx] : undefined,
    snippet: buildSourceSnippet(parsed.sourcesContent[target.sourceIdx], origLine1Based)
  };
}

const MAX_SOURCE_MAP_BYTES = 5 * 1024 * 1024;

export class SourceMapResolver {
  private scriptToMapUrl = new Map<string, string>();
  private mapCache = new Map<string, ParsedSourceMap | null>();
  private inFlight = new Map<string, Promise<ParsedSourceMap | null>>();

  public registerScript(scriptUrl: string, sourceMapUrl: string): void {
    if (!scriptUrl || !sourceMapUrl) return;
    const resolved = this.resolveMapUrl(scriptUrl, sourceMapUrl);
    if (resolved) {
      this.scriptToMapUrl.set(scriptUrl, resolved);
    }
  }

  public clear(): void {
    this.scriptToMapUrl.clear();
    this.mapCache.clear();
    this.inFlight.clear();
  }

  public async resolveCallFrames(
    frames: CdpCallFrame[]
  ): Promise<{ resolvedStackTrace: string; sourceSnippet?: string } | null> {
    if (!Array.isArray(frames) || frames.length === 0) return null;

    let anyResolved = false;
    let firstSnippet: string | undefined;
    const lines: string[] = [];

    for (const frame of frames.slice(0, 10)) {
      const url = frame.url ?? '';
      const line0 = frame.lineNumber ?? 0;
      const col0 = frame.columnNumber ?? 0;
      const rawFn = frame.functionName || '(anonymous)';

      const mapUrl = url ? this.scriptToMapUrl.get(url) : undefined;
      if (mapUrl) {
        const parsed = await this.getParsedMap(mapUrl);
        if (parsed) {
          const orig = lookupOriginalPosition(parsed, line0, col0);
          if (orig) {
            anyResolved = true;
            if (!firstSnippet && orig.snippet) {
              firstSnippet = `${orig.source}:${orig.line}:${orig.column}\n${orig.snippet}`;
            }
            const fnName = orig.name || rawFn;
            lines.push(`    at ${fnName} (${orig.source}:${orig.line}:${orig.column})`);
            continue;
          }
        }
      }

      const loc = url ? `${url}:${line0 + 1}:${col0 + 1}` : 'native';
      lines.push(`    at ${rawFn} (${loc})`);
    }

    if (!anyResolved) return null;
    return {
      resolvedStackTrace: lines.join('\n'),
      sourceSnippet: firstSnippet
    };
  }

  private resolveMapUrl(scriptUrl: string, sourceMapUrl: string): string | null {
    if (sourceMapUrl.startsWith('data:')) {
      return sourceMapUrl;
    }
    try {
      return new URL(sourceMapUrl, scriptUrl).toString();
    } catch {
      return null;
    }
  }

  private async getParsedMap(mapUrl: string): Promise<ParsedSourceMap | null> {
    if (this.mapCache.has(mapUrl)) {
      return this.mapCache.get(mapUrl) ?? null;
    }
    if (this.inFlight.has(mapUrl)) {
      return this.inFlight.get(mapUrl)!;
    }

    const promise = this.loadAndParseMap(mapUrl).finally(() => {
      this.inFlight.delete(mapUrl);
    });
    this.inFlight.set(mapUrl, promise);
    return promise;
  }

  private async loadAndParseMap(mapUrl: string): Promise<ParsedSourceMap | null> {
    try {
      let jsonText = '';
      if (mapUrl.startsWith('data:')) {
        const commaIdx = mapUrl.indexOf(',');
        if (commaIdx === -1) return null;
        const meta = mapUrl.slice(5, commaIdx).toLowerCase();
        const data = mapUrl.slice(commaIdx + 1);
        jsonText = meta.includes(';base64')
          ? Buffer.from(data, 'base64').toString('utf-8')
          : decodeURIComponent(data);
      } else {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 2500);
        try {
          const res = await fetch(mapUrl, { signal: controller.signal });
          if (!res.ok) {
            this.mapCache.set(mapUrl, null);
            return null;
          }
          const text = await res.text();
          if (text.length > MAX_SOURCE_MAP_BYTES) {
            this.mapCache.set(mapUrl, null);
            return null;
          }
          jsonText = text;
        } finally {
          clearTimeout(timeout);
        }
      }

      const raw = JSON.parse(jsonText) as RawSourceMapV3;
      if (!raw || raw.version !== 3 || typeof raw.mappings !== 'string') {
        this.mapCache.set(mapUrl, null);
        return null;
      }

      const parsed = parseSourceMapV3(raw);
      this.mapCache.set(mapUrl, parsed);
      return parsed;
    } catch {
      this.mapCache.set(mapUrl, null);
      return null;
    }
  }
}
