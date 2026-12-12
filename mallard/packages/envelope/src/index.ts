export type {
  DecodedFence,
  FrontmatterConfig,
  FrontmatterData,
  ParsedYamlDocument,
  SidecarInfo,
  YamlDiagnostic,
  YamlTopLevelSpan,
} from './types.ts';

export { decodeFence, encodeFence, stripMallardFrontmatter } from './codec.ts';
export { extractAccessibilityMetadata, extractInitDirectives } from './directives.ts';
export {
  formatYamlScalar,
  parseJson5Value,
  parseYaml,
  parseYamlDocument,
  serializeYamlEntry,
  stringifyYaml,
} from './yaml.ts';
