import ts from "typescript";
import posix from "node:path/posix";

const engines=new Set(["postgresql","mysql","sqlite","sqlserver","mongodb","cockroachdb"]);
const configPath=/(?:^|\/)(?:prisma\.config\.[cm]?[jt]s|\.config\/prisma\.[cm]?[jt]s)$/;
const unwrap=node=>{while(node&&(ts.isParenthesizedExpression(node)||ts.isAsExpression(node)||ts.isSatisfiesExpression(node)))node=node.expression;return node;};
const literal=node=>node&&ts.isStringLiteralLike(node)?node.text:undefined;

// A linear tokenizer keeps comment/string contents out of schema declarations.
// It never interprets connection strings or reads environment variables.
function schemaProvider(file) {
  const tokens=[],text=file.content;
  let index=0,line=1;
  while(index<text.length) {
    const start=index,startLine=line,c=text[index];
    if(/\s/.test(c)){if(c==='\n'||c==='\r'&&text[index+1]!=='\n')line++;index++;continue;}
    if(text.startsWith('//',index)){while(index<text.length&&!/[\r\n]/.test(text[index]))index++;continue;}
    if(text.startsWith('/*',index)) {
      index+=2;while(index<text.length&&!text.startsWith('*/',index)){if(text[index]==='\n'||text[index]==='\r'&&text[index+1]!=='\n')line++;index++;}
      if(index>=text.length)return null;index+=2;continue;
    }
    if(c==='"') {
      index++;while(index<text.length&&text[index]!=='"'){if(/[\r\n]/.test(text[index]))return null;if(text[index]==='\\')index++;index++;}
      if(index>=text.length)return null;index++;
      try{tokens.push({kind:'string',value:JSON.parse(text.slice(start,index)),line:startLine});}catch{return null;}continue;
    }
    if(/[A-Za-z_]/.test(c)){while(index<text.length&&/[A-Za-z0-9_]/.test(text[index]))index++;tokens.push({kind:'word',value:text.slice(start,index),line:startLine});continue;}
    tokens.push({kind:'punctuation',value:c,line:startLine});index++;
  }
  let depth=0;const found=[];
  for(let i=0;i<tokens.length;i++) {
    const token=tokens[i];
    if(depth===0&&token.kind==='word'&&token.value==='datasource'&&tokens[i+1]?.kind==='word'&&tokens[i+2]?.value==='{') {
      let end=i+3,nesting=1;const providers=[];
      for(;end<tokens.length&&nesting;end++) {
        const item=tokens[end];
        if(item.kind==='punctuation'&&item.value==='{')nesting++;if(item.kind==='punctuation'&&item.value==='}')nesting--;
        if(nesting===1&&item.kind==='word'&&item.value==='provider') {
          const value=tokens[end+2],next=tokens[end+3];
          if(tokens[end+1]?.value!=='='||value?.kind!=='string'||!engines.has(value.value)||
            next&&next.line===value.line&&next.value!=='}'&&!(next.kind==='word'&&tokens[end+4]?.value==='='))return null;
          providers.push({engine:value.value,evidence:{path:file.path,line:item.line,end_line:value.line}});
        }
      }
      if(nesting||providers.length!==1)return null;
      found.push(providers[0]);i=end-1;continue;
    }
    if(token.kind==='punctuation'&&token.value==='{')depth++;if(token.kind==='punctuation'&&token.value==='}')depth--;
    if(depth<0)return null;
  }
  return depth===0?found:null;
}

export function prismaDatabaseResolver(files,sources,checker) {
  const inventory=new Map(files.map(file=>[file.path,file])),contexts=new Map(sources.map(source=>[source.fileName,source]));
  const manifests=new Map();
  for(const file of files)if(posix.basename(file.path)==='package.json') {
    try{manifests.set(posix.dirname(file.path)==='.'?'':posix.dirname(file.path),JSON.parse(file.content));}catch{manifests.set(posix.dirname(file.path)==='.'?'':posix.dirname(file.path),null);}
  }
  const roots=[...manifests.keys()].sort((a,b)=>b.length-a.length);
  const rootFor=path=>roots.find(root=>!root||path.startsWith(root+'/'))??'';
  const sourceRange=(node,source)=>({path:source.fileName,line:source.getLineAndCharacterOfPosition(node.getStart(source)).line+1,end_line:source.getLineAndCharacterOfPosition(node.end-1).line+1});
  const pathAt=(base,value)=>{
    if(typeof value!=='string'||!value||/[\\:\x00-\x1f*?]/.test(value)||value.startsWith('/'))return null;
    const result=posix.normalize(posix.join(base,value));
    return result==='..'||result.startsWith('../')?null:result.replace(/^\.\//,'');
  };
  const configs=files.filter(file=>configPath.test(file.path));
  const staticValue=(input,seen=new Set())=>{
    const node=unwrap(input);if(!node||seen.has(node)||seen.size>20)return null;
    if(ts.isIdentifier(node)) {
      const symbol=checker.getSymbolAtLocation(node),declarations=symbol?.declarations??[];
      if(declarations.length!==1||!ts.isVariableDeclaration(declarations[0])||!(declarations[0].parent.flags&ts.NodeFlags.Const))return null;
      // Unknown assignments or object mutation in config invalidate provenance.
      let mutated=false;const visit=part=>{
        const changed=ts.isBinaryExpression(part)&&part.operatorToken.kind>=ts.SyntaxKind.FirstAssignment&&part.operatorToken.kind<=ts.SyntaxKind.LastAssignment?part.left:
          ts.isDeleteExpression(part)?part.expression:(ts.isPrefixUnaryExpression(part)||ts.isPostfixUnaryExpression(part))&&[ts.SyntaxKind.PlusPlusToken,ts.SyntaxKind.MinusMinusToken].includes(part.operator)?part.operand:null;
        if(changed) {
          let target=unwrap(changed);while(target&&(ts.isPropertyAccessExpression(target)||ts.isElementAccessExpression(target)))target=unwrap(target.expression);
          if(target&&ts.isIdentifier(target)&&checker.getSymbolAtLocation(target)===symbol)mutated=true;
        }
        ts.forEachChild(part,visit);
      };visit(node.getSourceFile());
      return mutated?null:staticValue(declarations[0].initializer,new Set(seen).add(node));
    }
    return node;
  };
  const objectProperties=node=>{
    node=staticValue(node);
    if(!node||!ts.isObjectLiteralExpression(node))return null;
    const props=new Map();
    for(const property of node.properties) {
      if(!ts.isPropertyAssignment(property)||ts.isComputedPropertyName(property.name))return null;
      const key=ts.isIdentifier(property.name)?property.name.text:literal(property.name);
      if(!key||props.has(key))return null;props.set(key,property.initializer);
    }
    return props;
  };
  const parseConfig=file=>{
    const source=contexts.get(file.path);if(!source||source.parseDiagnostics.length)return null;
    const exports=source.statements.filter(ts.isExportAssignment);if(exports.length!==1||exports[0].isExportEquals)return null;
    let node=staticValue(exports[0].expression);
    if(node&&ts.isCallExpression(node)) {
      const symbol=checker.getSymbolAtLocation(node.expression),declaration=symbol?.declarations?.[0];
      if(!declaration||!ts.isImportSpecifier(declaration)||(declaration.propertyName?.text??declaration.name.text)!=='defineConfig'||literal(declaration.parent.parent.parent.moduleSpecifier)!=='prisma/config'||node.arguments.length!==1)return null;
      node=staticValue(node.arguments[0]);
    }
    const props=objectProperties(node);if(!props)return null;
    const schema=props.get('schema'),schemaValue=literal(staticValue(schema));
    if(schema&&!schemaValue)return null;
    const datasource=props.get('datasource'),data=datasource?objectProperties(datasource):null;
    if(datasource&&!data)return null;
    const url=data?.get('url'),urlValue=literal(staticValue(url));
    const protocol=urlValue?.match(/^([A-Za-z][A-Za-z0-9+.-]*):/)?.[1]?.toLowerCase();
    const engine=({postgres:'postgresql',postgresql:'postgresql',mysql:'mysql',file:'sqlite',sqlserver:'sqlserver',mongodb:'mongodb','mongodb+srv':'mongodb',cockroachdb:'cockroachdb'})[protocol];
    return {schema:schemaValue,schemaEvidence:schema?sourceRange(schema,source):undefined,engine,urlEvidence:engine?sourceRange(url,source):undefined};
  };
  const cache=new Map();
  return path=>{
    const root=rootFor(path);if(cache.has(root))return cache.get(root);
    const decide=()=>{
      const selectedConfigs=configs.filter(file=>rootFor(file.path)===root&&
        [root?root+'/prisma.config': 'prisma.config',root?root+'/.config/prisma':'.config/prisma'].some(prefix=>file.path.startsWith(prefix+'.')));
      if(selectedConfigs.length>1)return null;
      const selected=selectedConfigs[0],config=selected?parseConfig(selected):undefined;
      if(selected&&!config)return null;
      let selection,evidence=[];
      if(config?.schema) {
        selection=pathAt(posix.dirname(selected.path),config.schema);evidence.push(config.schemaEvidence);
      } else {
        const manifest=manifests.get(root),custom=manifest?.prisma?.schema;
        if(manifests.has(root)&&manifest===null)return null;
        if(custom!==undefined) {
          selection=pathAt(root,custom);
          const source=inventory.get(root?root+'/package.json':'package.json');
          // JSON is tokenized by the compiler only to locate the schema field;
          // do not expose any other package/config values in result metadata.
          if(source) {
            const json=ts.parseJsonText(source.path,source.content);
            const object=json.statements[0]?.expression,prismaFields=object?.properties?.filter(p=>p.name?.text==='prisma');
            if(prismaFields?.length!==1)return null;
            const fields=prismaFields[0].initializer?.properties?.filter(p=>p.name?.text==='schema');
            if(fields?.length!==1)return null;
            evidence.push(sourceRange(fields[0],json));
          }
        } else {
          const defaults=[root?root+'/prisma/schema.prisma':'prisma/schema.prisma',root?root+'/schema.prisma':'schema.prisma'].filter(candidate=>inventory.has(candidate));
          if(defaults.length>1)return null;selection=defaults[0];
        }
      }
      if(selection===null)return null;
      const schemaFiles=selection?files.filter(file=>file.path.endsWith('.prisma')&&(file.path===selection||file.path.startsWith(selection.replace(/\/$/,'')+'/'))):[];
      const declarations=[];
      for(const file of schemaFiles){const found=schemaProvider(file);if(!found)return null;declarations.push(...found);}
      if(declarations.length>1)return null;
      const schema=declarations[0];
      if(schema&&config?.engine&&config.engine!==schema.engine&&!(schema.engine==='cockroachdb'&&config.engine==='postgresql'))return null;
      if(schema)return {engine:schema.engine,basis:'prisma-schema',evidence:[...evidence,schema.evidence,...(config?.urlEvidence?[config.urlEvidence]:[])]};
      if(config?.engine)return {engine:config.engine,basis:'prisma-config',evidence:[...evidence,config.urlEvidence]};
      return null;
    };
    const result=decide();cache.set(root,result);return result;
  };
}
