import ts from "typescript";

const unwrap = input => {
  while (input && (ts.isParenthesizedExpression(input) || ts.isAsExpression(input) || ts.isNonNullExpression(input) || ts.isSatisfiesExpression(input))) input = input.expression;
  return input;
};
const member = node => ts.isPropertyAccessExpression(node) ? node.name.text : ts.isElementAccessExpression(node) && node.argumentExpression && ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : undefined;
const containers = new Set(["div", "p", "span", "main", "section", "article", "aside", "header", "footer", "nav", "ul", "ol", "li", "strong", "em", "b", "i", "small", "code", "pre", "h1", "h2", "h3", "h4", "h5", "h6", "br", "hr"]);

// Narrow source recognition, not execution of HTML, repository helpers or a
// sanitizer. Observations are retained separately from potential findings.
export function htmlSafetyRecognizer(sources, checker, dependencies, resolveImport) {
  const changed = new Set();
  for (const source of sources) {
    const record = node => {
      const target = ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment ? node.left :
        (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node) || ts.isDeleteExpression(node)) ? (node.operand ?? node.expression) : undefined;
      const targets = part => {
        if (!part) return;
        if (ts.isIdentifier(part)) changed.add(checker.getSymbolAtLocation(part));
        else if (ts.isArrayLiteralExpression(part)) part.elements.forEach(item => targets(ts.isSpreadElement(item) ? item.expression : item));
        else if (ts.isObjectLiteralExpression(part)) part.properties.forEach(item => targets(ts.isShorthandPropertyAssignment(item) ? item.name : ts.isPropertyAssignment(item) ? item.initializer : ts.isSpreadAssignment(item) ? item.expression : undefined));
      };
      targets(target);
      ts.forEachChild(node, record);
    };
    record(source);
  }
  const initializer = node => {
    if (!node || !ts.isIdentifier(node)) return undefined;
    const symbol = checker.getSymbolAtLocation(node), declarations = symbol?.declarations ?? [];
    if (changed.has(symbol) || declarations.length !== 1) return undefined;
    const declaration = declarations[0];
    return ts.isVariableDeclaration(declaration) && ts.isVariableDeclarationList(declaration.parent) && (declaration.parent.flags & ts.NodeFlags.Const) ? declaration.initializer : undefined;
  };
  const constant = (input, seen = new Set()) => {
    const node = unwrap(input);
    if (!node || seen.has(node) || seen.size >= 20) return undefined;
    seen = new Set(seen).add(node);
    if (ts.isStringLiteralLike(node)) return node.text.length <= 4096 ? node.text : undefined;
    if (ts.isIdentifier(node)) return constant(initializer(node), seen);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = constant(node.left, seen), right = constant(node.right, seen);
      if (left !== undefined && right !== undefined && left.length + right.length <= 4096) return left + right;
    }
    return undefined;
  };
  const purifier = (input, seen = new Set()) => {
    const node = unwrap(input);
    if (!node || seen.has(node) || seen.size >= 20) return false;
    seen = new Set(seen).add(node);
    const source = node.getSourceFile();
    const external = specifier => ["dompurify", "isomorphic-dompurify"].includes(specifier) && resolveImport(source.fileName, specifier).kind === "external";
    if (ts.isIdentifier(node)) {
      const symbol = checker.getSymbolAtLocation(node), declarations = symbol?.declarations ?? [];
      if (changed.has(symbol) || declarations.length !== 1) return false;
      const declaration = declarations[0];
      if (ts.isImportClause(declaration)) return external(declaration.parent.moduleSpecifier.text);
      return purifier(initializer(node), seen);
    }
    return ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require" && !checker.getSymbolAtLocation(node.expression)?.declarations?.length &&
      node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0]) && external(node.arguments[0].text);
  };
  const uncertain = new Set();
  for (const source of sources) {
    const mark = () => uncertain.add(source.fileName);
    const target = input => {
      const node = unwrap(input);
      return node && (purifier(node) || (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && purifier(node.expression));
    };
    const inspect = node => {
      if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment && target(node.left)) mark();
      if ((ts.isDeleteExpression(node) || ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && target(node.operand ?? node.expression)) mark();
      if (ts.isCallExpression(node)) {
        if ((ts.isPropertyAccessExpression(node.expression) || ts.isElementAccessExpression(node.expression)) && purifier(node.expression.expression) && member(node.expression) !== "sanitize") mark();
        if (node.arguments.some(argument => target(argument))) mark();
      }
      const nestedEscape = part => {
        if (!part) return false;
        if (target(part)) return true;
        if (ts.isObjectLiteralExpression(part)) return part.properties.some(property => nestedEscape(ts.isPropertyAssignment(property) ? property.initializer : ts.isShorthandPropertyAssignment(property) ? property.name : ts.isSpreadAssignment(property) ? property.expression : undefined));
        if (ts.isArrayLiteralExpression(part)) return part.elements.some(nestedEscape);
        return false;
      };
      if (ts.isCallExpression(node) && node.arguments.some(argument => nestedEscape(argument))) mark();
      if (ts.isVariableDeclaration(node) && node.initializer && (ts.isObjectLiteralExpression(unwrap(node.initializer)) || ts.isArrayLiteralExpression(unwrap(node.initializer))) && nestedEscape(unwrap(node.initializer))) mark();
      if (ts.isReturnStatement(node) && nestedEscape(node.expression) || ts.isExportAssignment(node) && nestedEscape(node.expression)) mark();
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && !ts.isIdentifier(node.left) && nestedEscape(node.right)) mark();
      if (ts.isVariableStatement(node) && node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword) && node.declarationList.declarations.some(declaration => nestedEscape(declaration.initializer))) mark();
      if (ts.isExportDeclaration(node)) {
        if (node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier) && ["dompurify", "isomorphic-dompurify"].includes(node.moduleSpecifier.text)) mark();
        if (!node.moduleSpecifier && node.exportClause && ts.isNamedExports(node.exportClause)) for (const specifier of node.exportClause.elements) {
          const symbol = checker.getExportSpecifierLocalTargetSymbol(specifier);
          if (symbol?.declarations?.some(declaration => declaration.name && purifier(declaration.name))) mark();
        }
      }
      ts.forEachChild(node, inspect);
    };
    inspect(source);
  }
  const adjacent = new Map();
  for (const edge of dependencies) { if (!adjacent.has(edge.source_path)) adjacent.set(edge.source_path, []); adjacent.get(edge.source_path).push(edge.target_path); }
  const globalUncertainty = sources.some(source => !ts.isExternalModule(source) && !source.commonJsModuleIndicator && uncertain.has(source.fileName));
  const relevant = new Map();
  const altered = path => {
    if (relevant.has(path)) return relevant.get(path);
    const queue = [path], seen = new Set();
    while (queue.length) {
      const current = queue.pop();
      if (seen.has(current)) continue;
      seen.add(current);
      if (uncertain.has(current)) { relevant.set(path, true); return true; }
      for (const target of adjacent.get(current) ?? []) queue.push(target);
    }
    relevant.set(path, false); return false;
  };
  const defaultOptions = input => {
    const node = unwrap(input);
    if (!node || !ts.isObjectLiteralExpression(node) || node.properties.length !== 1) return false;
    const property = node.properties[0];
    if (!ts.isPropertyAssignment(property) || !(ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)) || property.name.text !== "USE_PROFILES") return false;
    const profiles = unwrap(property.initializer);
    if (!profiles || !ts.isObjectLiteralExpression(profiles) || profiles.properties.length !== 1) return false;
    const html = profiles.properties[0];
    return ts.isPropertyAssignment(html) && (ts.isIdentifier(html.name) || ts.isStringLiteralLike(html.name)) && html.name.text === "html" && html.initializer.kind === ts.SyntaxKind.TrueKeyword;
  };
  const sanitized = (input, seen = new Set()) => {
    const node = unwrap(input);
    if (!node || seen.has(node) || seen.size >= 20) return false;
    seen = new Set(seen).add(node);
    if (ts.isIdentifier(node)) return sanitized(initializer(node), seen);
    return ts.isCallExpression(node) && !node.questionDotToken && (ts.isPropertyAccessExpression(node.expression) || ts.isElementAccessExpression(node.expression)) && !node.expression.questionDotToken &&
      member(node.expression) === "sanitize" && purifier(node.expression.expression) && !node.arguments.some(argument => ts.isSpreadElement(argument)) && (node.arguments.length === 1 || node.arguments.length === 2 && defaultOptions(node.arguments[1]));
  };
  const classify = (input, allowMarkup = true) => {
    if (!input || input.getSourceFile().parseDiagnostics.length) return undefined;
    const text = constant(input);
    if (text !== undefined) {
      if (!text.trim()) return "static-html";
      if (allowMarkup) {
        const remainder = text.replace(/<\/?([a-z][a-z0-9]*)\s*\/?\s*>/gi, (tag, name) => containers.has(name.toLowerCase()) ? "" : tag);
        if (!remainder.includes("<")) return "static-html";
      }
    }
    return allowMarkup && !globalUncertainty && !altered(input.getSourceFile().fileName) && sanitized(input) ? "dompurify" : undefined;
  };
  const object = (input, seen = new Set()) => {
    const node = unwrap(input);
    if (!node || seen.has(node) || seen.size >= 20) return undefined;
    if (ts.isObjectLiteralExpression(node)) return node;
    return ts.isIdentifier(node) ? object(initializer(node), new Set(seen).add(node)) : undefined;
  };
  return {
    constant,
    classify,
    jsx(attribute) {
      const opening = attribute.parent?.parent;
      if (!opening || !ts.isIdentifier(opening.tagName) || !containers.has(opening.tagName.text) || opening.attributes.properties.some(property => ts.isJsxSpreadAttribute(property))) return undefined;
      if (opening.attributes.properties.filter(property => ts.isJsxAttribute(property) && property.name.getText() === "dangerouslySetInnerHTML").length !== 1) return undefined;
      const value = attribute.initializer;
      const fields = value && ts.isJsxExpression(value) ? object(value.expression) : undefined;
      if (!fields || fields.properties.length !== 1) return undefined;
      const html = fields.properties[0];
      if (!ts.isPropertyAssignment(html) || !(ts.isIdentifier(html.name) || ts.isStringLiteralLike(html.name)) || html.name.text !== "__html") return undefined;
      return classify(html.initializer);
    },
    containerName: name => containers.has(name),
    initializer,
  };
}
