import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { parse } from "espree";
import { analyzeArchitecture } from "./architecture.mjs";

// Source ownership can change without changing installed clients' public URLs.
// Every module has one source and one published URL; collisions fail the build.
export const featureDirectories = new Set([
  "cashier",
  "barang-masuk",
  "barang-keluar",
  "inventory",
  "reject",
  "produk",
  "kitchen",
  "laporan",
  "karyawan",
  "crm",
  "pengaturan",
  "perangkat",
  "transaksi",
  "sistem",
  "ui",
  "pemeliharaan",
  "demo",
]);

export function publicPath(source) {
  if (source === "shared/assets/logo.png") return "assets/logo.png";
  if (source.startsWith("web/")) return source.slice(4);
  if (source.startsWith("shared/")) return source;
  if (!source.startsWith("pos/") || source.startsWith("pos/server/")) return null;
  const [, group, ...rest] = source.split("/");
  if (!featureDirectories.has(group)) return source;
  const name = rest.join("/");
  if (["pos-recover.html", "pos-recovery.mjs"].includes(name)) return name;
  if (name === "Maniac-Duren-Cetak-Otomatis.cmd") return "pos/downloads/" + name;
  return "pos/" + name;
}

export function publishedReference(reference, source, target = publicPath(source)) {
  if (!reference || /^(?:[a-z][a-z\d+.-]*:|\/\/|#|\?)/i.test(reference)) return reference;
  // Absolute references are public URL contracts, not source paths.
  if (reference.startsWith("/")) return reference;
  const match = reference.match(/^([^?#]*)([?#].*)?$/);
  const relative = match[1];
  const resolved = path.posix.normalize(
    path.posix.join(path.posix.dirname(source), relative),
  );
  const destination = publicPath(resolved);
  if (destination === null)
    throw Error(`${source}: public reference to private file ${reference}`);
  let result = path.posix.relative(path.posix.dirname(target), destination);
  if (relative.endsWith("/") && result && !result.endsWith("/")) result += "/";
  if (reference.startsWith(".") && !result.startsWith(".")) result = "./" + result;
  return result + (match[2] || "");
}

function walkAst(node, callback) {
  if (!node?.type) return;
  callback(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach((child) => walkAst(child, callback));
    else if (value?.type) walkAst(value, callback);
  }
}

function rewriteJavaScript(code, source) {
  const ast = parse(code, { ecmaVersion: "latest", sourceType: "module", range: true });
  const changes = new Map();
  const rewrite = (node) => {
    if (node?.type === "BinaryExpression" && node.operator === "+")
      return rewrite(node.left);
    if (node?.type === "Literal" && typeof node.value === "string") {
      const value = publishedReference(node.value, source);
      if (value !== node.value)
        changes.set(node.range[0], { end: node.range[1], value: JSON.stringify(value) });
    } else if (node?.type === "TemplateLiteral") {
      const raw = code.slice(node.range[0] + 1, node.range[1] - 1);
      // Only translate the static directory. Normalizing an interpolation can
      // erase `${folder}/..` before the browser has evaluated its actual value.
      const prefix = node.quasis[0].value.raw;
      const boundary = prefix.lastIndexOf("/") + 1;
      const value = node.expressions.length
        ? boundary
          ? publishedReference(prefix.slice(0, boundary), source) + raw.slice(boundary)
          : raw
        : publishedReference(raw, source);
      if (value !== raw)
        changes.set(node.range[0], { end: node.range[1], value: "`" + value + "`" });
    }
  };
  walkAst(ast, (node) => {
    if (
      [
        "ImportDeclaration",
        "ImportExpression",
        "ExportNamedDeclaration",
        "ExportAllDeclaration",
      ].includes(node.type)
    )
      rewrite(node.source);
    if (
      node.type === "NewExpression" &&
      node.callee?.name === "URL" &&
      node.arguments[1]?.type === "MemberExpression" &&
      node.arguments[1]?.object?.type === "MetaProperty"
    )
      rewrite(node.arguments[0]);
  });
  for (const [start, change] of [...changes].sort((a, b) => b[0] - a[0]))
    code = code.slice(0, start) + change.value + code.slice(change.end);
  return code;
}

export function publishText(code, source) {
  if (/\.m?js$/.test(source) && !source.startsWith("pos/vendor/"))
    return rewriteJavaScript(code, source);
  if (source.endsWith(".css"))
    return code.replace(
      /url\(\s*(["']?)([^"')\s]+)\1\s*\)/g,
      (match, quote, reference) =>
        `url(${quote}${publishedReference(reference, source)}${quote})`,
    );
  if (source.endsWith(".html")) {
    code = code.replace(
      /\b(src|href)=(["'])([^"']+)\2/g,
      (match, attr, quote, reference) =>
        `${attr}=${quote}${publishedReference(reference, source)}${quote}`,
    );
    return code.replace(
      /(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>)/gi,
      (match, start, body, end) =>
        /type=["']module["']/.test(start)
          ? start + rewriteJavaScript(body, source) + end
          : match,
    );
  }
  return code;
}

export function publicFiles(root) {
  const files = new Map(),
    owners = new Map();
  const allowed =
    /\.(?:m?js|css|html|json|webmanifest|woff2?|png|svg|jpe?g|webp|txt|cmd)$/;
  function collect(directory) {
    for (const entry of fs.readdirSync(path.join(root, directory), {
      withFileTypes: true,
    })) {
      const source = directory + "/" + entry.name;
      if (
        source === "pos/server" ||
        entry.name === "package.json" ||
        entry.name === "package-lock.json"
      )
        continue;
      if (entry.isDirectory()) {
        collect(source);
        continue;
      }
      if (!entry.isFile() || !allowed.test(source)) continue;
      const target = publicPath(source);
      if (target === null) continue;
      if (files.has(target))
        throw Error(
          `Public URL collision: ${owners.get(target)} / ${source} -> ${target}`,
        );
      const data = fs.readFileSync(path.join(root, source));
      files.set(
        target,
        /\.(?:m?js|css|html)$/.test(source)
          ? Buffer.from(publishText(data.toString("utf8"), source))
          : data,
      );
      owners.set(target, source);
    }
  }
  for (const directory of ["web", "pos", "shared"]) collect(directory);
  return { files, owners };
}

export function offlineShell(files) {
  const assets = [...files.keys()].filter(
    (name) =>
      (name.startsWith("pos/") ||
        name.startsWith("shared/") ||
        name === "assets/logo.png") &&
      /\.(?:m?js|css|woff2?|png|svg|webmanifest)$/.test(name) &&
      !["pos/shell-assets.js", "pos/sw.js"].includes(name),
  );
  assets.push("pos/index.html");
  assets.sort();
  const digest = createHash("sha256");
  for (const name of [...assets, "pos/sw.js"]) {
    if (!files.has(name)) throw Error(`Offline shell asset missing: ${name}`);
    digest.update(name + "\0");
    digest.update(files.get(name));
  }
  const version = digest.digest("hex").slice(0, 20);
  const integrity = Object.fromEntries(
    assets.map((name) => [
      "/" + name,
      "sha256-" + createHash("sha256").update(files.get(name)).digest("base64"),
    ]),
  );
  const source = `// Generated by node scripts/build-pos-shell.mjs. Do not edit by hand.\nself.POS_SHELL_VERSION = ${JSON.stringify(version)};\n// prettier-ignore\nself.POS_SHELL_INTEGRITY = ${JSON.stringify(integrity, null, 2)};\nself.POS_SHELL_ASSETS = Object.keys(self.POS_SHELL_INTEGRITY);\n`;
  return { source, version, assets };
}

export function validatePublicFiles(files) {
  const sources = new Map(
    [...files]
      .filter(([name]) => /\.(?:m?js|html)$/.test(name))
      .map(([name, value]) => [name, value.toString("utf8")]),
  );
  const { failures } = analyzeArchitecture(sources, new Set(files.keys()));
  for (const [name, data] of files) {
    if (!/\.(css|html)$/.test(name)) continue;
    const text = data.toString("utf8");
    const refs = name.endsWith(".html")
      ? [...text.matchAll(/(?:src|href)=["']([^"']+)["']/g)].map((m) => m[1])
      : [...text.matchAll(/url\(\s*["']?([^"')\s]+)["']?\s*\)/g)].map((m) => m[1]);
    for (const reference of refs) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(reference) || reference.includes("${"))
        continue;
      let target = new URL(reference, "https://build.invalid/" + name).pathname.slice(1);
      if (!target || target.endsWith("/")) target += "index.html";
      target = target.split(/[?#]/)[0];
      if (!files.has(target) && !files.has(target + "/index.html"))
        failures.push(`${name}: missing published asset ${reference}`);
    }
  }
  if (failures.length) throw Error(failures.join("\n"));
}
