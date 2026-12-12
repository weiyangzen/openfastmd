import { extractDiagramKeyword } from './keywords.ts';
import { parseOpaque, serializeOpaque } from './opaque.ts';
import type { DialectRegistry, MallardDialectCodec, ParseResult } from './types.ts';

/**
 * Create a dialect codec registry that dispatches known keywords to registered
 * codecs, falls back to lossless opaque passthrough for unknown keywords, and
 * rejects duplicate keyword registrations.
 */
export function createDialectRegistry(): DialectRegistry {
  const byKeyword = new Map<string, MallardDialectCodec>();
  const byId = new Map<string, MallardDialectCodec>();
  const registeredOrder: MallardDialectCodec[] = [];

  return {
    register(codec: MallardDialectCodec): void {
      if (!codec || typeof codec.id !== 'string' || !codec.id) {
        throw new Error('Dialect codec must declare a non-empty string id');
      }
      if (!Array.isArray(codec.keywords) || codec.keywords.length === 0) {
        throw new Error(`Dialect codec "${codec.id}" must declare at least one keyword`);
      }
      if (typeof codec.parse !== 'function' || typeof codec.serialize !== 'function') {
        throw new Error(`Dialect codec "${codec.id}" must implement parse() and serialize()`);
      }
      for (const kw of codec.keywords) {
        if (byKeyword.has(kw)) {
          throw new Error(`Duplicate dialect keyword "${kw}" (already registered by "${byKeyword.get(kw)!.id}")`);
        }
      }
      for (const kw of codec.keywords) {
        byKeyword.set(kw, codec);
      }
      byId.set(codec.id, codec);
      registeredOrder.push(codec);
    },

    parse(source: string): ParseResult<any> {
      const kw = extractDiagramKeyword(source);
      const codec = byKeyword.get(kw);
      return codec ? codec.parse(source) : parseOpaque(source);
    },

    serialize(ir: any): string {
      if (!ir || typeof ir !== 'object') {
        throw new Error('Cannot serialize null or non-object IR');
      }
      if (ir.type === 'opaque') {
        return serializeOpaque(ir);
      }
      const byExplicitId = typeof ir.dialectId === 'string' ? byId.get(ir.dialectId) : undefined;
      if (byExplicitId) return byExplicitId.serialize(ir);
      const byKw = typeof ir.keyword === 'string' ? byKeyword.get(ir.keyword) : undefined;
      if (byKw) return byKw.serialize(ir);
      const byTypeId = typeof ir.type === 'string' ? (byId.get(ir.type) ?? byKeyword.get(ir.type)) : undefined;
      if (byTypeId) return byTypeId.serialize(ir);
      for (const codec of registeredOrder) {
        if (codec.diagramIds?.includes(ir.type)) {
          return codec.serialize(ir);
        }
      }
      throw new Error(`No registered dialect codec can serialize IR of type "${String(ir.type)}"`);
    },

    keywords(): string[] {
      return Array.from(byKeyword.keys());
    },
  };
}
