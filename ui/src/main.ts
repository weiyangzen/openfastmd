import "katex/dist/katex.min.css";
import "./styles.css";

import { createWiredSurface, bindReader, prepareFirst } from "virtual:fastmd-wiring";
import { isTauriRuntime } from "./bridge";
import { mountPreviewShell } from "./app";
import { demoBootstrapPayload } from "./fixtures";

const container = document.getElementById("app");

if (!container) {
  throw new Error("FastMD shared frontend could not find the #app mount node.");
}

const surface = (import.meta.env.DEV && window.__FASTMD_DIAGRAM_SURFACE__) || createWiredSurface(document);
const mobile = !!window.FastMDBridge;
const initial =
  isTauriRuntime() || mobile
    ? { ...demoBootstrapPayload, shellState: { ...demoBootstrapPayload.shellState, documentTitle: "", markdown: "" } }
    : demoBootstrapPayload;
const app = mountPreviewShell(container, initial, {
  surface,
  bindReader,
  prepareFirst,
  hostSurface: mobile ? "mobile" : "desktop",
});
void app.connect();
