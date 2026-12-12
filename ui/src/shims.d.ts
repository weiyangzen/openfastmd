import type { DiagramSurfacePort } from "@fastmd/diagram-port";

declare module "*.css";

declare module "virtual:fastmd-wiring" {
  export function createWiredSurface(doc?: Document): DiagramSurfacePort | null;
}

declare global {
  interface Window {
    __FASTMD_DIAGRAM_SURFACE__?: DiagramSurfacePort;
    __TAURI_INTERNALS__?: Record<string, unknown>;
    __TAURI__?: Record<string, unknown>;
    webkit?: {
      messageHandlers?: Record<
        string,
        { postMessage(message: unknown): void | Promise<void> } | undefined
      >;
    };
    FastMDBridge?: {
      postMessage(json: string): void | Promise<void>;
    };
  }
}

export {};
