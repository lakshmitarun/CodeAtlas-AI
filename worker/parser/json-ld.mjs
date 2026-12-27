import ts from "typescript";

const unwrap = (input) => {
  let node = input;
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node))) node = node.expression;
  return node;
};
const property = (node) => ts.isPropertyAccessExpression(node) ? node.name.text : ts.isElementAccessExpression(node) && node.argumentExpression && ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : undefined;
const literal = (node) => node && ts.isStringLiteralLike(node) ? node.text : undefined;

export function jsonLdRecognizer(sources, checker) {
  const globalName = (input, expected) => {
    const node = unwrap(input);
    if (!node) return false;
    if (ts.isIdentifier(node)) return node.text === expected && !checker.getSymbolAtLocation(node)?.declarations?.length;
    return (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && property(node) === expected &&
      ["globalThis", "window", "self"].some(name => globalName(node.expression, name));
  };
  const member = (node, name) => !!node && (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && property(node) === name;
  const builtinObject = (node) => globalName(node, "JSON") || globalName(node, "String") || member(node, "prototype") && globalName(node.expression, "String");
  const builtinTarget = (node) => builtinObject(node) || member(node, "stringify") && globalName(node.expression, "JSON") ||
    (member(node, "replace") || member(node, "replaceAll")) && member(node.expression, "prototype") && globalName(node.expression.expression, "String");
  let builtinChanged = false;
  for (const source of sources) {
    const visit = (node) => {
      if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment && builtinTarget(unwrap(node.left))) builtinChanged = true;
      if ((ts.isDeleteExpression(node) || ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && builtinTarget(unwrap(ts.isDeleteExpression(node) ? node.expression : node.operand))) builtinChanged = true;
      // Passing built-in objects to unknown code, or aliasing them, prevents
      // this narrow recognizer from relying on their standard behavior.
      if (ts.isCallExpression(node) && node.arguments.some((argument) => builtinObject(unwrap(argument)))) builtinChanged = true;
      if (ts.isVariableDeclaration(node) && (builtinObject(unwrap(node.initializer)) || ["globalThis", "window", "self"].some(name => globalName(node.initializer, name)))) builtinChanged = true;
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return (attribute) => {
    if (builtinChanged || attribute.getSourceFile().parseDiagnostics.length) return false;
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
