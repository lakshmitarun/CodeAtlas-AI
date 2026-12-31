import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import tar from "tar-stream";
import { describe, expect, it } from "vitest";
import { parseAnalysisLimits } from "../lib/config";
import { eligiblePath, readArchive } from "../worker/archive";
import { analyze } from "../worker/parser/analyze.mjs";
import { resultSchema, workerConfig } from "../worker/contracts";
import { analyzeIsolated } from "../worker/sandbox";

const limits=parseAnalysisLimits({});
async function archive(entries:{name:string;content?:string;type?:'file'|'directory'|'symlink';linkname?:string}[]){
  const pack=tar.pack();const chunks:Buffer[]=[];
  const output=(async()=>{for await(const chunk of pack){if(!Buffer.isBuffer(chunk))throw new Error('Invalid fixture stream');chunks.push(chunk);}return gzipSync(Buffer.concat(chunks));})();
  for(const entry of entries)await new Promise<void>((resolve,reject)=>pack.entry({name:entry.name,type:entry.type??'file',linkname:entry.linkname},entry.content??'',error=>error?reject(error):resolve()));
  pack.finalize();return output;
}

describe('bounded archive filtering',()=>{
  it('keeps source/manifests but excludes secrets, generated and vendor files',async()=>{
    const input=await archive([{name:'repo/src/a.ts',content:'export const a=1'}, {name:'repo/package.json',content:'{}'},
      {name:'repo/.env',content:'SECRET=never'}, {name:'repo/node_modules/a/index.js',content:'eval(secret)'},{name:'repo/dist/app.js',content:'generated'}]);
    const result=await readArchive(Readable.from([input]),limits,AbortSignal.timeout(10000));
    expect(result.files.map(f=>f.path)).toEqual(['src/a.ts','package.json']);expect(result.excludedEntries).toBe(3);
  });
  it.each(['repo/../secret.ts','/repo/a.ts','repo/C:/secret.ts','repo/a\\b.ts','repo/./a.ts'])('rejects hostile path %s',async name=>{
    const input=await archive([{name,content:'export {}'}]);
    await expect(readArchive(Readable.from([input]),limits,AbortSignal.timeout(10000))).rejects.toThrow('UNSAFE_ARCHIVE');
  });
  it('rejects symlinks and duplicate paths without writing to disk',async()=>{
    for(const entries of [[{name:'repo/link',type:'symlink' as const,linkname:'/secret'}],[{name:'repo/a.ts',content:'a'},{name:'repo/a.ts',content:'b'}]]){
      const input=await archive(entries);await expect(readArchive(Readable.from([input]),limits,AbortSignal.timeout(10000))).rejects.toThrow('UNSAFE_ARCHIVE');
    }
  });
  it('enforces compressed, expanded, per-file and file-count limits',async()=>{
    const input=await archive([{name:'repo/a.ts',content:'x'.repeat(1024)}]);
    for(const patch of [{ANALYSIS_MAX_COMPRESSED_BYTES:10},{ANALYSIS_MAX_BYTES:100},{ANALYSIS_MAX_FILE_BYTES:10}]){
      await expect(readArchive(Readable.from([input]),{...limits,...patch},AbortSignal.timeout(10000))).rejects.toThrow(/LIMIT/);
    }
    const two=await archive([{name:'repo/a.ts',content:'a'},{name:'repo/b.ts',content:'b'}]);
    await expect(readArchive(Readable.from([two]),{...limits,ANALYSIS_MAX_FILES:1},AbortSignal.timeout(10000))).rejects.toThrow('FILE_COUNT_LIMIT');
  });
  it('rejects truncated archives, binary source and unsupported repositories',async()=>{
    const input=await archive([{name:'repo/a.ts',content:'export {}'}]);
    await expect(readArchive(Readable.from([input.subarray(0,20)]),limits,AbortSignal.timeout(10000))).rejects.toThrow();
    const binary=await archive([{name:'repo/a.ts',content:'a\0b'}]);
    await expect(readArchive(Readable.from([binary]),limits,AbortSignal.timeout(10000))).rejects.toThrow('BINARY_SOURCE');
    const unsupported=await archive([{name:'repo/app.py',content:'print(1)'}]);
    await expect(readArchive(Readable.from([unsupported]),limits,AbortSignal.timeout(10000))).rejects.toThrow('UNSUPPORTED_REPOSITORY');
  });
  it('excludes hidden paths and package scripts as execution inputs',()=>{
    expect(eligiblePath('node_modules/pkg/package.json')).toBe(false);
    expect(eligiblePath('.env.ts')).toBe(false);expect(eligiblePath('src/app.tsx')).toBe(true);
  });
  it('includes bounded Prisma schemas/configs while excluding other hidden files',async()=>{
    const input=await archive([{name:'repo/main.ts',content:'export {}'},{name:'repo/prisma/schema.prisma',content:'datasource db {provider="postgresql"}'},
      {name:'repo/.config/prisma.ts',content:'export default {schema:"../prisma/schema.prisma"}'},{name:'repo/.config/secret.ts',content:'SECRET'},{name:'repo/.env.prisma',content:'SECRET'}]);
    const result=await readArchive(Readable.from([input]),limits,AbortSignal.timeout(10000));
    expect(result.files.map(file=>file.path)).toEqual(['main.ts','prisma/schema.prisma','.config/prisma.ts']);expect(result.excludedEntries).toBe(2);
    await expect(readArchive(Readable.from([input]),{...limits,ANALYSIS_MAX_FILE_BYTES:12},AbortSignal.timeout(10000))).rejects.toThrow('SOURCE_FILE_LIMIT');
  });
});

const fixture=[{path:'src/a.ts',content:'import { b } from "./b";\nexport function main() { eval(b); }'},
  {path:'src/b.ts',content:'export const b = "text";'},
  {path:'package.json',content:JSON.stringify({dependencies:{next:'test'},scripts:{postinstall:'never-execute'}})}];
describe('trusted static analysis',()=>{
  it('builds evidence-linked inventory, symbols, edges and findings',()=>{
    const result=resultSchema.parse(analyze(fixture,2));
    expect(result.files).toHaveLength(3);expect(result.dependencies).toEqual([{source_path:'src/a.ts',target_path:'src/b.ts',kind:'import',confidence:'high',evidence_line:1}]);
    expect(result.symbols.some(s=>s.name==='main'&&s.path==='src/a.ts'&&s.start_line===2)).toBe(true);
    expect(result.findings[0]).toMatchObject({rule_id:'security/dynamic-eval',path:'src/a.ts',line_start:2});
    expect(result.coverage).toMatchObject({frameworks:['next'],excluded_entries:2,eligible_files:3});
  });
  it('reports syntax errors without copying attacker-supplied diagnostic text',()=>{
    const result=analyze([{path:'broken.ts',content:'const private_literal_SECRET = ;'}]);
    expect(result.findings.some(f=>f.rule_id.startsWith('syntax/TS'))).toBe(true);
    expect(JSON.stringify(result.findings)).not.toContain('private_literal_SECRET');
  });
  it('leaves unsupported imports unresolved rather than inventing edges',()=>{
    const result=analyze([{path:'a.ts',content:'import x from "@/missing"; import("./missing"); require(variable);'}]);
    expect(result.dependencies).toHaveLength(0);expect(result.coverage.unresolved_imports).toBe(3);
  });
  it('runs the real parser subprocess with isolated environment and no repo execution',async()=>{
    const result=await analyzeIsolated([...fixture,{path:'hostile.js',content:'process.exit(99); throw new Error("never execute");'}],0,'process',AbortSignal.timeout(10000));
    expect(result.files).toHaveLength(4);expect(result.findings[0].rule_id).toBe('security/dynamic-eval');
  });
  it('rejects result references to files outside the published inventory',()=>{
    const result=analyze(fixture);result.dependencies[0].target_path='missing.ts';expect(resultSchema.safeParse(result).success).toBe(false);
  });
});

describe('worker configuration',()=>{
  it('requires a restricted connection and explicit consent to development process mode',()=>{
    expect(()=>workerConfig({})).toThrow('Set WORKER_DATABASE_URL');
    expect(()=>workerConfig({WORKER_DATABASE_URL:'postgres://postgres:secret@example.test/postgres'})).toThrow('restricted');
    expect(()=>workerConfig({WORKER_DATABASE_URL:'postgres://codeatlas_runner:secret@localhost/postgres',WORKER_SANDBOX:'process'})).toThrow('WORKER_ALLOW_LOCAL_PROCESS');
    expect(workerConfig({WORKER_DATABASE_URL:'postgres://codeatlas_runner:secret@localhost/postgres'}).sandbox).toBe('docker');
  });
});
