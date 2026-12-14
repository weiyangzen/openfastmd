import {
  diagramIds as mathIds,
  parse as parseMath,
  serialize as serializeMath,
  type InvalidMath,
} from '@mallard/dialect-math';
import { isMathKind, isMathIR, type MathIR } from '@mallard/core';
export { mathIds, parseMath, serializeMath };
export type { MathIR };
export { renderDiagramToSvg, renderMathToSvg, renderSceneToSvg } from '@mallard/render-bw';
import { decodeFence } from '@mallard/envelope';
import {
  diagramIds as mermaidDiagramIds,
  parse as parseMermaid,
  serialize as serializeMermaid,
} from '@mallard/mermaid-compat';
import type { MermaidCompatIR } from '@mallard/mermaid-compat';
import {
  chromaPostPass,
  hasZeroChroma,
  isSupportedSvgIr,
  renderMatrixHtml,
  renderSvg,
  runCli,
} from '@mallard/render-bw';
import type { CliEnv, Polarity, RenderMatrixHtmlOptions, RenderSvgOptions } from '@mallard/render-bw';
import { findKeywordLocation, FORWARD_ALIASES, hasErrors, parseOpaque } from '@mallard/spec';
import type { DialectCodec, DialectTable, OpaqueDiagramIR, ParseResult } from '@mallard/spec';
import {
  diagramIds as topologyDiagramIds,
  parse as parseTopology,
  serialize as serializeTopology,
  TOPOLOGY_KEYWORDS,
} from '@mallard/topology';
import type { TopologyDiagramId, TopologyIR } from '@mallard/topology';

export type MallardIR = MermaidCompatIR | TopologyIR | OpaqueDiagramIR | MathIR | InvalidMath;

/** 45 identifiers across Mermaid, topology and math. */
export const diagramIds: readonly string[] = Object.freeze([
  ...mermaidDiagramIds,
  ...topologyDiagramIds,
  ...mathIds,
]);

export const mermaidIds: readonly string[] = mermaidDiagramIds;
export const topologyIds: readonly TopologyDiagramId[] = topologyDiagramIds;

const TOPOLOGY_KEYWORD_SET = new Set<string>(TOPOLOGY_KEYWORDS);
const TOPOLOGY_IR_TYPES = new Set<string>(topologyDiagramIds);

/** Detect the first diagram keyword after stripping any YAML/Mallard frontmatter header. */
export function detectDiagramKeyword(source: string): string {
  const decoded = decodeFence(source);
  const bodyLoc = findKeywordLocation(decoded.body);
  if (bodyLoc?.keyword) return bodyLoc.keyword;
  const fullLoc = findKeywordLocation(source);
  return fullLoc?.keyword ?? '';
}

/** Return true if `source` begins with a Mallard Agent/HAI mathematical topology keyword. */
export function isTopologySource(source: string): boolean {
  return !isMathSource(source) && TOPOLOGY_KEYWORD_SET.has(detectDiagramKeyword(source));
}

/**
 * Parse any Mermaid 11.14.0 diagram, forward alias, unknown diagram (lossless opaque passthrough),
 * or Mallard Agent/HAI mathematical topology dialect into unified IR with 1-based diagnostics.
 */
export function isMathSource(source: string): boolean {
  const loc = findKeywordLocation(source);
  if (!loc || !isMathKind(loc.keyword)) return false;
  // A direction on the same line is part of the legacy search-tree header.
  return (
    loc.keyword !== 'proofTree' ||
    !/^[ \t]+(?:TD|TB|LR|RL|BT)[ \t]*(?:%%[^\r\n]*)?(?:\r?\n|$)/.test(source.slice(loc.endOffset))
  );
}

export function parse(source: string): ParseResult<MallardIR> {
  if (isMathSource(source)) return parseMath(source);
  return parseLegacy(source);
}

function parseLegacy(source: string): ParseResult<MallardIR> {
  const kw = detectDiagramKeyword(source);
  if (TOPOLOGY_KEYWORD_SET.has(kw)) {
    return parseTopology(source) as ParseResult<MallardIR>;
  }
  const result = parseMermaid(source) as ParseResult<MallardIR>;
  if (kw && Object.hasOwn(FORWARD_ALIASES, kw) && hasErrors(result.diagnostics)) {
    const opaque = parseOpaque(source);
    const warnings = result.diagnostics.filter((d) => d.severity !== 'error');
    const seen = new Set(opaque.diagnostics.map((d) => `${d.code}:${d.line}:${d.column}`));
    const merged = [...opaque.diagnostics];
    for (const w of warnings) {
      const k = `${w.code}:${w.line}:${w.column}`;
      if (!seen.has(k)) {
        seen.add(k);
        merged.push(w);
      }
    }
    return { ir: opaque.ir, diagnostics: merged };
  }
  return result;
}

/** Serialize any unified `MallardIR` back to lossless, byte-idempotent diagram text. */
export function serialize(ir: MallardIR): string {
  if (ir.type === 'invalidMath' && 'source' in ir) return ir.source;
  if (isMathKind(ir.type)) {
    if (!isMathIR(ir)) throw new TypeError('Invalid math IR');
    return serializeMath(ir);
  }
  if (ir && typeof ir === 'object' && TOPOLOGY_IR_TYPES.has(ir.type)) {
    return serializeTopology(ir as TopologyIR);
  }
  return serializeMermaid(ir as MermaidCompatIR);
}

/** Create a unified `DialectCodec` covering both Mermaid compatibility and Mallard topologies. */
export function createMallardCodec(): DialectCodec<MallardIR> & { diagramIds: readonly string[] } {
  return {
    diagramIds,
    parse,
    serialize,
  };
}

/** Create a unified `DialectTable` ready for injection into any `DiagramSurfacePort`. */
export function createMallardDialectTable(): DialectTable {
  const codec = createMallardCodec();
  return {
    mermaid: { parse: parseLegacy, serialize },
    mallard: codec,
  };
}

export {
  chromaPostPass,
  hasZeroChroma,
  isSupportedSvgIr,
  renderMatrixHtml,
  renderSvg,
  runCli,
  TOPOLOGY_KEYWORDS,
};
export type { CliEnv, Polarity, RenderMatrixHtmlOptions, RenderSvgOptions, TopologyDiagramId, TopologyIR };
export { markovLinkage, stageMarkovPatch, type MarkovCellEdit, type MarkovSnapshot } from './markov.ts';
