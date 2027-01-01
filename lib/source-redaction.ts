import 'server-only';
import ts from 'typescript';
import type {SourceRedaction} from './source-display';

type Span={start:number;end:number};
const sensitive=(name:string)=>/^(?:password|passwd|passphrase|pwd|token|secret|authorization|xapikey|xauthtoken)$|(?:password|passwd|passphrase|apikey|token|secret|secretkey|privatekey|signingkey|servicekey|servicerolekey|secretaccesskey|accesskeyid)$/.test(name.replace(/[^a-z0-9]/gi,'').toLowerCase());
const placeholder=(value:string)=>!value.trim()||/^(?:<[^<>\r\n]+>|\$\{[^{}\r\n]+\}|(?:YOUR|REPLACE|INSERT|ENTER|EXAMPLE|PLACEHOLDER|REDACTED)[_ -][A-Z0-9_ -]*|\*+|x{8,})$/i.test(value.trim());
// No entropy guesses, decoding services, credential validation or network access.
const tokens=[
  /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|gsk_[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{20,}|sb_secret_[A-Za-z0-9_-]{10,})/g,
  /\bsk-(?:(?:proj|svcacct)-)?[A-Za-z0-9_-]{20,}/g,
  /\b[rsp]k_(?:live|test)_[A-Za-z0-9]{16,}/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[A-Za-z0-9_-]{20,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
];
const tokenTests=tokens.map(pattern=>new RegExp(pattern.source));
const uri=/\b[a-z][a-z0-9+.-]{1,31}:\/\/([^\s/?#'"`<>]+)@/gi;
const authorization=/\b(?:Bearer|Basic)[ \t]+([A-Za-z0-9._~+\/=-]{8,})/gi;
const querySecret=/[?&;](?:password|passwd|pwd|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|token|secret)=([^\s&#;'"`<>]+)/gi;
const embeddedAssignment=/(?:\b([A-Za-z_$][\w$-]{0,99})|["']([A-Za-z_$][\w$-]{0,99})["'])\s*[:=]\s*(["'`])/g;
const privateBegin=/-----BEGIN ((?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY)-----/g;
const unwrap=(input:ts.Expression):ts.Expression=>{
  let node=input;
  while(ts.isParenthesizedExpression(node)||ts.isAsExpression(node)||ts.isNonNullExpression(node)||ts.isSatisfiesExpression(node)||ts.isTypeAssertionExpression(node))node=node.expression;
  return node;
};
function fieldName(node:ts.Node|undefined):string|undefined {
  if(!node)return;
  if(ts.isIdentifier(node)||ts.isStringLiteralLike(node))return node.text;
  if(ts.isPropertyAccessExpression(node))return node.name.text;
  if(ts.isElementAccessExpression(node)&&ts.isStringLiteralLike(node.argumentExpression))return node.argumentExpression.text;
  if(ts.isComputedPropertyName(node)&&ts.isStringLiteralLike(node.expression))return node.expression.text;
}

/** Returns display text only. Raw values, offsets and source are never metadata. */
export function redactSource(content:string,path:string) {
  if(Buffer.byteLength(content)>262144)throw new Error('SOURCE_REDACTION_LIMIT');
  const spans:Span[]=[];
  const add=(start:number,end:number)=>{
    if(end<=start)return;
    if(start<0||end>content.length||spans.length>=16384)throw new Error('SOURCE_REDACTION_LIMIT');
    spans.push({start,end});
  };
  const source=ts.createSourceFile(path,content,ts.ScriptTarget.Latest,true,/\.tsx$/.test(path)?ts.ScriptKind.TSX:/\.jsx$/.test(path)?ts.ScriptKind.JSX:/\.json$/.test(path)?ts.ScriptKind.JSON:ts.ScriptKind.TS);
  const literalSpan=(node:ts.StringLiteralLike|ts.TemplateExpression|ts.NumericLiteral)=>{
    const start=node.getStart(source),end=node.end;
    if(ts.isNumericLiteral(node)){add(start,end);return;}
    const delimiter=content[start];
    add(start+1,content[end-1]===delimiter?end-1:end);
  };
  const known=(value:string)=>tokenTests.some(test=>test.test(value))||new RegExp(uri.source,'i').test(value)||new RegExp(authorization.source,'i').test(value)||new RegExp(querySecret.source,'i').test(value)||/-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/.test(value);
  const meaningful=(value:string)=>!placeholder(value)&&!/^(?:Bearer|Basic)\s*$/i.test(value.trim());
  function protect(expression:ts.Expression) {
    const pending=[expression];let examined=0;
    while(pending.length){
      if(++examined>100000)throw new Error('SOURCE_REDACTION_LIMIT');
      const value=unwrap(pending.pop()!);
      if(ts.isStringLiteralLike(value)){if(meaningful(value.text))literalSpan(value);}
      else if(ts.isNumericLiteral(value))literalSpan(value);
      else if(ts.isBinaryExpression(value)&&value.operatorToken.kind===ts.SyntaxKind.PlusToken)pending.push(value.left,value.right);
      else if(ts.isConditionalExpression(value))pending.push(value.whenTrue,value.whenFalse);
      else if(ts.isBinaryExpression(value)&&[ts.SyntaxKind.BarBarToken,ts.SyntaxKind.QuestionQuestionToken].includes(value.operatorToken.kind))pending.push(value.left,value.right);
      else if(ts.isTemplateExpression(value)){
        // A fully dynamic credential reference remains readable. Static pieces
        // or literal expressions in a credential template are masked together.
        const bits=[value.head.text,...value.templateSpans.map(span=>span.literal.text)];
        const literals=value.templateSpans.map(span=>unwrap(span.expression)).filter(ts.isStringLiteralLike);
        if([...bits,...literals.map(item=>item.text)].some(meaningful))literalSpan(value);
        else pending.push(...value.templateSpans.map(span=>span.expression));
      }
    }
  }
  const pending:ts.Node[]=[source];let examined=0;
  while(pending.length){
    if(++examined>100000)throw new Error('SOURCE_REDACTION_LIMIT');
    const node=pending.pop()!;
    if((ts.isVariableDeclaration(node)||ts.isPropertyDeclaration(node)||ts.isPropertyAssignment(node)||ts.isParameter(node))&&node.initializer){
      const name=fieldName(node.name);if(name&&sensitive(name))protect(node.initializer);
    }else if(ts.isBinaryExpression(node)&&node.operatorToken.kind===ts.SyntaxKind.EqualsToken){
      const name=fieldName(node.left);if(name&&sensitive(name))protect(node.right);
    }else if(ts.isJsxAttribute(node)&&ts.isIdentifier(node.name)&&sensitive(node.name.text)&&node.initializer){
      if(ts.isStringLiteral(node.initializer))protect(node.initializer);
      else if(ts.isJsxExpression(node.initializer)&&node.initializer.expression)protect(node.initializer.expression);
    }else if(ts.isCallExpression(node)){
      const name=fieldName(node.expression);
      if(name&&['set','append','setHeader'].includes(name)&&node.arguments[0]&&ts.isStringLiteralLike(node.arguments[0])&&sensitive(node.arguments[0].text)&&node.arguments[1])protect(node.arguments[1]);
      if(name&&/^(?:set|with)(?:Password|Token|ApiKey|AccessToken|Secret)$/.test(name)&&node.arguments[0])protect(node.arguments[0]);
    }
    if(ts.isStringLiteralLike(node)&&known(node.text)&&!placeholder(node.text))literalSpan(node);
    ts.forEachChild(node,child=>{pending.push(child);});
  }
  // Also cover comments, non-JS configuration and malformed source. Each rule
  // is bounded by the source cap and advances beyond a matched quoted value.
  for(const pattern of tokens)for(const match of content.matchAll(pattern))add(match.index,match.index+match[0].length);
  for(const pattern of [uri,authorization,querySecret])for(const match of content.matchAll(pattern)){
    const value=match[1];if(placeholder(value))continue;
    const start=match.index+match[0].lastIndexOf(value);add(start,start+value.length);
  }
  const assignments=new RegExp(embeddedAssignment);
  let assignment:RegExpExecArray|null;
  while((assignment=assignments.exec(content))){
    if(!sensitive(assignment[1]??assignment[2]))continue;
    const delimiter=assignment[3],start=assignments.lastIndex;let end=start;
    while(end<content.length){if(content[end]==='\\'){end=Math.min(content.length,end+2);continue;}if(content[end]===delimiter)break;if(delimiter!=='`'&&/[\r\n]/.test(content[end]))break;end++;}
    const value=content.slice(start,end);
    if(!value.includes('${')&&!placeholder(value))add(start,end);
    assignments.lastIndex=Math.max(end+1,assignments.lastIndex);
  }
  const privateKeys=new RegExp(privateBegin);let begin:RegExpExecArray|null;
  while((begin=privateKeys.exec(content))){
    const marker=`-----END ${begin[1]}-----`,close=content.indexOf(marker,privateKeys.lastIndex);
    const end=close<0?content.length:close+marker.length;add(begin.index,end);privateKeys.lastIndex=end;
  }
  spans.sort((a,b)=>a.start-b.start||b.end-a.end);
  const merged:Span[]=[];
  for(const span of spans){const previous=merged.at(-1);if(previous&&span.start<=previous.end)previous.end=Math.max(previous.end,span.end);else merged.push({...span});}
  let offset=0;const output:string[]=[];
  for(const span of merged){output.push(content.slice(offset,span.start),content.slice(span.start,span.end).replace(/[^\r\n]/g,'*'));offset=span.end;}
  output.push(content.slice(offset));
  const redaction:SourceRedaction={version:1,maskedValues:merged.length};
  return {content:output.join(''),redaction};
}
