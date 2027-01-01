import {createElement,Fragment} from 'react';
import {createHash} from 'node:crypto';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {NextRequest} from 'next/server';
vi.mock('server-only',()=>({}));
vi.mock('../lib/supabase/server',()=>({createSupabaseServerClient:vi.fn()}));
import {createSupabaseServerClient} from '../lib/supabase/server';
import {GET as fileSource} from '../app/api/files/[id]/source/route';
import {GET as findingSource} from '../app/api/findings/[id]/source/route';
import {FileCodeLines} from '../app/projects/[id]/file-code-viewer';
import {SourceRedactionNotice} from '../app/projects/[id]/source-redaction-notice';
import {codePage} from '../lib/file-explorer';

const id='00000000-0000-4000-8000-000000000001',snapshot='00000000-0000-4000-8000-000000000002';
const content='const password="synthetic-password";\r\n// -----BEGIN PRIVATE KEY-----\nprivate-key-body\rmore-private-data\n-----END PRIVATE KEY-----\nconst html="<script>unsafe()</script>";';
const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
let records:Record<string,Record<string,unknown>>,fetched:string;
beforeEach(()=>{
  fetched=content;
  records={repository_files:{id,snapshot_id:snapshot,path:'src/config.ts',content_hash:hash(content),size_bytes:Buffer.byteLength(content),line_count:6},snapshots:{id:snapshot,project_id:'project',status:'succeeded',commit_sha:'a'.repeat(40)},projects:{id:'project',owner:'octocat',repo:'Hello-World',github_repo_id:123},findings:{id,snapshot_id:snapshot,file_id:id,line_start:4,line_end:4}};
  const from=(table:string)=>{
    const query={select:()=>query,eq:()=>query,maybeSingle:async()=>({data:records[table],error:null})};return query;
  };
  vi.mocked(createSupabaseServerClient).mockResolvedValue({auth:{getUser:async()=>({data:{user:{id:'owner',is_anonymous:false}},error:null})},from} as unknown as Awaited<ReturnType<typeof createSupabaseServerClient>>);
  vi.stubGlobal('fetch',vi.fn(async(url:unknown)=>new Response(JSON.stringify(String(url).includes('/contents/')?{type:'file',path:'src/config.ts',encoding:'base64',content:Buffer.from(fetched).toString('base64'),size:Buffer.byteLength(fetched)}:{id:123,name:'Hello-World',owner:{login:'octocat'},private:false,visibility:'public',disabled:false,default_branch:'main'}))));
});
afterEach(()=>vi.unstubAllGlobals());
const request=()=>new NextRequest(`http://localhost/source?context=1&redact=false&unmask=true`);
const params=()=>({params:Promise.resolve({id})});
describe('verified source redaction through real source APIs',()=>{
  it('returns masked text only despite unmask query parameters; keeps exact line focus',async()=>{
    const response=await fileSource(request(),params());
    expect(response.status).toBe(200);
    const body=await response.json();
    expect(body.source.redaction.maskedValues).toBeGreaterThan(0);
    expect(body.source.content.length).toBe(content.length);
    expect(hash(body.source.content)).not.toBe(hash(content));
    expect(body.source.totalLines).toBe(6);
    expect(JSON.stringify(body)).not.toMatch(/synthetic-password|private-key-body|more-private-data/);
    const snippet=await findingSource(request(),params());
    expect(snippet.status).toBe(200);
    const window=await snippet.json();
    expect(window.source.lines.map((line:{number:number})=>line.number)).toEqual([3,4,5]);
    expect(window.source.lines[1]).toMatchObject({number:4,highlighted:true,text:'*****************'});
    expect(JSON.stringify(window)).not.toMatch(/private-key-body|more-private-data/);
    expect(snippet.headers.get('cache-control')).toBe('private, no-store');
    const html=renderToStaticMarkup(createElement(Fragment,null,createElement(SourceRedactionNotice,{redaction:body.source.redaction}),createElement(FileCodeLines,{lines:codePage(body.source.content).lines,focusLine:4})));
    expect(html).not.toContain('synthetic-password');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('original file hash was verified before masking');
    expect(html).toContain('unmasked source');
  });
  it.each([fileSource,findingSource])('rejects changed secrets before masking even if display would match',async handler=>{
    fetched=content.replace('synthetic-password','different-password');
    const response=await handler(request(),params());
    expect(response.status).toBe(409);
    const body=await response.json();
    expect(body).toMatchObject({error:{code:'SOURCE_MISMATCH'}});
    expect(body.source).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('different-password');
  });
  it.each(['size_bytes','line_count'])('still verifies original %s',async field=>{
    records.repository_files[field]=Number(records.repository_files[field])+1;
    expect((await fileSource(request(),params())).status).toBe(409);
  });
  it('fails closed if redaction exhausts its detection budget; never returns raw text',async()=>{
    // AST and fallback produce bounded candidates; this input is below the
    // source byte cap but deliberately exceeds the redaction candidate budget.
    fetched='password="x";'.repeat(8500);
    records.repository_files={...records.repository_files,content_hash:hash(fetched),size_bytes:Buffer.byteLength(fetched),line_count:1};
    const response=await fileSource(request(),params());
    expect(response.status).toBe(503);
    const body=await response.json();
    expect(body).toMatchObject({error:{code:'SOURCE_UNAVAILABLE'}});
    expect(body.source).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('SOURCE_REDACTION_LIMIT');
  });
});
