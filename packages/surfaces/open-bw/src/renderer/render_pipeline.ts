import { createDiagnostic, findKeywordLocation, SPEC_DIAGNOSTIC_CODES } from '@mallard/spec';
import type { Diagnostic, DialectCodec, DialectTable } from '@mallard/spec';
import { SceneInterpreter, VectorWriter, compileDiagramScene } from '@mallard/scene';
import { bwRegistry, type BWContext } from '@mallard/render-bw';
import { isMathIR, projectMarkov, sha256Hex, toAdjacencyMatrix } from '@mallard/core';
import type { MallardDocumentIR, MatrixIR } from '@mallard/core';
import { decodeFence } from '@mallard/envelope';
import {
  getPalette,
  isSupportedSvgIr,
  prepareUpstreamMermaid,
  renderMatrixHtml,
  renderMermaid,
  renderSvg,
} from '@mallard/render-bw';
import type { Polarity } from '@mallard/render-bw';
import type { DiagramFenceSpec, DualViewMode } from '@fastmd/diagram-port';
import { renderDiagnosticCardHtml, selectCardDiagnostics } from './diagnostics_card.ts';
import {
  buildMonochromeThemeVariables,
  escapeHtml,
  sanitizeMonochromeMarkup,
  wrapMonochromeContainer,
} from './theme.ts';
import type {
  MatrixTableOptions,
  ParsedSurfaceFence,
  RenderOpenBWFenceOptions,
  RenderOpenBWFenceResult,
} from './types.ts';

export const TOPOLOGY_IR_TYPES: ReadonlySet<string> = new Set([
  'tree',
  'behaviorTree',
  'searchTree',
  'matrix',
  'dag',
  'hypergraph',
  'petriNet',
  'wiringDiagram',
]);

function pickDialectCodec(lang: string, dialects?: DialectTable): DialectCodec | undefined {
  if (!dialects) return undefined;
  if (lang === 'mallard') return dialects.mallard ?? dialects.mermaid;
  if (lang === 'mermaid') return dialects.mermaid ?? dialects.mallard;
  const custom = (dialects as Record<string, DialectCodec | undefined>)[lang];
  return custom ?? dialects.mermaid ?? dialects.mallard;
}

function mergeDiagnostics(primary: readonly Diagnostic[], extra: readonly Diagnostic[]): Diagnostic[] {
  const out: Diagnostic[] = [];
  const seen = new Set<string>();
  for (const d of [...primary, ...extra]) {
    const key = `${d.code}:${d.line}:${d.column}:${d.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(d);
  }
  return out;
}

/** Parse a diagram fence using the injected dialect codec and `@mallard/envelope` header checks. */
export function parseFenceForSurface(fence: DiagramFenceSpec, dialects?: DialectTable): ParsedSurfaceFence {
  const decoded = decodeFence(fence.source);
  const kwLoc = findKeywordLocation(fence.source);
  const keyword = decoded.keyword ?? kwLoc?.keyword ?? '';

  if (fence.source.trim().length === 0) {
    return {
      keyword: '',
      diagnostics: mergeDiagnostics(decoded.diagnostics, [
        createDiagnostic(SPEC_DIAGNOSTIC_CODES.E_SYNTAX, 'error', 1, 1, 'Diagram source is empty.'),
      ]),
      body: decoded.body,
      bodyStartLine: 1,
    };
  }

  const codec = pickDialectCodec(fence.lang, dialects);
  if (!codec) {
    return {
      keyword,
      diagnostics: decoded.diagnostics,
      body: decoded.body,
      bodyStartLine: 1,
    };
  }

  try {
    const parsed = codec.parse(fence.source);
    return {
      ir: parsed.ir as MallardDocumentIR | undefined,
      keyword: keyword || ((parsed.ir as { keyword?: string } | undefined)?.keyword ?? ''),
      diagnostics: mergeDiagnostics(parsed.diagnostics ?? [], decoded.diagnostics),
      body: decoded.body,
      bodyStartLine: 1,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      keyword,
      diagnostics: mergeDiagnostics(decoded.diagnostics, [
        createDiagnostic(
          SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
          'error',
          kwLoc?.line ?? 1,
          kwLoc?.column ?? 1,
          message,
        ),
      ]),
      body: decoded.body,
      bodyStartLine: 1,
    };
  }
}

function isMatrixIR(ir: unknown): ir is MatrixIR {
  return (
    typeof ir === 'object' &&
    ir !== null &&
    (ir as { type?: string }).type === 'matrix' &&
    Array.isArray((ir as { rows?: unknown }).rows) &&
    Array.isArray((ir as { values?: unknown }).values)
  );
}

function canProjectToMatrix(ir: MallardDocumentIR | undefined): boolean {
  if (!ir) return false;
  if (TOPOLOGY_IR_TYPES.has(ir.type)) return true;
  const generic = ir as { nodes?: unknown; edges?: unknown };
  return Array.isArray(generic.nodes) && Array.isArray(generic.edges);
}

/** Project any supported IR (or empty fallback) into a `MatrixIR`. */
export function toMatrixIrForSurface(ir: MallardDocumentIR | undefined): MatrixIR {
  if (isMatrixIR(ir)) return ir;
  if (ir && isMathIR(ir) && ir.type === 'markovChain') return projectMarkov(ir).matrix;
  if (ir && canProjectToMatrix(ir)) {
    try {
      return toAdjacencyMatrix(ir);
    } catch {
      // Fall through to empty adjacency matrix fallback on malformed partial IR.
    }
  }
  return {
    type: 'matrix',
    kind: 'adjacency',
    rows: [],
    cols: [],
    values: [],
  };
}

function isFenceSpec(value: DiagramFenceSpec | MallardDocumentIR): value is DiagramFenceSpec {
  return (
    typeof value === 'object' &&
    value !== null &&
    'source' in value &&
    typeof (value as { source?: unknown }).source === 'string' &&
    'lang' in value
  );
}

/**
 * Render a strictly monochrome (`chroma = 0`) HTML `<table>` from either a `DiagramFenceSpec`
 * (parsed via `opts.dialects`) or a `MallardDocumentIR`.
 */
export function renderOpenBWMatrixTable(
  fenceOrIr: DiagramFenceSpec | MallardDocumentIR,
  opts: MatrixTableOptions = {},
): string {
  const polarity = opts.polarity ?? 'light';
  const ir = isFenceSpec(fenceOrIr) ? parseFenceForSurface(fenceOrIr, opts.dialects).ir : fenceOrIr;
  const matrixIr = toMatrixIrForSurface(ir);
  return sanitizeMonochromeMarkup(renderMatrixHtml(matrixIr, { polarity }));
}

function extractMermaidErrorLocation(
  err: unknown,
  fallbackLine: number,
  fallbackCol: number,
): {
  line: number;
  column: number;
  message: string;
} {
  const message = err instanceof Error ? err.message : String(err);
  const hashObj = err as { hash?: { line?: number; loc?: { first_line?: number; first_column?: number } } };
  const line =
    typeof hashObj?.hash?.loc?.first_line === 'number'
      ? hashObj.hash.loc.first_line
      : typeof hashObj?.hash?.line === 'number'
        ? hashObj.hash.line
        : fallbackLine;
  const column =
    typeof hashObj?.hash?.loc?.first_column === 'number' ? hashObj.hash.loc.first_column + 1 : fallbackCol;
  return { line: Math.max(1, line), column: Math.max(1, column), message };
}

function buildDiagnosticResult(
  diagnostics: Diagnostic[],
  cardDiags: readonly Diagnostic[],
  fence: DiagramFenceSpec,
  polarity: Polarity,
  keyword: string,
  ir: MallardDocumentIR | undefined,
): RenderOpenBWFenceResult {
  const html = sanitizeMonochromeMarkup(
    renderDiagnosticCardHtml(cardDiags, {
      polarity,
      source: fence.source,
      keyword: keyword || undefined,
    }),
  );
  return { html, diagnostics, isDiagnosticCard: true, ir };
}

function finalizeVisualResult(
  fence: DiagramFenceSpec,
  polarity: Polarity,
  dualViewMode: DualViewMode,
  keyword: string,
  ir: MallardDocumentIR | undefined,
  diagnostics: Diagnostic[],
  svg: string | undefined,
): RenderOpenBWFenceResult {
  let matrixHtml: string | undefined;
  if (dualViewMode === 'matrix' || dualViewMode === 'split') {
    if (canProjectToMatrix(ir)) {
      matrixHtml = renderOpenBWMatrixTable(ir!, { polarity });
    } else if (dualViewMode === 'matrix') {
      const pal = getPalette(polarity);
      const note = `<div style="margin-bottom:8px;color:${pal.mutedText};font-size:11px">Matrix table is unavailable for ${escapeHtml(keyword || fence.lang)}; rendering monochrome diagram.</div>`;
      matrixHtml = `${note}${svg ?? ''}`;
    }
  }

  let innerHtml = svg ?? '';
  if (dualViewMode === 'matrix' && matrixHtml) {
    innerHtml = matrixHtml;
  } else if (dualViewMode === 'split') {
    const parts: string[] = [];
    if (svg) parts.push(`<div class="fastmd-open-bw-graph">${svg}</div>`);
    if (matrixHtml) parts.push(`<div class="fastmd-open-bw-matrix" style="margin-top:8px">${matrixHtml}</div>`);
    innerHtml = parts.join('');
  }

  const html = wrapMonochromeContainer(innerHtml, {
    polarity,
    viewMode: dualViewMode,
    kind: ir?.type ?? (keyword || fence.lang),
  });

  return {
    html,
    svg,
    matrixHtml,
    diagnostics,
    isDiagnosticCard: false,
    ir,
  };
}

/**
 * Render a diagram fence synchronously when possible (topologies, matrices, diagnostics,
 * or non-mermaid fallbacks) or return a Promise when upstream `mermaid.render` is needed.
 */
export function renderOpenBWFenceMaybeSync(
  fence: DiagramFenceSpec,
  opts: RenderOpenBWFenceOptions = {},
): RenderOpenBWFenceResult | Promise<RenderOpenBWFenceResult> {
  const polarity: Polarity = opts.polarity ?? 'light';
  const dualViewMode: DualViewMode = opts.dualViewMode ?? 'graph';
  const cached = opts.cached?.source === fence.source ? opts.cached : undefined;
  const parsed = cached?.parsed ?? parseFenceForSurface(fence, opts.dialects);
  const kwLoc = findKeywordLocation(fence.source);

  let diagnostics = [...parsed.diagnostics];
  const cardDiags = selectCardDiagnostics(diagnostics, parsed.ir, kwLoc ?? undefined);
  if (cardDiags.length > 0) {
    return buildDiagnosticResult(diagnostics, cardDiags, fence, polarity, parsed.keyword, parsed.ir);
  }

  const ir = parsed.ir;
  const isTopology = ir !== undefined && TOPOLOGY_IR_TYPES.has(ir.type);

  if (ir && (isTopology || isMathIR(ir))) {
    try {
      const chain = ir.type === 'markovChain';
      const view = chain || isTopology ? dualViewMode : 'graph';
      const geometry = cached?.view === view ? cached.geometry : compileDiagramScene(ir, { view });
      const compiled = { source: fence.source, view, parsed, geometry };
      const palette = getPalette(polarity);
      const result = new SceneInterpreter<BWContext>(bwRegistry).interpret(
        geometry,
        {
          documentDigest: sha256Hex((opts.renderId ?? '') + '\\n' + fence.source),
          fence: fence.index,
          occurrence: 0,
          view,
        },
        chain ? { mode: 'live', selected: [] } : { mode: 'static' },
        bwRegistry,
        {
          palette,
          writer: new VectorWriter({ polarity }),
        },
      );
      if (!result.ok) throw new Error(result.error.message);
      const svg = sanitizeMonochromeMarkup(result.value);
      if (chain)
        return {
          html: wrapMonochromeContainer(svg, { polarity, viewMode: view, kind: ir.type }),
          svg,
          ir,
          diagnostics,
          isDiagnosticCard: false,
          compiled,
          hits: result.hits,
        };
      return { ...finalizeVisualResult(fence, polarity, view, parsed.keyword, ir, diagnostics, svg), compiled };
    } catch (error) {
      const d = createDiagnostic(
        SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
        'error',
        1,
        1,
        error instanceof Error ? error.message : 'Cannot render diagram',
      );
      return buildDiagnosticResult([...diagnostics, d], [d], fence, polarity, parsed.keyword, ir);
    }
  }
  const prepared = prepareUpstreamMermaid(fence.source);
  diagnostics = mergeDiagnostics(diagnostics, prepared.diagnostics);
  const needsSvg = dualViewMode === 'graph' || dualViewMode === 'split' || !canProjectToMatrix(ir);

  if (needsSvg && opts.mermaid) {
    return renderMermaid(fence.source, {
      mermaid: opts.mermaid,
      themeVariables: buildMonochromeThemeVariables(polarity),
      id: opts.renderId ?? `fastmd-open-${fence.index}-${polarity}`,
      monochrome: true,
    }).then(
      (rawSvg) => {
        const svg = sanitizeMonochromeMarkup(rawSvg);
        return finalizeVisualResult(fence, polarity, dualViewMode, parsed.keyword, ir, diagnostics, svg);
      },
      (err) => {
        const loc = extractMermaidErrorLocation(err, kwLoc?.line ?? 1, kwLoc?.column ?? 1);
        const nextDiags = mergeDiagnostics(diagnostics, [
          createDiagnostic(SPEC_DIAGNOSTIC_CODES.E_SYNTAX, 'error', loc.line, loc.column, loc.message),
        ]);
        return buildDiagnosticResult(nextDiags, nextDiags, fence, polarity, parsed.keyword, ir);
      },
    );
  }

  let fallbackSvg: string | undefined;
  if (needsSvg) {
    fallbackSvg =
      ir && isSupportedSvgIr(ir)
        ? sanitizeMonochromeMarkup(renderSvg(ir, { polarity }))
        : sanitizeMonochromeMarkup(
            renderSvg(
              {
                type: 'opaque',
                keyword: parsed.keyword || 'mermaid',
                source: prepared.source,
              },
              { polarity },
            ),
          );
  }
  return finalizeVisualResult(fence, polarity, dualViewMode, parsed.keyword, ir, diagnostics, fallbackSvg);
}

/**
 * Render a diagram fence into pure black-and-white (`chroma = 0`) HTML/SVG or a B&W diagnostics card.
 * Topologies and matrices use `@mallard/render-bw`; native Mermaid diagrams use upstream `mermaid`
 * via `@mallard/render-bw`'s `renderMermaid` with monochrome `themeVariables` and `chromaPostPass`.
 */
export async function renderOpenBWFence(
  fence: DiagramFenceSpec,
  opts: RenderOpenBWFenceOptions = {},
): Promise<RenderOpenBWFenceResult> {
  return await renderOpenBWFenceMaybeSync(fence, opts);
}
