import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';

export const remoteParserRoot='/opt/codeatlas';
// Fixed trusted application assets only. Repository files are streamed as data.
export async function parserAssets() {
  const root=new URL('./parser/',import.meta.url);
  const names=(await readdir(root)).filter(name=>/^[a-z-]+\.mjs$/.test(name)).sort();
  const assets=await Promise.all(names.map(async name=>({path:`${remoteParserRoot}/worker/parser/${name}`,content:await readFile(new URL(name,root)),mode:0o444})));
  for(const name of ['package.json','lib/typescript.js','LICENSE.txt','ThirdPartyNoticeText.txt'])assets.push({path:`${remoteParserRoot}/node_modules/typescript/${name}`,content:await readFile(new URL(`../node_modules/typescript/${name}`,import.meta.url)),mode:0o444});
  if(!names.includes('main.mjs')||assets.reduce((sum,file)=>sum+file.content.length,0)>24*1024*1024)throw new Error('PARSER_ASSETS_INVALID');
  const hash=createHash('sha256');for(const file of assets)hash.update(file.path).update('\0').update(file.content).update('\0');
  return {files:assets,digest:hash.digest('hex')};
}
