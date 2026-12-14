import MarkdownIt from 'markdown-it';
import markdownItFootnote from 'markdown-it-footnote';
import markdownItTaskLists from 'markdown-it-task-lists';
import type { DiagramFenceLang } from '@fastmd/diagram-port';
import type { hljs as Engine } from './highlight.ts';
let hljs: typeof Engine;
export function installHighlight(runtime: typeof Engine) {
  hljs = runtime;
}
export async function prepareReader(source: string) {
  if (/[$]|\\[[(]/.test(source)) await prepareMath();
}
export async function highlightCode(root: HTMLElement, valid: () => boolean) {
  const nodes = root.querySelectorAll<HTMLElement>('pre > code[class*="language-"]');
  if (!nodes.length) return;
  const { hljs: runtime } = await import('./highlight.ts');
  for (const el of nodes) {
    if (!valid() || !root.contains(el)) return;
    const lang = Array.from(el.classList)
      .find((n) => n.startsWith('language-'))
      ?.slice(9);
    if (!lang || !runtime.getLanguage(lang) || el.children.length) continue;
    const source = el.textContent ?? '';
    if (source.length <= 32768) el.innerHTML = runtime.highlight(source, { language: lang }).value;
  }
}
import { katexMathPlugin, prepareMath } from './math.ts';

export interface DiagramSlot {
  index: number;
  lang: DiagramFenceLang;
  source: string;
  startLine: number;
  endLine: number;
}

export interface RenderMarkdownOptions {
  interactive?: boolean;
  baseHref?: string | null;
}

export interface RenderMarkdownResult {
  html: string;
  links: string[];
  diagramSlots: DiagramSlot[];
}

interface BlockMeta {
  blockId: number;
  startLine: number;
  endLine: number;
}

interface RenderEnv extends RenderMarkdownOptions {
  baseHref?: string | null;
  links: string[];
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
      if (!hljs) return instance.utils.escapeHtml(source);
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

  // Preserve percent escapes until the host has validated the original relative path.
  instance.normalizeLink = (url) => url;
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
      const slotIndex = token.meta.fenceIndex;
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
    return defaultImage
      ? defaultImage(tokens, index, options, env, self)
      : self.renderToken(tokens, index, options);
  };

  const defaultLinkOpen = instance.renderer.rules.link_open?.bind(instance.renderer);
  instance.renderer.rules.link_open = (tokens, index, options, env: RenderEnv, self) => {
    const token = tokens[index];
    const href = token.attrGet('href');
    if (href !== null && env?.interactive) {
      token.attrSet('data-link-id', String(env.links.push(href) - 1));
      token.attrSet('role', 'link');
      token.attrSet('tabindex', '0');
      token.attrs = token.attrs?.filter(([name]) => name !== 'href') ?? null;
    } else if (href !== null && env?.baseHref) {
      token.attrSet('href', resolveLocalHref(href, env.baseHref));
    }
    return defaultLinkOpen
      ? defaultLinkOpen(tokens, index, options, env, self)
      : self.renderToken(tokens, index, options);
  };

  return instance;
}

const sharedMarkdownIt = createSharedMarkdownIt();

export function tokenizeMarkdown(md: string, options: RenderMarkdownOptions = {}) {
  const env: RenderEnv = { ...options, links: [], diagramSlots: [] };
  const tokens = sharedMarkdownIt.parse(String(md ?? '').replace(/\r\n?/g, '\n'), env);
  assignBlockMetadata(tokens);
  const ids = new Set<string>();
  const counts = new Map<string, number>();
  for (const [i, token] of tokens.entries()) {
    if (token.type === 'heading_open') {
      const inline = tokens[i + 1];
      const plain =
        inline?.children?.map((child) => (child.type === 'softbreak' ? ' ' : child.content)).join('') ??
        inline?.content ??
        '';
      const base =
        plain
          .normalize()
          .toLowerCase()
          .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
          .trim()
          .replace(/\s+/g, '-') || 'section';
      let serial = counts.get(base) ?? 1;
      let slug = base;
      while (ids.has(slug)) slug = base + '-' + ++serial;
      counts.set(base, serial);
      ids.add(slug);
      token.attrSet('id', 'fm-heading-' + slug);
    }
    if (token.type !== 'fence') continue;
    const lang = token.info.trim();
    if (lang !== 'mermaid' && lang !== 'mallard') continue;
    const index = env.diagramSlots.length;
    token.meta.fenceIndex = index;
    env.diagramSlots.push(
      Object.freeze({
        index,
        lang,
        source: token.content.replace(/\n$/, ''),
        startLine: (token.map?.[0] ?? 0) + 1,
        endLine: token.map?.[1] ?? 1,
      }),
    );
  }
  return { tokens, env, diagramSlots: env.diagramSlots };
}

export function extractDiagramFenceInventory(md: string): readonly DiagramSlot[] {
  return Object.freeze(tokenizeMarkdown(md).diagramSlots);
}

export function renderMarkdown(md: string, options: RenderMarkdownOptions = {}): RenderMarkdownResult {
  const { tokens, env, diagramSlots } = tokenizeMarkdown(md, options);
  const html = sharedMarkdownIt.renderer.render(tokens, sharedMarkdownIt.options, env);
  return { html, diagramSlots, links: env.links };
}
