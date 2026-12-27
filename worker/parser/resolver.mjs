import ts from "typescript";
import posix from "node:path/posix";

const extensions = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json"];
const safe = (path) => path !== ".." && !path.startsWith("../") && !path.startsWith("/") && !path.includes("\\") && !path.includes(":");

// Parse config as JSONC data only. Never use ts.sys, project plugins or filesystem resolution.
export function createResolver(files) {
  const inventory = new Map(files.map((file) => [file.path, file]));
  const configs = new Map();
  const config = (path, seen = new Set()) => {
    if (seen.size >= 8 || seen.has(path) || !inventory.has(path)) return {};
    if (configs.has(path)) return configs.get(path);
    seen.add(path);
    const parsed = ts.parseConfigFileTextToJson(path, inventory.get(path).content);
    if (parsed.error || !parsed.config || typeof parsed.config !== "object") return {};
    const raw = parsed.config;
    let inherited = {};
    if (typeof raw.extends === "string" && raw.extends.startsWith(".")) {
      let parent = posix.normalize(posix.join(posix.dirname(path), raw.extends));
      if (!parent.endsWith(".json")) parent += ".json";
      if (safe(parent)) inherited = config(parent, seen);
    }
    const options = raw.compilerOptions ?? {};
    const base = typeof options.baseUrl === "string" ? posix.normalize(posix.join(posix.dirname(path), options.baseUrl)) : inherited.base;
    const aliases = options.paths && typeof options.paths === "object" && !Array.isArray(options.paths)
      ? { paths: options.paths, base: base ?? posix.dirname(path) } : inherited.aliases;
    const value = { base, aliases };
    configs.set(path, value);
    return value;
  };
  const candidates = (base) => {
    if (!safe(base)) return null;
    const choices = [];
    // TypeScript's explicit JS specifiers commonly refer to TS source files.
    if (/\.[cm]?js$/.test(base)) {
      choices.push(base.replace(/\.js$/, ".ts").replace(/\.mjs$/, ".mts").replace(/\.cjs$/, ".cts"));
      if (base.endsWith(".js")) choices.push(base.slice(0, -3) + ".tsx");
    }
    choices.push(base, ...extensions.map((ext) => base + ext), ...extensions.map((ext) => base + "/index" + ext));
    return choices.find((path) => inventory.has(path)) ?? null;
  };
  return (from, specifier) => {
    if (typeof specifier !== "string" || specifier.includes("\\") || specifier.includes("\0")) return { kind: "unresolved" };
    if (specifier.startsWith(".")) {
      const target = candidates(posix.normalize(posix.join(posix.dirname(from), specifier)));
      if (target) return { kind: "local", target };
      return { kind: /\.(css|scss|sass|less|svg|png|jpe?g|gif|webp|woff2?)(\?.*)?$/.test(specifier) ? "asset" : "unresolved" };
    }
    let dir = posix.dirname(from), options = {};
    while (true) {
      const found = ["tsconfig.json", "jsconfig.json"].map((name) => dir === "." ? name : dir + "/" + name).find((path) => inventory.has(path));
      if (found) { options = config(found); break; }
      if (dir === ".") break;
      dir = posix.dirname(dir);
    }
    const patterns = Object.entries(options.aliases?.paths ?? {}).sort(([a], [b]) => b.replace("*", "").length - a.replace("*", "").length);
    for (const [pattern, targets] of patterns) {
      const star = pattern.indexOf("*");
      const match = star < 0 ? specifier === pattern : specifier.startsWith(pattern.slice(0, star)) && specifier.endsWith(pattern.slice(star + 1)) && specifier.length >= pattern.length - 1;
      if (!match) continue;
      const middle = star < 0 ? "" : specifier.slice(star, specifier.length - (pattern.length - star - 1));
      if (Array.isArray(targets)) for (const replacement of targets.slice(0, 20)) {
        if (typeof replacement !== "string") continue;
        const target = candidates(posix.normalize(posix.join(options.aliases.base, replacement.replace("*", middle))));
        if (target) return { kind: "local", target };
      }
      return { kind: "unresolved" };
    }
    if (options.base !== undefined) {
      const target = candidates(posix.normalize(posix.join(options.base, specifier)));
      if (target) return { kind: "local", target };
    }
    return { kind: /^(?:@\/|~\/|#|\/)/.test(specifier) ? "unresolved" : "external" };
  };
}
