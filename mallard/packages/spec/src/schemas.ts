import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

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
  return fileURLToPath(new URL(`../schemas/mallard-${name}.v1.schema.json`, import.meta.url));
}

/** Parse and return the JSON Schema document for `name`. */
export function loadSchema(name: SchemaName): Record<string, unknown> {
  return JSON.parse(readFileSync(schemaPath(name), 'utf8')) as Record<string, unknown>;
}
