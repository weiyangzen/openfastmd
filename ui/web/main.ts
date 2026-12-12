import "../src/styles.css";
import "./web.css";

import { createWiredSurface } from "virtual:fastmd-wiring";
import { mountWebHostApp } from "./controller.ts";

const container = document.getElementById("app");

if (!container) {
  throw new Error("FastMD web host could not find the #app mount node.");
}

const surface = window.__FASTMD_DIAGRAM_SURFACE__ ?? createWiredSurface(document);
mountWebHostApp(container, {
  surface,
});
