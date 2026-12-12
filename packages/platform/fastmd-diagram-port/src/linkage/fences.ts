import type { DiagramFenceLang } from '../port/types.ts';

export interface ExtractedDiagramFence {
  index: number;
  lang: DiagramFenceLang;
  startLine: number;
  endLine: number;
  source: string;
}

const OPEN_FENCE_RE = /^(`{3,}|~{3,})(.*)$/;
const CLOSE_FENCE_RE = /^(`+|~+)$/;

/**
 * Extract Markdown fenced code blocks whose info string is exactly `mermaid` or `mallard`.
 * Uses 1-based inclusive `startLine`/`endLine` for the fence delimiter lines and LF-joined
 * `source` for the lines strictly between them, matching the acceptance oracle.
 */
export function extractDiagramFences(md: string): ExtractedDiagramFence[] {
  if (typeof md !== 'string') {
    throw new TypeError('extractDiagramFences expects a string Markdown document.');
  }
  const lines = md.split('\n');
  const out: ExtractedDiagramFence[] = [];

  for (let i = 0; i < lines.length; i++) {
    const open = OPEN_FENCE_RE.exec(lines[i]);
    if (!open) continue;

    const marker = open[1];
    const rawInfo = open[2];
    if (marker[0] === '`' && rawInfo.includes('`')) continue;

    const info = rawInfo.trim();
    let j = i + 1;
    while (j < lines.length) {
      const trimmed = lines[j].trim();
      if (trimmed.startsWith(marker) && CLOSE_FENCE_RE.test(trimmed)) break;
      j++;
    }

    if (info === 'mermaid' || info === 'mallard') {
      out.push({
        index: out.length,
        lang: info,
        startLine: i + 1,
        endLine: j + 1,
        source: lines.slice(i + 1, j).join('\n'),
      });
    }
    i = j;
  }

  return out;
}
