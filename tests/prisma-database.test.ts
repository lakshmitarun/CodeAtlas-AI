import {describe,it,expect} from "vitest";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {analyze} from "../worker/parser/analyze.mjs";
import {resultSchema,type SourceFile} from "../worker/contracts";
import {databaseAccessGroups,databaseAccessLabel} from "../lib/explanations";
import {connectionJourney} from "../lib/flow-journey";
import {FlowExplorer} from "../app/projects/[id]/flow-explorer";
import {analyzeIsolated} from "../worker/sandbox";

const client={path:"app/api/users/route.ts",content:'import {PrismaClient} from "@prisma/client";\nconst prisma=new PrismaClient();\nexport function GET(){return prisma.user.findMany();}'};
const schema=(engine='postgresql',path='prisma/schema.prisma'):SourceFile=>({path,content:`// supplied data, never executed\ndatasource db {\n provider = "${engine}"\n url = env("DATABASE_URL")\n}\nmodel User { id Int @id }`});
const scan=(files:SourceFile[])=>resultSchema.parse(analyze([client,...files]));
const database=(files:SourceFile[])=>scan(files).coverage.flows!.operations[0].database;
const config=(content:string,path='prisma.config.ts'):SourceFile=>({path,content});

describe('Prisma configured database evidence',()=>{
  it.each(['postgresql','mysql','sqlite','sqlserver','mongodb','cockroachdb'])('identifies %s from a datasource provider with exact schema lines',engine=>{
    const result=scan([schema(engine)]),operation=result.coverage.flows!.operations[0];
    expect(operation.database).toEqual({engine,basis:'prisma-schema',evidence:[{path:'prisma/schema.prisma',line:3,end_line:3}]});
    expect(result.files.find(file=>file.path.endsWith('.prisma'))?.language).toBe('prisma');
    expect(result.findings).toHaveLength(0);
    expect(databaseAccessLabel('prisma',operation.database)).not.toContain('not identified');
  });
  it('follows package.json custom schema selection and records its own line',()=>{
    const value=database([{path:'package.json',content:'{\n "prisma":{\n  "schema":"src/data.prisma"\n }\n}'},schema('mongodb','src/data.prisma'),schema('mysql')]);
    expect(value).toEqual({engine:'mongodb',basis:'prisma-schema',evidence:[{path:'package.json',line:3,end_line:3},{path:'src/data.prisma',line:3,end_line:3}]});
  });
  it('follows an aliased defineConfig and literal const schema path without executing it',()=>{
    const value=database([config('import {defineConfig as configure,env} from "prisma/config";\nconst schemaPath="db/main.prisma";\nexport default configure({\n schema:schemaPath,\n datasource:{url:env("PRIVATE_ENV_NAME")}\n});'),schema('sqlite','db/main.prisma')]);
    expect(value).toMatchObject({engine:'sqlite',basis:'prisma-schema',evidence:[{path:'prisma.config.ts',line:4,end_line:4},{path:'db/main.prisma',line:3}]});
    expect(JSON.stringify(value)).not.toContain('PRIVATE_ENV_NAME');
  });
  it('resolves paths relative to .config and supports a schema folder with model fragments',()=>{
    const value=database([config('export default {schema:"../db"};','.config/prisma.ts'),schema('postgresql','db/main.prisma'),{path:'db/user.prisma',content:'model User { id Int @id }'}]);
    expect(value).toMatchObject({engine:'postgresql',evidence:[{path:'.config/prisma.ts',line:1},{path:'db/main.prisma',line:3}]});
  });
  it.each([['postgresql','postgresql'],['mysql','mysql'],['file','sqlite'],['sqlserver','sqlserver'],['mongodb+srv','mongodb']])('recognizes only the %s URL protocol without storing the URL', (protocol,engine)=>{
    const value=database([config(`export default {datasource:{url:"${protocol}://secret:password@private-host/private-name"}};`)]);
    expect(value).toEqual({engine,basis:'prisma-config',evidence:[{path:'prisma.config.ts',line:1,end_line:1}]});
    expect(JSON.stringify(value)).not.toMatch(/secret|password|private-host|private-name/);
  });
  it('keeps an env-derived datasource unknown rather than guessing from its variable name',()=>{
    expect(database([config('import {defineConfig,env} from "prisma/config";export default defineConfig({datasource:{url:env("POSTGRES_DATABASE_URL")}});')])).toBeUndefined();
  });
  it.each([
    'generator client {provider="postgresql"}',
    '// datasource db {provider="mysql"}\nmodel User {id Int @id}',
    '/* datasource db {provider="mysql"} */\nmodel User {id Int @id}',
    'datasource db {provider=env("POSTGRES_PROVIDER")}',
    'datasource db {provider="postgresql" + something}',
    'datasource db {provider="postgresql" provider="mysql"}',
    'datasource a {provider="postgresql"}\ndatasource b {provider="mysql"}',
    'datasource db {provider="unknown"}',
    'datasource db {provider="postgresql"',
  ])('rejects comments, generators, dynamic providers and malformed/ambiguous schemas: %s',content=>{
    expect(database([{path:'prisma/schema.prisma',content}])).toBeUndefined();
  });
  it('ignores fake declarations in comments and strings while preserving CRLF evidence lines',()=>{
    const content='// datasource fake { provider="mysql" }\r\n/* comment */\r\ndatasource db {\r\n provider="postgresql"\r\n url="}"\r\n}\r\ngenerator client {provider="prisma-client-js"}';
    expect(database([{path:'prisma/schema.prisma',content}])).toMatchObject({engine:'postgresql',evidence:[{line:4,end_line:4}]});
  });
  it.each([
    'export default {schema:process.env.SCHEMA};',
    'import {defineConfig} from "fake";export default defineConfig({schema:"prisma/schema.prisma"});',
    'export default {schema:"../../outside.prisma"};',
    'export default {schema:"/outside.prisma"};',
    'export default {...settings,schema:"prisma/schema.prisma"};',
    'const settings={schema:"prisma/schema.prisma"};settings.schema=unknown;export default settings;',
    'const settings={schema:"prisma/schema.prisma"};settings[key]=unknown;export default settings;',
    'const settings={schema:"prisma/schema.prisma"};delete settings.schema;export default settings;',
    'export default {schema:"missing.prisma"};',
  ])('does not fall back to unrelated defaults after an uncertain explicit config: %s',content=>{
    expect(database([config(content),schema()])).toBeUndefined();
  });
  it('rejects conflicting URL/schema engines and competing configuration files',()=>{
    expect(database([config('export default {datasource:{url:"mysql://private"}};'),schema()])).toBeUndefined();
    expect(database([config('export default {};'),config('export default {};','.config/prisma.ts'),schema()])).toBeUndefined();
  });
  it('keeps the schema provider authoritative for CockroachDB using a PostgreSQL URL',()=>{
    expect(database([config('export default {datasource:{url:"postgresql://private"}};'),schema('cockroachdb')])?.engine).toBe('cockroachdb');
  });
  it('rejects duplicated package selections and competing default schema locations',()=>{
    expect(database([{path:'package.json',content:'{"prisma":{"schema":"other.prisma","schema":"prisma/schema.prisma"}}'},schema()])).toBeUndefined();
    expect(database([schema(),schema('mysql','schema.prisma')])).toBeUndefined();
    expect(database([{path:'package.json',content:'{invalid'},schema()])).toBeUndefined();
  });
  it('keeps database provenance scoped to the client package through shared helpers and transactions',()=>{
    const files=[
      {path:'a/package.json',content:'{}'},schema('postgresql','a/prisma/schema.prisma'),
      {path:'a/route.ts',content:client.content.replace('export function GET(){return prisma.user.findMany();}','export {prisma};')},
      {path:'b/package.json',content:'{}'},schema('mongodb','b/prisma/schema.prisma'),
      {path:'b/route.ts',content:client.content.replace('export function GET(){return prisma.user.findMany();}','export {prisma};')},
      {path:'helper.ts',content:'export function read(client){return client.user.findMany();}'},
      {path:'app/api/test/route.ts',content:'import {prisma as a} from "../../../a/route";import {prisma as b} from "../../../b/route";import {read} from "../../../helper";export function GET(){return a.$transaction(tx=>read(tx));}export function POST(){return read(b);}'}
    ];
    const flows=resultSchema.parse(analyze(files)).coverage.flows!;
    const links=flows.links.filter(link=>link.basis!=='import-reachability');expect(links).toHaveLength(2);
    expect(links.map(link=>flows.operations.find(operation=>operation.id===link.operation_id)?.database?.engine).sort()).toEqual(['mongodb','postgresql']);
  });
  it('displays configured engine evidence in the journey and flow overview',()=>{
    const flows=scan([schema()]).coverage.flows!,operation=flows.operations[0],link=flows.links[0];
    const journey=connectionJourney(flows.routes[0],operation,link);
    expect(journey.at(-1)?.explanation).toContain('PostgreSQL (Prisma)');
    expect(journey.at(-1)?.sources).toContainEqual({label:'Database configuration',path:'prisma/schema.prisma',line:3,end_line:3});
    const html=renderToStaticMarkup(createElement(FlowExplorer,{flows,sourceUrl:(path,line)=>`/source?file=${path}&line=${line}`}));
    expect(html).toContain('PostgreSQL (Prisma)');expect(html).toContain('prisma/schema.prisma:3');
    expect(databaseAccessGroups(flows.operations)[0].evidence).toHaveLength(1);
  });
  it('rejects database evidence outside the inventory or on non-Prisma operations',()=>{
    const result=scan([schema()]);result.coverage.flows!.operations[0].database!.evidence[0].path='missing.prisma';
    expect(resultSchema.safeParse(result).success).toBe(false);
    const other=scan([schema()]);other.coverage.flows!.operations[0].provider='mongodb';expect(resultSchema.safeParse(other).success).toBe(false);
  });
  it('analyzes schemas inside the isolated parser without emitting TypeScript syntax findings',async()=>{
    const result=await analyzeIsolated([client,schema()],0,'process',AbortSignal.timeout(15000));
    expect(result.coverage.flows!.operations[0].database?.engine).toBe('postgresql');expect(result.findings).toHaveLength(0);
  });
});
