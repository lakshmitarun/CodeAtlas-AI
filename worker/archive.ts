import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import tar from "tar-stream";
import { safePath, type Limits, type SourceFile } from "./contracts";

const excluded=new Set(["node_modules","vendor","dist","build","out","coverage",".git",".next",".turbo",".cache","__generated__","generated"]);
export function eligiblePath(path:string) {
  const parts=path.split("/");
  if(parts.some((part,index)=>excluded.has(part.toLowerCase())||part.startsWith(".")&&!(part===".config"&&index===parts.length-2&&/^prisma\.[cm]?[jt]s$/.test(parts[index+1])))) return false;
  return /\.(?:[cm]?[jt]s|[jt]sx|prisma)$/.test(path)&& !/\.min\.[cm]?js$/.test(path) || parts.at(-1)==="package.json" || /^(?:tsconfig|jsconfig)(?:\.[A-Za-z0-9_-]+)?\.json$/.test(parts.at(-1) ?? "");
}

export async function readArchive(input:Readable,limits:Limits,signal:AbortSignal) {
  const extract=tar.extract();
  let compressed=0,expanded=0,entries=0,excludedEntries=0;
  let root:string|undefined;
  const files:SourceFile[]=[];
  const seen=new Set<string>();
  const cap=(kind:"compressed"|"expanded")=>new Transform({transform(chunk,_encoding,callback){
    if(kind==="compressed") compressed+=chunk.length; else expanded+=chunk.length;
    callback((kind==="compressed"?compressed>limits.ANALYSIS_MAX_COMPRESSED_BYTES:expanded>limits.ANALYSIS_MAX_BYTES)?new Error("ARCHIVE_LIMIT"):null,chunk);
  }});
  extract.on("entry",(header,stream,next)=>{
    const consume=async()=>{
      if(++entries>10000) throw new Error("ARCHIVE_LIMIT");
      const full=header.name.replace(/\/$/,"");
      if(!safePath.safeParse(full).success) throw new Error("UNSAFE_ARCHIVE");
      const segments=full.split("/");
      root??=segments[0];
      if(root!==segments[0]||!['file','directory'].includes(header.type??'file')) throw new Error("UNSAFE_ARCHIVE");
      if(header.type==='directory'){for await(const _chunk of stream){void _chunk;}next();return;}
      if(segments.length<2) throw new Error("UNSAFE_ARCHIVE");
      const path=segments.slice(1).join("/");
      if(seen.has(path)) throw new Error("UNSAFE_ARCHIVE");
      seen.add(path);
      const eligible=eligiblePath(path);
      if(eligible&&(header.size??0)>limits.ANALYSIS_MAX_FILE_BYTES) throw new Error("SOURCE_FILE_LIMIT");
      if(eligible&&files.length>=limits.ANALYSIS_MAX_FILES) throw new Error("FILE_COUNT_LIMIT");
      const chunks:Buffer[]=[];let size=0;
      for await(const chunk of stream){
        if(!Buffer.isBuffer(chunk))throw new Error("UNSAFE_ARCHIVE");
        size+=chunk.length;
        if(eligible){if(size>limits.ANALYSIS_MAX_FILE_BYTES)throw new Error("SOURCE_FILE_LIMIT");chunks.push(chunk);}
      }
      if(eligible){
        const buffer=Buffer.concat(chunks);
        if(buffer.includes(0)) throw new Error("BINARY_SOURCE");
        let content:string;
        try{content=new TextDecoder("utf-8",{fatal:true}).decode(buffer);}catch{throw new Error("BINARY_SOURCE");}
        files.push({path,content});
      }else excludedEntries++;
      next();
    };
    void consume().catch((error:Error)=>{stream.destroy(error);extract.destroy(error);});
  });
  await pipeline(input,cap("compressed"),createGunzip(),cap("expanded"),extract,{signal});
  if(!files.some((f)=>/\.[cm]?[jt]sx?$/.test(f.path))) throw new Error("UNSUPPORTED_REPOSITORY");
  return {files,excludedEntries,compressedBytes:compressed,expandedBytes:expanded};
}
