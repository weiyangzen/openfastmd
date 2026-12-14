import { isMathKind, assertMathIR, type MallardDocumentIR, type MathIR } from '@mallard/core';
import { compileCommutativeScene, compileHasseScene } from '../math/orders.ts';
import { compileMathPlotScene, compilePhasePortraitScene } from '../math/continuous.ts';
import { compileVennScene } from '../math/venn.ts';
import { compileProofTreeScene } from '../math/proof.ts';
import { compileMarkovScene, type MarkovOptions } from '../math/markov.ts';
import { compileTopologyScene } from './topology.ts';
export { compileTopologyScene };
export function compileMathScene(ir: MathIR, options: MarkovOptions = {}) {
  switch (ir.type) {
    case 'commutativeDiagram':
      return compileCommutativeScene(ir);
    case 'hasseDiagram':
      return compileHasseScene(ir);
    case 'mathPlot':
      return compileMathPlotScene(ir);
    case 'vennDiagram':
      return compileVennScene(ir);
    case 'proofTree':
      return compileProofTreeScene(ir);
    case 'phasePortrait':
      return compilePhasePortraitScene(ir);
    case 'markovChain':
      return compileMarkovScene(ir, options);
  }
}
export function compileDiagramScene(ir: MallardDocumentIR, options: MarkovOptions = {}) {
  if (!isMathKind(ir.type)) return compileTopologyScene(ir);
  assertMathIR(ir);
  return compileMathScene(ir, options);
}
