import "./styles.css";

import { createWiredSurface } from "virtual:fastmd-wiring";
import { mountPreviewShell } from "./app";
import { demoBootstrapPayload } from "./fixtures";

const container = document.getElementById("app");

if (!container) {
  throw new Error("FastMD shared frontend could not find the #app mount node.");
}

const surface = window.__FASTMD_DIAGRAM_SURFACE__ ?? createWiredSurface(document);
const app = mountPreviewShell(container, demoBootstrapPayload, {
  surface,
});
void app.connect();
