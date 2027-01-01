import {safePath,type SourceFile} from './contracts';

export function validateParserInput(files:SourceFile[],excludedEntries:number) {
  if(!Number.isSafeInteger(excludedEntries)||excludedEntries<0||files.length<1||files.length>1000||files.some(file=>!safePath.safeParse(file.path).success||typeof file.content!=='string'||Buffer.byteLength(file.content)>262144)||
    files.reduce((size,file)=>size+Buffer.byteLength(file.content),0)>31457280||new Set(files.map(file=>file.path)).size!==files.length)throw new Error('INPUT_LIMIT');
  let size=128;
  for(const file of files){size+=Buffer.byteLength(JSON.stringify({path:file.path,content:file.content}))+1;if(size>64*1024*1024)throw new Error('INPUT_LIMIT');}
}

export function* parserInputChunks(files:SourceFile[],excludedEntries:number) {
  yield '{"files":[';
  for(let index=0;index<files.length;index++)yield (index?',':'')+JSON.stringify({path:files[index].path,content:files[index].content});
  yield `],"excludedEntries":${excludedEntries}}`;
}
