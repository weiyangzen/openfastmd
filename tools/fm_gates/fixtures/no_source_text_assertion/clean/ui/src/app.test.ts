import { readFileSync } from "node:fs";
import { render } from "./app.ts";
const md = readFileSync("tests/fixtures/basic.md", "utf8");
expect(render(md)).toContain("<h1>");
