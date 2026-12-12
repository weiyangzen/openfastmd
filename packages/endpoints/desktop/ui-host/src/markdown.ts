import MarkdownIt from 'markdown-it';
import markdownItFootnote from 'markdown-it-footnote';
import markdownItTaskLists from 'markdown-it-task-lists';
import type { DiagramFenceLang } from '@fastmd/diagram-port';
import { hljs } from './highlight.ts';
import { katexMathPlugin } from './math.ts';

export interface DiagramSlot {
  index: number;
  lang: DiagramFenceLang;
  source: string;
  startLine: number;
  endLine: number;
}

export interface RenderMarkdownOptions {
  baseHref?: string | null;
}

export interface RenderMarkdownResult {
  html: string;
  diagramSlots: DiagramSlot[];
}

interface BlockMeta {
  blockId: number;
  startLine: number;
  endLine: number;
}

interface RenderEnv {
  baseHref?: string | null;
  diagramSlots: DiagramSlot[];
}

const URI_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

const TOP_LEVEL_OPEN_TYPES = new Set([
  'heading_open',
  'paragraph_open',
  'blockquote_open',
  'bullet_list_open',
  'ordered_list_open',
  'table_open',
]);

export function escapeHtml(value: string): string {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function sourceLines(markdown: string): string[] {
  return String(markdown).replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n');
}

export function blockSource(markdown: string, startLine: number, endLine: number): string {
  return sourceLines(markdown).slice(startLine, endLine).join('\n');
}

export function resolveLocalHref(rawUrl: string, baseHref?: string | null): string {
  if (!baseHref || !rawUrl || rawUrl.startsWith('#')) {
    return rawUrl;
  }
  if (URI_SCHEME_RE.test(rawUrl) || rawUrl.startsWith('//')) {
    return rawUrl;
  }
  try {
    return new URL(rawUrl, baseHref).href;
  } catch {
    const cleanBase = baseHref.replace(/\/+$/, '');
    const cleanRel = rawUrl.replace(/^\.\//, '');
    return `${cleanBase}/${cleanRel}`;
  }
}

function assignBlockMetadata(tokens: any[]): void {
  const stack: BlockMeta[] = [];
  let nextBlockId = 0;

  for (const token of tokens) {
    token.meta = token.meta || {};

    if (token.level === 0 && token.block && token.nesting === 1 && Array.isArray(token.map)) {
      const blockMeta: BlockMeta = {
        blockId: nextBlockId++,
        startLine: token.map[0],
        endLine: token.map[1],
      };
      token.meta.fastmdBlock = blockMeta;
      stack.push(blockMeta);
      continue;
    }

    if (token.level === 0 && token.block && token.nesting === -1 && stack.length > 0) {
      token.meta.fastmdBlock = stack.pop();
      continue;
    }

    if (token.level === 0 && token.block && token.nesting === 0 && Array.isArray(token.map)) {
      token.meta.fastmdBlock = {
        blockId: nextBlockId++,
        startLine: token.map[0],
        endLine: token.map[1],
      };
    }
  }
}

function wrapBlockSection(blockMeta: BlockMeta | undefined, innerHtml: string): string {
  if (!blockMeta) {
    return innerHtml;
  }
  return `<section class="md-block" data-block-id="${blockMeta.blockId}" data-start-line="${blockMeta.startLine}" data-end-line="${blockMeta.endLine}">${innerHtml}</section>`;
}

function createSharedMarkdownIt(): MarkdownIt {
  const instance = new MarkdownIt({
    html: false,
    linkify: true,
    typographer: true,
    highlight(source: string, language: string) {
      if (language && hljs.getLanguage(language)) {
        try {
          return hljs.highlight(source, { language }).value;
        } catch {
          // Fall through to auto detection.
        }
      }

      try {
        return hljs.highlightAuto(source).value;
      } catch {
        return instance.utils.escapeHtml(source);
      }
    },
  });

  instance.use(markdownItFootnote);
  instance.use(markdownItTaskLists, {
    enabled: true,
    label: true,
    labelAfter: true,
  });
  instance.use(katexMathPlugin);

  const defaultRenderToken = instance.renderer.renderToken.bind(instance.renderer);
  instance.renderer.renderToken = function renderToken(tokens, index, options) {
    const token = tokens[index] as any;
    const blockMeta = token.meta?.fastmdBlock as BlockMeta | undefined;
    const html = defaultRenderToken(tokens, index, options);

    if (token.level === 0 && token.nesting === 1 && blockMeta && TOP_LEVEL_OPEN_TYPES.has(token.type)) {
      const attrs = [
        'class="md-block"',
        `data-block-id="${blockMeta.blockId}"`,
        `data-start-line="${blockMeta.startLine}"`,
        `data-end-line="${blockMeta.endLine}"`,
      ].join(' ');
      return `<section ${attrs}>${html}`;
    }

    if (
      token.level === 0 &&
      token.nesting === -1 &&
      blockMeta &&
      TOP_LEVEL_OPEN_TYPES.has(token.type.replace('_close', '_open'))
    ) {
      return `${html}</section>`;
    }

    return html;
  };

  const defaultFence = instance.renderer.rules.fence?.bind(instance.renderer);
  instance.renderer.rules.fence = (tokens, index, options, env: RenderEnv, self) => {
    const token = tokens[index] as any;
    const info = String(token.info || '').trim();
    const blockMeta = token.meta?.fastmdBlock as BlockMeta | undefined;

    if (info === 'mermaid' || info === 'mallard') {
      const slots = env?.diagramSlots ?? [];
      const slotIndex = slots.length;
      const startLine = Array.isArray(token.map) ? token.map[0] + 1 : 1;
      const endLine = Array.isArray(token.map) ? token.map[1] : startLine + 1;
      const content = String(token.content || '');
      const source = content.endsWith('\n') ? content.slice(0, -1) : content;

      slots.push({
        index: slotIndex,
        lang: info,
        source,
        startLine,
        endLine,
      });

      return wrapBlockSection(
        blockMeta,
        `<div class="diagram-slot" data-diagram-index="${slotIndex}" data-diagram-lang="${info}"></div>`,
      );
    }

    const inner = defaultFence
      ? defaultFence(tokens, index, options, env, self)
      : `<pre><code>${instance.utils.escapeHtml(token.content)}</code></pre>`;
    return wrapBlockSection(blockMeta, inner);
  };

  for (const ruleName of ['code_block', 'html_block', 'hr'] as const) {
    const fallbackRule = instance.renderer.rules[ruleName]?.bind(instance.renderer);
    instance.renderer.rules[ruleName] = (tokens, index, options, env, self) => {
      const token = tokens[index] as any;
      const blockMeta = token.meta?.fastmdBlock as BlockMeta | undefined;
      const inner = fallbackRule
        ? fallbackRule(tokens, index, options, env, self)
        : ruleName === 'hr'
          ? '<hr>'
          : `<pre><code>${instance.utils.escapeHtml(token.content)}</code></pre>`;
      return wrapBlockSection(blockMeta, inner);
    };
  }

  const defaultImage = instance.renderer.rules.image?.bind(instance.renderer);
  instance.renderer.rules.image = (tokens, index, options, env: RenderEnv, self) => {
    const token = tokens[index];
    const src = token.attrGet('src');
    if (src !== null && env?.baseHref) {
      token.attrSet('src', resolveLocalHref(src, env.baseHref));
    }
    return defaultImage ? defaultImage(tokens, index, options, env, self) : self.renderToken(tokens, index, options);
  };

  const defaultLinkOpen = instance.renderer.rules.link_open?.bind(instance.renderer);
  instance.renderer.rules.link_open = (tokens, index, options, env: RenderEnv, self) => {
    const token = tokens[index];
    const href = token.attrGet('href');
    if (href !== null && env?.baseHref) {
      token.attrSet('href', resolveLocalHref(href, env.baseHref));
    }
    return defaultLinkOpen ? defaultLinkOpen(tokens, index, options, env, self) : self.renderToken(tokens, index, options);
  };

  return instance;
}

const sharedMarkdownIt = createSharedMarkdownIt();

/**
 * Single shared Markdown rendering pipeline (`html: false`, KaTeX, highlight.js, footnotes,
 * task lists, local media under `baseHref`, and empty `mermaid`/`mallard` diagram slots).
 */
export function renderMarkdown(
  md: string,
  options: RenderMarkdownOptions = {},
): RenderMarkdownResult {
  const normalized = String(md ?? '').replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  const env: RenderEnv = {
    baseHref: options.baseHref ?? null,
    diagramSlots: [],
  };

  const tokens = sharedMarkdownIt.parse(normalized, env);
  assignBlockMetadata(tokens as any[]);
  const html = sharedMarkdownIt.renderer.render(tokens, sharedMarkdownIt.options, env);

  return {
    html,
    diagramSlots: env.diagramSlots,
  };
}
