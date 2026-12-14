import { existsSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const here = dirname(fileURLToPath(import.meta.url));
const WIRING_VIRTUAL_ID = "virtual:fastmd-wiring";
const WIRING_RESOLVED_ID = "\0" + WIRING_VIRTUAL_ID;
const CRYPTO_SHIM_PATH = resolve(here, "src/browser_crypto_shim.ts");

function resolveWiringEntry(raw: string | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) {
    return null;
  }
  const base = isAbsolute(trimmed) ? trimmed : resolve(here, "..", trimmed);
  for (const candidate of [resolve(base, "src/browser.ts"), resolve(base, "src/index.ts"), base]) {
    if (existsSync(candidate) && /\.[cm]?[jt]s$/.test(candidate)) {
      return candidate;
    }
  }
  return null;
}

function fastmdWiringPlugin(build: boolean): Plugin {
  const entry = resolveWiringEntry(process.env.FASTMD_WIRING_ENTRY ?? "packages/edition-wiring");
  if (!entry) throw new Error("FASTMD_WIRING_ENTRY must resolve to a browser entry");
  return {
    name: "fastmd-wiring-virtual",
    buildStart() {
      // Use the same module graph for the module worker and the reader.
      const worker = resolve(dirname(entry), "scene_worker.ts");
      if (build && existsSync(worker))
        this.emitFile({ type: "chunk", id: worker, fileName: "assets/reader-worker.js" });
    },
    resolveId(id) {
      if (id === WIRING_VIRTUAL_ID) {
        return WIRING_RESOLVED_ID;
      }
      return null;
    },
    load(id) {
      if (id === WIRING_RESOLVED_ID) {
        return `import * as wiring from ${JSON.stringify(entry)};
          export const createWiredSurface = wiring.createWiredSurface;
          export const prepareFirst = Reflect.get(wiring, "prepareFirst");
          export const bindReader = Reflect.get(wiring, "bindReader");`;
      }
      return null;
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const isWeb = mode === "web";
  const isBuild = command === "build";
  return {
    base: "./",
    plugins: [
      fastmdWiringPlugin(isBuild),
      {
        name: "modern-math-fonts",
        enforce: "pre",
        transform(css, id) {
          if (!id.endsWith("/katex/dist/katex.min.css")) return;
          const modern = css.replace(/,url\([^)]*\.(?:woff|ttf)\)\s*format\([^)]+\)/g, "");
          if (/\.woff\)|\.ttf\)/.test(modern) || !modern.includes(".woff2"))
            throw new Error("Unexpected math font format");
          return modern;
        },
      },
    ],
    build: { assetsInlineLimit: 0 },
    resolve: {
      alias: {
        "@fastmd/web-host": resolve(here, "../packages/endpoints/desktop/web/src/index.ts"),
        ...(isBuild
          ? {
              "node:crypto": CRYPTO_SHIM_PATH,
            }
          : {}),
      },
    },
    ...(isWeb
      ? {
          root: resolve(here, "web"),
          build: {
            outDir: resolve(here, "dist-web"),
            emptyOutDir: true,
            assetsInlineLimit: 0,
          },
        }
      : {}),
    server: {
      host: "127.0.0.1",
      port: 1420,
      strictPort: true,
      fs: {
        allow: [resolve(here, "..")],
      },
    },
    preview: {
      host: "127.0.0.1",
      port: 4173,
      strictPort: true,
    },
    test: {
      environment: "jsdom",
      globals: true,
      css: true,
    },
  };
});
