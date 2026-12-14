import { isMathIR, isMathKind, type MallardDocumentIR, type MathIR } from '@mallard/core';
import {
  compileDiagramScene,
  compileMathScene,
  SceneInterpreter,
  VectorWriter,
  sceneDigest,
  SceneFault,
  type MarkovOptions,
  type SceneScope,
  type SceneIR,
  type RenderTarget,
  run,
  runBox,
} from '@mallard/scene';
import { getPalette, type Polarity } from './svg_primitives.ts';
import { bwRegistry, type BWContext } from './bw_registry.ts';

export type RenderSvgOptions = MarkovOptions & {
  polarity?: Polarity;
  scope?: SceneScope;
  target?: RenderTarget;
  sink?: Set<string>;
};
const interpreter = new SceneInterpreter<BWContext>(bwRegistry);
export function renderSceneToSvg(scene: SceneIR, opts: RenderSvgOptions = {}) {
  const scope = opts.scope ?? {
    documentDigest: sceneDigest(scene),
    fence: 0,
    occurrence: 0,
    view: opts.view ?? 'single',
  };
  const palette = getPalette(opts.polarity);
  const result = interpreter.interpret(scene, scope, opts.target ?? { mode: 'static' }, bwRegistry, {
    writer: new VectorWriter({ sink: opts.sink, polarity: palette.polarity }),
    palette,
    focus: [palette.background, palette.text],
  });
  if (!result.ok) throw new SceneFault(result.error.code, result.error.message, result.error.itemId);
  return result.value;
}
export function renderDiagramToSvg(ir: MallardDocumentIR, opts: RenderSvgOptions = {}) {
  return renderSceneToSvg(compileDiagramScene(ir, opts), opts);
}
export function renderMathToSvg(ir: MathIR, opts: RenderSvgOptions = {}) {
  return renderSceneToSvg(compileMathScene(ir, opts), opts);
}
export function isSupportedSvgIr(ir: MallardDocumentIR | null | undefined): boolean {
  if (!ir) return false;
  if (isMathKind(ir.type)) return isMathIR(ir);
  return (
    [
      'tree',
      'behaviorTree',
      'searchTree',
      'matrix',
      'dag',
      'hypergraph',
      'petriNet',
      'wiringDiagram',
      'graph',
    ].includes(ir.type) ||
    ('nodes' in ir && 'edges' in ir && Array.isArray(ir.nodes) && Array.isArray(ir.edges))
  );
}
/** Compatibility API presents an explicit diagnostic for opaque input. */
export function renderSvg(ir: MallardDocumentIR, opts: RenderSvgOptions = {}) {
  if (ir.type === 'opaque') {
    const label = run('E_SVG_UNSUPPORTED · Layout unavailable', 16, 34, 'body', 'start');
    const viewBox = [0, 0, label.width + 40, 60] as const;
    return renderSceneToSvg(
      {
        version: 1,
        metrics: 1,
        viewBox,
        title: 'Unsupported diagram',
        description: 'E_SVG_UNSUPPORTED',
        items: [
          {
            id: 'field',
            kind: 'canvasField',
            bounds: viewBox,
            role: 'muted',
            layer: 'background',
            data: { guide: 'none', guides: [] },
          },
          {
            id: 'warning',
            kind: 'annotationPill',
            bounds: runBox(label, 5),
            role: 'warning',
            layer: 'annotations',
            data: { label, frame: 'box' },
          },
        ],
      },
      opts,
    );
  }
  return renderDiagramToSvg(ir, opts);
}
