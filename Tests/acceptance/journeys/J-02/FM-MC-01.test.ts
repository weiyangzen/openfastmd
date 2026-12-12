// J-02 slice of FM-MC-01: graph family against the pinned upstream (golden fences + upstream reject samples).
import { familyTests } from '../../lib/family.ts';

familyTests('mallard/dialects/mermaid-compat/src/graph-family', 'FM-MC-01', ['flowchart', 'flowchart-v2', 'state', 'stateDiagram', 'class', 'classDiagram', 'er']);
