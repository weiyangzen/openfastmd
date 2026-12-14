import type { DiagramSurfacePort } from '@fastmd/diagram-port';
import { createOpenBWDiagramSurface } from '@fastmd/open-bw';
import { createMallardDialectTable } from '@mallard/meta';
import type { MermaidLike, Polarity } from '@mallard/render-bw';
import type { DialectTable } from '@mallard/spec';

export interface OpenEditionOptions {
  mermaid?: MermaidLike;
  document?: unknown;
  taskLane?: import('@fastmd/open-bw').OpenBWDiagramSurfaceOptions['taskLane'];
  polarity?: Polarity;
  readOnly?: boolean;
}

export interface OpenEditionRuntime {
  readonly edition: 'open';
  readonly surface: DiagramSurfacePort;
  readonly dialects: DialectTable;
}

/**
 * Assemble the open-edition diagram runtime: `@mallard/meta` unified dialects injected into
 * `@fastmd/open-bw` (strictly monochrome `chroma = 0`, read-only, zero closed dependencies).
 */
export function createOpenEdition(options: OpenEditionOptions = {}): OpenEditionRuntime {
  const dialects = createMallardDialectTable();
  const surface = createOpenBWDiagramSurface({
    dialects,
    taskLane: options.taskLane,
    mermaid: options.mermaid,
    document: options.document,
    polarity: options.polarity,
    readOnly: options.readOnly ?? true,
  });
  return {
    edition: 'open',
    surface,
    dialects,
  };
}

export function bindReader(_surface: DiagramSurfacePort, _host: import('@fastmd/diagram-port').ReaderHost) {
  return () => {};
}
