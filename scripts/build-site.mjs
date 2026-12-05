import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { publicFiles, offlineShell, validatePublicFiles } from "./lib/public-build.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const { files } = publicFiles(root);
validatePublicFiles(files);
const shell = offlineShell(files);
if (files.get("pos/shell-assets.js")?.toString("utf8") !== shell.source)
  throw Error("POS offline shell is outdated. Run npm run shell:build.");
const output = path.join(root, "dist");
fs.rmSync(output, { recursive: true, force: true });
for (const [name, content] of files) {
  const file = path.join(output, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
console.log(
  `Built ${files.size} public files; offline shell ${shell.version}. Server code and development files are excluded.`,
);
