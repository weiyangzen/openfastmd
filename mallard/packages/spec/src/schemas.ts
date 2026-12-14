import ir from '../schemas/mallard-ir.v1.schema.json' with { type: 'json' };
import envelope from '../schemas/mallard-envelope.v1.schema.json' with { type: 'json' };
import canvas from '../schemas/mallard-canvas-contract.v1.schema.json' with { type: 'json' };
import slots from '../schemas/mallard-style-slots.v1.schema.json' with { type: 'json' };

const schemas = { ir, envelope, 'canvas-contract': canvas, 'style-slots': slots };
export const SCHEMA_NAMES = ['ir', 'envelope', 'canvas-contract', 'style-slots'] as const;
export type SchemaName = (typeof SCHEMA_NAMES)[number];

export const SCHEMA_IDS: Readonly<Record<SchemaName, string>> = Object.freeze({
  ir: 'https://weiyangzen.github.io/mallard/schemas/mallard-ir.v1.schema.json',
  envelope: 'https://weiyangzen.github.io/mallard/schemas/mallard-envelope.v1.schema.json',
  'canvas-contract': 'https://weiyangzen.github.io/mallard/schemas/mallard-canvas-contract.v1.schema.json',
  'style-slots': 'https://weiyangzen.github.io/mallard/schemas/mallard-style-slots.v1.schema.json',
});

/** Return the filesystem path to the versioned v1 JSON Schema file. */
export function schemaPath(name: SchemaName): string {
  return decodeURIComponent(
    new URL(`../schemas/mallard-${name}.v1.schema.json`, import.meta.url).pathname,
  ).replace(/^\/([a-z]:)/i, '$1');
}

/** Parse and return the JSON Schema document for `name`. */
export function loadSchema(name: SchemaName): Record<string, unknown> {
  return structuredClone(schemas[name]) as Record<string, unknown>;
}

import { conforms } from './check.ts';
export function matchesMathSchema(type: string, value: unknown): boolean {
  const defs = ir.$defs;
  return Object.hasOwn(defs, type) && conforms(value, defs[type as keyof typeof defs], defs);
}
