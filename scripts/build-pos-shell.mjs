import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { publicFiles, offlineShell } from "./lib/public-build.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
const target = path.join(root, "pos/shell-assets.js");
const { source, version, assets } = offlineShell(publicFiles(root).files);
if (process.argv.includes("--check")) {
  if (!fs.existsSync(target) || fs.readFileSync(target, "utf8") !== source)
    throw Error("POS offline shell is outdated. Run npm run shell:build.");
  console.log(`PASS offline shell ${version}: ${assets.length} static files`);
} else {
  fs.writeFileSync(target, source);
  console.log(`Built offline shell ${version}: ${assets.length} static files`);
}
