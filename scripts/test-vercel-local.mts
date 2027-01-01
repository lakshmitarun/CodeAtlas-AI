import {spawn} from 'node:child_process';
// This test uses Docker as a local SDK transport. It does not contact Vercel.
const child=spawn(process.execPath,['node_modules/vitest/vitest.mjs','run','tests/vercel-local-execution.test.ts'],{
  stdio:'inherit',windowsHide:true,env:{...process.env,CODEATLAS_VERCEL_LOCAL_TEST:'1'},
});
child.on('error',()=>{console.error('Local Vercel execution test could not start.');process.exitCode=1;});
child.on('exit',code=>{process.exitCode=code??1;});
