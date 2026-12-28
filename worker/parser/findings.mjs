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
export function detectSecurityFindings(sources, checker) {
  const findings = [];
  const changed = new Set();
  const changedGlobals = new Set();
  const global = (input, expected) => {
    const node = unwrap(input);
    if (!node || changedGlobals.has(expected)) return false;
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
        for (const api of ["eval","Function","setTimeout","setInterval","document"]) if (global(node.left,api)) changedGlobals.add(api);
        if (ts.isIdentifier(node.left)) {
          const symbol = checker.getSymbolAtLocation(node.left);
          if (symbol) changed.add(symbol);
        }
      }
      ts.forEachChild(node, writes);
    };
    writes(source);
  }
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
  for (const source of sources) {
    const add = (node, rule_id, message, remediation, start = node) => {
      findings.push({path:source.fileName, rule_id, severity:"medium", confidence:"high", category:"security",
        line_start:source.getLineAndCharacterOfPosition(start.getStart(source)).line+1,
        line_end:source.getLineAndCharacterOfPosition(Math.max(node.getStart(source),node.end-1)).line+1, message, remediation});
      if (findings.length > 5000) throw new Error("RESULT_LIMIT");
    };
    const visit = (node) => {
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        if (ts.isCallExpression(node) && global(node.expression,"eval")) add(node,"security/dynamic-eval",
          "A call resolves to the global eval API, which evaluates a string as code. Input trust and execution have not been established.",
          "Trace the argument. Replace evaluation with data parsing or explicit allowed operations where possible; reject unsupported input.");
        if (global(node.expression,"Function")) add(node,"security/function-constructor",
          "A call resolves to the global Function constructor, which compiles strings as code. Input trust and execution have not been established.",
          "Use explicit functions or a fixed lookup of allowed operations. Do not compile externally supplied expressions as JavaScript.");
        if (ts.isCallExpression(node) && ["setTimeout","setInterval"].some(api => global(node.expression,api))) {
          const argument = unwrap(node.arguments[0]);
          if (argument && (ts.isStringLiteralLike(argument) || ts.isTemplateExpression(argument))) add(node,"security/string-timer",
            "A global timer receives a string expression. Browser timers can evaluate strings as code; other runtimes may reject this argument.",
            "Pass a function callback instead of a string. Keep any external values as callback data and test timer behavior in the target runtime.");
        }
        if (ts.isCallExpression(node) && (ts.isPropertyAccessExpression(node.expression) || ts.isElementAccessExpression(node.expression)) && member(node.expression)==="insertAdjacentHTML" && element(node.expression.expression)) add(node,"security/dom-html",
          "insertAdjacentHTML is called on a statically traced DOM element. HTML input trust or sanitization has not been established.",
          "Prefer textContent or DOM construction for text. If HTML is required, review input trust and use an appropriate maintained sanitizer.",node.expression.name ?? node.expression.argumentExpression);
      }
      if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsToken,ts.SyntaxKind.PlusEqualsToken].includes(node.operatorToken.kind) &&
        (ts.isPropertyAccessExpression(node.left) || ts.isElementAccessExpression(node.left)) && ["innerHTML","outerHTML"].includes(member(node.left)) && element(node.left.expression)) add(node,"security/dom-html",
        "HTML is assigned to a statically traced DOM element. The analyzer has not established whether the value is trusted or sanitized.",
        "Use textContent for plain text. If markup is required, review its source, sanitize untrusted HTML and verify the result in the browser.",node.left.name ?? node.left.argumentExpression);
      ts.forEachChild(node,visit);
    };
    visit(source);
  }
  return findings;
}
