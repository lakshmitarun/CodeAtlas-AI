import {EventEmitter} from 'node:events';
import {PassThrough,Writable} from 'node:stream';
import {beforeEach,describe,expect,it,vi} from 'vitest';
import {analyze} from '../worker/parser/analyze.mjs';
import {parserEntrypoint} from '../worker/sandbox-policy';

const mocks=vi.hoisted(()=>({exec:vi.fn(),spawn:vi.fn()}));
vi.mock('node:child_process',async()=>{
  const {promisify}=await import('node:util');
  const execFile=Object.assign((...args:unknown[])=>mocks.exec(...args),{[promisify.custom]:(...args:unknown[])=>mocks.exec(...args)});
  return {execFile,spawn:mocks.spawn};
});
import {checkSandbox,analyzeIsolated} from '../worker/sandbox';
const files=[{path:'probe.ts',content:'export const probe=1;'}],id='sha256:'+'a'.repeat(64);
const image=()=>({Id:id,Os:'linux',Config:{User:'10001:10001',Labels:{'io.codeatlas.parser':'1'},Entrypoint:['timeout',...parserEntrypoint]}});
function child(output=JSON.stringify(analyze(files)),hang=false) {
  let closed=false;const stdout=new PassThrough(),stderr=new PassThrough(),value=new EventEmitter();
  const close=(code:number)=>{if(!closed){closed=true;value.emit('close',code);}};
  return Object.assign(value,{stdout,stderr,kill:vi.fn(()=>{queueMicrotask(()=>close(137));return true;}),
    stdin:new Writable({write(_chunk,_encoding,done){done();},final(done){done();if(!hang)queueMicrotask(()=>{stdout.write(output);stdout.end();close(0);});}})});
}
beforeEach(()=>{
  vi.clearAllMocks();mocks.exec.mockImplementation(async(_command,args:string[])=>{
    if(args[0]==='info')return {stdout:'linux\n',stderr:''};
    if(args[0]==='image')return {stdout:JSON.stringify([image()]),stderr:''};
    return {stdout:'removed',stderr:''};
  });mocks.spawn.mockImplementation(()=>child());
});
describe('Docker preflight, cancellation and cleanup boundaries',()=>{
  it('validates the daemon/image and pins runtime commands to the inspected image ID',async()=>{
    await checkSandbox('docker');const args=mocks.spawn.mock.calls[0][1] as string[];
    expect(args).toContain(id);expect(args).not.toContain('codeatlas-parser:local');expect(args).toContain('--entrypoint=timeout');
    expect(mocks.exec.mock.calls.some(([,args])=>args[0]==='rm'&&args[1]==='--force')).toBe(true);
  });
  it.each(['root','volume','entrypoint','label','windows'])('fails closed for an unsuitable image: %s',async issue=>{
    const value=image();if(issue==='root')value.Config.User='0';if(issue==='entrypoint')value.Config.Entrypoint=['sh'];if(issue==='label')value.Config.Labels['io.codeatlas.parser']='wrong';if(issue==='windows')value.Os='windows';
    const inspected=issue==='volume'?{...value,Config:{...value.Config,Volumes:{'/host':{}}}}:value;
    mocks.exec.mockImplementation(async(_command,args:string[])=>({stdout:args[0]==='info'?'linux':JSON.stringify([inspected]),stderr:''}));
    await expect(checkSandbox('docker')).rejects.toThrow('preflight failed');expect(mocks.spawn).not.toHaveBeenCalled();
  });
  it('rejects a non-Linux daemon before starting a child',async()=>{
    mocks.exec.mockResolvedValue({stdout:'windows',stderr:''});await expect(checkSandbox('docker')).rejects.toThrow('Linux Docker engine');expect(mocks.spawn).not.toHaveBeenCalled();
  });
  it('treats --rm already having removed the container as successful cleanup',async()=>{
    const normal=mocks.exec.getMockImplementation()!;mocks.exec.mockImplementation(async(command,args:string[])=>{if(args[0]==='rm')throw {stderr:'Error: No such container: generated-name'};return normal(command,args);});
    await expect(checkSandbox('docker')).resolves.toBeUndefined();
  });
  it('does not swallow an unconfirmed container removal',async()=>{
    await checkSandbox('docker');const normal=mocks.exec.getMockImplementation()!;
    mocks.exec.mockImplementation(async(command,args:string[])=>{if(args[0]==='rm')throw {stderr:'daemon unavailable'};return normal(command,args);});
    await expect(analyzeIsolated(files,0,'docker',new AbortController().signal)).rejects.toThrow('SANDBOX_CLEANUP_FAILED');
  });
  it('kills the Docker client and removes its named container on cancellation',async()=>{
    await checkSandbox('docker');const pending=child('',true);mocks.spawn.mockReturnValue(pending);const stop=new AbortController();
    const run=analyzeIsolated(files,0,'docker',stop.signal);stop.abort();await expect(run).rejects.toThrow('ANALYSIS_ABORTED');
    expect(pending.kill).toHaveBeenCalled();const args=mocks.spawn.mock.calls.at(-1)![1] as string[],name=args[args.indexOf('--name')+1];
    expect(mocks.exec.mock.calls.some(([,args])=>args.join(' ')==='rm --force '+name)).toBe(true);
  });
  it('rejects malformed parser JSON with a safe error and still cleans up',async()=>{
    await checkSandbox('docker');mocks.spawn.mockImplementation(()=>child('{"secret":"not-a-result"}'));
    await expect(analyzeIsolated(files,0,'docker',new AbortController().signal)).rejects.toThrow('INVALID_PARSER_RESULT');
    expect(mocks.exec.mock.calls.filter(([,args])=>args[0]==='rm')).toHaveLength(2);
  });
  it('bounds parser output before accepting a result',async()=>{
    await checkSandbox('docker');mocks.spawn.mockImplementation(()=>child('x'.repeat(8388609)));
    await expect(analyzeIsolated(files,0,'docker',new AbortController().signal)).rejects.toThrow('RESULT_LIMIT');
  });
});
