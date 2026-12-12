import { readFileSync } from "node:fs";
import shell from "./markdown.ts?raw";
const src = readFileSync(new URL("./app.ts", import.meta.url), "utf8");
expect(src).toContain("html: false");
expect(shell).toContain("csp");
