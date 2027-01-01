import {afterEach,describe,expect,it,vi} from "vitest";
import {dockerPolicyArgs,parserEnvironment,dockerEnvironment,parserEntrypoint} from "../worker/sandbox-policy";
import {workerConfig} from "../worker/contracts";
import {analyzeIsolated} from "../worker/sandbox";

afterEach(()=>vi.unstubAllEnvs());
describe('fixed parser isolation policy',()=>{
  it('requires an unprivileged read-only offline resource-bounded container without host mounts',()=>{
    const args=dockerPolicyArgs('codeatlas-parser-00000000-0000-4000-8000-000000000001');
    for(const flag of ['--pull=never','--init','--restart=no','--user=10001:10001','--network=none','--ipc=none','--read-only','--memory=512m','--memory-swap=512m','--cpus=1','--pids-limit=64','--cap-drop=ALL','--security-opt=no-new-privileges','--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=16m'])expect(args).toContain(flag);
    expect(args.some(arg=>/^--(?:env|env-file|volume|mount|privileged|device|publish)(?:=|$)/.test(arg))).toBe(false);
    expect(parserEntrypoint).toEqual(['--signal=KILL','130s','node','--max-old-space-size=256','worker/parser/main.mjs']);
  });
  it('rejects injected container names',()=>expect(()=>dockerPolicyArgs('other;command')).toThrow('INVALID_SANDBOX_NAME'));
  it('keeps database, GitHub and arbitrary host secrets out of both child environments',()=>{
    for(const key of ['WORKER_DATABASE_URL','GITHUB_TOKEN','SUPABASE_SERVICE_ROLE_KEY','ARBITRARY_SECRET'])vi.stubEnv(key,'private-marker');
    for(const env of [parserEnvironment(),dockerEnvironment()])expect(JSON.stringify(env)).not.toContain('private-marker');
  });
  it('passes Docker connection configuration only to the trusted Docker CLI',()=>{
    vi.stubEnv('DOCKER_HOST','unix:///run/user/1000/docker.sock');expect(dockerEnvironment().DOCKER_HOST).toContain('docker.sock');expect(parserEnvironment().DOCKER_HOST).toBeUndefined();
  });
  it('rejects production process mode even with the development override',()=>{
    expect(()=>workerConfig({NODE_ENV:'production',WORKER_DATABASE_URL:'postgres://codeatlas_runner:test@localhost/postgres',WORKER_SANDBOX:'process',WORKER_ALLOW_LOCAL_PROCESS:'1'})).toThrow('local process mode is development only');
  });
  it('does not start a child for a pre-aborted request or invalid input',async()=>{
    const stop=new AbortController();stop.abort();await expect(analyzeIsolated([{path:'a.ts',content:'export {}'}],0,'process',stop.signal)).rejects.toThrow();
    await expect(analyzeIsolated([{path:'../secret.ts',content:'x'}],0,'process',new AbortController().signal)).rejects.toThrow('INPUT_LIMIT');
  });
  it('bounds JSON escaping expansion before starting a parser',async()=>{
    const content='\u0001'.repeat(262144);
    await expect(analyzeIsolated(Array.from({length:50},(_,index)=>({path:`file${index}.ts`,content})),0,'process',new AbortController().signal)).rejects.toThrow('INPUT_LIMIT');
  });
});
