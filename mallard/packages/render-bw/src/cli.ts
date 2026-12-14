import {
  createDiagnostic,
  formatDiagnostic,
  FORWARD_ALIASES,
  hasErrors,
  normalizeAlias,
  TOPOLOGY_DIAGRAM_IDS,
  UPSTREAM_DIAGRAM_IDS,
} from '@mallard/spec';
import type { Diagnostic, DialectCodec } from '@mallard/spec';
import { isMathKind, isMathIR, toTransitionMatrix, reorder, toAdjacencyMatrix, toIncidenceMatrix } from '@mallard/core';
import type { MallardDocumentIR, MatrixIR, ReorderKind } from '@mallard/core';
import { decodeFence, stripMallardFrontmatter } from '@mallard/envelope';
import { renderMatrixHtml } from './matrix_html.ts';
import type { Polarity } from './svg_primitives.ts';
import { isSupportedSvgIr, renderSvg } from './svg_topologies.ts';

export interface CliEnv {
  dialects: DialectCodec;
  readFile(path: string): string;
  stdout(text: string): void;
  stderr(text: string): void;
}

interface ParsedArgs {
  command: string;
  positionals: string[];
  polarity: Polarity;
  json: boolean;
  svg: boolean;
  adjacency: boolean;
  strict: boolean;
  help: boolean;
  reorderKind?: ReorderKind;
  error?: string;
}

const VALID_REORDERS = new Set<ReorderKind>(['topological', 'rcm', 'spectral', 'manual']);
const TOPOLOGY_SET = new Set(TOPOLOGY_DIAGRAM_IDS);
const UPSTREAM_SET = new Set(UPSTREAM_DIAGRAM_IDS);

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  let polarity: Polarity = 'light';
  let json = false;
  let svg = false;
  let adjacency = false;
  let strict = false;
  let help = false;
  let reorderKind: ReorderKind | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      help = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--html') {
      json = false;
      svg = false;
    } else if (arg === '--svg') {
      svg = true;
    } else if (arg === '--adjacency') {
      adjacency = true;
    } else if (arg === '--strict') {
      strict = true;
    } else if (arg.startsWith('--polarity=')) {
      const val = arg.slice('--polarity='.length);
      if (val !== 'light' && val !== 'dark') {
        return { command: '', positionals, polarity, json, svg, adjacency, strict, help, error: `Invalid polarity: ${val}` };
      }
      polarity = val;
    } else if (arg === '--polarity') {
      const val = argv[++i];
      if (val !== 'light' && val !== 'dark') {
        return { command: '', positionals, polarity, json, svg, adjacency, strict, help, error: `Invalid polarity: ${String(val)}` };
      }
      polarity = val;
    } else if (arg.startsWith('--reorder=')) {
      const val = arg.slice('--reorder='.length) as ReorderKind;
      if (!VALID_REORDERS.has(val)) {
        return { command: '', positionals, polarity, json, svg, adjacency, strict, help, error: `Invalid reorder kind: ${val}` };
      }
      reorderKind = val;
    } else if (arg === '--reorder') {
      const val = argv[++i] as ReorderKind;
      if (!VALID_REORDERS.has(val)) {
        return { command: '', positionals, polarity, json, svg, adjacency, strict, help, error: `Invalid reorder kind: ${String(val)}` };
      }
      reorderKind = val;
    } else if (arg.startsWith('-')) {
      return { command: '', positionals, polarity, json, svg, adjacency, strict, help, error: `Unknown option: ${arg}` };
    } else {
      positionals.push(arg);
    }
  }

  const [command = '', ...rest] = positionals;
  return {
    command,
    positionals: rest,
    polarity,
    json,
    svg,
    adjacency,
    strict,
    help,
    reorderKind,
  };
}

function usageText(): string {
  return [
    'Usage: mallard <command> <file> [options]',
    'Commands:',
    '  parse <file>         Parse diagram source to JSON IR and diagnostics',
    '  validate <file>      Validate diagram source and report diagnostics',
    '  format <file>        Parse and re-serialize diagram source canonically',
    '  matrix <file>        Project diagram to matrix (HTML table, --json, or --svg)',
    '  render <file>        Render mathematical or topology diagrams as offline SVG',
    '  svg <file>           Render topology/matrix IR to deterministic monochrome SVG',
    '  check-compat <file>  Check upstream Mermaid / Mallard compatibility and envelope metadata',
  ].join('\n') + '\n';
}

function emitDiagnostics(diags: readonly Diagnostic[], env: CliEnv): void {
  for (const d of diags) {
    const line = `${formatDiagnostic(d)}\n`;
    if (d.severity === 'error') env.stderr(line);
    else env.stdout(line);
  }
}

function readInputFile(file: string | undefined, env: CliEnv): { source?: string; err?: string } {
  if (!file) return { err: 'E_CLI_ARGS 0:0 Missing <file> argument' };
  try {
    return { source: env.readFile(file) };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { err: `E_CLI_IO 0:0 Failed to read "${file}": ${msg}` };
  }
}

function toCliMatrix(ir: MallardDocumentIR, useAdjacency: boolean): MatrixIR | null {
  if (!ir || typeof ir !== 'object') return null;
  if (ir.type === 'matrix') return ir as MatrixIR;
  if (ir.type === 'opaque') return null;
  if (isMathKind(ir.type)) {
    if (isMathIR(ir) && ir.type === 'markovChain') return toTransitionMatrix(ir);
    return null;
  }
  if ((ir.type === 'hypergraph' || ir.type === 'petriNet') && !useAdjacency) {
    return toIncidenceMatrix(ir as Parameters<typeof toIncidenceMatrix>[0]);
  }
  if (!isSupportedSvgIr(ir)) return null;
  return toAdjacencyMatrix(ir);
}

function deduplicateDiagnostics(diags: readonly Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  const out: Diagnostic[] = [];
  for (const d of diags) {
    const key = `${d.code}:${d.line}:${d.column}:${d.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(d);
    }
  }
  return out;
}

/**
 * Execute the headless Mallard CLI kernel (`parse`, `validate`, `format`, `matrix`,
 * `svg`, `check-compat`) using the injected dialect codec and I/O environment.
 */
export async function runCli(argv: readonly string[], env: CliEnv): Promise<number> {
  const parsed = parseCliArgs(argv);
  if (parsed.error) {
    env.stderr(`${parsed.error}\n`);
    return 1;
  }
  if (parsed.help || parsed.command === 'help') {
    env.stdout(usageText());
    return 0;
  }
  if (!parsed.command) {
    env.stderr(usageText());
    return 1;
  }

  const file = parsed.positionals[0];
  const input = readInputFile(file, env);
  if (input.err !== undefined || input.source === undefined) {
    env.stderr(`${input.err}\n`);
    return 1;
  }
  const source = input.source;

  switch (parsed.command) {
    case 'parse': {
      const res = env.dialects.parse(source);
      const errors = res.diagnostics.filter((d) => d.severity === 'error');
      emitDiagnostics(errors, env);
      if (errors.length > 0) return 1;
      env.stdout(`${JSON.stringify(res, null, 2)}\n`);
      return 0;
    }

    case 'validate': {
      const res = env.dialects.parse(source);
      emitDiagnostics(res.diagnostics, env);
      return hasErrors(res.diagnostics) ? 1 : 0;
    }

    case 'format': {
      const res = env.dialects.parse(source);
      const errors = res.diagnostics.filter((d) => d.severity === 'error');
      if (errors.length > 0) {
        emitDiagnostics(errors, env);
        return 1;
      }
      const formatted = env.dialects.serialize(res.ir);
      env.stdout(formatted.endsWith('\n') || formatted === '' ? formatted : `${formatted}\n`);
      return 0;
    }

    case 'matrix': {
      const res = env.dialects.parse(source);
      const errors = res.diagnostics.filter((d) => d.severity === 'error');
      if (errors.length > 0) {
        emitDiagnostics(errors, env);
        return 1;
      }
      let mat = toCliMatrix(res.ir as MallardDocumentIR, parsed.adjacency);
      if (!mat) {
        emitDiagnostics(
          [createDiagnostic('E_MATRIX_UNSUPPORTED', 'error', 0, 0, `Diagram type "${String(res.ir?.type ?? 'unknown')}" cannot be projected to a matrix.`)],
          env,
        );
        return 1;
      }
      if (parsed.reorderKind) {
        mat = reorder(mat, parsed.reorderKind).matrix;
      }
      if (parsed.json) {
        env.stdout(`${JSON.stringify(mat, null, 2)}\n`);
      } else if (parsed.svg) {
        const svgOut = renderSvg(mat, { polarity: parsed.polarity });
        env.stdout(svgOut.endsWith('\n') ? svgOut : `${svgOut}\n`);
      } else {
        const html = renderMatrixHtml(mat, { polarity: parsed.polarity });
        env.stdout(html.endsWith('\n') ? html : `${html}\n`);
      }
      return 0;
    }

    case 'render':
    case 'svg': {
      const res = env.dialects.parse(source);
      const errors = res.diagnostics.filter((d) => d.severity === 'error');
      if (errors.length > 0) {
        emitDiagnostics(errors, env);
        return 1;
      }
      const ir = res.ir as MallardDocumentIR;
      if (!isSupportedSvgIr(ir)) {
        emitDiagnostics(
          [
            createDiagnostic(
              'E_SVG_UNSUPPORTED',
              'error',
              0,
              0,
              `Headless SVG supports math, topology and matrix; "${String(ir?.type ?? 'unknown')}" requires a browser Mermaid environment.`,
            ),
          ],
          env,
        );
        return 1;
      }
      let svgOut: string;
      try {
        svgOut = renderSvg(ir, { polarity: parsed.polarity });
      } catch (error) {
        const code = error instanceof Error && 'code' in error ? error.code : 'E_SVG_UNSUPPORTED';
        env.stderr(String(code) + ' ' + String(error) + '\n');
        return 1;
      }
      env.stdout(svgOut.endsWith('\n') ? svgOut : `${svgOut}\n`);
      return 0;
    }

    case 'check-compat': {
      const decoded = decodeFence(source);
      const aliasRes = normalizeAlias(stripMallardFrontmatter(source));
      const parsedRes = env.dialects.parse(source);
      const allDiags = deduplicateDiagnostics([
        ...decoded.diagnostics,
        ...aliasRes.diagnostics,
        ...parsedRes.diagnostics,
      ]);
      emitDiagnostics(allDiags, env);

      const kw = decoded.keyword ?? '';
      const category = isMathKind(kw) ? 'math' : TOPOLOGY_SET.has(kw)
        ? 'topology'
        : Object.hasOwn(FORWARD_ALIASES, kw)
          ? 'alias'
          : UPSTREAM_SET.has(kw)
            ? 'upstream'
            : 'opaque';
      const status = hasErrors(allDiags) ? 'errors' : allDiags.length > 0 ? 'warnings' : 'ok';
      env.stdout(
        `compat: status=${status} keyword=${kw || 'none'} category=${category} mallardHeader=${decoded.mallard !== null} sidecar=${decoded.mallard?.sidecar !== undefined}\n`,
      );
      if (hasErrors(allDiags)) return 1;
      if (parsed.strict && allDiags.length > 0) return 1;
      return 0;
    }

    default:
      env.stderr(`Unknown command: ${parsed.command}\n${usageText()}`);
      return 1;
  }
}
