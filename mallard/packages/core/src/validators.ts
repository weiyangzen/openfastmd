import { sha256Hex } from './sha256.ts';
import { isMathKind, validateMath } from './math/validate.ts';
import { createDiagnostic } from '@mallard/spec';
import type {
  BehaviorNode,
  BehaviorTreeIR,
  DagIR,
  Diagnostic,
  EdgeSpec,
  HypergraphIR,
  MallardDocumentIR,
  MatrixIR,
  PetriNetIR,
  SearchNode,
  SearchTreeIR,
  SourceSpan,
  TreeIR,
  TreeNode,
  WiringDiagramIR,
} from './ir.ts';

const BT_CONTROLS = new Set(['seq', 'fallback', 'parallel', 'reactiveSeq', 'reactiveFallback']);
const BT_DECORATORS = new Set(['retry', 'timeout', 'inverter', 'guard', 'humanGate']);
const BT_STATUSES = new Set(['idle', 'running', 'success', 'failure', 'blocked_human']);
const SEARCH_STATUSES = new Set(['active', 'expanded', 'pruned', 'terminal', 'verified', 'refuted']);
const SQUARE_MATRIX_KINDS = new Set(['adjacency', 'dsm', 'transition']);

function diag(code: string, span: SourceSpan | undefined, message: string): Diagnostic {
  return createDiagnostic(code, 'error', span?.start.line ?? 0, span?.start.column ?? 0, message);
}

function parseSha256Hex(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const hex = trimmed.startsWith('sha256:') ? trimmed.slice(7) : trimmed;
  return /^[0-9a-f]{64}$/i.test(hex) ? hex.toLowerCase() : null;
}

function validateTree(ir: TreeIR, out: Diagnostic[]): void {
  const roots = Array.isArray(ir.root) ? ir.root : [ir.root];
  if (Array.isArray(ir.root) && ir.root.length > 1 && ir.forest !== true) {
    out.push(
      diag(
        'E_TREE_MULTIPLE_ROOTS',
        ir.root[1]?.span ?? ir.span,
        `tree has ${ir.root.length} top-level roots without forest: true`,
      ),
    );
  }

  const seenIds = new Set<string>();
  const visitedRefs = new Set<TreeNode>();

  const walk = (node: TreeNode): void => {
    if (!node || typeof node !== 'object') return;
    if (seenIds.has(node.id)) {
      out.push(
        diag(
          'E_TREE_MULTIPLE_PARENTS',
          node.span ?? ir.span,
          `node '${node.id}' appears under multiple parents`,
        ),
      );
      return;
    }
    seenIds.add(node.id);
    if (visitedRefs.has(node)) return;
    visitedRefs.add(node);

    const children = node.children ?? [];
    for (const child of children) {
      walk(child);
    }

    if (ir.mode === 'merkle' && children.length > 0) {
      const nodeHex = parseSha256Hex(node.attrs?.digest);
      const childHexes = children.map((c) => parseSha256Hex(c.attrs?.digest));
      if (nodeHex === null || childHexes.some((h) => h === null)) {
        out.push(
          diag(
            'E_MERKLE_MISMATCH',
            node.span ?? ir.span,
            `merkle node '${node.id}' is missing valid sha256 digest(s)`,
          ),
        );
      } else {
        const expected = sha256Hex(childHexes.join(''));
        if (nodeHex !== expected) {
          out.push(
            diag(
              'E_MERKLE_MISMATCH',
              node.span ?? ir.span,
              `merkle digest mismatch at '${node.id}'`,
            ),
          );
        }
      }
    }
  };

  for (const r of roots) {
    walk(r);
  }
}

function validateBehaviorTree(ir: BehaviorTreeIR, out: Diagnostic[]): void {
  const visited = new Set<BehaviorNode>();
  const walk = (node: BehaviorNode): void => {
    if (!node || typeof node !== 'object' || visited.has(node)) return;
    visited.add(node);

    if (node.status !== undefined && !BT_STATUSES.has(node.status)) {
      out.push(
        diag(
          'E_BT_STATUS_INVALID',
          node.span ?? ir.span,
          `behaviorTree node '${node.id}' has invalid status '${String(node.status)}'`,
        ),
      );
    }

    const children = node.children ?? [];
    if (BT_CONTROLS.has(node.kind) && children.length === 0) {
      out.push(
        diag(
          'E_BT_EMPTY_CONTROL',
          node.span ?? ir.span,
          `behaviorTree control '${node.id}' (${node.kind}) must have children`,
        ),
      );
    }

    if (node.kind === 'parallel' && (node.m !== undefined || node.n !== undefined)) {
      const m = node.m;
      const n = node.n;
      const valid =
        typeof m === 'number' &&
        typeof n === 'number' &&
        Number.isInteger(m) &&
        Number.isInteger(n) &&
        m >= 1 &&
        m <= n &&
        n === children.length;
      if (!valid) {
        out.push(
          diag(
            'E_BT_PARALLEL_THRESHOLD',
            node.span ?? ir.span,
            `behaviorTree parallel(${String(m)}/${String(n)}) invalid for ${children.length} child(ren)`,
          ),
        );
      }
    }

    if (BT_DECORATORS.has(node.kind) && children.length !== 1) {
      out.push(
        diag(
          'E_BT_DECORATOR_ARITY',
          node.span ?? ir.span,
          `behaviorTree decorator '${node.id}' (${node.kind}) must have exactly 1 child, got ${children.length}`,
        ),
      );
    }

    for (const child of children) walk(child);
  };
  walk(ir.root);
}

function validateSearchTree(ir: SearchTreeIR, out: Diagnostic[]): void {
  const visited = new Set<SearchNode>();
  const walk = (node: SearchNode): void => {
    if (!node || typeof node !== 'object' || visited.has(node)) return;
    visited.add(node);

    if (node.N !== undefined && (typeof node.N !== 'number' || Number.isNaN(node.N) || node.N < 0)) {
      out.push(
        diag(
          'E_SEARCH_NEGATIVE_VISITS',
          node.span ?? ir.span,
          `searchTree node '${node.id}' has negative visit count N=${String(node.N)}`,
        ),
      );
    }
    if (
      node.P !== undefined &&
      (typeof node.P !== 'number' || Number.isNaN(node.P) || node.P < 0 || node.P > 1)
    ) {
      out.push(
        diag(
          'E_SEARCH_PRIOR_RANGE',
          node.span ?? ir.span,
          `searchTree node '${node.id}' has prior P=${String(node.P)} outside [0, 1]`,
        ),
      );
    }
    if (node.status !== undefined && !SEARCH_STATUSES.has(node.status)) {
      out.push(
        diag(
          'E_SEARCH_STATUS_INVALID',
          node.span ?? ir.span,
          `searchTree node '${node.id}' has invalid status '${String(node.status)}'`,
        ),
      );
    }

    for (const child of node.children ?? []) walk(child);
  };
  walk(ir.root);
}

function validateMatrix(ir: MatrixIR, out: Diagnostic[]): void {
  const cols = ir.cols ?? ir.rows;
  const nRows = ir.rows.length;
  const nCols = cols.length;

  if (SQUARE_MATRIX_KINDS.has(ir.kind) && nRows !== nCols) {
    out.push(
      diag(
        'E_MATRIX_NOT_SQUARE',
        ir.span,
        `matrix kind '${ir.kind}' must be square (${nRows}x${nCols})`,
      ),
    );
  }

  let dimsOk = ir.values.length === nRows;
  if (ir.values.length !== nRows) {
    out.push(
      diag(
        'E_MATRIX_DIMENSION',
        ir.span,
        `matrix has ${ir.values.length} row(s), expected ${nRows}`,
      ),
    );
  }
  for (let i = 0; i < ir.values.length; i++) {
    const row = ir.values[i];
    if (!Array.isArray(row) || row.length !== nCols) {
      dimsOk = false;
      out.push(
        diag(
          'E_MATRIX_DIMENSION',
          ir.rowSpans?.[i] ?? ir.span,
          `matrix row ${i} has length ${Array.isArray(row) ? row.length : 0}, expected ${nCols}`,
        ),
      );
    }
  }

  if (ir.sparse && ir.sparse.length > 0) {
    const rowSet = new Set(ir.rows);
    const colSet = new Set(cols);
    for (const entry of ir.sparse) {
      if (!rowSet.has(entry.row) || !colSet.has(entry.col)) {
        out.push(
          diag(
            'E_MATRIX_UNKNOWN_AXIS',
            entry.span ?? ir.span,
            `sparse entry (${entry.row}, ${entry.col}) names an undeclared axis`,
          ),
        );
      }
    }
  }

  if (ir.rowStochastic === true) {
    for (let i = 0; i < ir.values.length; i++) {
      const row = ir.values[i];
      if (!Array.isArray(row) || row.length !== nCols) continue;
      const sum = row.reduce((a, b) => a + b, 0);
      if (!Number.isFinite(sum) || Math.abs(sum - 1) > 1e-6) {
        out.push(
          diag(
            'E_ROW_STOCHASTIC',
            ir.rowSpans?.[i] ?? ir.span,
            `row '${ir.rows[i] ?? i}' sum ${sum} differs from 1 by more than 1e-6`,
          ),
        );
      }
    }
  }

  if (ir.symmetric === true) {
    if (nRows !== nCols) {
      out.push(
        diag(
          'E_MATRIX_NOT_SYMMETRIC',
          ir.span,
          `symmetric matrix must be square (${nRows}x${nCols})`,
        ),
      );
    } else if (dimsOk) {
      for (let i = 0; i < nRows; i++) {
        let mismatch = false;
        for (let j = i + 1; j < nCols; j++) {
          if (ir.values[i][j] !== ir.values[j][i]) {
            out.push(
              diag(
                'E_MATRIX_NOT_SYMMETRIC',
                ir.rowSpans?.[j] ?? ir.rowSpans?.[i] ?? ir.span,
                `matrix symmetry violated at (${ir.rows[i]}, ${cols[j]}): ${ir.values[i][j]} !== ${ir.values[j][i]}`,
              ),
            );
            mismatch = true;
            break;
          }
        }
        if (mismatch) break;
      }
    }
  }
}

function validateDag(ir: DagIR, out: Diagnostic[]): void {
  const declaredNodes = new Set(ir.nodes.map((n) => n.id));

  if (ir.mode === 'causal' || (ir.interventions && ir.interventions.length > 0)) {
    for (const iv of ir.interventions ?? []) {
      if (!declaredNodes.has(iv.variable)) {
        out.push(
          diag(
            'E_CAUSAL_UNKNOWN_INTERVENTION',
            iv.span ?? ir.span,
            `intervention do(${iv.variable}=...) names an undeclared variable`,
          ),
        );
      }
    }
  }

  const allNodes = new Set(declaredNodes);
  const directedEdges = ir.edges.filter(
    (e) => e.attrs?.confounder !== true && e.attrs?.bidirectional !== true,
  );
  for (const e of directedEdges) {
    allNodes.add(e.from);
    allNodes.add(e.to);
  }

  const adj = new Map<string, EdgeSpec[]>();
  const inDeg = new Map<string, number>();
  for (const id of allNodes) {
    adj.set(id, []);
    inDeg.set(id, 0);
  }
  for (const e of directedEdges) {
    adj.get(e.from)!.push(e);
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [id, deg] of inDeg) {
    if (deg === 0) queue.push(id);
  }
  let visitedCount = 0;
  for (let head = 0; head < queue.length; head++) {
    const u = queue[head];
    visitedCount += 1;
    for (const e of adj.get(u) ?? []) {
      const nextDeg = (inDeg.get(e.to) ?? 0) - 1;
      inDeg.set(e.to, nextDeg);
      if (nextDeg === 0) queue.push(e.to);
    }
  }

  if (visitedCount < allNodes.size) {
    const color = new Map<string, 0 | 1 | 2>();
    let cycleEdge: EdgeSpec | undefined;
    const dfs = (u: string): void => {
      color.set(u, 1);
      for (const e of adj.get(u) ?? []) {
        if (cycleEdge) return;
        const c = color.get(e.to) ?? 0;
        if (c === 1) {
          cycleEdge = e;
          return;
        }
        if (c === 0) dfs(e.to);
      }
      color.set(u, 2);
    };
    for (const id of allNodes) {
      if ((color.get(id) ?? 0) === 0 && !cycleEdge) dfs(id);
    }
    out.push(
      diag(
        'E_DAG_CYCLE',
        cycleEdge?.span ?? ir.span,
        cycleEdge
          ? `directed cycle detected at edge ${cycleEdge.from} -> ${cycleEdge.to}`
          : 'directed cycle detected in dag',
      ),
    );
  }

  if (ir.mode === 'hasse' || ir.mode === 'lattice') {
    const adjSet = new Map<string, Set<string>>();
    for (const id of allNodes) adjSet.set(id, new Set<string>());
    for (const e of directedEdges) adjSet.get(e.from)!.add(e.to);

    for (const e of directedEdges) {
      if (e.from === e.to) continue;
      const startNeighbors = [...(adjSet.get(e.from) ?? [])].filter(
        (v) => v !== e.to && v !== e.from,
      );
      const seen = new Set<string>([e.from]);
      const q = [...startNeighbors];
      for (const v of startNeighbors) seen.add(v);
      let transitive = false;
      for (let head = 0; head < q.length; head++) {
        const cur = q[head];
        if (cur === e.to) {
          transitive = true;
          break;
        }
        for (const nxt of adjSet.get(cur) ?? []) {
          if (nxt === e.to) {
            transitive = true;
            break;
          }
          if (!seen.has(nxt)) {
            seen.add(nxt);
            q.push(nxt);
          }
        }
        if (transitive) break;
      }
      if (transitive) {
        out.push(
          diag(
            'E_HASSE_TRANSITIVE_EDGE',
            e.span ?? ir.span,
            `redundant transitive edge ${e.from} -> ${e.to} violates Hasse reduction`,
          ),
        );
      }
    }
  }
}

function validateHypergraph(ir: HypergraphIR, out: Diagnostic[]): void {
  const vertexIds = new Set(ir.vertices.map((v) => (typeof v === 'string' ? v : v.id)));

  for (const edge of ir.edges) {
    const endpoints = [
      ...(edge.members ?? []),
      ...(edge.tail ?? []),
      ...(edge.head ?? []),
    ];
    if (endpoints.length === 0) {
      out.push(
        diag(
          'E_HYPEREDGE_EMPTY',
          edge.span ?? ir.span,
          `hyperedge '${edge.id}' has no endpoints`,
        ),
      );
      continue;
    }
    for (const v of endpoints) {
      if (!vertexIds.has(v)) {
        out.push(
          diag(
            'E_HYPEREDGE_UNKNOWN_VERTEX',
            edge.span ?? ir.span,
            `hyperedge '${edge.id}' references undeclared vertex '${v}'`,
          ),
        );
      }
    }
  }

  if (ir.mode === 'bipartite') {
    const adj = new Map<string, Set<string>>();
    for (const v of vertexIds) adj.set(v, new Set<string>());

    for (const edge of ir.edges) {
      if ((edge.tail?.length ?? 0) > 0 && (edge.head?.length ?? 0) > 0) {
        for (const u of edge.tail ?? []) {
          if (!vertexIds.has(u)) continue;
          for (const v of edge.head ?? []) {
            if (!vertexIds.has(v)) continue;
            adj.get(u)!.add(v);
            adj.get(v)!.add(u);
          }
        }
      } else if ((edge.members?.length ?? 0) > 0) {
        const ms = (edge.members ?? []).filter((m) => vertexIds.has(m));
        for (let i = 0; i < ms.length; i++) {
          for (let j = i + 1; j < ms.length; j++) {
            adj.get(ms[i])!.add(ms[j]);
            adj.get(ms[j])!.add(ms[i]);
          }
        }
      }
    }

    const color = new Map<string, 0 | 1>();
    let conflict = false;
    for (const start of vertexIds) {
      if (color.has(start) || conflict) continue;
      color.set(start, 0);
      const q = [start];
      for (let head = 0; head < q.length; head++) {
        const u = q[head];
        const cu = color.get(u)!;
        for (const v of adj.get(u) ?? []) {
          if (!color.has(v)) {
            color.set(v, cu === 0 ? 1 : 0);
            q.push(v);
          } else if (color.get(v) === cu) {
            conflict = true;
            out.push(
              diag(
                'E_BIPARTITE_COLORING',
                ir.span,
                `hypergraph is not 2-colorable (odd cycle involving '${u}' and '${v}')`,
              ),
            );
            break;
          }
        }
        if (conflict) break;
      }
    }
  }
}

function validatePetriNet(ir: PetriNetIR, out: Diagnostic[]): void {
  const placeSet = new Set(ir.places.map((p) => p.id));
  const transSet = new Set(ir.transitions.map((t) => t.id));

  for (const place of ir.places) {
    if (
      place.tokens !== undefined &&
      (typeof place.tokens !== 'number' || Number.isNaN(place.tokens) || place.tokens < 0)
    ) {
      out.push(
        diag(
          'E_PETRI_NEGATIVE_TOKENS',
          place.span ?? ir.span,
          `petriNet place '${place.id}' has negative tokens (${String(place.tokens)})`,
        ),
      );
    }
  }

  for (const arc of ir.arcs) {
    const fp = placeSet.has(arc.from);
    const ft = transSet.has(arc.from);
    const tp = placeSet.has(arc.to);
    const tt = transSet.has(arc.to);
    if ((fp && tp) || (ft && tt) || (fp && ft) || (tp && tt)) {
      out.push(
        diag(
          'E_PETRI_NOT_BIPARTITE',
          arc.span ?? ir.span,
          `petriNet arc ${arc.from} -> ${arc.to} violates place/transition bipartiteness`,
        ),
      );
    }
  }
}

function validateWiringDiagram(ir: WiringDiagramIR, out: Diagnostic[]): void {
  const boxMap = new Map(ir.boxes.map((b) => [b.id, b]));

  for (const wire of ir.wires) {
    const fDot = wire.from.indexOf('.');
    const tDot = wire.to.indexOf('.');
    if (fDot <= 0 || tDot <= 0) {
      out.push(
        diag(
          'E_PORT_UNKNOWN',
          wire.span ?? ir.span,
          `wire endpoint '${wire.from}' -> '${wire.to}' is malformed`,
        ),
      );
      continue;
    }

    const fBoxId = wire.from.slice(0, fDot);
    const fPortName = wire.from.slice(fDot + 1);
    const tBoxId = wire.to.slice(0, tDot);
    const tPortName = wire.to.slice(tDot + 1);

    const fBox = boxMap.get(fBoxId);
    const tBox = boxMap.get(tBoxId);
    const fPort = fBox
      ? (fBox.outputs.find((p) => p.name === fPortName) ??
        fBox.inputs.find((p) => p.name === fPortName))
      : undefined;
    const tPort = tBox
      ? (tBox.inputs.find((p) => p.name === tPortName) ??
        tBox.outputs.find((p) => p.name === tPortName))
      : undefined;

    if (!fPort || !tPort) {
      out.push(
        diag(
          'E_PORT_UNKNOWN',
          wire.span ?? ir.span,
          `wire ${wire.from} -> ${wire.to} references an undeclared port`,
        ),
      );
      continue;
    }

    if (fPort.type !== tPort.type) {
      out.push(
        diag(
          'E_PORT_TYPE_MISMATCH',
          wire.span ?? ir.span,
          `wire ${wire.from} (${fPort.type}) -> ${wire.to} (${tPort.type}) port type mismatch`,
        ),
      );
    }
  }
}

/**
 * Validate static topology invariants for any MallardDocumentIR.
 * Diagnostics use 1-based source spans when attached, or `0:0` for builder IRs.
 */
export function validate(ir: MallardDocumentIR): Diagnostic[] {
  if (!ir || typeof ir !== 'object') return [];
  const out: Diagnostic[] = [];

  if (isMathKind(ir.type)) return validateMath(ir);
  switch (ir.type) {
    case 'tree':
      validateTree(ir as TreeIR, out);
      break;
    case 'behaviorTree':
      validateBehaviorTree(ir as BehaviorTreeIR, out);
      break;
    case 'searchTree':
      validateSearchTree(ir as SearchTreeIR, out);
      break;
    case 'matrix':
      validateMatrix(ir as MatrixIR, out);
      break;
    case 'dag':
      validateDag(ir as DagIR, out);
      break;
    case 'hypergraph':
      validateHypergraph(ir as HypergraphIR, out);
      break;
    case 'petriNet':
      validatePetriNet(ir as PetriNetIR, out);
      break;
    case 'wiringDiagram':
      validateWiringDiagram(ir as WiringDiagramIR, out);
      break;
    default:
      break;
  }

  return out;
}
