// Loading of the packages/modules under test. Every failure names the missing package or module and its owner
// item, so a red slice reads "missing package @mallard/core (owner FM-P-02)" instead of crashing the runner.
// (No file reads in this module: it only resolves and imports.)
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const cache = new Map<string, Promise<any>>();

function missing(what: string, owner: string, e: any, hint = ''): never {
  const msg = String(e?.message ?? e).split('\n')[0];
  const notFound = e?.code === 'ERR_MODULE_NOT_FOUND' && msg.includes(what.split(' ').pop() as string);
  throw new Error(`${notFound ? 'missing' : 'failed to load'} ${what} (owner ${owner})${hint}: ${msg}`);
}

/** Import a workspace package by name (resolved from the repo root node_modules). */
export function pkg(name: string, owner: string, dir = ''): Promise<any> {
  if (!cache.has(name)) {
    const hint = dir && existsSync(join(ROOT, dir, 'package.json')) ? ` [${dir} exists but is not linked: run npm install]` : '';
    cache.set(name, import(name).catch((e) => missing(`package ${name}`, owner, e, hint)));
  }
  return cache.get(name)!;
}

/** Import a repository module by path (item-owned sub-directories without their own package.json). */
export function mod(dir: string, owner: string, file = 'index.ts'): Promise<any> {
  const p = join(ROOT, dir, file);
  if (!cache.has(p)) {
    cache.set(p, existsSync(p)
      ? import(pathToFileURL(p).href).catch((e) => missing(`module ${dir}/${file}`, owner, e))
      : Promise.reject(new Error(`missing module ${dir}/${file} (owner ${owner}): file does not exist`)));
  }
  return cache.get(p)!;
}

/** Import an absolute module path (e.g. jsdom's entry, the closed package root computed at run time). */
export function abs(path: string, what: string, owner: string): Promise<any> {
  if (!cache.has(path)) {
    cache.set(path, existsSync(path)
      ? import(pathToFileURL(path).href).catch((e) => missing(what, owner, e))
      : Promise.reject(new Error(`missing ${what} (owner ${owner}): ${path.slice(ROOT.length + 1)} does not exist`)));
  }
  return cache.get(path)!;
}

export const core = () => pkg('@mallard/core', 'FM-P-02', 'mallard/packages/core');
export const spec = () => pkg('@mallard/spec', 'FM-P-01', 'mallard/packages/spec');
export const canvas = () => pkg('@mallard/canvas-contract', 'FM-P-03', 'mallard/packages/canvas-contract');
export const envelope = () => pkg('@mallard/envelope', 'FM-P-03', 'mallard/packages/envelope');
export const renderBw = () => pkg('@mallard/render-bw', 'FM-P-04', 'mallard/packages/render-bw');
const PORT = 'packages/platform/fastmd-diagram-port/src';
export const port = () => mod(`${PORT}/port`, 'FM-P-05');
export const linkage = () => mod(`${PORT}/linkage`, 'FM-P-06');
export const shell = () => mod(`${PORT}/shell`, 'FM-P-07');
export const bridge = () => mod(`${PORT}/bridge`, 'FM-P-07');
export const jsdomEntry = (dir: string) => abs(join(dir, 'lib', 'api.js'), `jsdom at ${dir}`, 'master npm install');
