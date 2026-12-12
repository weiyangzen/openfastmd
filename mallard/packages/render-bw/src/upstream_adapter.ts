import { normalizeAlias } from '@mallard/spec';
import type { Diagnostic } from '@mallard/spec';
import { stripMallardFrontmatter } from '@mallard/envelope';
import { chromaPostPass } from './chroma.ts';

export interface MermaidLike {
  initialize(config: Record<string, unknown>): void;
  render(id: string, text: string): Promise<{ svg: string }>;
}

export interface RenderMermaidOptions {
  mermaid?: MermaidLike;
  themeVariables?: Record<string, string>;
  id?: string;
  monochrome?: boolean;
}

export interface PreparedMermaidSource {
  source: string;
  alias: string | null;
  diagnostics: Diagnostic[];
}

/**
 * Strip only the `mallard:` block from frontmatter (preserving `title:`, `config:`, etc.)
 * and normalize forward aliases to their upstream `mermaid@11.14.0` spellings.
 */
export function prepareUpstreamMermaid(source: string): PreparedMermaidSource {
  const stripped = stripMallardFrontmatter(source);
  return normalizeAlias(stripped);
}

/**
 * Render a Mermaid diagram through the injected `mermaid@11.14.0`-compatible runtime
 * after stripping `mallard:` frontmatter and normalizing forward aliases, initializing with
 * `startOnLoad: false`, `securityLevel: 'strict'`, `theme: 'base'`, and caller-supplied
 * `themeVariables`. Post-processes the resulting SVG through `chromaPostPass` by default.
 */
export async function renderMermaid(
  source: string,
  options: RenderMermaidOptions = {},
): Promise<string> {
  const mermaid = options.mermaid;
  if (!mermaid) {
    throw new Error(
      'renderMermaid requires a browser-backed `mermaid` instance (optional peer dependency mermaid@11.14.0).',
    );
  }
  const prepared = prepareUpstreamMermaid(source);
  const initConfig: Record<string, unknown> = {
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
  };
  if (options.themeVariables !== undefined) {
    initConfig.themeVariables = options.themeVariables;
  }
  mermaid.initialize(initConfig);
  const { svg } = await mermaid.render(options.id ?? 'mallard-mermaid', prepared.source);
  return options.monochrome === false ? svg : chromaPostPass(svg);
}
