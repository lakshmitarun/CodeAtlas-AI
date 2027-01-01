// Download public advisories separately; never give a networked scanner the image.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,mkdtemp,readFile,writeFile,unlink,rmdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {dockerEnvironment,parserImage} from '../worker/sandbox-policy';

const scanner='aquasec/trivy@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36';
const exec=promisify(execFile);
const docker=(args:string[])=>exec('docker',args,{env:dockerEnvironment(),windowsHide:true,timeout:900000,maxBuffer:2*1024*1024});
// A capability-free root container cannot write a Linux runner-owned 0755
// report directory. Match the host user instead of widening bind permissions.
// Docker Desktop presents Windows bind mounts as UID 0; native Linux mounts
// retain the host runner's actual UID/GID.
const scannerUser=process.platform==='win32'?'0:0':`${process.getuid!()}:${process.getgid!()}`;
async function container(args:string[]) {
  const name=`codeatlas-image-scan-${randomUUID()}`;
  try{return await docker(['run','--rm','--pull=never','--name',name,...args]);}
  finally {
    try{await docker(['rm','--force',name]);}
    catch(error){if(!error||typeof error!=='object'||!('stderr' in error)||!/No such (?:container|object)/i.test(String(error.stderr)))throw new Error('SCANNER_CLEANUP_FAILED');}
  }
}
const root=resolve('coverage/image-scan'),cache=join(root,'cache');
const worker=process.argv.includes('--worker');
const targetImage=worker?'codeatlas-worker:vercel':parserImage;
const reportPrefix=worker?'vercel-worker':'parser-image';
const summary:{status:'failed'|'passed';checkedAt:string;scanner:string;imageId?:string;database?:unknown;counts?:Record<string,number>;code?:string;stage?:string}={status:'failed',checkedAt:new Date().toISOString(),scanner};
let temporary:string|undefined;
try {
  await mkdir(cache,{recursive:true});
  // Resolve the local tag once. Both archive and report refer to this immutable ID.
  const image=JSON.parse((await docker(['image','inspect',targetImage])).stdout)[0];
  if(!/^sha256:[a-f0-9]{64}$/.test(image.Id))throw new Error('INVALID_IMAGE_ID');
  summary.imageId=image.Id;
  console.log('Downloading pinned scanner and public advisories (no parser image mounted).');
  summary.stage='download-advisories';
  await docker(['pull',scanner]);
  await container(['--user',scannerUser,'--cpus=1','--memory=1g',
    '--mount',`type=bind,source=${cache},target=/cache`,scanner,'image',
    '--download-db-only','--cache-dir','/cache','--disable-telemetry','--skip-version-check','--no-progress']);
  summary.database=JSON.parse(await readFile(join(cache,'db','metadata.json'),'utf8'));
  const updated=Date.parse((summary.database as {UpdatedAt:string}).UpdatedAt);
  if(!Number.isFinite(updated)||Date.now()-updated>48*60*60*1000)throw new Error('STALE_ADVISORY_DATABASE');
  temporary=await mkdtemp(join(root,'run-'));
  const archive=join(temporary,'image.tar');
  const output=join(temporary,'output');
  await mkdir(output);
  await docker(['image','save','--output',archive,image.Id]);
  console.log(`Scanning ${image.Id} with networking disabled.`);
  summary.stage='offline-image-scan';
  await container(['--user',scannerUser,'--network=none','--read-only','--cap-drop=ALL',
    '--security-opt=no-new-privileges','--cpus=1','--memory=1g','--pids-limit=128',
    '--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=512m',
    '--mount',`type=bind,source=${archive},target=/image.tar,readonly`,
    '--mount',`type=bind,source=${cache},target=/cache,readonly`,
    '--mount',`type=bind,source=${output},target=/report`,
    scanner,'image','--input','/image.tar','--cache-dir','/cache','--cache-backend','memory',
    '--scanners','vuln','--offline-scan','--skip-db-update','--skip-java-db-update',
    '--skip-check-update','--skip-version-check','--disable-telemetry','--ignorefile','',
    '--config','','--parallel','1','--exit-on-eol','1','--format','json','--output','/report/result.json']);
  summary.stage='validate-report';
  const raw=await readFile(join(output,'result.json'),'utf8');
  const report=JSON.parse(raw);
  if(!Array.isArray(report.Results)||!report.Results.some((r:{Class?:string})=>r.Class==='os-pkgs')||
    !report.Results.some((r:{Packages?:{Name:string}[]})=>r.Packages?.some(p=>p.Name==='typescript')))throw new Error('INCOMPLETE_IMAGE_SCAN');
  await writeFile(resolve(`coverage/${reportPrefix}-vulnerabilities.json`),raw);
  const counts:Record<string,number>={UNKNOWN:0,LOW:0,MEDIUM:0,HIGH:0,CRITICAL:0};
  for(const result of report.Results)for(const vulnerability of result.Vulnerabilities??[]){
    if(!Object.hasOwn(counts,vulnerability.Severity))throw new Error('INCOMPLETE_IMAGE_SCAN');
    counts[vulnerability.Severity]++;
  }
  summary.counts=counts;
  console.log(JSON.stringify(counts));
  // Include unfixed advisories. No blanket exceptions or ignored severities.
  if(counts.HIGH||counts.CRITICAL)throw new Error('SIGNIFICANT_IMAGE_VULNERABILITIES');
  summary.status='passed';
} catch(error) {
  const known=['INVALID_IMAGE_ID','INCOMPLETE_IMAGE_SCAN','SIGNIFICANT_IMAGE_VULNERABILITIES','SCANNER_CLEANUP_FAILED','STALE_ADVISORY_DATABASE'];
  summary.code=error instanceof Error&&known.includes(error.message)?error.message:'IMAGE_SCAN_FAILED';
  if(summary.code==='IMAGE_SCAN_FAILED'&&error&&typeof error==='object'&&'stderr' in error&&/permission denied|operation not permitted/i.test(String(error.stderr)))summary.code='SCANNER_FILESYSTEM_ACCESS_DENIED';
  console.error(summary.code);
  process.exitCode=1;
} finally {
  await mkdir(resolve('coverage'),{recursive:true});
  await writeFile(resolve(`coverage/${reportPrefix}-scan.json`),JSON.stringify(summary,null,2)+'\n');
  if(temporary){
    for(const file of ['image.tar','output/result.json'])await unlink(join(temporary,file)).catch(()=>{});
    await rmdir(join(temporary,'output')).catch(()=>{});
    await rmdir(temporary).catch(()=>{});
  }
}
