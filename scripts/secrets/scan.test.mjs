import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {quietExec,safeEnvironment,verifyArchive,releaseFor,scannerVersion} from './runtime.mjs';
import {sanitizeReport,scanArguments,scanRepository} from './scan.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url)),config=join(root,'.gitleaks.toml');
async function fixture(callback){
  const temporary=await mkdtemp(join(tmpdir(),'codeatlas-scan-test-'));
  try{return await callback(temporary);}finally{await rm(temporary,{recursive:true,force:true});}
}
async function git(cwd,...args){
  const result=await quietExec('git',['-c','user.name=Synthetic Scanner Fixture','-c','user.email=scanner@example.invalid',...args],{cwd});
  assert.equal(result.code,0,'Synthetic fixture Git operation must succeed');return result.stdout.trim();
}
async function put(root,name,content){const path=resolve(root,name);await mkdir(dirname(path),{recursive:true});await writeFile(path,content);}
async function initialize(repo){
  await mkdir(repo,{recursive:true});await git(repo,'init','--quiet');await put(repo,'safe.ts','export const value=1;');await git(repo,'add','safe.ts');await git(repo,'commit','--quiet','-m','Synthetic initial fixture');
}

test('report whitelist excludes matched values, surrounding source and identity fields',()=>{
  const secret='SYNTHETIC_REPORT_VALUE';
  const findings=sanitizeReport([{RuleID:'generic-api-key',File:'src/config.ts',StartLine:3,EndLine:4,Commit:'a'.repeat(40),Secret:secret,Match:secret,Description:secret,Author:secret,Email:secret,Fingerprint:secret,Message:secret,Tags:[secret]}],'history');
  assert.deepEqual(findings,[{scope:'history',rule:'generic-api-key',file:'src/config.ts',lineStart:3,lineEnd:4,commit:'a'.repeat(40)}]);
  assert.equal(JSON.stringify(findings).includes(secret),false);
});
test('rejects malformed reports and masks credential-like filenames',()=>{
  for(const item of [null,{RuleID:'bad\nrule'}, {RuleID:'valid',File:'../../private',StartLine:1,EndLine:1},{RuleID:'valid',File:'x\n::warning::',StartLine:1,EndLine:1},{RuleID:'valid',File:'a.ts',StartLine:0,EndLine:1}])assert.throws(()=>sanitizeReport([item],'working-tree'),/SCANNER_REPORT_INVALID/);
  const result=sanitizeReport([{RuleID:'valid',File:'src/gsk_'+'a'.repeat(40)+'.ts',StartLine:1,EndLine:1}],'working-tree');
  assert.equal(result[0].file,'[hidden credential-like filename]');
});
test('child failures and output overflow never return raw stdout or stderr',async()=>{
  const secret='SYNTHETIC_CHILD_OUTPUT';
  const result=await quietExec(process.execPath,['-e',`console.log('${secret}'); console.error('${secret}'); process.exit(7);`]);
  assert.deepEqual(result,{code:7,stdout:''});
  await assert.rejects(quietExec(process.execPath,['-e',`console.error('${secret}'.repeat(1000));`],{maxBuffer:10}),/^Error: SCANNER_PROCESS_FAILED$/);
});
test('scanner environment excludes service credentials and injected config',()=>{
  process.env.GITLEAKS_CONFIG='synthetic';process.env.GITHUB_TOKEN='synthetic';process.env.WORKER_DATABASE_URL='synthetic';
  try{const env=safeEnvironment();assert.equal(env.GITLEAKS_CONFIG,undefined);assert.equal(env.GITHUB_TOKEN,undefined);assert.equal(env.WORKER_DATABASE_URL,undefined);assert.equal(env.GIT_TERMINAL_PROMPT,'0');}finally{delete process.env.GITLEAKS_CONFIG;delete process.env.GITHUB_TOKEN;delete process.env.WORKER_DATABASE_URL;}
});
test('version and archive integrity are pinned independently of downloads',()=>{
  assert.equal(scannerVersion,'8.30.1');assert.match(releaseFor('linux','x64').sha256,/^[a-f0-9]{64}$/);
  assert.throws(()=>releaseFor('unknown','x64'),/SCANNER_PLATFORM_UNSUPPORTED/);
  assert.throws(()=>verifyArchive(Buffer.from('tampered'),'a'.repeat(64)),/^Error: SCANNER_INTEGRITY_FAILED$/);
  const bytes=Buffer.from('synthetic verified bytes');assert.doesNotThrow(()=>verifyArchive(bytes,createHash('sha256').update(bytes).digest('hex')));
});
test('scan flags require full redaction and override inline and fingerprint ignores',()=>{
  const args=scanArguments('git','repo','policy','report','empty-ignore');
  for(const flag of ['--redact=100','--ignore-gitleaks-allow','--exit-code=10','--no-banner','--log-level=error'])assert.ok(args.includes(flag));
  assert.ok(args.some(arg=>arg.includes('--all --full-history -m --no-ext-diff --no-textconv')));
  assert.equal(args.includes('--verbose'),false);
});
test('real scanner finds deleted history, staged ignored files and untracked source without exposing values',async()=>{
  await fixture(async base=>{
    const repo=join(base,'repo');await initialize(repo);
    const oldToken='ghp_'+randomBytes(18).toString('hex'),newToken='ghp_'+randomBytes(18).toString('hex'),ignoredToken='ghp_'+randomBytes(18).toString('hex'),password=randomBytes(20).toString('hex');
    await put(repo,'.gitignore','.env*\nignored/\n');
    await put(repo,'deleted.ts',`export const token="${oldToken}"; // gitleaks:allow\n`);
    await git(repo,'add','.');await git(repo,'commit','--quiet','-m','Synthetic detection fixture');
    const historyCommit=await git(repo,'rev-parse','HEAD');
    await git(repo,'rm','--quiet','deleted.ts');await git(repo,'commit','--quiet','-m','Synthetic removed fixture');
    await put(repo,'.env.local',`API_TOKEN=${ignoredToken}`);await put(repo,'ignored/private.ts',`const token="${ignoredToken}"`);
    await put(repo,'.env.tracked',`API_TOKEN=${newToken}`);await git(repo,'add','--force','.env.tracked');
    await put(repo,'tests/worker.test.ts',`const url="postgresql://fixture:${password}@database.invalid/db"; // gitleaks:allow\n`);
    const result=await scanRepository(repo,config,root),serialized=JSON.stringify(result);
    assert.equal(result.status,'findings');
    assert.ok(result.findings.some(item=>item.scope==='history'&&item.file==='deleted.ts'));
    assert.ok(result.findings.some(item=>item.scope==='working-tree'&&item.file==='.env.tracked'));
    assert.ok(result.findings.some(item=>item.scope==='working-tree'&&item.file==='tests/worker.test.ts'&&item.rule==='codeatlas-database-credential'));
    assert.equal(result.findings.some(item=>item.file==='.env.local'||item.file.startsWith('ignored/')),false);
    for(const value of [oldToken,newToken,ignoredToken,password,'Synthetic Scanner Fixture','scanner@example.invalid'])assert.equal(serialized.includes(value),false);
    await put(repo,'.gitleaksignore',`${historyCommit}:deleted.ts:github-pat:1\n`);
    await assert.rejects(scanRepository(repo,config,root),/^Error: SCANNER_IGNORE_FILE_UNSUPPORTED$/);
  });
});
test('real scanner succeeds on a clean fixture and fails closed on bad configuration',async()=>{
  await fixture(async base=>{
    const repo=join(base,'repo');await initialize(repo);
    await put(repo,'removed-folder/safe.ts','export {};');await git(repo,'add','.');await git(repo,'commit','--quiet','-m','Synthetic deleted directory');
    await rm(join(repo,'removed-folder'),{recursive:true});
    assert.equal((await scanRepository(repo,config,root)).status,'passed');
    const broken=join(base,'broken.toml');await writeFile(broken,'SYNTHETIC_PRIVATE_DIAGNOSTIC invalid config');
    await assert.rejects(scanRepository(repo,broken,root),/^Error: SCANNER_EXECUTION_FAILED$/);
  });
});
test('shallow history cannot be mistaken for a complete clean scan',async()=>{
  await fixture(async base=>{
    const source=join(base,'source'),clone=join(base,'clone');await initialize(source);
    await git(base,'clone','--quiet','--depth=1',pathToFileURL(source).href,clone);
    await assert.rejects(scanRepository(clone,config,root),/^Error: SCANNER_SHALLOW_HISTORY$/);
  });
});
test('a replaced parent directory cannot follow a link into ignored private files',async()=>{
  await fixture(async base=>{
    const repo=join(base,'repo'),outside=join(base,'outside');await initialize(repo);
    await put(repo,'src/file.ts','export {};');await git(repo,'add','.');await git(repo,'commit','--quiet','-m','Synthetic source directory');
    await put(outside,'file.ts','SYNTHETIC_PRIVATE_FILE');await rm(join(repo,'src'),{recursive:true});
    await symlink(outside,join(repo,'src'),process.platform==='win32'?'junction':'dir');
    await assert.rejects(scanRepository(repo,config,root),/^Error: SCANNER_UNSUPPORTED_ENTRY$/);
  });
});
