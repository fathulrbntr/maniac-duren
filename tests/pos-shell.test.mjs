import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import vm from "node:vm";

const result = spawnSync(process.execPath, ["scripts/build-pos-shell.mjs", "--check"], {
  encoding: "utf8",
});
assert.equal(result.status, 0, result.stderr || result.stdout);
const manifest = {};
vm.runInNewContext(readFileSync("pos/shell-assets.js", "utf8"), { self: manifest });
assert(manifest.POS_SHELL_ASSETS.includes("/pos/index.html"));
assert(manifest.POS_SHELL_ASSETS.includes("/pos/app.js"));
assert(manifest.POS_SHELL_ASSETS.includes("/shared/confirmation.mjs"));
assert(
  !manifest.POS_SHELL_ASSETS.some((url) => /\/api\/|\.sql$|\.env|\.json$/.test(url)),
);
assert.equal(new Set(manifest.POS_SHELL_ASSETS).size, manifest.POS_SHELL_ASSETS.length);
console.log(result.stdout.trim());
