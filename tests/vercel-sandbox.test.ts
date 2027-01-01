import {beforeEach,afterEach,describe,expect,it,vi} from 'vitest';
import {analyze} from '../worker/parser/analyze.mjs';
import {workerConfig} from '../worker/contracts';
import {vercelSandboxConfig} from '../worker/vercel-config';

const mocks=vi.hoisted(()=>({create:vi.fn(),get:vi.fn()}));
vi.mock('@vercel/sandbox',()=>({Sandbox:{create:mocks.create,get:mocks.get}}));
vi.mock('../worker/parser-assets',()=>({remoteParserRoot:'/opt/codeatlas',parserAssets:async()=>({digest:'a'.repeat(64),files:[{path:'/opt/codeatlas/worker/parser/main.mjs',content:Buffer.from('trusted parser'),mode:0o444}]})}));
import {analyzeVercel,checkVercelSandbox} from '../worker/vercel-sandbox';

const image='vercel/sandbox/node:24@sha256:'+'b'.repeat(64);
const files=[{path:'api.ts',content:'export const route=1;'}];
let hang=false,outputOverride:string|undefined;
const apiError=(status:number)=>Object.assign(new Error('private-provider-body'),{response:{status}});
function abortable(signal:AbortSignal) {
  return new Promise<void>((_,reject)=>{if(signal.aborted)reject(new Error('aborted'));else signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});});
}
function box() {
  const session={networkPolicy:'deny-all',memory:2048,vcpus:1,timeout:180000,
    writeFiles:vi.fn().mockResolvedValue(undefined),runCommand:vi.fn(async(params:{cmd:string;args:string[];signal:AbortSignal})=>{
      if(params.cmd==='mkdir'||params.cmd==='sh')return {exitCode:0};
      const isParser=params.args.at(-1)?.endsWith('/main.mjs');
      let input='';let close!:()=>void;
      const closed=new Promise<void>(resolve=>{close=resolve;});
      return {writeStdin:vi.fn(async(chunk:string)=>{input+=chunk;}),closeStdin:vi.fn(async()=>{close();}),
        async *logs({signal}:{signal:AbortSignal}) {
          if(isParser){if(hang)await abortable(signal);await closed;const value=JSON.parse(input);yield {stream:'stdout',data:outputOverride??JSON.stringify(analyze(value.files,value.excludedEntries))};}
          else yield {stream:'stdout',data:'POLICY_OK'};
        },wait:vi.fn().mockResolvedValue({exitCode:0})};
    })};
  return {persistent:false,architecture:'amd64',image,tags:{purpose:'codeatlas-parser'},currentSession:()=>session,session,
    stop:vi.fn().mockResolvedValue({status:'stopped'}),delete:vi.fn().mockResolvedValue(undefined)};
}
beforeEach(()=>{vi.clearAllMocks();hang=false;outputOverride=undefined;vi.stubEnv('VERCEL_OIDC_TOKEN','test-provider-token');vi.stubEnv('VERCEL_SANDBOX_API_URL','');vi.stubEnv('VERCEL_SANDBOX_IMAGE','vercel/sandbox/node:24');mocks.create.mockImplementation(async()=>box());mocks.get.mockRejectedValue(apiError(404));});
afterEach(()=>vi.unstubAllEnvs());

describe('Vercel sandbox policy and lifecycle',()=>{
  it('does not allow execution without a successful preflight',async()=>{
    mocks.create.mockRejectedValue(apiError(401));await expect(checkVercelSandbox()).rejects.toThrow('SANDBOX_AUTH_FAILED');
    await expect(analyzeVercel(files,0,new AbortController().signal)).rejects.toThrow('PREFLIGHT_REQUIRED');
  });
  it('verifies an ephemeral offline VM and pins later executions to its resolved image',async()=>{
    const first=box(),second=box();mocks.create.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    expect(await checkVercelSandbox()).toEqual({image,parserDigest:'a'.repeat(64)});
    const result=await analyzeVercel(files,0,new AbortController().signal);expect(result.files[0].path).toBe('api.ts');
    expect(mocks.create.mock.calls[0][0]).toMatchObject({persistent:false,env:{},ports:[],networkPolicy:'deny-all',timeout:180000,resources:{vcpus:1},architecture:'amd64',baseUrl:'https://api.vercel.com'});
    expect(mocks.create.mock.calls[1][0].image).toBe(image);
    expect(second.session.writeFiles.mock.calls[0][0]).toHaveLength(1);
    const parser=second.session.runCommand.mock.calls.find(([p])=>p.args.at(-1)?.endsWith('/main.mjs'))![0];
    expect(parser.args).toEqual(expect.arrayContaining(['-i','--reuid=10001','--no-new-privs','--permission','--max-old-space-size=256','--nproc=64:64']));
    expect(parser.args).not.toContain('test-provider-token');expect(second.delete).toHaveBeenCalled();
    expect(second.stop.mock.calls[0][0].signal.aborted).toBe(false);
  });
  it.each(['network','memory','persistent','architecture','unresolved-image'])('rejects unsafe provider metadata before uploading assets: %s',async issue=>{
    const value=box();if(issue==='network')value.session.networkPolicy='allow-all';if(issue==='memory')value.session.memory=8192;if(issue==='persistent')value.persistent=true;if(issue==='architecture')value.architecture='arm64';if(issue==='unresolved-image')value.image='floating:latest';
    mocks.create.mockResolvedValue(value);await expect(checkVercelSandbox()).rejects.toThrow('POLICY_FAILED');expect(value.session.writeFiles).not.toHaveBeenCalled();expect(value.delete).toHaveBeenCalled();
  });
  it('rejects unsafe paths and oversized escaped input before allocating a VM',async()=>{
    await checkVercelSandbox();mocks.create.mockClear();
    await expect(analyzeVercel([{path:'../escape.ts',content:'x'}],0,new AbortController().signal)).rejects.toThrow('INPUT_LIMIT');
    await expect(analyzeVercel(Array.from({length:256},(_,i)=>({path:`${i}.ts`,content:'\u0001'.repeat(120000)})),0,new AbortController().signal)).rejects.toThrow('INPUT_LIMIT');
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it('does not allocate a VM for an already cancelled operation',async()=>{
    const stop=new AbortController();stop.abort();await expect(analyzeVercel(files,0,stop.signal)).rejects.toThrow();expect(mocks.create).not.toHaveBeenCalled();
  });
  it('deletes a VM returned after cancellation without uploading any assets',async()=>{
    await checkVercelSandbox();const value=box(),stop=new AbortController();mocks.create.mockImplementation(async()=>{stop.abort();return value;});
    await expect(analyzeVercel(files,0,stop.signal)).rejects.toThrow('ANALYSIS_ABORTED');expect(value.session.writeFiles).not.toHaveBeenCalled();expect(value.delete).toHaveBeenCalled();
  });
  it('cancels streaming and uses an independent cleanup deadline',async()=>{
    await checkVercelSandbox();const value=box(),stop=new AbortController();hang=true;mocks.create.mockResolvedValue(value);
    const pending=analyzeVercel(files,0,stop.signal);const assertion=expect(pending).rejects.toThrow('ANALYSIS_ABORTED');
    await vi.waitFor(()=>expect(value.session.runCommand).toHaveBeenCalledTimes(3));stop.abort();await assertion;
    expect(value.delete).toHaveBeenCalled();expect(value.delete.mock.calls[0][0].signal.aborted).toBe(false);
  });
  it.each([['{broken','INVALID_PARSER_RESULT'],['x'.repeat(8388609),'RESULT_LIMIT']])('rejects malformed or oversized output and still deletes the VM',async(output,code)=>{
    await checkVercelSandbox();const value=box();mocks.create.mockResolvedValue(value);outputOverride=output;
    await expect(analyzeVercel(files,0,new AbortController().signal)).rejects.toThrow(code);expect(value.delete).toHaveBeenCalled();
  });
  it('fails closed when deletion cannot be confirmed even after a valid analysis',async()=>{
    await checkVercelSandbox();const value=box();value.delete.mockRejectedValue(new Error('secret transport details'));mocks.create.mockResolvedValue(value);
    await expect(analyzeVercel(files,0,new AbortController().signal)).rejects.toThrow('SANDBOX_CLEANUP_FAILED');
  });
  it('accepts an already-deleted response and deletion after stop failure',async()=>{
    await checkVercelSandbox();const value=box();value.stop.mockRejectedValue(new Error('already stopped'));value.delete.mockRejectedValue(apiError(404));mocks.create.mockResolvedValue(value);
    await expect(analyzeVercel(files,0,new AbortController().signal)).resolves.toMatchObject({files:[{path:'api.ts'}]});
  });
  it('recovers a possibly created VM by its unique name following a transport loss',async()=>{
    await checkVercelSandbox();const value=box();mocks.create.mockRejectedValue(new Error('connection lost'));mocks.get.mockResolvedValue(value);
    await expect(analyzeVercel(files,0,new AbortController().signal)).rejects.toThrow('SANDBOX_FAILED');expect(mocks.get.mock.calls[0][0]).toMatchObject({name:expect.stringMatching(/^codeatlas-parser-/),resume:false});expect(value.delete).toHaveBeenCalled();
  });
  it('does not continue after an ambiguous creation whose absence cannot be confirmed',async()=>{
    await checkVercelSandbox();mocks.create.mockRejectedValue(new Error('connection lost'));
    await expect(analyzeVercel(files,0,new AbortController().signal)).rejects.toThrow('SANDBOX_CLEANUP_FAILED');
  });
  it.each([[401,'SANDBOX_AUTH_FAILED'],[402,'SANDBOX_QUOTA'],[429,'SANDBOX_UNAVAILABLE']])('sanitizes an explicitly rejected create (%s)',async(status,code)=>{
    mocks.create.mockRejectedValue(apiError(status));await expect(checkVercelSandbox()).rejects.toThrow(code);expect(mocks.get).not.toHaveBeenCalled();
  });
});

describe('hosted worker configuration',()=>{
  const base={NODE_ENV:'production',WORKER_DATABASE_URL:'postgres://codeatlas_runner:test@localhost/postgres',WORKER_SANDBOX:'vercel',VERCEL_OIDC_TOKEN_FILE:'/run/token'};
  it('permits Vercel isolation in production with daemon OIDC',()=>expect(workerConfig(base).sandbox).toBe('vercel'));
  it('requires provider authentication before attempting a claim',()=>expect(()=>workerConfig({...base,VERCEL_OIDC_TOKEN_FILE:undefined})).toThrow('AUTH_REQUIRED'));
  it('rejects custom API endpoints and untrusted image references',()=>{
    expect(()=>vercelSandboxConfig({...base,VERCEL_SANDBOX_API_URL:'https://other.invalid'})).toThrow('OVERRIDE_DENIED');
    expect(()=>vercelSandboxConfig({...base,VERCEL_SANDBOX_IMAGE:'other/image:latest'})).toThrow('IMAGE_INVALID');
  });
});
