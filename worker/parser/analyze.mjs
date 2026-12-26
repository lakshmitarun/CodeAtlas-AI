import ts from "typescript";
import { createHash } from "node:crypto";
import posix from "node:path/posix";

// Source strings are parsed as data. Never load tsconfig, plugins, repo modules,
// package scripts, ESLint config, or call the compiler's filesystem resolvers.
/**
 * @param {{path: string, content: string}[]} files
 * @param {number} excludedEntries
 * @returns {import('../contracts').AnalysisResult}
 */
export function analyze(files, excludedEntries = 0) {
  const result = { files: [], symbols: [], dependencies: [], findings: [], coverage: {
    eligible_files: files.length, excluded_entries: excludedEntries, unresolved_imports: 0, frameworks: [],
    limitations: ["Syntax and deterministic pattern checks only; no full type checking or runtime execution.",
      "Only relative literal imports are resolved; package/alias/dynamic imports can remain unresolved.",
      "Potential security patterns require manual review; a completed scan does not prove code is safe."],
  } };
  const paths = new Set(files.map((file) => file.path));
  for (const file of files) {
    const language = /\.tsx$/.test(file.path) ? "tsx" : /\.jsx$/.test(file.path) ? "jsx" : /\.[cm]?ts$/.test(file.path) ? "typescript" : /\.json$/.test(file.path) ? "json" : "javascript";
    result.files.push({ path: file.path, language, content_hash: createHash("sha256").update(file.content).digest("hex"),
      size_bytes: Buffer.byteLength(file.content), line_count: file.content.split(/\r\n|\r|\n/).length });
    if (language === "json") {
      try {
        const manifest = JSON.parse(file.content);
        const names = new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.devDependencies ?? {})]);
        for (const name of ["next", "react", "express", "vite"]) if (names.has(name) && !result.coverage.frameworks.includes(name)) result.coverage.frameworks.push(name);
      } catch { /* A malformed manifest is data, never executable configuration. */ }
      continue;
    }
    const source = ts.createSourceFile(file.path, file.content, ts.ScriptTarget.Latest, true,
      language === "tsx" ? ts.ScriptKind.TSX : language === "jsx" ? ts.ScriptKind.JSX : language === "typescript" ? ts.ScriptKind.TS : ts.ScriptKind.JS);
    const lineAt = (offset) => source.getLineAndCharacterOfPosition(Math.max(0, offset)).line + 1;
    const finding = (node, rule, severity, message, remediation) => result.findings.push({ path: file.path, rule_id: rule,
      severity, confidence: "high", category: rule.startsWith("syntax") ? "syntax" : "security",
      line_start: lineAt(node.getStart(source)), line_end: lineAt(node.getEnd()), message, remediation });
    for (const diagnostic of source.parseDiagnostics ?? []) {
      const position = lineAt(diagnostic.start ?? 0);
      result.findings.push({ path: file.path, rule_id: `syntax/TS${diagnostic.code}`, severity: "high", confidence: "high", category: "syntax",
        line_start: position, line_end: position, message: "The trusted TypeScript parser reported a syntax error at this location.",
        remediation: "Review the indicated source location and correct the syntax. No repository code was executed." });
    }
    const addImport = (literal, node) => {
      if (!literal || !ts.isStringLiteralLike(literal)) { result.coverage.unresolved_imports++; return; }
      const specifier = literal.text;
      if (!specifier.startsWith(".")) { result.coverage.unresolved_imports++; return; }
      const base = posix.normalize(posix.join(posix.dirname(file.path), specifier));
      if (base.startsWith("../") || base.startsWith("/")) { result.coverage.unresolved_imports++; return; }
      const candidates = [base, ...[".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"].map((ext) => base + ext),
        ...[".ts", ".tsx", ".js", ".jsx"].map((ext) => base + "/index" + ext)];
      if (/\.[cm]?js$/.test(base)) candidates.push(base.replace(/\.js$/, ".ts").replace(/\.mjs$/, ".mts").replace(/\.cjs$/, ".cts"), base.replace(/\.js$/, ".tsx"));
      const target = candidates.find((path) => paths.has(path));
      if (!target) { result.coverage.unresolved_imports++; return; }
      result.dependencies.push({ source_path: file.path, target_path: target, kind: "import", confidence: "high", evidence_line: lineAt(node.getStart(source)) });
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
        if (ts.isIdentifier(node.expression) && node.expression.text === "eval") finding(node, "security/dynamic-eval", "medium",
          "Direct eval may execute dynamically supplied code.", "Replace dynamic evaluation with explicit parsing or a fixed set of operations; review input trust.");
      }
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "Function") finding(node, "security/function-constructor", "medium",
        "The Function constructor can execute dynamically supplied code.", "Prefer explicit functions and validate any externally supplied expressions.");
      if (ts.isJsxAttribute(node) && node.name.getText(source) === "dangerouslySetInnerHTML") finding(node, "security/raw-html", "medium",
        "Raw HTML rendering can introduce script injection when its input is untrusted.", "Review the input source and sanitize untrusted HTML with a trusted sanitizer before rendering.");
      ts.forEachChild(node, visit);
    };
    visit(source);
    if (result.symbols.length > 20000 || result.dependencies.length > 20000 || result.findings.length > 5000) throw new Error("RESULT_LIMIT");
  }
  return result;
}
