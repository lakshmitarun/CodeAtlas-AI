import {describe,expect,it,vi} from 'vitest';
vi.mock('server-only',()=>({}));
import {redactSource} from '../lib/source-redaction';
import {codePage,textMatches,fileSourceSchema} from '../lib/file-explorer';
import {sourceWindow,sourceViewSchema} from '../lib/source-window';
import {sourceRedactionMessage} from '../lib/source-display';

const privateHeader=['-----BEGIN','PRIVATE KEY-----'].join(' ');
const privateFooter=['-----END','PRIVATE KEY-----'].join(' ');

describe('credential display redaction',()=>{
  it.each([
    ['const password="weak";','weak'],
    ['const DB_PASSWORD = "short";','short'],
    ['const JWT_SECRET = "signing-value";','signing-value'],
    ['const GITHUB_TOKEN = "generic-token";','generic-token'],
    ['const config={"api_key":"synthetic-value"};','synthetic-value'],
    ['config["clientSecret"]="client-value";','client-value'],
    ['const password=1234;','1234'],
    ['headers.set("Authorization", "Bearer synthetic-bearer");','synthetic-bearer'],
    ['const password="first-" + "second";','second'],
    ['const password=process.env.PASSWORD || "unsafe-default";','unsafe-default'],
    ['const apiKey=enabled ? "conditional-key" : process.env.KEY;','conditional-key'],
    ['const password=`first-${"second"}`;','second'],
    ['const password=`${"hidden-" + "part"}`;','hidden-'],
    ['const password="\\u0068idden";','idden'],
    ['// password: "comment-password"','comment-password'],
    ['const url="mongodb+srv://alice:synthetic-pass@cluster.example/db";','synthetic-pass'],
    ['// https://example.test?api_key=synthetic-query','synthetic-query'],
    ['const anything="ghp_abcdefghijklmnopqrstuvwxyz1234567890";','ghp_abcdefghijklmnopqrstuvwxyz1234567890'],
    ['// Bearer abcdefghijklmnop','abcdefghijklmnop'],
    ['const data={"pass\\u0077ord":"escaped-name-value"};','escaped-name-value'],
    ['const view=<Thing password="jsx-secret"/>;','jsx-secret'],
    ['const password="unterminated','unterminated'],
  ])('masks literal credential in %s',(content,secret)=>{
    const result=redactSource(content,'test.tsx');
    expect(result.content).not.toContain(secret);
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(result.content.length).toBe(content.length);
    expect(result.redaction.maskedValues).toBeGreaterThan(0);
    expect(redactSource(result.content,'test.tsx').content).toBe(result.content);
  });
  it.each([
    'const password=process.env.DB_PASSWORD;',
    'const authorization=`Bearer ${process.env.API_TOKEN}`;',
    'const passwordLabel="Password"; const input=<input type="password"/>;',
    'const password="YOUR_DATABASE_PASSWORD"; const apiKey="<your-key>";',
    'const publicKey="-----BEGIN PUBLIC KEY----- abc -----END PUBLIC KEY-----";',
    'const url="https://example.test/docs"; const hash="abc123";',
  ])('keeps safe references and labels readable',(content)=>{
    expect(redactSource(content,'test.tsx')).toEqual({content,redaction:{version:1,maskedValues:0}});
  });
  it('preserves mixed line endings, Unicode positions and a private key crossing pages',()=>{
    const content=Array.from({length:198},()=> '// safe 😀').join('\r\n')+'\r\n'+privateHeader+'\rsecret-key-line\nmore-key-data\r\n'+privateFooter+'\nlast';
    const result=redactSource(content,'test.ts');
    expect(result.content.length).toBe(content.length);
    expect(result.content.match(/\r\n|\r|\n/g)).toEqual(content.match(/\r\n|\r|\n/g));
    expect(result.content.split(/\r\n|\r|\n/).map(line=>line.length)).toEqual(content.split(/\r\n|\r|\n/).map(line=>line.length));
    expect(textMatches(result.content,'secret-key-line')).toEqual([]);
    expect(codePage(result.content,201).lines[0]).toMatchObject({number:201,highlighted:true,text:'*************'});
    expect(sourceWindow(result.content,200,200,1).lines[1]).toMatchObject({number:200,highlighted:true,text:'***************'});
    expect(result.content).toContain('last');
  });
  it('masks escaped multiline keys and unterminated keys',()=>{
    for(const content of ['const key="'+privateHeader+'\\nprivate-data\\n'+privateFooter+'";', ''+privateHeader.replace('PRIVATE','RSA PRIVATE')+'\nprivate-data']){
      const result=redactSource(content,'key.ts');
      expect(result.content).not.toContain('private-data');
      expect(result.content.length).toBe(content.length);
    }
  });
  it('fails closed on oversized source',()=>{
    expect(()=>redactSource('a'.repeat(262145),'test.ts')).toThrow('SOURCE_REDACTION_LIMIT');
  });
  it.each(['gsk_'+'a'.repeat(30),'sb_secret_'+'b'.repeat(25),'sk-proj-'+'c'.repeat(30),'rk_live_'+'d'.repeat(25),'xoxb-'+'e'.repeat(25),'AIza'+'f'.repeat(30),'AKIA'+'A'.repeat(16),'SG.'+'a'.repeat(20)+'.'+'b'.repeat(20),'eyJ'+'a'.repeat(15)+'.'+'b'.repeat(20)+'.'+'c'.repeat(20)])('masks supported provider formats without depending on variable names',token=>{
    expect(redactSource(`// ${token}`,'test.ts').content).not.toContain(token);
  });
  it('requires redaction metadata rather than accepting old unmasked responses',()=>{
    const source={fileId:'00000000-0000-4000-8000-000000000001',snapshotId:'00000000-0000-4000-8000-000000000002',path:'a.ts',commitSha:'a'.repeat(40),content:'ok',totalLines:1};
    expect(fileSourceSchema.safeParse(source).success).toBe(false);
    expect(fileSourceSchema.safeParse({...source,redaction:{version:1,maskedValues:0}}).success).toBe(true);
    expect(sourceViewSchema.safeParse({...source,...sourceWindow('ok',1,1,1)}).success).toBe(false);
    expect(sourceRedactionMessage({version:1,maskedValues:1})).toContain('original file hash was verified before masking');
  });
});
