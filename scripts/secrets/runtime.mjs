import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,readFile,writeFile,chmod,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';

export const scannerVersion='8.30.1';
// Official release asset SHA-256 digests, reviewed independently of downloads.
export const releases={
  'win32-x64':['windows_x64.zip','d29144deff3a68aa93ced33dddf84b7fdc26070add4aa0f4513094c8332afc4e'],
  'linux-x64':['linux_x64.tar.gz','551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb'],
  'linux-arm64':['linux_arm64.tar.gz','e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080'],
  'darwin-x64':['darwin_x64.tar.gz','dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709'],
  'darwin-arm64':['darwin_arm64.tar.gz','b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5'],
};
export function releaseFor(platform=process.platform,arch=process.arch){
  const release=releases[`${platform}-${arch}`];
  if(!release)throw new Error('SCANNER_PLATFORM_UNSUPPORTED');
  return {name:`gitleaks_${scannerVersion}_${release[0]}`,sha256:release[1],executable:platform==='win32'?'gitleaks.exe':'gitleaks'};
}
export function safeEnvironment(){
  // No GitHub/database/provider tokens, Git config injections or scanner overrides.
  const result={LANG:'C',LC_ALL:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_COUNT:'2',GIT_CONFIG_KEY_0:'core.fsmonitor',GIT_CONFIG_VALUE_0:'false',GIT_CONFIG_KEY_1:'core.hooksPath',GIT_CONFIG_VALUE_1:process.platform==='win32'?'NUL':'/dev/null'};
  for(const key of ['PATH','Path','SystemRoot','SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR'])if(process.env[key])result[key]=process.env[key];
  return result;
}
const exec=promisify(execFile);
export async function quietExec(command,args,options={}){
  try{
    const result=await exec(command,args,{windowsHide:true,encoding:'utf8',timeout:600000,maxBuffer:16*1024*1024,...options,env:safeEnvironment()});
    return {code:0,stdout:result.stdout};
  }catch(error){
    // Child output and exception messages may contain source, credentials or authors.
    if(error&&Number.isInteger(error.code)&&!error.killed&&!error.signal)return {code:error.code,stdout:''};
    throw new Error('SCANNER_PROCESS_FAILED');
  }
}
export function verifyArchive(bytes,expected){
  if(bytes.length>32*1024*1024||createHash('sha256').update(bytes).digest('hex')!==expected)throw new Error('SCANNER_INTEGRITY_FAILED');
}
export async function installScanner(root){
  const release=releaseFor(),cache=resolve(root,'coverage/secret-scanner-cache');
  await mkdir(cache,{recursive:true,mode:0o700});
  const response=await fetch(`https://github.com/gitleaks/gitleaks/releases/download/v${scannerVersion}/${release.name}`,{signal:AbortSignal.timeout(120000)});
  if(!response.ok||!response.body)throw new Error('SCANNER_DOWNLOAD_FAILED');
  const chunks=[];let length=0;
  for await(const chunk of response.body){length+=chunk.length;if(length>32*1024*1024)throw new Error('SCANNER_DOWNLOAD_FAILED');chunks.push(chunk);}
  const bytes=Buffer.concat(chunks);verifyArchive(bytes,release.sha256);
  await writeFile(join(cache,release.name),bytes,{mode:0o600});
}
export async function withScanner(root,callback){
  const release=releaseFor();let archive;
  try{archive=await readFile(resolve(root,'coverage/secret-scanner-cache',release.name));}catch{throw new Error('SCANNER_NOT_INSTALLED');}
  verifyArchive(archive,release.sha256);
  const temporary=await mkdtemp(join(tmpdir(),'codeatlas-secret-scan-'));await chmod(temporary,0o700);
  try{
    const packed=join(temporary,release.name);await writeFile(packed,archive,{mode:0o600});
    const extracted=await quietExec('tar',['-xf',packed,'-C',temporary,release.executable]);
    if(extracted.code!==0)throw new Error('SCANNER_EXTRACTION_FAILED');
    const executable=join(temporary,release.executable);await chmod(executable,0o700);
    return await callback(executable,temporary);
  }finally{
    // Only this freshly-created private directory is removed. Never use repo paths.
    await rm(temporary,{recursive:true,force:true});
  }
}
