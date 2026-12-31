import ts from "typescript";

export const nodeSecurityChecks = ["security/shell-command", "security/tls-verification"];
const unwrap = input => {
  let node = input;
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node))) node = node.expression;
  return node;
};
const member = node => ts.isPropertyAccessExpression(node) ? node.name.text : ts.isElementAccessExpression(node) && node.argumentExpression && ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : undefined;
const assignment = node => ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment;

// Binding recognition only. No child process, TLS connection or repository code
// is executed. Unsupported wrappers and uncertain mutations remain uncovered.
export function detectNodeSecurityFindings(sources, checker, resolveImport, dependencies = []) {
  const changed = new Set(), mutatedObjects = new Set(), moduleWrites = new Map();
  const symbol = node => checker.getSymbolAtLocation(node);
  const unbound = node => (symbol(node)?.declarations ?? []).every(d => ts.isIdentifier(d) &&
    (ts.isPropertyAccessExpression(d.parent) || ts.isElementAccessExpression(d.parent)) && d.parent.expression === d);
  const initializer = node => {
    const s = symbol(node), declarations = s?.declarations ?? [];
    if (changed.has(s) || declarations.length !== 1) return;
    const d = declarations[0];
    if (ts.isVariableDeclaration(d) && ts.isVariableDeclarationList(d.parent) && (d.parent.flags & ts.NodeFlags.Const)) return d.initializer;
  };
  const moduleName = (literal, source) => {
    if (!literal || !ts.isStringLiteralLike(literal) || resolveImport(source.fileName, literal.text).kind !== "external") return;
    const name = literal.text.replace(/^node:/, "");
    return ["child_process", "https", "tls"].includes(name) ? name : undefined;
  };
  const identity = (input, seen = new Set()) => {
    const node = unwrap(input);
    if (!node || seen.has(node) || seen.size >= 20) return;
    seen = new Set(seen).add(node);
    if (ts.isIdentifier(node)) {
      const s = symbol(node), declarations = s?.declarations ?? [];
      if (changed.has(s) || declarations.length !== 1) return;
      const d = declarations[0];
      if (ts.isImportSpecifier(d) && !d.isTypeOnly && !d.parent.parent.isTypeOnly) {
        const mod = moduleName(d.parent.parent.parent.moduleSpecifier, d.getSourceFile());
        if (mod) return `${mod}.${(d.propertyName ?? d.name).text}`;
      }
      if (ts.isNamespaceImport(d) && !d.parent.isTypeOnly || ts.isImportClause(d) && !d.isTypeOnly) {
        const declaration = ts.isNamespaceImport(d) ? d.parent.parent : d.parent;
        const mod = moduleName(declaration.moduleSpecifier, d.getSourceFile());
        if (mod) return mod;
      }
      if (ts.isBindingElement(d) && !d.dotDotDotToken && !d.initializer && ts.isObjectBindingPattern(d.parent) && ts.isVariableDeclaration(d.parent.parent) &&
          ts.isVariableDeclarationList(d.parent.parent.parent) && (d.parent.parent.parent.flags & ts.NodeFlags.Const)) {
        const parent = identity(d.parent.parent.initializer, seen);
        const key = d.propertyName ?? d.name;
        if (parent && !parent.includes(".") && (ts.isIdentifier(key) || ts.isStringLiteralLike(key))) return `${parent}.${key.text}`;
      }
      return identity(initializer(node), seen);
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require" && unbound(node.expression) && node.arguments.length === 1) return moduleName(node.arguments[0], node.getSourceFile());
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const parent = identity(node.expression, seen), key = member(node);
      if (parent && !parent.includes(".") && key) return `${parent}.${key}`;
    }
  };
  const objectRoot = input => {
    let node = unwrap(input);
    while (node && (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))) node = unwrap(node.expression);
    return node && ts.isIdentifier(node) ? symbol(node) : undefined;
  };
  const invalidateObject = input => {
    let node = unwrap(input);
    const seen = new Set();
    while (node && seen.size < 20) {
      const s = objectRoot(node);
      if (!s || seen.has(s)) break;
      seen.add(s); mutatedObjects.add(s);
      const d = s.declarations?.[0];
      node = d && ts.isVariableDeclaration(d) ? unwrap(d.initializer) : undefined;
    }
  };
  const walk = (node, visitor) => { visitor(node); ts.forEachChild(node, child => walk(child, visitor)); };
  // First invalidate reassigned bindings and directly mutated object aliases.
  for (const source of sources) walk(source, node => {
    const target = assignment(node) ? unwrap(node.left) : (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator) ? unwrap(node.operand) : ts.isDeleteExpression(node) ? unwrap(node.expression) : undefined;
    if (target && ts.isIdentifier(target)) changed.add(symbol(target));
    else if (target) invalidateObject(target);
  });
  const recordWrite = (source, id) => {
    if (!id) return;
    if (!moduleWrites.has(source.fileName)) moduleWrites.set(source.fileName, new Set());
    moduleWrites.get(source.fileName).add(id.split(".")[0]);
  };
  // A changed/escaped builtin namespace makes its API identity uncertain within
  // that file and its importers, without poisoning unrelated test modules.
  for (const source of sources) walk(source, node => {
    const target = assignment(node) ? unwrap(node.left) : (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator) ? unwrap(node.operand) : ts.isDeleteExpression(node) ? unwrap(node.expression) : undefined;
    if (target && (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target))) recordWrite(source, identity(target.expression));
    if (ts.isCallExpression(node) && !identity(node.expression) &&
        (ts.isPropertyAccessExpression(node.expression) || ts.isElementAccessExpression(node.expression))) invalidateObject(node.expression.expression);
    if (ts.isCallExpression(node)) for (const arg of node.arguments) {
      const id = identity(arg);
      if (id && !id.includes(".")) recordWrite(source, id);
      // An object passed to unknown code could have been modified. Treat aliased
      // option objects conservatively; inline objects remain inspectable.
      const value = unwrap(arg);
      if (value && ts.isIdentifier(value) && !identity(node.expression)) invalidateObject(value);
    }
  });
  const adjacent = new Map();
  for (const edge of dependencies) {
    if (!adjacent.has(edge.source_path)) adjacent.set(edge.source_path, []);
    adjacent.get(edge.source_path).push(edge.target_path);
  }
  const mutationCache = new Map();
  const altered = (path, mod) => {
    const key = `${path}:${mod}`;
    if (mutationCache.has(key)) return mutationCache.get(key);
    const queue = [path], seen = new Set();
    while (queue.length) {
      const current = queue.pop();
      if (seen.has(current)) continue;
      seen.add(current);
      if (moduleWrites.get(current)?.has(mod)) { mutationCache.set(key, true); return true; }
      queue.push(...(adjacent.get(current) ?? []));
    }
    mutationCache.set(key, false); return false;
  };
  const constant = (input, seen = new Set()) => {
    const node = unwrap(input);
    if (!node || seen.has(node) || seen.size >= 20) return;
    seen = new Set(seen).add(node);
    if (ts.isStringLiteralLike(node)) return node.text.length <= 4096 ? node.text : undefined;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (ts.isIdentifier(node)) return constant(initializer(node), seen);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = constant(node.left, seen), right = constant(node.right, seen);
      if (typeof left === "string" && typeof right === "string" && left.length + right.length <= 4096) return left + right;
    }
  };
  const missing = Symbol("absent-option");
  const readOption = (input, key, seen = new Set()) => {
    const node = unwrap(input);
    if (!node || seen.has(node) || seen.size >= 20) return;
    seen = new Set(seen).add(node);
    if (ts.isIdentifier(node)) return mutatedObjects.has(symbol(node)) ? undefined : readOption(initializer(node), key, seen);
    if (!ts.isObjectLiteralExpression(node)) return;
    let value = missing;
    for (const property of node.properties) {
      if (ts.isSpreadAssignment(property)) {
        const spread = readOption(property.expression, key, seen);
        if (spread !== missing) value = spread;
        continue;
      }
      const name = property.name;
      const field = name && (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) ? name.text : name && ts.isComputedPropertyName(name) ? constant(name.expression) : undefined;
      if (field === undefined) { value = undefined; continue; }
      if (field === key) value = ts.isPropertyAssignment(property) ? constant(property.initializer) : ts.isShorthandPropertyAssignment(property) ? constant(property.name) : undefined;
    }
    return value;
  };
  const option = (input, key) => { const value = readOption(input,key); return value === missing ? undefined : value; };
  const findings = [];
  const add = (source, node, rule, message, remediation) => {
    findings.push({path:source.fileName,rule_id:rule,severity:"medium",confidence:"high",category:"security",
      line_start:source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
      line_end:source.getLineAndCharacterOfPosition(Math.max(node.getStart(source),node.end - 1)).line + 1,message,remediation});
    if (findings.length > 5000) throw new Error("RESULT_LIMIT");
  };
  for (const source of sources) {
    if (source.parseDiagnostics?.length) continue;
    walk(source, node => {
      if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return;
      const id = identity(node.expression), args = node.arguments ?? [];
      if (!id || altered(source.fileName, id.split(".")[0])) return;
      if (ts.isCallExpression(node) && /^child_process\.(exec|execSync)$/.test(id) && args[0] && typeof constant(args[0]) !== "string") {
        add(source,node,"security/shell-command","A recognized Node.js exec API receives a command that is not a recognized constant string. Input control has not been established.","Trace the command input. Prefer a fixed executable with separate validated arguments and no shell when that preserves the required behavior.");
      }
      // Inspect only documented option positions; a payload object in the argv
      // position is not an options object. Unknown shell settings are uncovered.
      if (ts.isCallExpression(node) && /^child_process\.(spawn|spawnSync|execFile|execFileSync)$/.test(id) && args[0]) {
        const second = unwrap(args[1]);
        const argv = second && ts.isArrayLiteralExpression(second) ? second : undefined;
        const options = argv ? args[2] : option(args[1],"shell") !== undefined ? args[1] : args[2] ?? args[1];
        const shell = option(options,"shell");
        if ((shell === true || typeof shell === "string" && shell.length > 0) &&
            (typeof constant(args[0]) !== "string" || argv?.elements.some(arg => typeof constant(arg) !== "string") || args[2] && !argv)) {
          add(source,node,"security/shell-command","A recognized Node.js child-process API enables a shell and receives a nonconstant executable or argument. Input control has not been established.","Review the executable and arguments. Use the default shell-free execution with a fixed executable and validated arguments where possible.");
        }
      }
      const tlsApi = ts.isCallExpression(node) && ["https.request","https.get","tls.connect"].includes(id) || ts.isNewExpression(node) && id === "https.Agent";
      if (tlsApi) {
        const positions = id === "https.Agent" ? [0] : id === "tls.connect" ? [0,1,2] : [0,1];
        if (positions.some(index => option(args[index],"rejectUnauthorized") === false)) add(source,node,"security/tls-verification",
          "A recognized Node.js HTTPS/TLS client explicitly sets rejectUnauthorized to false, disabling normal server certificate verification.",
          "Review the deployment context. Keep certificate verification enabled and configure the trusted CA for private or development certificates; test both trusted and rejected certificates.");
      }
    });
  }
  return findings;
}
