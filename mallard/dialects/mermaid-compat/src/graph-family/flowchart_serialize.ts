import { serializeSharedStatement, serializeWithEnvelope } from './shared.ts';
import { DELIMS_BY_SHAPE, formatFlowchartLabel } from './shapes.ts';
import type {
  ClickDecl,
  GenericStatementAST,
  GraphEdgeIR,
  GraphFamilyIR,
  GraphNodeIR,
  LinkStyleDecl,
  SubgraphIR,
} from './types.ts';

interface TermShapeData {
  id: string;
  shape?: string;
  label?: string;
  rawQuoted?: string;
  labelType?: 'text' | 'markdown';
  quoted?: boolean;
  hasShapeSyntax?: boolean;
  metaSyntax?: boolean;
  metaProps?: Record<string, unknown>;
  inlineClasses?: string[];
}

interface EdgeOpData {
  edgeId?: string;
  arrow: string;
  label?: string;
  rawQuoted?: string;
  labelQuoted?: boolean;
  labelType?: 'text' | 'markdown';
  labelStyle: 'none' | 'pipe' | 'inline';
}

function formatMetaProps(props: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const key of Object.keys(props)) {
    if (key.endsWith('__markdown')) continue;
    const val = props[key];
    if (val === undefined) continue;
    if (key === 'shape' && typeof val === 'string') {
      parts.push(`shape: ${val}`);
    } else if (props[`${key}__markdown`] && typeof val === 'string') {
      const escaped = val.replace(/\\/g, '\\\\').replace(/`/g, '\\`');
      parts.push(`${key}: "\`${escaped}\`"`);
    } else if (typeof val === 'string') {
      parts.push(`${key}: ${JSON.stringify(val)}`);
    } else if (typeof val === 'boolean' || typeof val === 'number' || val === null) {
      parts.push(`${key}: ${String(val)}`);
    } else {
      parts.push(`${key}: ${JSON.stringify(val)}`);
    }
  }
  return parts.join(', ');
}

function formatNodeTerm(
  term: TermShapeData,
  nodeMap: ReadonlyMap<string, GraphNodeIR>,
  seenDefinedNodes: Set<string>,
): string {
  const node = nodeMap.get(term.id);
  const firstDef = !seenDefinedNodes.has(term.id);
  seenDefinedNodes.add(term.id);

  let out = term.id;
  if (term.metaSyntax && term.metaProps) {
    const props = { ...term.metaProps };
    if (firstDef && node) {
      if (node.shape !== undefined) props.shape = node.shape;
      if (node.label !== undefined) {
        props.label = node.label;
        if (node.labelType === 'markdown') props.label__markdown = true;
      }
    }
    out += `@{ ${formatMetaProps(props)} }`;
  } else if (term.hasShapeSyntax) {
    const shape = (firstDef && node?.shape) ? node.shape : (term.shape ?? 'rect');
    const delims = DELIMS_BY_SHAPE.get(shape) ?? { shape: 'rect', open: '[', close: ']' };
    const label = (firstDef && node?.label !== undefined) ? node.label : (term.label ?? term.id);
    const lType = (firstDef && node?.labelType) ? node.labelType : term.labelType;
    const formatted = term.rawQuoted && label === term.label
      ? term.rawQuoted
      : formatFlowchartLabel(label, lType, term.quoted);
    out += `${delims.open}${formatted}${delims.close}`;
  }
  if (term.inlineClasses && term.inlineClasses.length > 0) {
    for (const c of term.inlineClasses) out += `:::${c}`;
  }
  return out;
}

function formatEdgeOp(
  op: EdgeOpData,
  edgeIds: readonly string[],
  edgeMap: ReadonlyMap<string, GraphEdgeIR>,
): string {
  const edge = edgeIds.length === 1 ? edgeMap.get(edgeIds[0]) : undefined;
  const label = edge?.label !== undefined ? edge.label : op.label;
  const prefix = op.edgeId ? `${op.edgeId}@` : '';

  if (op.labelStyle === 'inline' && label !== undefined) {
    const arrow = op.arrow;
    if (arrow.startsWith('=') && arrow.endsWith('>')) {
      return `${prefix}== ${label} ${arrow}`;
    }
    if (arrow.startsWith('-.')) {
      return `${prefix}-. ${label} ${arrow.slice(1)}`;
    }
    return `${prefix}-- ${label} ${arrow}`;
  }

  let out = `${prefix}${op.arrow}`;
  if (op.labelStyle === 'pipe' && label !== undefined) {
    const formatted = op.rawQuoted && label === op.label
      ? op.rawQuoted
      : formatFlowchartLabel(label, op.labelType, op.labelQuoted);
    out += `|${formatted}|`;
  }
  return out;
}

function serializeSubgraphHeader(sg: SubgraphIR): string {
  if (sg.title !== undefined) {
    if (sg.id.startsWith('subGraph') && sg.titleQuoted) {
      return `subgraph ${JSON.stringify(sg.title)}`;
    }
    const titleText = sg.titleQuoted ? JSON.stringify(sg.title) : sg.title;
    return `subgraph ${sg.id} [${titleText}]`;
  }
  return `subgraph ${sg.id}`;
}

function serializeStatement(
  stmt: GenericStatementAST,
  indent: string,
  nodeMap: ReadonlyMap<string, GraphNodeIR>,
  edgeMap: ReadonlyMap<string, GraphEdgeIR>,
  seenDefinedNodes: Set<string>,
): string[] {
  const shared = serializeSharedStatement(stmt, indent);
  if (shared !== null) return shared;

  const tail = stmt.inlineComment ? ` ${stmt.inlineComment}` : '';
  switch (stmt.kind) {
    case 'linkStyle': {
      const d = stmt.data as unknown as LinkStyleDecl;
      const interp = d.interpolate ? ` interpolate ${d.interpolate}` : '';
      return [`${indent}linkStyle ${d.targets.join(',')}${interp} ${d.styles.join(',')}${tail}`];
    }
    case 'click': {
      const d = stmt.data as unknown as ClickDecl;
      const action =
        d.actionKind === 'href'
          ? `href ${JSON.stringify(d.actionValue)}`
          : d.actionKind === 'call'
            ? `call ${d.actionValue}`
            : JSON.stringify(d.actionValue);
      const tip = d.tooltip !== undefined ? ` ${JSON.stringify(d.tooltip)}` : '';
      const tgt = d.linkTarget ? ` ${d.linkTarget}` : '';
      return [`${indent}click ${d.target} ${action}${tip}${tgt}${tail}`];
    }
    case 'edgeMeta': {
      const eid = String(stmt.data.edgeId ?? '');
      const edge = edgeMap.get(eid);
      const meta = edge?.meta ?? (stmt.data.meta as Record<string, unknown> | undefined) ?? {};
      return [`${indent}${eid}@{ ${formatMetaProps(meta)} }${tail}`];
    }
    case 'flowchartSubgraph': {
      const sg = stmt.data.subgraph as SubgraphIR;
      const innerStmts = (stmt.data.statements as GenericStatementAST[]) ?? [];
      const lines: string[] = [`${indent}${serializeSubgraphHeader(sg)}${tail}`];
      for (const inner of innerStmts) {
        lines.push(...serializeStatement(inner, `${indent}  `, nodeMap, edgeMap, seenDefinedNodes));
      }
      lines.push(`${indent}end`);
      return lines;
    }
    case 'flowchartChain': {
      const groups = (stmt.data.groups as TermShapeData[][]) ?? [];
      const ops = (stmt.data.ops as EdgeOpData[]) ?? [];
      const edgeIds = (stmt.data.edgeIds as string[][]) ?? [];
      const parts: string[] = [];
      for (let gIdx = 0; gIdx < groups.length; gIdx++) {
        if (gIdx > 0) {
          parts.push(formatEdgeOp(ops[gIdx - 1], edgeIds[gIdx - 1] ?? [], edgeMap));
        }
        const gStr = groups[gIdx].map((t) => formatNodeTerm(t, nodeMap, seenDefinedNodes)).join(' & ');
        parts.push(gStr);
      }
      return [`${indent}${parts.join(' ')}${tail}`];
    }
    default:
      return [];
  }
}

/** Serialize Flowchart IR (`flowchart` / `flowchart-v2`) back to canonical Mermaid source. */
export function serializeFlowchart(ir: GraphFamilyIR): string {
  const nodeMap = new Map<string, GraphNodeIR>(ir.nodes.map((n) => [n.id, n]));
  const edgeMap = new Map<string, GraphEdgeIR>();
  for (const e of ir.edges) {
    if (e.id) edgeMap.set(e.id, e);
  }
  const seenDefinedNodes = new Set<string>();

  const out: string[] = [];
  const beforeHeader = ir.statements.filter((s) => Boolean(s.data?.beforeHeader));
  const bodyStmts = ir.statements.filter((s) => !s.data?.beforeHeader);

  for (const s of beforeHeader) {
    out.push(...serializeStatement(s, '', nodeMap, edgeMap, seenDefinedNodes));
  }

  const headerDir = ir.meta?.headerDirection ? ` ${String(ir.meta.headerDirection)}` : '';
  const headerComment = ir.meta?.headerComment ? ` ${String(ir.meta.headerComment)}` : '';
  out.push(`${ir.keyword}${headerDir}${headerComment}`);

  for (const s of bodyStmts) {
    out.push(...serializeStatement(s, '  ', nodeMap, edgeMap, seenDefinedNodes));
  }

  return serializeWithEnvelope(ir, out);
}
