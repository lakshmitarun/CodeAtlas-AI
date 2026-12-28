import ts from "typescript";
import posix from "node:path/posix";
import { createInMemoryChecker } from "./bindings.mjs";

const methods = new Set(["get", "post", "put", "patch", "delete", "head", "options", "all"]);
const literal = (node) => node && ts.isStringLiteralLike(node) ? node.text : undefined;
const name = (node) => node && (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) ? node.text : undefined;
const targetName = (text) => typeof text === "string" && /^[A-Za-z_][A-Za-z0-9_.-]{0,199}$/.test(text) ? text : undefined;
const routeName = (text) => typeof text === "string" && text.startsWith("/") && text.length <= 500 && !/[\x00-\x1f?#]/.test(text) ? text : undefined;
const unwrap = (node) => {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isAwaitExpression(node) || ts.isSatisfiesExpression(node))) node = node.expression;
  return node;
};
const awaited = (node) => {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isAwaitExpression(node) || ts.isSatisfiesExpression(node))) {
    if (ts.isAwaitExpression(node)) return true;
    node = node.expression;
  }
  return false;
};
const isFunction = (node) => ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node);
const enclosingFunction = (node) => { for (let parent = node.parent; parent; parent = parent.parent) if (isFunction(parent)) return parent; };
const packageMember = (pkg, member) => ({ kind: "package", pkg, member });

// Bind names with the trusted compiler using an in-memory, no-lib/no-resolve host.
// This distinguishes imported clients from unrelated or shadowed lookalike names.
export function detectFlows(sources, resolveImport, dependencies, checker = createInMemoryChecker(sources)) {
  const contexts = new Map(sources.map((source) => [source.fileName, { source, exports: new Map() }]));
  const evidence = (node, ctx) => ({ path: ctx.source.fileName, line: ctx.source.getLineAndCharacterOfPosition(node.getStart(ctx.source)).line + 1 });
  const range = (node, ctx) => ({ ...evidence(node, ctx), end_line: ctx.source.getLineAndCharacterOfPosition(Math.max(node.getStart(ctx.source), node.end - 1)).line + 1 });
  const functionEvidence = (fn) => ({ ...range(fn.node, fn.ctx), name: (name(fn.node.name) ?? name(fn.node.parent?.name) ?? "Inline handler").slice(0, 200) });
  const reassigned = new Set();
  const assignments = new Map();
  for (const ctx of contexts.values()) {
    const writes = (node) => {
      const target = ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment ? node.left :
        (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator) ? node.operand : undefined;
      const record = (part, simple = false) => {
        if (ts.isIdentifier(part)) {
          const symbol = checker.getSymbolAtLocation(part);
          reassigned.add(symbol);
          if (!assignments.has(symbol)) assignments.set(symbol, []);
          assignments.get(symbol).push({ node, ctx, value: simple ? node.right : undefined, simple });
        } else if (ts.isArrayLiteralExpression(part)) for (const item of part.elements) record(ts.isSpreadElement(item) ? item.expression : item);
        else if (ts.isObjectLiteralExpression(part)) for (const item of part.properties) {
          if (ts.isShorthandPropertyAssignment(item)) record(item.name);
          else if (ts.isPropertyAssignment(item)) record(item.initializer);
          else if (ts.isSpreadAssignment(item)) record(item.expression);
        }
      };
      if (target) record(target, ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken);
      ts.forEachChild(node, writes);
    };
    writes(ctx.source);
  }
  const absent = (input) => {
    const node = unwrap(input);
    return !node || node.kind === ts.SyntaxKind.NullKeyword || ts.isIdentifier(node) && node.text === "undefined" && !checker.getSymbolAtLocation(node)?.declarations?.length;
  };
  const mergeDocuments = (values) => {
    const documents = values.filter(value => ["mongoose-document", "mongoose-query"].includes(value?.kind));
    if (!documents.length || !values.every(value => value?.kind === "absent" || ["mongoose-document", "mongoose-query"].includes(value?.kind) && value.target === documents[0].target)) return null;
    return { kind: documents.some(value => value.kind === "mongoose-query") ? "mongoose-query" : "mongoose-document", target: documents[0].target };
  };
  for (const ctx of contexts.values()) for (const statement of ctx.source.statements) {
    if (ts.isExportAssignment(statement)) ctx.exports.set("default", statement.expression);
    if (statement.modifiers?.some((item) => item.kind === ts.SyntaxKind.ExportKeyword)) {
      if (statement.modifiers.some((item) => item.kind === ts.SyntaxKind.DefaultKeyword)) ctx.exports.set("default", statement);
      else if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) ctx.exports.set(declaration.name.text, declaration.initializer);
      }
      else if (statement.name) ctx.exports.set(statement.name.text, statement);
    }
    if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const item of statement.exportClause.elements) ctx.exports.set(item.name.text, { reexport: true, specifier: literal(statement.moduleSpecifier), member: item.propertyName?.text ?? item.name.text, node: item.propertyName ?? item.name });
    }
    if (ts.isExpressionStatement(statement) && ts.isBinaryExpression(statement.expression) && statement.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const { left, right } = statement.expression;
      if (ts.isPropertyAccessExpression(left) && ts.isIdentifier(left.expression) && left.expression.text === "module" && left.name.text === "exports") ctx.exports.set("default", right);
      if (ts.isPropertyAccessExpression(left) && ts.isIdentifier(left.expression) && left.expression.text === "exports") ctx.exports.set(left.name.text, right);
    }
  }
  const imported = (specifier, member, ctx, seen) => {
    const resolved = resolveImport(ctx.source.fileName, specifier);
    if (resolved.kind !== "local") return resolved.kind === "external" ? packageMember(specifier, member) : null;
    const other = contexts.get(resolved.target);
    if (!other) return null;
    if (member === "*") return { kind: "namespace", ctx: other };
    const entry = other.exports.get(member);
    if (!entry && member === "default" && other.exports.size) return { kind: "namespace", ctx: other };
    if (entry?.reexport) {
      if (seen.has(entry) || seen.size >= 40) return null;
      seen = new Set(seen).add(entry);
      return entry.specifier ? imported(entry.specifier, entry.member, other, seen) : resolve(entry.node, other, seen);
    }
    if (!entry && member !== "default" && other.exports.has("default")) {
      const object = resolve(other.exports.get("default"), other, seen);
      if (object?.kind === "object") return resolve(object.members.get(member), object.ctx, seen);
    }
    return resolve(entry, other, seen);
  };
  const resolvedValues = new WeakMap();
  let resolutionSteps = 0;
  const resolve = (input, ctx, seen = new Set()) => {
    if (++resolutionSteps > 1000000) throw new Error("RESULT_LIMIT");
    const node = unwrap(input);
    if (!node || seen.size > 40 || seen.has(node)) return null;
    seen = new Set(seen).add(node);
    const cached = resolvedValues.get(node);
    const value = cached ?? resolveNode(node, ctx, seen);
    // Successful identities are immutable during this analysis. Do not cache
    // failures, which may be caused by a bounded/cyclic resolution path.
    if (value) resolvedValues.set(node, value);
    return awaited(input) && value?.kind === "mongoose-query" ? { kind: "mongoose-document", target: value.target } : value;
  };
  const resolveNode = (node, ctx, seen) => {
    if (isFunction(node)) return { kind: "function", node, ctx };
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind)) {
      const left = resolve(node.left, ctx, seen), right = resolve(node.right, ctx, seen);
      // Both alternatives must identify the same model/document; arbitrary
      // fallbacks must not manufacture a database binding.
      if (left?.kind === "db-model" && right?.kind === "db-model" && left.provider === "mongoose" && right.provider === "mongoose" && left.target === right.target) return right;
      return mergeDocuments([absent(node.left) ? { kind: "absent" } : left, absent(node.right) ? { kind: "absent" } : right]);
    }
    if (ts.isObjectLiteralExpression(node)) {
      const members = new Map();
      for (const property of node.properties) {
        if (ts.isSpreadAssignment(property) || property.name && ts.isComputedPropertyName(property.name)) { members.clear(); continue; }
        if (ts.isGetAccessorDeclaration(property) || ts.isSetAccessorDeclaration(property)) { members.delete(name(property.name)); continue; }
        if (ts.isPropertyAssignment(property)) members.set(name(property.name), property.initializer);
        if (ts.isShorthandPropertyAssignment(property)) members.set(property.name.text, property.name);
        if (ts.isMethodDeclaration(property)) members.set(name(property.name), property);
      }
      return { kind: "object", members, ctx };
    }
    if (ts.isIdentifier(node)) {
      const symbol = ts.isShorthandPropertyAssignment(node.parent) ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
      const declarations = symbol?.declarations ?? [];
      if (declarations.length !== 1) return null;
      const declaration = declarations[0];
      if (reassigned.has(symbol)) {
        // A local document may be loaded, then replaced by a new document of
        // the same model. Reject unknown/mixed writes and closure mutations.
        const owner = enclosingFunction(declaration), updates = assignments.get(symbol) ?? [];
        if (!ts.isVariableDeclaration(declaration) || !owner || enclosingFunction(node) !== owner || updates.length > 32 ||
          updates.some(update => !update.simple || update.ctx !== ctx || enclosingFunction(update.node) !== owner)) return null;
        const values = [{ value: declaration.initializer, node: declaration }, ...updates];
        let document, preceding = false;
        for (const update of values) {
          if (absent(update.value)) continue;
          const value = resolve(update.value, ctx, seen);
          if (value?.kind !== "mongoose-document" || document && value.target !== document.target) return null;
          document = value;
          if (update.node.pos < node.pos) preceding = true;
        }
        return preceding ? document : null;
      }
      if (ts.isImportClause(declaration)) return imported(literal(declaration.parent.moduleSpecifier), "default", ctx, seen);
      if (ts.isImportSpecifier(declaration)) return imported(literal(declaration.parent.parent.parent.moduleSpecifier), declaration.propertyName?.text ?? declaration.name.text, ctx, seen);
      if (ts.isNamespaceImport(declaration)) return imported(literal(declaration.parent.parent.moduleSpecifier), "*", ctx, seen);
      if (ts.isVariableDeclaration(declaration)) return resolve(declaration.initializer, ctx, seen);
      if (ts.isBindingElement(declaration) && ts.isVariableDeclaration(declaration.parent.parent)) {
        const object = resolve(declaration.parent.parent.initializer, ctx, seen);
        if (object?.kind === "package") return packageMember(object.pkg, name(declaration.propertyName ?? declaration.name));
        if (object?.kind === "object") return resolve(object.members.get(name(declaration.propertyName ?? declaration.name)), object.ctx, seen);
        if (object?.kind === "namespace") return resolve(object.ctx.exports.get(name(declaration.propertyName ?? declaration.name)), object.ctx, seen);
      }
      if (isFunction(declaration)) return { kind: "function", node: declaration, ctx };
      return null;
    }
    if (ts.isPropertyAccessExpression(node)) {
      const base = resolve(node.expression, ctx, seen);
      if (base?.kind === "package") {
        if (base.pkg === "mongoose" && base.member === "models" && targetName(node.name.text)) return { kind: "db-model", provider: "mongoose", target: node.name.text };
        return ["default", "*"].includes(base.member) ? packageMember(base.pkg, node.name.text) : null;
      }
      if (base?.kind === "namespace") return resolve(base.ctx.exports.get(node.name.text), base.ctx, seen);
      if (base?.kind === "object") return resolve(base.members.get(node.name.text), base.ctx, seen);
      if (base?.kind === "prisma" && targetName(node.name.text) && !node.name.text.startsWith("$")) return { kind: "db-model", provider: "prisma", target: node.name.text };
      return null;
    }
    if (ts.isElementAccessExpression(node)) {
      const base = resolve(node.expression, ctx, seen), target = targetName(literal(node.argumentExpression));
      if (base?.kind === "package" && base.pkg === "mongoose" && base.member === "models" && target) return { kind: "db-model", provider: "mongoose", target };
      return null;
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const args = node.arguments ?? [];
      if (ts.isIdentifier(node.expression) && node.expression.text === "require" && !checker.getSymbolAtLocation(node.expression)?.declarations?.length) return imported(literal(args[0]), "default", ctx, seen);
      const callee = resolve(node.expression, ctx, seen);
      if (ts.isNewExpression(node) && callee?.kind === "db-model" && callee.provider === "mongoose") return { kind: "mongoose-document", target: callee.target };
      if (callee?.kind === "package") {
        if (callee.pkg === "express" && ["default", "*", "Router"].includes(callee.member)) return { kind: "router", root: callee.member !== "Router", id: ctx.source.fileName + ":" + node.pos };
        if (callee.pkg === "@prisma/client" && callee.member === "PrismaClient") return { kind: "prisma" };
        if (callee.pkg === "@supabase/supabase-js" && callee.member === "createClient") return { kind: "supabase" };
        if (callee.pkg === "@supabase/ssr" && ["createServerClient", "createBrowserClient"].includes(callee.member)) return { kind: "supabase" };
        if (callee.pkg === "mongodb" && callee.member === "MongoClient" && ts.isNewExpression(node)) return { kind: "mongodb-client" };
        if (callee.pkg === "mongoose" && callee.member === "model") {
          const target = targetName(literal(args[0]));
          return target ? { kind: "db-model", provider: "mongoose", target } : null;
        }
      }
      // Follow only factories whose every explicit return resolves to the same
      // known client type. Never execute the factory or substitute arguments.
      if (callee?.kind === "function") {
        const returned = [];
        let invalidReturn = false;
        const addReturn = (expression) => {
          const value = absent(expression) ? { kind: "absent" } : resolve(expression, callee.ctx, seen);
          if (!value || !["absent", "prisma", "supabase", "mongodb-client", "mongodb-db", "mongoose-document", "mongoose-query"].includes(value.kind)) invalidReturn = true;
          returned.push(value);
        };
        const collect = (part) => {
          if (invalidReturn || returned.length > 40) return;
          if (part !== callee.node && isFunction(part)) return;
          if (ts.isReturnStatement(part)) addReturn(part.expression);
          ts.forEachChild(part, collect);
        };
        if (ts.isArrowFunction(callee.node) && !ts.isBlock(callee.node.body)) addReturn(callee.node.body);
        else collect(callee.node);
        if (invalidReturn || returned.length > 40) return null;
        if (returned.length && returned.every(item => item && ["prisma", "supabase", "mongodb-client", "mongodb-db"].includes(item.kind) && item.kind === returned[0]?.kind)) return returned[0];
        const document = mergeDocuments(returned);
        if (document) return callee.node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.AsyncKeyword) ? { ...document, kind: "mongoose-query" } : document;
      }
      if (ts.isPropertyAccessExpression(node.expression)) {
        const base = resolve(node.expression.expression, ctx, seen);
        if (base?.kind === "mongodb-client" && node.expression.name.text === "connect") return base;
        if (base?.kind === "mongodb-client" && node.expression.name.text === "db") return { kind: "mongodb-db" };
        if (base?.kind === "package" && base.pkg === "mongodb" && base.member === "MongoClient" && node.expression.name.text === "connect") return { kind: "mongodb-client" };
        if (base?.kind === "mongodb-db" && node.expression.name.text === "collection") return { kind: "db-model", provider: "mongodb", target: targetName(literal(args[0])) };
        if (base?.kind === "db-model" && base.provider === "mongoose" && ["findOne", "findById", "findOneAndUpdate", "findByIdAndUpdate", "create"].includes(node.expression.name.text) && !args.some((arg) => ts.isArrayLiteralExpression(arg))) {
          if (node.expression.name.text === "create" && args.length !== 1) return null;
          const options = args[2];
          if (node.expression.name.text !== "create" && options && !absent(options)) {
            if (!ts.isObjectLiteralExpression(options) || options.properties.some(property =>
              !ts.isPropertyAssignment(property) || ts.isComputedPropertyName(property.name) ||
              ["lean", "rawResult", "includeResultMetadata"].includes(name(property.name)) && property.initializer.kind !== ts.SyntaxKind.FalseKeyword && !absent(property.initializer))) return null;
          }
          return { kind: "mongoose-query", target: base.target };
        }
        if (base?.kind === "mongoose-query" && ["select", "populate", "session", "exec", "orFail", "sort"].includes(node.expression.name.text)) return base;
        if (base?.kind === "supabase" && node.expression.name.text === "from") return { kind: "db-query", target: targetName(literal(args[0])) };
        if (base?.kind === "db-query" && ["select", "insert", "update", "delete", "upsert", "eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "is", "in", "contains", "containedBy", "overlaps", "match", "not", "or", "filter", "order", "limit", "range", "single", "maybeSingle", "abortSignal", "throwOnError"].includes(node.expression.name.text)) return { ...base, write: base.write || ["insert", "update", "delete", "upsert"].includes(node.expression.name.text) };
        if (base?.kind === "router" && node.expression.name.text === "route") return { kind: "route-builder", router: base, route: routeName(literal(args[0])) };
        if (base?.kind === "route-builder" && methods.has(node.expression.name.text)) return base;
      }
    }
    return null;
  };

  const output = { version: 1, routes: [], operations: [], links: [], unresolved_routes: 0, unresolved_database_calls: 0 };
  const routes = [], mounts = [], routers = new Map(), spans = new Map(), operationNodes = new Map();
  const dbMethods = {
    prisma: new Set(["findMany", "findUnique", "findFirst", "findUniqueOrThrow", "findFirstOrThrow", "create", "createMany", "update", "updateMany", "delete", "deleteMany", "upsert", "count", "aggregate", "groupBy"]),
    mongoose: new Set(["find", "findOne", "findById", "create", "insertMany", "updateOne", "updateMany", "replaceOne", "findOneAndReplace", "findOneAndUpdate", "findByIdAndUpdate", "deleteOne", "deleteMany", "findOneAndDelete", "findByIdAndDelete", "countDocuments", "estimatedDocumentCount", "distinct", "exists", "bulkWrite", "aggregate"]),
    mongodb: new Set(["find", "findOne", "insertOne", "insertMany", "updateOne", "updateMany", "replaceOne", "findOneAndUpdate", "findOneAndReplace", "findOneAndDelete", "deleteOne", "deleteMany", "countDocuments", "estimatedDocumentCount", "distinct", "bulkWrite", "aggregate"]),
  };
  for (const ctx of contexts.values()) {
    const visit = (node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const method = node.expression.name.text;
        const base = resolve(node.expression.expression, ctx);
        if (base?.kind === "router" || base?.kind === "route-builder") {
          const router = base.router ?? base;
          routers.set(router.id, router);
          if (methods.has(method)) {
            const path = base.kind === "route-builder" ? base.route : routeName(literal(node.arguments[0]));
            if (!path) output.unresolved_routes++;
            else {
              const handlers = (base.kind === "route-builder" ? node.arguments : node.arguments.slice(1)).map((arg) => resolve(arg, ctx)).filter((item) => item?.kind === "function");
              routes.push({ router: router.id, framework: "express", method: method.toUpperCase(), route: path, ...range(node, ctx), handlers });
            }
          } else if (method === "use") {
            const prefix = routeName(literal(node.arguments[0]));
            const args = prefix ? node.arguments.slice(1) : node.arguments;
            for (const arg of args) {
              const child = resolve(arg, ctx);
              if (child?.kind !== "router") continue;
              routers.set(child.id, child);
              if (prefix || literal(node.arguments[0]) === undefined && args[0] === arg) mounts.push({ parent: router.id, child: child.id, prefix: prefix ?? "", ...evidence(node, ctx) });
              else output.unresolved_routes++;
            }
          }
        }
        let provider, target;
        if (base?.kind === "db-model" && dbMethods[base.provider].has(method)) { provider = base.provider; target = base.target; }
        if (base?.kind === "mongoose-document" && ["save", "deleteOne", "updateOne", "replaceOne"].includes(method)) { provider = "mongoose"; target = base.target; }
        if (base?.kind === "db-query" && ["select", "insert", "update", "delete", "upsert"].includes(method) && !(method === "select" && base.write)) { provider = "supabase"; target = base.target; }
        if (provider && target) {
          const id = `db-${output.operations.length}`;
          let returning = false, current = node;
          while (current.parent && ts.isPropertyAccessExpression(current.parent) && current.parent.expression === current && current.parent.parent && ts.isCallExpression(current.parent.parent)) {
            if (current.parent.name.text === "select") returning = true;
            current = current.parent.parent;
          }
          output.operations.push({ id, provider, target, operation: method, confidence: "high", ...range(node.expression.name, ctx), end_line: range(node, ctx).end_line,
            ...(provider === "supabase" && method !== "select" ? { returns_rows: returning } : {}) });
          operationNodes.set(id, node);
        }
        else if (provider || base?.kind === "supabase" && ["rpc", "from"].includes(method) && !targetName(literal(node.arguments[0])) || base?.kind === "mongodb-db" && method === "collection" && !targetName(literal(node.arguments[0]))) output.unresolved_database_calls++;
      }
      ts.forEachChild(node, visit);
    };
    visit(ctx.source);
    const match = /^(?:src\/)?app\/(.*\/)?route\.[cm]?[jt]s$/.exec(ctx.source.fileName);
    if (match) {
      const segments = (match[1] ?? "").split("/").filter(Boolean);
      if (segments.some((segment) => segment.startsWith("@") || /^\(\./.test(segment))) { output.unresolved_routes++; continue; }
      const route = "/" + segments.filter((segment) => !/^\([^)]*\)$/.test(segment)).join("/");
      for (const [method, entry] of ctx.exports) if (methods.has(method.toLowerCase()) && method === method.toUpperCase() && method !== "ALL") {
        const handler = entry?.reexport ? entry.specifier ? imported(entry.specifier, entry.member, ctx, new Set()) : resolve(entry.node, ctx) : resolve(entry, ctx);
        if (handler?.kind === "function") routes.push({ framework: "next-app", method, route, ...range(handler.node, handler.ctx), handlers: [handler] });
        else output.unresolved_routes++;
      }
    }
    if (output.operations.length > 4000 || routes.length > 2000 || mounts.length > 2000) throw new Error("RESULT_LIMIT");
  }
  const prefixes = (router, seen = new Set()) => {
    if (seen.has(router) || seen.size >= 8) return [];
    if (routers.get(router)?.root) return [{ prefix: "", chain: [] }];
    seen = new Set(seen).add(router);
    const found = [];
    for (const mount of mounts) if (mount.child === router) for (const parent of prefixes(mount.parent, seen)) {
      if (found.length >= 30) throw new Error("RESULT_LIMIT");
      found.push({ prefix: parent.prefix + mount.prefix, chain: [...parent.chain, { path: mount.path, line: mount.line }] });
    }
    return found;
  };
  for (const route of routes) {
    const roots = route.framework === "next-app" ? [{ prefix: "", chain: [] }] : prefixes(route.router);
    for (const root of roots.length ? roots : [{ prefix: "", chain: [] }]) {
      const id = `route-${output.routes.length}`;
      const mounted = route.framework === "next-app" || roots.length > 0;
      output.routes.push({ id, framework: route.framework, method: route.method, route: posix.join(root.prefix || "/", route.route), path: route.path, line: route.line, end_line: route.end_line,
        mounted, mount_evidence: root.chain, handler_paths: [...new Set(route.handlers.map((handler) => handler.ctx.source.fileName))].slice(0, 30), handlers: route.handlers.map(functionEvidence).slice(0, 30), confidence: mounted ? "high" : "medium" });
      spans.set(id, { handlers: route.handlers, chain: root.chain });
    }
    if (output.routes.length > 2000) throw new Error("RESULT_LIMIT");
  }
  const adjacent = new Map();
  for (const edge of dependencies) { if (!adjacent.has(edge.source_path)) adjacent.set(edge.source_path, []); adjacent.get(edge.source_path).push(edge); }
  const dbByFile = new Map();
  for (const operation of output.operations) { if (!dbByFile.has(operation.path)) dbByFile.set(operation.path, []); dbByFile.get(operation.path).push(operation); }
  for (const route of output.routes) {
    const { handlers, chain: mountEvidence } = spans.get(route.id), emitted = new Set();
    const callable = new Map(), calls = handlers.map((handler) => ({ ...handler, chain: [], trace: [{kind:"handler", ...functionEvidence(handler)}] }));
    while (calls.length) {
      const handler = calls.shift();
      if (callable.has(handler.node)) continue;
      callable.set(handler.node, handler);
      const visitCalls = (node) => {
        if (node !== handler.node && isFunction(node)) return;
        if (ts.isCallExpression(node)) {
          const called = resolve(node.expression, handler.ctx);
          if (called?.kind === "function" && handler.chain.length < 6) calls.push({ ...called, chain: [...handler.chain, evidence(node, handler.ctx)], trace: [...handler.trace,
            {kind:"call", ...range(node, handler.ctx), name: functionEvidence(called).name}, {kind:"function", ...functionEvidence(called)}] });
        }
        ts.forEachChild(node, visitCalls);
      };
      visitCalls(handler.node);
      if (callable.size > 1000 || calls.length > 20000) throw new Error("RESULT_LIMIT");
    }
    for (const operation of output.operations) {
      const node = operationNodes.get(operation.id);
      let parent = node.parent;
      while (parent && !isFunction(parent)) parent = parent.parent;
      const called = callable.get(parent);
      if (!called) continue;
      emitted.add(operation.id);
      output.links.push({ route_id: route.id, operation_id: operation.id, basis: called.chain.length ? "handler-call" : "handler-body", confidence: "high",
        evidence: [{ path: route.path, line: route.line }, ...mountEvidence, ...called.chain, { path: operation.path, line: operation.line }],
        trace: [...called.trace, {kind:"database", path:operation.path, line:operation.line, end_line:operation.end_line, name:`${operation.target}.${operation.operation}`.slice(0,200)}] });
    }
    const queue = handlers.map((handler) => ({ path: handler.ctx.source.fileName, chain: [] })), visited = new Set();
    while (queue.length) {
      const current = queue.shift();
      if (visited.has(current.path)) continue;
      visited.add(current.path);
      for (const operation of dbByFile.get(current.path) ?? []) {
        // A different function in the same file is not evidence of a handler call.
        if (!current.chain.length || emitted.has(operation.id)) continue;
        emitted.add(operation.id);
        output.links.push({ route_id: route.id, operation_id: operation.id, basis: "import-reachability", confidence: "low",
          evidence: [{ path: route.path, line: route.line }, ...mountEvidence, ...current.chain, { path: operation.path, line: operation.line }] });
      }
      if (current.chain.length < 6) for (const edge of adjacent.get(current.path) ?? []) queue.push({ path: edge.target_path, chain: [...current.chain, { path: edge.source_path, line: edge.evidence_line }] });
      if (output.links.length > 8000) throw new Error("RESULT_LIMIT");
    }
  }
  return output;
}
