import {mkdir,readFile,writeFile,lstat,copyFile} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute,dirname} from 'node:path';
import {quietExec,scannerVersion,withScanner} from './runtime.mjs';

const maximumReport=16*1024*1024;
export function sanitizeReport(value,scope){
  if(!['history','working-tree'].includes(scope))throw new Error('SCANNER_REPORT_INVALID');
  if(!Array.isArray(value)||value.length>50000)throw new Error('SCANNER_REPORT_INVALID');
  return value.map(item=>{
    if(!item||typeof item!=='object'||typeof item.RuleID!=='string'||!/^[a-z0-9-]{1,80}$/.test(item.RuleID)||typeof item.File!=='string'||!Number.isSafeInteger(item.StartLine)||item.StartLine<1||!Number.isSafeInteger(item.EndLine)||item.EndLine<item.StartLine)throw new Error('SCANNER_REPORT_INVALID');
    // No Match, Secret, Description, author, email, message, fingerprint or tags.
    // JSON output escapes control characters and cannot become workflow commands.
    let file=item.File.replaceAll('\\','/');
    if(file.length>1024||!file||isAbsolute(file)||/^[a-z]:/i.test(file)||file.split('/').some(part=>part==='..')||/[\x00-\x1f\x7f]/.test(file))throw new Error('SCANNER_REPORT_INVALID');
    // File names themselves must not reveal recognizable credential formats.
    if(/(?:gh[pousr]_|github_pat_|gsk_|sk-(?:proj-)?|sb_secret_|AKIA|ASIA|eyJ)[A-Za-z0-9_-]{12,}|:\/\//.test(file))file='[hidden credential-like filename]';
    const commit=scope==='history'&&typeof item.Commit==='string'&&/^[a-f0-9]{40,64}$/.test(item.Commit)?item.Commit:undefined;
    if(scope==='history'&&!commit)throw new Error('SCANNER_REPORT_INVALID');
    return {scope,rule:item.RuleID,file,lineStart:item.StartLine,lineEnd:item.EndLine,...(commit?{commit}:{})};
  });
}
export function scanArguments(mode,target,config,report,ignore){
  return [mode,target,'--config',config,'--redact=100','--report-format=json','--report-path',report,'--exit-code=10','--no-banner','--no-color','--log-level=error','--ignore-gitleaks-allow','--gitleaks-ignore-path',ignore,'--timeout=300',...(mode==='git'?['--log-opts=--all --full-history -m --no-ext-diff --no-textconv']:[])];
}
async function git(root,args){
  const result=await quietExec('git',['-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null',...args],{cwd:root});
  if(result.code!==0)throw new Error('SCANNER_GIT_FAILED');return result.stdout;
}
async function scan(executable,args,root,report,scope){
  const result=await quietExec(executable,args,{cwd:root});
  if(result.code!==0&&result.code!==10)throw new Error('SCANNER_EXECUTION_FAILED');
  const info=await lstat(report);if(!info.isFile()||info.size>maximumReport)throw new Error('SCANNER_REPORT_INVALID');
  let parsed;try{parsed=JSON.parse(await readFile(report,'utf8'));}catch{throw new Error('SCANNER_REPORT_INVALID');}
  const findings=sanitizeReport(parsed??[],scope);
  if((result.code===10)!==(findings.length>0))throw new Error('SCANNER_REPORT_INVALID');
  return findings;
}
export async function scanRepository(root,config,cacheRoot=root){
  root=resolve(root);config=resolve(config);
  // Gitleaks also loads source/.gitleaksignore even when an alternate ignore
  // path is supplied. Reject that file rather than silently suppress findings.
  try{await lstat(join(root,'.gitleaksignore'));throw new Error('SCANNER_IGNORE_FILE_UNSUPPORTED');}
  catch(error){if(error.code!=='ENOENT')throw error;}
  if((await git(root,['rev-parse','--is-shallow-repository'])).trim()!=='false')throw new Error('SCANNER_SHALLOW_HISTORY');
  const top=(await git(root,['rev-parse','--show-toplevel'])).trim();
  if(relative(root,top)!=='')throw new Error('SCANNER_REPOSITORY_ROOT_REQUIRED');
  const head=(await git(root,['rev-parse','HEAD'])).trim();if(!/^[a-f0-9]{40,64}$/.test(head))throw new Error('SCANNER_GIT_FAILED');
  return withScanner(cacheRoot,async(executable,temporary)=>{
    const checkout=join(temporary,'checkout'),ignore=join(temporary,'empty-ignore');await mkdir(checkout);await writeFile(ignore,'',{mode:0o600});
    // Ignore local ignored files, but always include force-tracked files. Copying
    // an explicit inventory avoids traversal of .git, node_modules and .env.local.
    const names=[...new Set((await git(root,['ls-files','--cached','--others','--exclude-standard','-z'])).split('\0').filter(Boolean))];
    if(names.length>50000)throw new Error('SCANNER_INVENTORY_LIMIT');
    let bytes=0,files=0;
    for(const name of names){
      const source=resolve(root,name),local=relative(root,source);
      if(!local||isAbsolute(local)||local.split(/[\\/]/).includes('..')||name.split(/[\\/]/)[0]==='.git')throw new Error('SCANNER_PATH_INVALID');
      let info;try{info=await lstat(source);}catch(error){if(error.code==='ENOENT')continue;throw new Error('SCANNER_READ_FAILED');}
      const parents=local.split(/[\\/]/).slice(0,-1);let parent=root;
      for(const part of parents){parent=join(parent,part);const info=await lstat(parent);if(info.isSymbolicLink()||!info.isDirectory())throw new Error('SCANNER_UNSUPPORTED_ENTRY');}
      // Never follow symlinks into ignored secrets or outside the repository.
      if(!info.isFile())throw new Error('SCANNER_UNSUPPORTED_ENTRY');
      bytes+=info.size;if(info.size>32*1024*1024||bytes>256*1024*1024)throw new Error('SCANNER_INVENTORY_LIMIT');
      const destination=join(checkout,local);await mkdir(dirname(destination),{recursive:true,mode:0o700});await copyFile(source,destination);files++;
    }
    const history=await scan(executable,scanArguments('git',root,config,join(temporary,'history.json'),ignore),root,join(temporary,'history.json'),'history');
    const working=await scan(executable,scanArguments('dir','.',config,join(temporary,'checkout.json'),ignore),checkout,join(temporary,'checkout.json'),'working-tree');
    return {version:1,scanner:`gitleaks ${scannerVersion}`,status:history.length||working.length?'findings':'passed',checkedAt:new Date().toISOString(),head,scope:{history:'all locally available refs; full non-shallow history',workingTree:'tracked and non-ignored untracked regular files',files,bytes},findings:[...history,...working]};
  });
}
