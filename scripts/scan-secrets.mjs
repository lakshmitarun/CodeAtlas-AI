import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {installScanner,scannerVersion} from './secrets/runtime.mjs';
import {scanRepository} from './secrets/scan.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const output=resolve(root,'coverage/secret-scan.json');
try{
  await mkdir(resolve(root,'coverage'),{recursive:true});
  if(process.argv.length===3&&process.argv[2]==='--install'){
    await installScanner(root);console.log(`Verified Gitleaks ${scannerVersion} is ready. No repository content was uploaded.`);
  }else{
    if(process.argv.length!==2)throw new Error('SCANNER_ARGUMENTS_INVALID');
    // Overwrite any stale green result before starting. Raw child errors never escape.
    await writeFile(output,JSON.stringify({version:1,status:'incomplete',code:'SCANNER_NOT_FINISHED'})+'\n',{mode:0o600});
    const report=await scanRepository(root,resolve(root,'.gitleaks.toml'));
    await writeFile(output,JSON.stringify(report,null,2)+'\n',{mode:0o600});
    console.log(JSON.stringify({status:report.status,count:report.findings.length,report:'coverage/secret-scan.json'}));
    for(const finding of report.findings)console.log(JSON.stringify(finding));
    process.exitCode=report.status==='passed'?0:1;
  }
}catch(error){
  const allowed=new Set(['SCANNER_PLATFORM_UNSUPPORTED','SCANNER_INTEGRITY_FAILED','SCANNER_NOT_INSTALLED','SCANNER_EXTRACTION_FAILED','SCANNER_DOWNLOAD_FAILED','SCANNER_PROCESS_FAILED','SCANNER_EXECUTION_FAILED','SCANNER_REPORT_INVALID','SCANNER_GIT_FAILED','SCANNER_SHALLOW_HISTORY','SCANNER_REPOSITORY_ROOT_REQUIRED','SCANNER_INVENTORY_LIMIT','SCANNER_PATH_INVALID','SCANNER_UNSUPPORTED_ENTRY','SCANNER_READ_FAILED','SCANNER_ARGUMENTS_INVALID','SCANNER_IGNORE_FILE_UNSUPPORTED']);
  const code=allowed.has(error?.message)?error.message:'SCANNER_FAILED';
  const report={version:1,status:'incomplete',code};
  try{await writeFile(output,JSON.stringify(report)+'\n',{mode:0o600});}catch{/* Never print a filesystem exception or raw output. */}
  console.error(JSON.stringify(report));process.exitCode=2;
}
