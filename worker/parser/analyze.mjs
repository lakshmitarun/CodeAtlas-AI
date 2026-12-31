import ts from "typescript";
import { createHash } from "node:crypto";
import { createResolver } from "./resolver.mjs";
import { detectFlows } from "./flows.mjs";
import { createInMemoryChecker } from "./bindings.mjs";
import { jsonLdRecognizer } from "./json-ld.mjs";
import { detectSecurityFindings, supportedChecks } from "./findings.mjs";
import { htmlSafetyRecognizer } from "./html-safety.mjs";
import { detectNodeSecurityFindings, nodeSecurityChecks } from "./node-security.mjs";
import { prismaDatabaseResolver } from "./prisma-database.mjs";

// Source strings are parsed as data. Never load tsconfig, plugins, repo modules,
// package scripts, ESLint config, or call the compiler's filesystem resolvers.
/**
 * @param {{path: string, content: string}[]} files
 * @param {number} excludedEntries
 * @returns {import('../contracts').AnalysisResult}
 */
export function analyze(files, excludedEntries = 0) {
  const result = { files: [], symbols: [], dependencies: [], findings: [], coverage: {
    eligible_files: files.length, excluded_entries: excludedEntries, unresolved_imports: 0, external_imports: 0, asset_imports: 0, frameworks: [], escaped_json_ld: [], recognized_html: [], checks: [...supportedChecks, ...nodeSecurityChecks], details: {version:1, unresolved_imports:[]},
    limitations: ["Syntax and deterministic pattern checks only; no full type checking or runtime execution.",
      "Relative imports and declared JSONC path aliases are resolved in memory; dynamic configuration and package exports are not executed.",
      "API/database flows cover literal Express/Next app routes and recognized clients. Import reachability is a candidate connection, not a proven call path.",
      "Supported array callbacks and source-defined returned handlers are traced. Opaque wrappers, apply/bind forwarding, arbitrary thenables and Passport strategy dispatch can remain unresolved.",
      "Prisma engines come from scoped, static schema/config evidence, never environment values. Ambiguous/dynamic config, custom clients, extensions, nested writes and raw SQL remain limits; live databases are not probed. Express mount chains need known routers and literal prefixes.",
      "Node.js security checks cover recognized builtin imports and narrow shell/TLS client patterns; wrappers, environment-based TLS overrides and uncertain mutations are not fully traced.",
      "Potential security patterns require manual review; a completed scan does not prove code is safe."],
  } };
  const resolveImport = createResolver(files);
  const sources = [];
  const rawHtml = [];
  for (const file of files) {
    const language = /\.prisma$/.test(file.path) ? "prisma" : /\.tsx$/.test(file.path) ? "tsx" : /\.jsx$/.test(file.path) ? "jsx" : /\.[cm]?ts$/.test(file.path) ? "typescript" : /\.json$/.test(file.path) ? "json" : "javascript";
    result.files.push({ path: file.path, language, content_hash: createHash("sha256").update(file.content).digest("hex"),
      size_bytes: Buffer.byteLength(file.content), line_count: file.content.split(/\r\n|\r|\n/).length });
    if(language==="prisma")continue;
    if (language === "json") {
      try {
        const manifest = JSON.parse(file.content);
        const names = new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.devDependencies ?? {})]);
        if (file.path.split("/").at(-1) === "package.json") for (const name of ["next", "react", "express", "vite", "mongoose", "mongodb", "@prisma/client", "@supabase/supabase-js", "@supabase/ssr"]) if (names.has(name) && !result.coverage.frameworks.includes(name)) result.coverage.frameworks.push(name);
      } catch { /* A malformed manifest is data, never executable configuration. */ }
      continue;
    }
    const source = ts.createSourceFile(file.path, file.content, ts.ScriptTarget.Latest, true,
      language === "tsx" ? ts.ScriptKind.TSX : language === "jsx" ? ts.ScriptKind.JSX : language === "typescript" ? ts.ScriptKind.TS : ts.ScriptKind.JS);
    sources.push(source);
    const lineAt = (offset) => source.getLineAndCharacterOfPosition(Math.max(0, offset)).line + 1;
    for (const diagnostic of source.parseDiagnostics ?? []) {
      const position = lineAt(diagnostic.start ?? 0);
      result.findings.push({ path: file.path, rule_id: `syntax/TS${diagnostic.code}`, severity: "high", confidence: "high", category: "syntax",
        line_start: position, line_end: position, message: "The trusted TypeScript parser reported a syntax error at this location.",
        remediation: "Review the indicated source location and correct the syntax. No repository code was executed." });
    }
    const addImport = (literal, node) => {
      const unresolved = reason => {
        result.coverage.unresolved_imports++;
        if(result.coverage.details.unresolved_imports.length<500) result.coverage.details.unresolved_imports.push({path:file.path,line:lineAt(node.getStart(source)),end_line:lineAt(node.end),reason});
      };
      if (!literal || !ts.isStringLiteralLike(literal)) { unresolved("dynamic-specifier"); return; }
      const specifier = literal.text;
      const resolved = resolveImport(file.path, specifier);
      if (resolved.kind === "external") { result.coverage.external_imports++; return; }
      if (resolved.kind === "asset") { result.coverage.asset_imports++; return; }
      if (resolved.kind !== "local") { unresolved("local-target-not-found"); return; }
      result.dependencies.push({ source_path: file.path, target_path: resolved.target, kind: "import", confidence: "high", evidence_line: lineAt(node.getStart(source)) });
    };
    for (const statement of source.statements) {
      const declarations = ts.isVariableStatement(statement) ? statement.declarationList.declarations : [statement];
      for (const declaration of declarations) {
        if (declaration.name && ts.isIdentifier(declaration.name)) result.symbols.push({ path: file.path, kind: ts.SyntaxKind[declaration.kind],
          name: declaration.name.text.slice(0, 200), start_line: lineAt(declaration.getStart(source)), end_line: lineAt(declaration.getEnd()) });
      }
    }
    const visit = (node) => {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) && node.moduleSpecifier) addImport(node.moduleSpecifier, node);
      if (ts.isCallExpression(node)) {
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(node.expression) && node.expression.text === "require") addImport(node.arguments[0], node);
      }
      if (ts.isJsxAttribute(node) && node.name.getText(source) === "dangerouslySetInnerHTML") {
        rawHtml.push({ node, source, path: file.path });
        if (rawHtml.length > 5000) throw new Error("RESULT_LIMIT");
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    if (result.symbols.length > 20000 || result.dependencies.length > 20000 || result.findings.length > 5000) throw new Error("RESULT_LIMIT");
  }
  const checker = createInMemoryChecker(sources);
  result.findings.push(...detectNodeSecurityFindings(sources, checker, resolveImport, result.dependencies));
  if (result.findings.length > 5000) throw new Error("RESULT_LIMIT");
  const htmlSafety = htmlSafetyRecognizer(sources, checker, result.dependencies, resolveImport);
  const recordHtml = item => { result.coverage.recognized_html.push(item); if (result.coverage.recognized_html.length > 5000) throw new Error("RESULT_LIMIT"); };
  result.findings.push(...detectSecurityFindings(sources,checker,htmlSafety,recordHtml,result.dependencies));
  if (result.findings.length > 5000) throw new Error("RESULT_LIMIT");
  const recognized = jsonLdRecognizer(sources, checker, result.dependencies);
  for (const { node, source, path } of rawHtml) {
    const line_start = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    const line_end = source.getLineAndCharacterOfPosition(node.end).line + 1;
    if (recognized(node)) result.coverage.escaped_json_ld.push({ path, line_start, line_end });
    else {
      const kind = htmlSafety.jsx(node);
      if (kind) recordHtml({ path, line_start, line_end, kind });
      else result.findings.push({ path, rule_id: "security/raw-html", severity: "medium", confidence: "high", category: "security", line_start, line_end,
        message: "A raw HTML value was found without a recognized inert constant, supported sanitizer call or escaped JSON-LD pattern. Its input trust has not been established.",
        remediation: "Review the input and rendering context first. Use normal React text rendering for text, an appropriate maintained sanitizer for required HTML, or post-serialization less-than escaping for JSON-LD." });
    }
    if (result.findings.length > 5000 || result.coverage.escaped_json_ld.length > 5000) throw new Error("RESULT_LIMIT");
  }
  result.coverage.flows = detectFlows(sources, resolveImport, result.dependencies, checker,prismaDatabaseResolver(files,sources,checker));
  return result;
}
