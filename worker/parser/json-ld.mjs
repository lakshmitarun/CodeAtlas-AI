import ts from "typescript";

const unwrap = (input) => {
  let node = input;
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node))) node = node.expression;
  return node;
};
const property = (node) => ts.isPropertyAccessExpression(node) ? node.name.text : ts.isElementAccessExpression(node) && node.argumentExpression && ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : undefined;
const literal = (node) => node && ts.isStringLiteralLike(node) ? node.text : undefined;

export function jsonLdRecognizer(sources, checker, dependencies = []) {
  const globalName = (input, expected, seen = new Set()) => {
    const node = unwrap(input);
    if (!node || seen.has(node) || seen.size >= 20) return false;
    seen = new Set(seen).add(node);
    if (ts.isIdentifier(node)) {
      const declarations = checker.getSymbolAtLocation(node)?.declarations ?? [];
      if (!declarations.length) return node.text === expected;
      // A constant global-object cache alias is not itself a builtin mutation.
      // Trace it so writes to JSON/String through that alias are still detected.
      if (["globalThis", "window", "self"].includes(expected) && declarations.length === 1) {
        const declaration = declarations[0];
        return ts.isVariableDeclaration(declaration) && ts.isVariableDeclarationList(declaration.parent) && !!(declaration.parent.flags & ts.NodeFlags.Const) && globalName(declaration.initializer, expected, seen);
      }
      return false;
    }
    return (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && property(node) === expected &&
      ["globalThis", "window", "self"].some(name => globalName(node.expression, name, seen));
  };
  const globalObject = (node) => ["globalThis", "window", "self"].some(name => globalName(node, name));
  const member = (node, name) => !!node && (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && property(node) === name;
  const builtinObject = (node) => globalName(node, "JSON") || globalName(node, "String") || member(node, "prototype") && globalName(node.expression, "String");
  const builtinTarget = (node) => builtinObject(node) || !!node && ts.isElementAccessExpression(node) && (!node.argumentExpression || !ts.isStringLiteralLike(node.argumentExpression)) && globalObject(node.expression) || member(node, "stringify") && globalName(node.expression, "JSON") ||
    (member(node, "replace") || member(node, "replaceAll")) && member(node.expression, "prototype") && globalName(node.expression.expression, "String");
  const uncertainFiles = new Set();
  for (const source of sources) {
    const mark = () => uncertainFiles.add(source.fileName);
    const visit = (node) => {
      if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment && builtinTarget(unwrap(node.left))) mark();
      if ((ts.isDeleteExpression(node) || ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && builtinTarget(unwrap(ts.isDeleteExpression(node) ? node.expression : node.operand))) mark();
      // Passing built-in objects to unknown code, or aliasing them, prevents
      // this narrow recognizer from relying on their standard behavior.
      if (ts.isCallExpression(node) && node.arguments.some((argument) => builtinObject(unwrap(argument)) || globalObject(unwrap(argument)))) mark();
      if (ts.isVariableDeclaration(node) && (builtinObject(unwrap(node.initializer)) || globalObject(node.initializer) && !(node.parent.flags & ts.NodeFlags.Const))) mark();
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  const adjacent = new Map();
  for (const edge of dependencies) {
    if (!adjacent.has(edge.source_path)) adjacent.set(edge.source_path, []);
    adjacent.get(edge.source_path).push(edge.target_path);
  }
  const globalScriptUncertainty = sources.some(source => !ts.isExternalModule(source) && uncertainFiles.has(source.fileName));
  const uncertainty = new Map();
  const hasRelevantMutation = (path) => {
    if (uncertainty.has(path)) return uncertainty.get(path);
    const queue = [path], seen = new Set();
    while (queue.length) {
      const current = queue.pop();
      if (seen.has(current)) continue;
      seen.add(current);
      if (uncertainFiles.has(current)) { uncertainty.set(path, true); return true; }
      for (const target of adjacent.get(current) ?? []) if (!seen.has(target)) queue.push(target);
    }
    uncertainty.set(path, false); return false;
  };
  return (attribute) => {
    if (globalScriptUncertainty || hasRelevantMutation(attribute.getSourceFile().fileName) || attribute.getSourceFile().parseDiagnostics.length) return false;
    const opening = attribute.parent?.parent;
    if (!opening || !(ts.isJsxOpeningElement(opening) || ts.isJsxSelfClosingElement(opening)) || !ts.isIdentifier(opening.tagName) || opening.tagName.text !== "script") return false;
    const attributes = opening.attributes.properties;
    if (attributes.some((item) => ts.isJsxSpreadAttribute(item))) return false;
    const types = attributes.filter((item) => ts.isJsxAttribute(item) && item.name.getText() === "type");
    const html = attributes.filter((item) => ts.isJsxAttribute(item) && item.name.getText() === "dangerouslySetInnerHTML");
    if (types.length !== 1 || html.length !== 1 || html[0] !== attribute) return false;
    const type = types[0].initializer;
    const mediaType = type && ts.isJsxExpression(type) ? literal(unwrap(type.expression)) : literal(type);
    if (mediaType !== "application/ld+json") return false;
    const initializer = attribute.initializer;
    const object = initializer && ts.isJsxExpression(initializer) ? unwrap(initializer.expression) : undefined;
    if (!object || !ts.isObjectLiteralExpression(object) || object.properties.length !== 1) return false;
    const assignment = object.properties[0];
    if (!ts.isPropertyAssignment(assignment) || !(ts.isIdentifier(assignment.name) || ts.isStringLiteralLike(assignment.name)) || assignment.name.text !== "__html") return false;
    const escaped = unwrap(assignment.initializer);
    if (!escaped || !ts.isCallExpression(escaped) || escaped.questionDotToken || escaped.arguments.length !== 2 || !ts.isPropertyAccessExpression(escaped.expression) || escaped.expression.questionDotToken) return false;
    const method = escaped.expression.name.text;
    if (method !== "replace" && method !== "replaceAll") return false;
    // Compare the decoded string value: "\u003c" (a literal '<') must fail,
    // while "\\u003c" (six JSON escape characters) can qualify.
    if (!/^\\u003[cC]$/.test(literal(escaped.arguments[1]) ?? "")) return false;
    const search = escaped.arguments[0];
    const globalLessThan = ts.isRegularExpressionLiteral(search) && ["/</g", "/</gu"].includes(search.text);
    if (!globalLessThan && !(method === "replaceAll" && literal(search) === "<")) return false;
    const serialized = unwrap(escaped.expression.expression);
    if (!serialized || !ts.isCallExpression(serialized) || serialized.questionDotToken || serialized.arguments.length !== 1 || !ts.isPropertyAccessExpression(serialized.expression) || serialized.expression.questionDotToken || serialized.expression.name.text !== "stringify" || !globalName(serialized.expression.expression, "JSON")) return false;
    return true;
  };
}
