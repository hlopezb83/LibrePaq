import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import assert from "node:assert/strict";

// El empaquetado de Edge no resuelve los imports sin extensión de la aplicación.
const root = resolve(import.meta.dir, "../..");
const dest = resolve(root, "supabase/functions/mcp-librepaq/engine.generated.mjs");
const build = await Bun.build({
  entrypoints: [resolve(import.meta.dir, "mcp-exports.ts")],
  target: "browser",
  format: "esm",
  root,
});
if (!build.success) throw new AggregateError(build.logs);
const body = "// Generado con bun scripts/ci/mcp-engine.mjs --write. Editar los motores compartidos.\n" +
  (await build.outputs[0].text()).replaceAll("\r\n", "\n");
assert.ok(!body.includes("node_modules/") && body.includes("computeCxcCxpAging"));
if (process.argv.includes("--write")) await writeFile(dest, body);
else {assert.ok(
    body === (await readFile(dest, "utf8")).replaceAll("\r\n", "\n"),
    "Regenera el motor compartido del MCP",
  );}
