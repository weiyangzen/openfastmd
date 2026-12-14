#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runCli } from '@mallard/render-bw';
import { createMallardCodec } from './index.ts';

export interface RunMallardCliOptions {
  readFile?: (path: string) => string;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
}

/** Execute the headless monochrome `mallard` CLI with the unified `@mallard/meta` codec. */
export async function runMallardCli(
  argv: readonly string[],
  options: RunMallardCliOptions = {},
): Promise<number> {
  return await runCli(argv, {
    dialects: createMallardCodec(),
    readFile: options.readFile ?? ((p) => readFileSync(p, 'utf8')),
    stdout: options.stdout ?? ((s) => { process.stdout.write(s); }),
    stderr: options.stderr ?? ((s) => { process.stderr.write(s); }),
  });
}

function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    const entryUrl = pathToFileURL(realpathSync(process.argv[1])).href;
    const selfUrl = pathToFileURL(realpathSync(new URL(import.meta.url))).href;
    return entryUrl === selfUrl;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const code = await runMallardCli(process.argv.slice(2));
  process.exitCode = code;
}
