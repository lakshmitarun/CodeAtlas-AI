import ts from "typescript";

export const supportedChecks = ["syntax/parser", "security/raw-html", "security/dynamic-eval", "security/function-constructor", "security/dom-html", "security/string-timer"];
const unwrap = (input) => {
  let node = input;
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node))) node = node.expression;
  return node;
};
const member = (node) => ts.isPropertyAccessExpression(node) ? node.name.text : ts.isElementAccessExpression(node) && node.argumentExpression && ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : undefined;

// These checks recognize syntax and bindings, not attacker-controlled data or
// runtime reachability. No repository source or sanitizer is ever executed.
export function detectSecurityFindings(sources, checker, htmlSafety, onRecognizedHtml = () => {}, dependencies = []) {
  const findings = [];
  const changed = new Set();
  const changedGlobals = new Map();
  let collecting = true;
  const adjacent = new Map();
  for (const edge of dependencies) { if (!adjacent.has(edge.source_path)) adjacent.set(edge.source_path, []); adjacent.get(edge.source_path).push(edge.target_path); }
  const mutationCache = new Map();
  const altered = (path, api) => {
    const key = `${path}:${api}`;
    if (mutationCache.has(key)) return mutationCache.get(key);
    if (sources.some(source => !ts.isExternalModule(source) && !source.commonJsModuleIndicator && changedGlobals.get(source.fileName)?.has(api))) return true;
    const queue = [path], seen = new Set();
    while (queue.length) {
      const current = queue.pop();
      if (seen.has(current)) continue;
      seen.add(current);
      if (changedGlobals.get(current)?.has(api)) { mutationCache.set(key, true); return true; }
      for (const next of adjacent.get(current) ?? []) queue.push(next);
    }
    mutationCache.set(key, false); return false;
  };
  const global = (input, expected) => {
    const node = unwrap(input);
    if (!node || !collecting && altered(node.getSourceFile().fileName, expected)) return false;
    if (ts.isIdentifier(node)) {
      if (node.text !== expected) return false;
      const symbol = checker.getSymbolAtLocation(node);
      if (changed.has(symbol)) return false;
      const declarations = symbol?.declarations ?? [];
      // The JS binder synthesizes an identifier declaration for an undeclared
      // root in `document.body.innerHTML = value`. It is not a lexical binding.
      return declarations.every(declaration => ts.isIdentifier(declaration) && declaration.text === expected &&
        (ts.isPropertyAccessExpression(declaration.parent) || ts.isElementAccessExpression(declaration.parent)) && declaration.parent.expression === declaration);
    }
    return (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && member(node) === expected &&
      ["window", "globalThis", "self"].some(root => global(node.expression, root));
  };
  for (const source of sources) {
    const writes = (node) => {
      if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
        for (const api of ["eval","Function","setTimeout","setInterval","document"]) if (global(node.left,api)) {
          if (!changedGlobals.has(source.fileName)) changedGlobals.set(source.fileName, new Set());
          changedGlobals.get(source.fileName).add(api);
        }
        if (ts.isIdentifier(node.left)) {
          const symbol = checker.getSymbolAtLocation(node.left);
          if (symbol) changed.add(symbol);
        }
      }
      ts.forEachChild(node, writes);
    };
    writes(source);
  }
  collecting = false;
  const element = (input, seen = new Set()) => {
    const node = unwrap(input);
    if (!node || seen.has(node) || seen.size >= 20) return false;
    seen = new Set(seen).add(node);
    if (ts.isIdentifier(node)) {
      const symbol = checker.getSymbolAtLocation(node);
      const declarations = symbol?.declarations ?? [];
      if (changed.has(symbol) || declarations.length !== 1) return false;
      const declaration = declarations[0];
      return ts.isVariableDeclaration(declaration) && ts.isVariableDeclarationList(declaration.parent) && !!(declaration.parent.flags & ts.NodeFlags.Const) && element(declaration.initializer, seen);
    }
    if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && global(node.expression, "document") && ["body", "head", "documentElement"].includes(member(node))) return true;
    return ts.isCallExpression(node) && (ts.isPropertyAccessExpression(node.expression) || ts.isElementAccessExpression(node.expression)) &&
      global(node.expression.expression, "document") && ["querySelector", "getElementById", "createElement"].includes(member(node.expression));
  };
  const htmlContainer = (input, seen = new Set()) => {
    const node = unwrap(input);
    if (!node || !htmlSafety || seen.has(node) || seen.size >= 20) return false;
    seen = new Set(seen).add(node);
    if (ts.isIdentifier(node)) return htmlContainer(htmlSafety.initializer(node), seen);
    if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && global(node.expression, "document") && ["body", "documentElement"].includes(member(node))) return true;
    if (!ts.isCallExpression(node) || !(ts.isPropertyAccessExpression(node.expression) || ts.isElementAccessExpression(node.expression)) || !global(node.expression.expression, "document")) return false;
    const value = unwrap(node.arguments[0]);
    if (!value || !ts.isStringLiteralLike(value)) return false;
    if (member(node.expression) === "createElement") return htmlSafety.containerName(value.text);
    if (member(node.expression) !== "querySelector") return false;
    const tag = /^([a-z][a-z0-9]*)(?:[.#][a-zA-Z0-9_-]+)*$/.exec(value.text)?.[1];
    return !!tag && htmlSafety.containerName(tag);
  };
  const definitelyNonCode = input => {
    const node = unwrap(input);
    return !node || ts.isNumericLiteral(node) || ts.isBigIntLiteral(node) || [ts.SyntaxKind.NullKeyword, ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(node.kind) ||
      ts.isIdentifier(node) && node.text === "undefined" && !checker.getSymbolAtLocation(node)?.declarations?.length ||
      ts.isStringLiteralLike(node) && !node.text.trim();
  };
  for (const source of sources) {
    const add = (node, rule_id, message, remediation, start = node) => {
      findings.push({path:source.fileName, rule_id, severity:"medium", confidence:"high", category:"security",
        line_start:source.getLineAndCharacterOfPosition(start.getStart(source)).line+1,
        line_end:source.getLineAndCharacterOfPosition(Math.max(node.getStart(source),node.end-1)).line+1, message, remediation});
      if (findings.length > 5000) throw new Error("RESULT_LIMIT");
    };
    const html = (node, value, target, start, message, remediation, recognize = true) => {
      const kind = recognize && htmlSafety?.classify(value, htmlContainer(target));
      if (kind) onRecognizedHtml({ path: source.fileName, line_start: source.getLineAndCharacterOfPosition(start.getStart(source)).line + 1,
        line_end: source.getLineAndCharacterOfPosition(Math.max(node.getStart(source), node.end - 1)).line + 1, kind });
      else add(node, "security/dom-html", message, remediation, start);
    };
    const visit = (node) => {
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        if (ts.isCallExpression(node) && global(node.expression,"eval") && !definitelyNonCode(node.arguments[0])) add(node,"security/dynamic-eval",
          "A call resolves to the global eval API, which evaluates a string as code. Input trust and execution have not been established.",
          "Trace the argument. Replace evaluation with data parsing or explicit allowed operations where possible; reject unsupported input.");
        if (global(node.expression,"Function") && !(!node.arguments?.length || node.arguments.length === 1 && ts.isStringLiteralLike(unwrap(node.arguments[0])) && !unwrap(node.arguments[0]).text.trim())) add(node,"security/function-constructor",
          "A call resolves to the global Function constructor, which compiles strings as code. Input trust and execution have not been established.",
          "Use explicit functions or a fixed lookup of allowed operations. Do not compile externally supplied expressions as JavaScript.");
        if (ts.isCallExpression(node) && ["setTimeout","setInterval"].some(api => global(node.expression,api))) {
          const argument = unwrap(node.arguments[0]);
          if (argument && (ts.isStringLiteralLike(argument) || ts.isTemplateExpression(argument))) add(node,"security/string-timer",
            "A global timer receives a string expression. Browser timers can evaluate strings as code; other runtimes may reject this argument.",
            "Pass a function callback instead of a string. Keep any external values as callback data and test timer behavior in the target runtime.");
        }
        if (ts.isCallExpression(node) && (ts.isPropertyAccessExpression(node.expression) || ts.isElementAccessExpression(node.expression)) && member(node.expression)==="insertAdjacentHTML" && element(node.expression.expression)) html(node, node.arguments[1], node.expression.expression, node.expression.name ?? node.expression.argumentExpression,
          "insertAdjacentHTML is called on a statically traced DOM element. HTML input trust or sanitization has not been established.",
          "Prefer textContent or DOM construction for text. If HTML is required, review input trust and use an appropriate maintained sanitizer.");
      }
      if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsToken,ts.SyntaxKind.PlusEqualsToken].includes(node.operatorToken.kind) &&
        (ts.isPropertyAccessExpression(node.left) || ts.isElementAccessExpression(node.left)) && ["innerHTML","outerHTML"].includes(member(node.left)) && element(node.left.expression)) html(node, node.right, node.left.expression, node.left.name ?? node.left.argumentExpression,
        "HTML is assigned to a statically traced DOM element. The analyzer has not established whether the value is trusted or sanitized.",
        "Use textContent for plain text. If markup is required, review its source, sanitize untrusted HTML and verify the result in the browser.", node.operatorToken.kind === ts.SyntaxKind.EqualsToken);
      ts.forEachChild(node,visit);
    };
    visit(source);
  }
  return findings;
}
