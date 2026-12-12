import { WIDTH_TIERS } from "./constants";
import type { BootstrapPayload } from "./types";

export const DEMO_MARKDOWN = `# FastMD Preview Shell

Shared single shell for desktop and web hosts.

## Core capabilities

- Width tiers step across \`[560, 960, 1440, 1920]\` via \`←\` and \`→\`
- \`Tab\` flips between pure white and pure black reading modes
- \`Space\`, \`PageUp\`, and \`PageDown\` are never captured as reading pagers
- Double-clicking a rendered block returns that block to raw Markdown for inline editing

> This standalone preview runs in memory until connected to a host document.

\`\`\`ts
export const widthTiers = [560, 960, 1440, 1920];
\`\`\`

## Inline math and task lists

- [x] Neutral monochrome reading shell
- [ ] Connected host persistence

Inline math $E = mc^2$ and footnotes.[^1]

[^1]: Rendered offline with KaTeX and markdown-it.
`;

export const demoBootstrapPayload: BootstrapPayload = {
  shellState: {
    documentTitle: "FastMD_Shell_Demo.md",
    markdown: DEMO_MARKDOWN,
    contentBaseUrl: null,
    sourceDocumentPath: null,
    widthTiers: WIDTH_TIERS,
    selectedWidthTierIndex: 0,
    backgroundMode: "white",
    pinned: false,
  },
  hostCapabilities: {
    platformId: "shell",
    runtimeMode: "fallback",
    previewWindowPositioning: false,
    globalShortcutRegistered: false,
    closeOnBlurEnabled: false,
    canPersistPreviewEdits: false,
    windowDragSupported: false,
  },
};
