import ts from "typescript";
import { createInMemoryChecker } from "./bindings.mjs";

const methods = new Set(["get", "post", "put", "patch", "delete", "head", "options", "all"]);
const literal = (node) => node && ts.isStringLiteralLike(node) ? node.text : undefined;
const name = (node) => node && (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) ? node.text : undefined;
const targetName = (text) => typeof text === "string" && /^[A-Za-z_][A-Za-z0-9_.-]{0,199}$/.test(text) ? text : undefined;
const routeName = (text) => typeof text === "string" && text.startsWith("/") && text.length <= 500 && !/[\x00-\x1f?#]/.test(text) ? text : undefined;
const joinRoute=(prefix,path)=>prefix.replace(/\/$/,'')+'/'+path.replace(/^\//,'');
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
export function detectFlows(sources, resolveImport, dependencies, checker = createInMemoryChecker(sources), prismaDatabase=()=>undefined) {
  const contexts = new Map(sources.map((source) => [source.fileName, { source, exports: new Map() }]));
  const evidence = (node, ctx) => ({ path: ctx.source.fileName, line: ctx.source.getLineAndCharacterOfPosition(node.getStart(ctx.source)).line + 1 });
  const range = (node, ctx) => ({ ...evidence(node, ctx), end_line: ctx.source.getLineAndCharacterOfPosition(Math.max(node.getStart(ctx.source), node.end - 1)).line + 1 });
  const functionEvidence = (fn) => ({ ...range(fn.node, fn.ctx), name: (name(fn.node.name) ?? name(fn.node.parent?.name) ?? fn.label ?? "Inline handler").slice(0, 200) });
  const reassigned = new Set();
  const assignments = new Map();
  const memberWrites = [], arrayMutationCalls = [], argumentCalls = [];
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
      if(target && (ts.isPropertyAccessExpression(target)||ts.isElementAccessExpression(target))) memberWrites.push({base:target.expression,member:ts.isPropertyAccessExpression(target)?target.name.text:literal(target.argumentExpression)??"*",value:node.right,ctx,simple:ts.isBinaryExpression(node)&&node.operatorToken.kind===ts.SyntaxKind.EqualsToken});
      if(ts.isDeleteExpression(node)&&(ts.isPropertyAccessExpression(node.expression)||ts.isElementAccessExpression(node.expression)))memberWrites.push({base:node.expression.expression,member:ts.isPropertyAccessExpression(node.expression)?node.expression.name.text:literal(node.expression.argumentExpression)??"*",ctx,simple:false});
      if(ts.isCallExpression(node)) {
        argumentCalls.push({node,ctx});
        if(ts.isPropertyAccessExpression(node.expression)&&["push","unshift","splice","fill","copyWithin"].includes(node.expression.name.text))arrayMutationCalls.push({base:node.expression.expression,ctx});
      }
      ts.forEachChild(node, writes);
    };
    writes(ctx.source);
  }
  const absent = (input) => {
    const node = unwrap(input);
    return !node || node.kind === ts.SyntaxKind.NullKeyword || ts.isIdentifier(node) && node.text === "undefined" && !checker.getSymbolAtLocation(node)?.declarations?.length;
  };
  const mongooseDocumentThenable = value => ["mongoose-query","mongoose-promise"].includes(value?.kind);
  const mongooseArrayThenable = value => ["mongoose-array-query","mongoose-array-promise"].includes(value?.kind);
  const mongooseThenable = value => mongooseDocumentThenable(value)||mongooseArrayThenable(value);
  const fulfillmentValue = value => mongooseArrayThenable(value) ? {kind:"array",element:value.documents?{kind:"mongoose-document",target:value.target}:null,node:value.node,ctx:value.ctx} : {kind:"mongoose-document",target:value.target};
  const mergeDocuments = (values) => {
    const documents = values.filter(value => value?.kind==="mongoose-document"||mongooseDocumentThenable(value));
    if (!documents.length || !values.every(value => value?.kind === "absent" || (value?.kind==="mongoose-document"||mongooseDocumentThenable(value)) && value.target === documents[0].target)) return null;
    return { kind: documents.some(value=>value.kind==="mongoose-promise") ? "mongoose-promise" : documents.some(value => value.kind === "mongoose-query") ? "mongoose-query" : "mongoose-document", target: documents[0].target };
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
  let activeBindings = new Map();
  const withBindings = (bindings,run) => { const previous=activeBindings;activeBindings=bindings;try{return run();}finally{activeBindings=previous;} };
  const capturedBindings = node => {
    const parents=new Set();
    for(let parent=node.parent;parent;parent=parent.parent)if(isFunction(parent))parents.add(parent);
    return new Map([...activeBindings].filter(([symbol])=>symbol?.declarations?.some(declaration=>parents.has(enclosingFunction(declaration)))));
  };
  const identityKey = (value,depth=0) => {
    if(depth>8)throw new Error("RESULT_LIMIT");
    if(!value)return "unknown";
    if(value.kind==="array")return `array:${value.ctx.source.fileName}:${value.node.pos}:${value.length??"unknown"}:${identityKey(value.element,depth+1)}`;
    return ["object","function"].includes(value.kind)?`${value.kind}:${value.ctx.source.fileName}:${value.node.pos}:${[...(value.bindings??[])].map(([symbol,item])=>`${symbol.name}:${identityKey(item,depth+1)}`).join("|")}`:`${value.kind}:${value.provider??""}:${value.target??""}:${value.transaction??false}:${JSON.stringify(value.database??null)}`;
  };
  const nativeValue = value => value && (["mongodb-client","mongodb-connection","mongodb-db","object"].includes(value.kind)||value.kind==="db-model"&&value.provider==="mongodb");
  const mergeNative = values => values.length && values.every(value=>nativeValue(value)&&identityKey(value)===identityKey(values[0])) ? values[0] : null;
  const argumentBindings = (fn,args,ctx) => {
    const bindings=new Map(activeBindings);
    for(const [symbol,value] of fn.bindings??[])bindings.set(symbol,value);
    for(let index=0;index<fn.node.parameters.length;index++) {
      const parameter=fn.node.parameters[index];
      if(!ts.isIdentifier(parameter.name)||parameter.dotDotDotToken)continue;
      const symbol=checker.getSymbolAtLocation(parameter.name);
      bindings.set(symbol,args[index]?resolve(args[index],ctx):null);
    }
    return bindings;
  };
  const memberValue = (object,member,seen) => withBindings(object.bindings,()=>{
    const values=[];
    const initial=object.members.get(member);
    if(initial&&!absent(initial))values.push(resolve(initial,object.ctx,seen));
    for(const write of memberWrites)if((write.member===member||write.member==="*") && resolve(write.base,write.ctx,seen)?.node===object.node) {
      if(!write.simple||write.member==="*")return null;
      if(!absent(write.value))values.push(resolve(write.value,write.ctx,seen));
    }
    if(!values.length)return null;
    return values.length===1?values[0]:mergeNative(values);
  });
  const routerMethodKnown=(router,method,seen)=>!memberWrites.some(write=>(write.member===method||write.member==="*")&&resolve(write.base,write.ctx,seen)?.id===router.id);
  // Recognize a source-initialized development cache, never a type annotation
  // or a property called "prisma" alone. Check aliases and every visible write.
  const globalRoot = (input,seen=new Set()) => {
    const node=unwrap(input);
    if(!node||!ts.isIdentifier(node)||seen.has(node)||seen.size>20)return false;
    const symbol=checker.getSymbolAtLocation(node), declarations=symbol?.declarations??[];
    if(reassigned.has(symbol))return false;
    if(["global","globalThis"].includes(node.text)&&(!declarations.length||declarations.every(declaration=>
      ts.isVariableDeclaration(declaration)&&!declaration.initializer&&(ts.getCombinedModifierFlags(declaration)&ts.ModifierFlags.Ambient))))return true;
    if(declarations.length===1&&ts.isVariableDeclaration(declarations[0]))return globalRoot(declarations[0].initializer,new Set(seen).add(node));
    return false;
  };
  const cachedPrisma = (node,ctx,seen,right) => {
    if(right?.kind!=="prisma"||right.transaction)return null;
    const left=unwrap(node.left);
    if(!left||!(ts.isPropertyAccessExpression(left)||ts.isElementAccessExpression(left))||!globalRoot(left.expression))return null;
    const member=ts.isPropertyAccessExpression(left)?left.name.text:literal(left.argumentExpression);
    if(!targetName(member))return null;
    let initialized=false,consistent=true;
    for(const write of memberWrites)if(globalRoot(write.base)&&(write.member===member||write.member==="*")) {
      if(!write.simple||write.member==="*")return null;
      if(absent(write.value))continue;
      const value=unwrap(write.value),symbol=ts.isIdentifier(value)?checker.getSymbolAtLocation(value):null;
      const declaration=symbol?.declarations?.length===1?symbol.declarations[0]:null;
      // This assignment stores the result of this exact fallback expression.
      if(declaration&&ts.isVariableDeclaration(declaration)&&unwrap(declaration.initializer)===node&&!reassigned.has(symbol)) {initialized=true;continue;}
      const written=resolve(value,write.ctx,seen);
      if(written?.kind!=="prisma"||written.transaction)return null;
      if(identityKey(written)!==identityKey(right))consistent=false;
      initialized=true;
    }
    return initialized?(consistent?right:{kind:"prisma"}):null;
  };
  let resolutionSteps = 0;
  const resolvingNodes = new Set();
  const resolve = (input, ctx, seen = new Set()) => {
    if (++resolutionSteps > 1000000) throw new Error("RESULT_LIMIT");
    const node = unwrap(input);
    if (!node || seen.size > 40 || seen.has(node) || resolvingNodes.has(node) || resolvingNodes.size>80) return null;
    resolvingNodes.add(node);
    try {
    seen = new Set(seen).add(node);
    const cached = activeBindings.size?undefined:resolvedValues.get(node);
    const value = cached ?? resolveNode(node, ctx, seen);
    // Successful identities are immutable during this analysis. Do not cache
    // failures, which may be caused by a bounded/cyclic resolution path.
    if (value&&!activeBindings.size) resolvedValues.set(node, value);
    if(awaited(input)&&value?.kind==="mongodb-connection")return {kind:"mongodb-client"};
    return awaited(input) && mongooseThenable(value) ? fulfillmentValue(value) : value;
    } finally {resolvingNodes.delete(node);}
  };
  const resolveNode = (node, ctx, seen) => {
    if (isFunction(node)) return { kind: "function", node, ctx, bindings:capturedBindings(node) };
    if(ts.isArrayLiteralExpression(node)) {
      const values=node.elements.map(item=>ts.isSpreadElement(item)?null:resolve(item,ctx,seen));
      const element=values.length&&values.every(value=>value?.kind==="mongoose-document"&&value.target===values[0]?.target)?values[0]:null;
      return {kind:"array",node,ctx,element,length:node.elements.some(ts.isSpreadElement)?undefined:node.elements.length};
    }
    // A cache initialized with ??= has a known local shape. Its later members
    // still require source assignments from known driver values, never types.
    if(ts.isBinaryExpression(node)&&node.operatorToken.kind===ts.SyntaxKind.QuestionQuestionEqualsToken&&ts.isObjectLiteralExpression(unwrap(node.right)))return resolve(node.right,ctx,seen);
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind)) {
      const left = resolve(node.left, ctx, seen), right = resolve(node.right, ctx, seen);
      if(left?.kind==="prisma"&&right?.kind==="prisma"&&!!left.transaction===!!right.transaction)return identityKey(left)===identityKey(right)?right:{kind:"prisma",transaction:right.transaction};
      const cached=cachedPrisma(node,ctx,seen,right);
      if(cached)return cached;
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
      return { kind: "object", members, ctx, node, bindings:new Map(activeBindings) };
    }
    if (ts.isIdentifier(node)) {
      let symbol = ts.isShorthandPropertyAssignment(node.parent) ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
      if(symbol?.declarations?.length===1&&ts.isExportSpecifier(symbol.declarations[0])&&!symbol.declarations[0].parent.parent.moduleSpecifier)symbol=checker.getExportSpecifierLocalTargetSymbol(symbol.declarations[0]);
      if(activeBindings.has(symbol))return reassigned.has(symbol)?null:activeBindings.get(symbol);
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
          if (value?.kind !== "mongoose-document" && !nativeValue(value) || document && identityKey(value)!==identityKey(document)) return null;
          document = value;
          if (update.node.pos < node.pos) preceding = true;
        }
        return preceding ? document : null;
      }
      if (ts.isImportClause(declaration)) return imported(literal(declaration.parent.moduleSpecifier), "default", ctx, seen);
      if (ts.isImportSpecifier(declaration)) return imported(literal(declaration.parent.parent.parent.moduleSpecifier), declaration.propertyName?.text ?? declaration.name.text, ctx, seen);
      if (ts.isNamespaceImport(declaration)) return imported(literal(declaration.parent.parent.moduleSpecifier), "*", ctx, seen);
      if (ts.isVariableDeclaration(declaration)) return resolve(declaration.initializer, ctx, seen);
      // Mongoose single-document query fulfillment has a known value shape.
      // Infer only a directly supplied first callback parameter, never an
      // arbitrary function parameter, rejection callback or a type annotation.
      if (ts.isParameter(declaration) && !declaration.initializer && !declaration.dotDotDotToken && isFunction(declaration.parent) && declaration.parent.parameters[0] === declaration) {
        const fn=declaration.parent;
        let supplied=fn;
        while(ts.isParenthesizedExpression(supplied.parent))supplied=supplied.parent;
        const call=supplied.parent;
        if(ts.isCallExpression(call)&&call.arguments[0]===supplied&&ts.isPropertyAccessExpression(call.expression)&&call.expression.name.text==="then") {
          const query=resolve(call.expression.expression,ctx,seen);
          if(mongooseThenable(query))return fulfillmentValue(query);
        }
        if(ts.isCallExpression(call)&&call.arguments[0]===supplied&&ts.isPropertyAccessExpression(call.expression)&&call.expression.name.text==="$transaction") {
          const client=resolve(call.expression.expression,ctx,seen);
          if(client?.kind==="prisma"&&!client.transaction)return {...client,transaction:true};
        }
        const array=arrayCallInput(call,ctx,seen,true);
        if(array)return array.element;
      }
      if (ts.isBindingElement(declaration) && ts.isVariableDeclaration(declaration.parent.parent)) {
        const object = resolve(declaration.parent.parent.initializer, ctx, seen);
        if (object?.kind === "package") return packageMember(object.pkg, name(declaration.propertyName ?? declaration.name));
        if (object?.kind === "object") return memberValue(object,name(declaration.propertyName ?? declaration.name),seen);
        if (object?.kind === "namespace") return resolve(object.ctx.exports.get(name(declaration.propertyName ?? declaration.name)), object.ctx, seen);
        const member=name(declaration.propertyName??declaration.name);
        if(object?.kind==="prisma"&&ts.isObjectBindingPattern(declaration.parent)&&!declaration.dotDotDotToken&&!declaration.initializer&&targetName(member)&&!member.startsWith("$"))return {kind:"db-model",provider:"prisma",target:member,database:object.database};
      }
      if (isFunction(declaration)) return { kind: "function", node: declaration, ctx, bindings:capturedBindings(declaration) };
      return null;
    }
    if (ts.isPropertyAccessExpression(node)) {
      const base = resolve(node.expression, ctx, seen);
      if (base?.kind === "package") {
        if (base.pkg === "mongoose" && base.member === "models" && targetName(node.name.text)) return { kind: "db-model", provider: "mongoose", target: node.name.text };
        return ["default", "*"].includes(base.member) ? packageMember(base.pkg, node.name.text) : null;
      }
      if (base?.kind === "namespace") return resolve(base.ctx.exports.get(node.name.text), base.ctx, seen);
      if (base?.kind === "object") return memberValue(base,node.name.text,seen);
      if (base?.kind === "prisma" && targetName(node.name.text) && !node.name.text.startsWith("$")) return { kind: "db-model", provider: "prisma", target: node.name.text,database:base.database };
      return null;
    }
    if (ts.isElementAccessExpression(node)) {
      const base = resolve(node.expression, ctx, seen), target = targetName(literal(node.argumentExpression));
      if(base?.kind==="prisma"&&target&&!target.startsWith("$"))return {kind:"db-model",provider:"prisma",target,database:base.database};
      if(base?.kind==="object"&&target)return memberValue(base,target,seen);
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
        if (callee.pkg === "@prisma/client" && callee.member === "PrismaClient" && ts.isNewExpression(node)) return { kind: "prisma",database:prismaDatabase(ctx.source.fileName)??undefined };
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
          if (!value || !["absent", "prisma", "supabase", "mongodb-client", "mongodb-connection", "mongodb-db", "mongoose-document", "mongoose-query", "mongoose-promise", "mongoose-array-query", "mongoose-array-promise", "array", "object", "function"].includes(value.kind)) invalidReturn = true;
          returned.push(value);
        };
        const collect = (part) => {
          if (invalidReturn || returned.length > 40) return;
          if (part !== callee.node && isFunction(part)) return;
          if (ts.isReturnStatement(part)) addReturn(part.expression);
          ts.forEachChild(part, collect);
        };
        withBindings(argumentBindings(callee,args,ctx),()=>{
          if (ts.isArrowFunction(callee.node) && !ts.isBlock(callee.node.body)) addReturn(callee.node.body);
          else collect(callee.node);
        });
        if (invalidReturn || returned.length > 40) return null;
        if(returned.length===1&&returned[0]?.kind==="function"&&!callee.node.asteriskToken&&!callee.node.modifiers?.some(modifier=>modifier.kind===ts.SyntaxKind.AsyncKeyword)&&
            (ts.isArrowFunction(callee.node)&&!ts.isBlock(callee.node.body)||ts.isReturnStatement(callee.node.body?.statements?.at(-1))))return {...returned[0],label:"Returned handler"};
        if (returned.length && returned.every(item => item && ["prisma", "supabase", "mongodb-client", "mongodb-connection", "mongodb-db"].includes(item.kind) && item.kind === returned[0]?.kind)) {
          if(returned[0].kind==="prisma"&&!returned.every(item=>identityKey(item)===identityKey(returned[0])))return returned.every(item=>!!item.transaction===!!returned[0].transaction)?{kind:"prisma",transaction:returned[0].transaction}:null;
          return returned[0];
        }
        if(returned.length===1&&returned[0]?.kind==="object")return returned[0];
        if(returned.length===1&&(mongooseArrayThenable(returned[0])||returned[0]?.kind==="array")) {
          const value=returned[0],async=callee.node.modifiers?.some(modifier=>modifier.kind===ts.SyntaxKind.AsyncKeyword);
          if(!async)return value;
          if(mongooseArrayThenable(value))return {...value,kind:"mongoose-array-promise"};
        }
        const document = mergeDocuments(returned);
        if (document) return callee.node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.AsyncKeyword) ? { ...document, kind: "mongoose-promise" } : document;
      }
      if (ts.isPropertyAccessExpression(node.expression)) {
        const base = resolve(node.expression.expression, ctx, seen);
        // Express use() returns the same router/app. Preserve its allocation
        // identity so each link in a fluent mount chain can be traced.
        if(base?.kind==="router"&&node.expression.name.text==="use") {
          if(!routerMethodKnown(base,"use",seen))return null;
          return base;
        }
        if(base?.kind==="db-model"&&base.provider==="mongoose"&&node.expression.name.text==="find") {
          const options=unwrap(args[2]);
          // Array shape is known; plain/uncertain query options do not imply
          // hydrated documents that have save/delete instance methods.
          const documents=!options||absent(options)||ts.isObjectLiteralExpression(options)&&options.properties.every(property=>ts.isPropertyAssignment(property)&&!ts.isComputedPropertyName(property.name)&&
            (!["lean","rawResult","includeResultMetadata"].includes(name(property.name))||property.initializer.kind===ts.SyntaxKind.FalseKeyword));
          return {kind:"mongoose-array-query",target:base.target,documents,node,ctx};
        }
        if(base?.kind==="mongoose-array-query"&&["select","populate","session","sort","skip","limit","exec","lean"].includes(node.expression.name.text)) {
          if(node.expression.name.text==="lean")return {...base,documents:false};
          return node.expression.name.text==="exec"?{...base,kind:"mongoose-array-promise"}:base;
        }
        if(base?.kind==="array"&&["map","filter"].includes(node.expression.name.text)) {
          const array=arrayCallInput(node,ctx,seen);
          if(array)return {kind:"array",element:node.expression.name.text==="filter"?array.element:null,node,ctx,length:array.length===0?0:undefined};
        }
        if (base?.kind === "mongodb-client" && node.expression.name.text === "connect") return {kind:"mongodb-connection"};
        if(base?.kind === "mongodb-connection" && node.expression.name.text === "catch") {
          const callback=unwrap(args[0]);
          if(callback&&isFunction(callback)&&ts.isBlock(callback.body)&&ts.isThrowStatement(callback.body.statements.at(-1))) {
            let returns=false;const inspect=part=>{if(part!==callback&&isFunction(part))return;if(ts.isReturnStatement(part))returns=true;ts.forEachChild(part,inspect);};inspect(callback);
            if(!returns)return base;
          }
          return null;
        }
        if (base?.kind === "mongodb-client" && node.expression.name.text === "db") return { kind: "mongodb-db" };
        if (base?.kind === "package" && base.pkg === "mongodb" && base.member === "MongoClient" && node.expression.name.text === "connect") return { kind: "mongodb-connection" };
        if (base?.kind === "mongodb-db" && node.expression.name.text === "collection") return { kind: "db-model", provider: "mongodb", target: targetName(literal(args[0])) };
        if (base?.kind === "db-model" && base.provider === "mongoose" && ["findOne", "findById", "findOneAndUpdate", "findByIdAndUpdate", "create"].includes(node.expression.name.text) && !args.some((arg) => ts.isArrayLiteralExpression(arg))) {
          if (node.expression.name.text === "create" && args.length !== 1) return null;
          const options = args[2];
          if (node.expression.name.text !== "create" && options && !absent(options)) {
            if (!ts.isObjectLiteralExpression(options) || options.properties.some(property =>
              !ts.isPropertyAssignment(property) || ts.isComputedPropertyName(property.name) ||
              ["lean", "rawResult", "includeResultMetadata"].includes(name(property.name)) && property.initializer.kind !== ts.SyntaxKind.FalseKeyword && !absent(property.initializer))) return null;
          }
          return { kind: node.expression.name.text==="create" ? "mongoose-promise" : "mongoose-query", target: base.target };
        }
        if (base?.kind === "mongoose-query" && ["select", "populate", "session", "exec", "orFail", "sort"].includes(node.expression.name.text)) return node.expression.name.text==="exec" ? {...base,kind:"mongoose-promise"} : base;
        // save fulfills with the document. Other writes return result metadata;
        // a Promise is also distinct from a Query with chainable query methods.
        if (base?.kind === "mongoose-document" && node.expression.name.text==="save") return {kind:"mongoose-promise",target:base.target};
        if (base?.kind === "supabase" && node.expression.name.text === "from") return { kind: "db-query", target: targetName(literal(args[0])) };
        if (base?.kind === "db-query" && ["select", "insert", "update", "delete", "upsert", "eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "is", "in", "contains", "containedBy", "overlaps", "match", "not", "or", "filter", "order", "limit", "range", "single", "maybeSingle", "abortSignal", "throwOnError"].includes(node.expression.name.text)) return { ...base, write: base.write || ["insert", "update", "delete", "upsert"].includes(node.expression.name.text) };
        if (base?.kind === "router" && node.expression.name.text === "route") return { kind: "route-builder", router: base, route: routeName(literal(args[0])) };
        if (base?.kind === "route-builder" && methods.has(node.expression.name.text)) return base;
      }
    }
    return null;
  };

  const checkingArrays=new Set();
  const arrayChecks=new WeakMap();
  const arrayContextFiles=new Map();
  const reachableFiles = path => {
    if(arrayContextFiles.has(path))return arrayContextFiles.get(path);
    const found=new Set(),queue=[path];
    while(queue.length){const current=queue.pop();if(found.has(current))continue;found.add(current);for(const edge of dependencies)if(edge.source_path===current)queue.push(edge.target_path);}
    arrayContextFiles.set(path,found);return found;
  };
  const arrayArgumentSafety=new WeakMap();
  const arrayArgumentSafe = (fn,index) => {
    if(!arrayArgumentSafety.has(fn.node))arrayArgumentSafety.set(fn.node,new Map());
    const cached=arrayArgumentSafety.get(fn.node);
    if(cached.has(index))return cached.get(index);
    const parameter=fn.node.parameters[index];
    if(!parameter||!ts.isIdentifier(parameter.name)||parameter.dotDotDotToken)return false;
    const symbol=checker.getSymbolAtLocation(parameter.name);
    let safe=!reassigned.has(symbol);
    const inspect=part=>{
      if(!safe)return;
      if(ts.isIdentifier(part)&&checker.getSymbolAtLocation(part)===symbol&&part!==parameter.name) {
        const parent=part.parent;
        if(!(ts.isPropertyAccessExpression(parent)&&parent.expression===part&&
            (["map","forEach","filter"].includes(parent.name.text)&&ts.isCallExpression(parent.parent)&&parent.parent.expression===parent||
             parent.name.text==="length"&&!memberWrites.some(write=>write.base===part))))safe=false;
      }
      ts.forEachChild(part,inspect);
    };
    inspect(fn.node.body);cached.set(index,safe);return safe;
  };
  const arrayCallInput = (node,ctx,seen=new Set(),needsElement=false) => {
    if(!node||!ts.isCallExpression(node)||!ts.isPropertyAccessExpression(node.expression)||!["map","forEach","filter"].includes(node.expression.name.text))return null;
    if(checkingArrays.has(node))return null;
    checkingArrays.add(node);
    try {
    const array=resolve(node.expression.expression,ctx,seen);
    if(array?.kind!=="array")return null;
    if(needsElement&&!array.element)return null;
    const files=enclosingFunction(array.node)?new Set([...reachableFiles(ctx.source.fileName),...reachableFiles(array.ctx.source.fileName)]):null;
    const key=identityKey(array)+":"+[...activeBindings].filter(([,value])=>["array","function"].includes(value?.kind)).map(([symbol,value])=>`${symbol.name}:${identityKey(value)}`).join("|");
    const cached=arrayChecks.get(node)?.get(key);
    if(cached)return cached;
    for(const write of memberWrites)if((!files||files.has(write.ctx.source.fileName))&&resolve(write.base,write.ctx,seen)?.node===array.node)return null;
    let element=array.element;
    for(const mutation of arrayMutationCalls)if((!files||files.has(mutation.ctx.source.fileName))&&resolve(mutation.base,mutation.ctx,seen)?.node===array.node)element=null;
    for(const call of argumentCalls) {
      if(files&&!files.has(call.ctx.source.fileName))continue;
      if(call.node===node||!call.node.arguments.some(arg=>ts.isIdentifier(unwrap(arg))))continue;
      if(call.ctx===ctx&&enclosingFunction(call.node)===enclosingFunction(node)&&call.node.pos>node.pos)continue;
      for(let index=0;index<call.node.arguments.length;index++) {
        const arg=call.node.arguments[index];
        if(!ts.isIdentifier(unwrap(arg))||resolve(arg,call.ctx,seen)?.node!==array.node)continue;
        const callee=resolve(call.node.expression,call.ctx,seen);
        if(callee?.kind!=="function"||!arrayArgumentSafe(callee,index))return null;
      }
    }
    const checked={...array,element};
    if(!arrayChecks.has(node))arrayChecks.set(node,new Map());
    arrayChecks.get(node).set(key,checked);
    return checked;
    } finally {checkingArrays.delete(node);}
  };

  const output = { version: 1, routes: [], operations: [], links: [], unresolved_routes: 0, unresolved_database_calls: 0, unresolved_database_details: [] };
  const databaseGap = (node,ctx,provider,reason) => {
    output.unresolved_database_calls++;
    if(output.unresolved_database_details.length<500)output.unresolved_database_details.push({...range(node,ctx),provider,reason});
  };
  const routes = [], mounts = [], routers = new Map(), spans = new Map(), nodeOperations = new WeakMap();
  const mountValues=(input,ctx,depth=0)=>{
    const node=unwrap(input);if(!node||depth>4)return [];
    if(ts.isArrayLiteralExpression(node))return node.elements.length<=30?node.elements.flatMap(item=>ts.isSpreadElement(item)?[null]:mountValues(item,ctx,depth+1)):[];
    return [resolve(node,ctx)];
  };
  const dbMethods = {
    prisma: new Set(["findMany", "findUnique", "findFirst", "findUniqueOrThrow", "findFirstOrThrow", "create", "createMany", "createManyAndReturn", "update", "updateMany", "updateManyAndReturn", "delete", "deleteMany", "upsert", "count", "aggregate", "groupBy"]),
    mongoose: new Set(["find", "findOne", "findById", "create", "insertMany", "updateOne", "updateMany", "replaceOne", "findOneAndReplace", "findOneAndUpdate", "findByIdAndUpdate", "deleteOne", "deleteMany", "findOneAndDelete", "findByIdAndDelete", "countDocuments", "estimatedDocumentCount", "distinct", "exists", "bulkWrite", "aggregate"]),
    mongodb: new Set(["find", "findOne", "insertOne", "insertMany", "updateOne", "updateMany", "replaceOne", "findOneAndUpdate", "findOneAndReplace", "findOneAndDelete", "deleteOne", "deleteMany", "countDocuments", "estimatedDocumentCount", "distinct", "bulkWrite", "aggregate", "createIndex", "createIndexes", "indexes", "listIndexes", "dropIndex", "dropIndexes"]),
  };
  const operationAt = (node,ctx) => {
    if(!ts.isCallExpression(node)||!ts.isPropertyAccessExpression(node.expression))return null;
    const method=node.expression.name.text,base=resolve(node.expression.expression,ctx);
    let provider,target;
    if(base?.kind==="db-model"&&dbMethods[base.provider].has(method)){provider=base.provider;target=base.target;}
    if(base?.kind==="mongoose-document"&&["save","deleteOne","updateOne","replaceOne"].includes(method)){provider="mongoose";target=base.target;}
    if(base?.kind==="db-query"&&["select","insert","update","delete","upsert"].includes(method)&&!(method==="select"&&base.write)){provider="supabase";target=base.target;}
    if(!provider||!target)return null;
    const key=`${provider}:${target}:${method}:${JSON.stringify(base.database??null)}`;
    if(nodeOperations.get(node)?.has(key))return nodeOperations.get(node).get(key);
    let returning=false,current=node;
    while(current.parent&&ts.isPropertyAccessExpression(current.parent)&&current.parent.expression===current&&current.parent.parent&&ts.isCallExpression(current.parent.parent)){
      if(current.parent.name.text==="select")returning=true;
      current=current.parent.parent;
    }
    const operation={id:`db-${output.operations.length}`,provider,target,operation:method,confidence:"high",...range(node.expression.name,ctx),end_line:range(node,ctx).end_line,...(base.database?{database:base.database}:{}),...(provider==="supabase"&&method!=="select"?{returns_rows:returning}:{})};
    if(!nodeOperations.has(node))nodeOperations.set(node,new Map());
    nodeOperations.get(node).set(key,operation);output.operations.push(operation);
    if(output.operations.length>4000)throw new Error("RESULT_LIMIT");
    return operation;
  };
  for (const ctx of contexts.values()) {
    const visit = (node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const method = node.expression.name.text;
        const base = resolve(node.expression.expression, ctx);
        if (base?.kind === "router" || base?.kind === "route-builder") {
          const router = base.router ?? base;
          if(base.kind==="router"&&!routerMethodKnown(router,method)) {output.unresolved_routes++;ts.forEachChild(node,visit);return;}
          routers.set(router.id, router);
          if (methods.has(method)) {
            const path = base.kind === "route-builder" ? base.route : routeName(literal(node.arguments[0]));
            if (!path) output.unresolved_routes++;
            else {
              const handlers = (base.kind === "route-builder" ? node.arguments : node.arguments.slice(1)).map((arg) => resolve(arg, ctx)).filter((item) => item?.kind === "function");
              routes.push({ router: router.id, framework: "express", method: method.toUpperCase(), route: path, ...range(node, ctx), handlers });
            }
          } else if (method === "use") {
            const first=unwrap(node.arguments[0]),path=routeName(literal(first));
            const paths=first&&ts.isArrayLiteralExpression(first)&&first.elements.length<=30?first.elements.map(item=>routeName(literal(item))):[];
            const prefixPaths=path?[path]:paths.length&&paths.every(Boolean)?paths:undefined;
            const leading=mountValues(first,ctx);
            const noPrefix=!prefixPaths&&leading.length&&leading.every(value=>["router","function"].includes(value?.kind));
            const prefixes=prefixPaths??(noPrefix?[""]:[]);
            const args = prefixPaths ? node.arguments.slice(1) : node.arguments;
            if(!prefixes.length)output.unresolved_routes++;
            for (const arg of args) {
              for(const child of mountValues(arg,ctx)) {
              if (child?.kind !== "router") continue;
              routers.set(child.id, child);
              for(const prefix of prefixes)mounts.push({ parent: router.id, child: child.id, prefix, ...range(node.expression.name, ctx),end_line:range(node,ctx).end_line });
              }
            }
          }
        }
        let provider, target;
        if (base?.kind === "db-model" && dbMethods[base.provider].has(method)) { provider = base.provider; target = base.target; }
        if (base?.kind === "mongoose-document" && ["save", "deleteOne", "updateOne", "replaceOne"].includes(method)) { provider = "mongoose"; target = base.target; }
        if (base?.kind === "db-query" && ["select", "insert", "update", "delete", "upsert"].includes(method) && !(method === "select" && base.write)) { provider = "supabase"; target = base.target; }
        if (provider && target) operationAt(node,ctx);
        else if(provider) databaseGap(node,ctx,provider,"dynamic-target");
        else if(base?.kind === "supabase" && method === "rpc") databaseGap(node,ctx,"supabase","unsupported-rpc");
        else if(base?.kind === "supabase" && method === "from" && !targetName(literal(node.arguments[0]))) databaseGap(node,ctx,"supabase","dynamic-target");
        else if(base?.kind === "mongodb-db" && method === "collection" && !targetName(literal(node.arguments[0]))) databaseGap(node,ctx,"mongodb","dynamic-target");
        else if(base?.kind === "mongodb-db" && method !== "collection") databaseGap(node,ctx,"mongodb","unsupported-method");
        else if(base?.kind === "db-model") databaseGap(node,ctx,base.provider,"unsupported-method");
        else if(base?.kind === "prisma" && /^\$(queryRaw|executeRaw)(Unsafe)?$/.test(method)) databaseGap(node,ctx,"prisma","raw-query");
      }
      if(ts.isTaggedTemplateExpression(node) && ts.isPropertyAccessExpression(node.tag) && /^\$(queryRaw|executeRaw)$/.test(node.tag.name.text) && resolve(node.tag.expression,ctx)?.kind === "prisma") databaseGap(node,ctx,"prisma","raw-query");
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
      found.push({ prefix: joinRoute(parent.prefix,mount.prefix), chain: [...parent.chain, { path: mount.path, line: mount.line,end_line:mount.end_line }] });
    }
    return found;
  };
  for (const route of routes) {
    const roots = route.framework === "next-app" ? [{ prefix: "", chain: [] }] : prefixes(route.router);
    for (const root of roots.length ? roots : [{ prefix: "", chain: [] }]) {
      const id = `route-${output.routes.length}`;
      const mounted = route.framework === "next-app" || roots.length > 0;
      const fullPath=joinRoute(root.prefix,route.route);if(fullPath.length>500){output.unresolved_routes++;continue;}
      output.routes.push({ id, framework: route.framework, method: route.method, route: fullPath, path: route.path, line: route.line, end_line: route.end_line,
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
    const callable = new Set(), matched=new Map(), calls = handlers.map((handler) => ({ ...handler, bindings:new Map(handler.bindings??[]), chain: [], trace: [{kind:"handler", ...functionEvidence(handler)}] }));
    while (calls.length) {
      const handler = calls.shift();
      const contextKey=`${handler.ctx.source.fileName}:${handler.node.pos}:${[...handler.bindings].map(([symbol,value])=>`${symbol.name}:${identityKey(value)}`).join("|")}`;
      if (callable.has(contextKey)) continue;
      callable.add(contextKey);
      const visitCalls = (node) => {
        if (node !== handler.node && isFunction(node)) return;
        if (ts.isCallExpression(node)) {
          const operation=operationAt(node,handler.ctx);
          if(operation&&!matched.has(operation.id))matched.set(operation.id,handler);
          const called = resolve(node.expression, handler.ctx);
          if (called?.kind === "function" && handler.chain.length < 6) calls.push({ ...called, bindings:argumentBindings(called,node.arguments,handler.ctx), chain: [...handler.chain, evidence(node, handler.ctx)], trace: [...handler.trace,
            {kind:"call", ...range(node, handler.ctx), name: functionEvidence(called).name}, {kind:"function", ...functionEvidence(called)}] });
          if(ts.isPropertyAccessExpression(node.expression)&&node.expression.name.text==="$transaction"&&handler.chain.length<6) {
            const client=resolve(node.expression.expression,handler.ctx),callback=resolve(node.arguments[0],handler.ctx);
            if(client?.kind==="prisma"&&!client.transaction&&callback?.kind==="function") {
              const bindings=argumentBindings(callback,[],handler.ctx),parameter=callback.node.parameters[0];
              if(parameter&&ts.isIdentifier(parameter.name)&&!parameter.initializer&&!parameter.dotDotDotToken)bindings.set(checker.getSymbolAtLocation(parameter.name),{...client,transaction:true});
              const fn={...callback,label:"Prisma transaction callback"},callSite=range(node.expression.name,handler.ctx);
              calls.push({...fn,bindings,chain:[...handler.chain,callSite],trace:[...handler.trace,
                {kind:"call",...callSite,name:functionEvidence(fn).name},{kind:"function",...functionEvidence(fn)}]});
            }
          }
          // Follow a fulfilled query callback as a helper, not every nested
          // function. Keep its document binding local to this invocation.
          if(ts.isPropertyAccessExpression(node.expression)&&node.expression.name.text==="then"&&handler.chain.length<6) {
            const query=resolve(node.expression.expression,handler.ctx);
            const callback=resolve(node.arguments[0],handler.ctx);
            if(mongooseThenable(query)&&callback?.kind==="function") {
              const bindings=argumentBindings(callback,[],handler.ctx), parameter=callback.node.parameters[0];
              if(parameter&&ts.isIdentifier(parameter.name)&&!parameter.initializer&&!parameter.dotDotDotToken)bindings.set(checker.getSymbolAtLocation(parameter.name),fulfillmentValue(query));
              const fn={...callback,label:"Promise fulfillment callback"};
              const callSite=range(node.expression.name,handler.ctx);
              calls.push({...fn,bindings,chain:[...handler.chain,callSite],trace:[...handler.trace,
                {kind:"call",...callSite,name:functionEvidence(fn).name},{kind:"function",...functionEvidence(fn)}]});
            }
          }
          const array=arrayCallInput(node,handler.ctx);
          if(array&&array.length!==0&&handler.chain.length<6) {
            const callback=resolve(node.arguments[0],handler.ctx);
            if(callback?.kind==="function") {
              const bindings=argumentBindings(callback,[],handler.ctx),parameter=callback.node.parameters[0];
              if(parameter&&ts.isIdentifier(parameter.name)&&!parameter.initializer&&!parameter.dotDotDotToken)bindings.set(checker.getSymbolAtLocation(parameter.name),array.element);
              const fn={...callback,label:`Array ${node.expression.name.text} callback`},callSite=range(node.expression.name,handler.ctx);
              calls.push({...fn,bindings,chain:[...handler.chain,callSite],trace:[...handler.trace,
                {kind:"call",...callSite,name:functionEvidence(fn).name},{kind:"function",...functionEvidence(fn)}]});
            }
          }
        }
        ts.forEachChild(node, visitCalls);
      };
      withBindings(handler.bindings,()=>visitCalls(handler.node));
      if (callable.size > 1000 || calls.length > 20000) throw new Error("RESULT_LIMIT");
    }
    for (const operation of output.operations) {
      const called = matched.get(operation.id);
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
