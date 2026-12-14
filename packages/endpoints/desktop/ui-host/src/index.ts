// The synchronous library entry keeps full fidelity for callers without a DOM.
import katex from 'katex';
import { hljs } from './highlight.ts';
import { installMath } from './math.ts';
import { installHighlight } from './markdown.ts';
installMath(katex);
installHighlight(hljs);
export * from './reader.ts';
