import type { DiagramSurfacePort } from './types.ts';

export const PORT_MEMBERS = Object.freeze([
  'edition',
  'colorMode',
  'supportsInteractiveCanvas',
  'supportsStylePresets',
  'mountInline',
  'mountExpandedCanvas',
  'setPolarity',
  'setDualViewMode',
  'applyExternalSourceUpdate',
  'setReadOnly',
  'dispose',
] as const satisfies readonly (keyof DiagramSurfacePort)[]);

const METHOD_MEMBERS = new Set<string>([
  'mountInline',
  'mountExpandedCanvas',
  'setPolarity',
  'setDualViewMode',
  'applyExternalSourceUpdate',
  'setReadOnly',
  'dispose',
]);

/** Assert that `candidate` implements every member of `DiagramSurfacePort` with expected member kinds. */
export function assertDiagramSurfacePort(candidate: unknown): asserts candidate is DiagramSurfacePort {
  if (candidate === null || typeof candidate !== 'object' || Array.isArray(candidate)) {
    throw new Error(`Invalid DiagramSurfacePort: missing ${PORT_MEMBERS.join(', ')}`);
  }

  const record = candidate as Record<string, unknown>;
  const missing: string[] = [];
  const invalid: string[] = [];

  for (const member of PORT_MEMBERS) {
    if (!(member in record) || record[member] === undefined) {
      missing.push(member);
      continue;
    }
    const val = record[member];
    if (member === 'edition' && val !== 'open' && val !== 'closed') {
      invalid.push('edition (expected "open" | "closed")');
    } else if (member === 'colorMode' && val !== 'monochrome-bw' && val !== 'polychrome') {
      invalid.push('colorMode (expected "monochrome-bw" | "polychrome")');
    } else if ((member === 'supportsInteractiveCanvas' || member === 'supportsStylePresets') && typeof val !== 'boolean') {
      invalid.push(`${member} (expected boolean)`);
    } else if (METHOD_MEMBERS.has(member) && typeof val !== 'function') {
      invalid.push(`${member} (expected function)`);
    }
  }

  if (missing.length > 0 || invalid.length > 0) {
    const parts: string[] = [];
    if (missing.length > 0) parts.push(`missing [${missing.join(', ')}]`);
    if (invalid.length > 0) parts.push(`invalid [${invalid.join(', ')}]`);
    throw new Error(`Invalid DiagramSurfacePort: ${parts.join('; ')}`);
  }
}

/** Return true when `candidate` satisfies `assertDiagramSurfacePort`. */
export function isDiagramSurfacePort(candidate: unknown): candidate is DiagramSurfacePort {
  try {
    assertDiagramSurfacePort(candidate);
    return true;
  } catch {
    return false;
  }
}
