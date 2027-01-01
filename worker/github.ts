import { Readable } from "node:stream";
import { repositoryMetadataSchema } from "../lib/github/repository";
import { readArchive } from "./archive";
import type { ClaimedJob, Limits } from "./contracts";

async function bounded(response:Response,signal:AbortSignal,max:number) {
  if(!response.ok){await response.body?.cancel();throw new Error(response.status===429||response.status===403?"GITHUB_RATE_LIMIT":response.status>=500?"GITHUB_UNAVAILABLE":"REPOSITORY_UNAVAILABLE");}
  if(!response.body||Number(response.headers.get('content-length'))>max){await response.body?.cancel();throw new Error("ARCHIVE_LIMIT");}
  const reader=response.body.getReader();let size=0;const chunks:Uint8Array[]=[];
  try{while(true){signal.throwIfAborted();const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();throw new Error("ARCHIVE_LIMIT");}chunks.push(value);}}
  catch(error){signal.throwIfAborted();if(error instanceof Error&&error.message==='ARCHIVE_LIMIT')throw error;throw new Error('GITHUB_UNAVAILABLE');}
  finally{reader.releaseLock();}
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

export async function downloadSnapshot(job:ClaimedJob,limits:Limits,signal:AbortSignal,token?:string,fetcher:typeof fetch=fetch) {
  const request=async(url:string,options:RequestInit)=>{try{return await fetcher(url,options);}catch{signal.throwIfAborted();throw new Error('GITHUB_UNAVAILABLE');}};
  const root=`https://api.github.com/repos/${encodeURIComponent(job.owner)}/${encodeURIComponent(job.repo)}`;
  const headers={Accept:'application/vnd.github+json','User-Agent':'CodeAtlas-AI-Worker','X-GitHub-Api-Version':'2026-03-10',...(token?{Authorization:`Bearer ${token}`}:{})};
  const metadata=repositoryMetadataSchema.parse(await bounded(await request(root,{headers,redirect:'manual',signal}),signal,65536));
  if(metadata.private||metadata.visibility!=='public'||metadata.disabled)throw new Error("REPOSITORY_NOT_PUBLIC");
  if(metadata.id!==job.githubRepoId||metadata.owner.login.toLowerCase()!==job.owner.toLowerCase()||metadata.name.toLowerCase()!==job.repo.toLowerCase())throw new Error("REPOSITORY_CHANGED");
  const commit=await bounded(await request(`${root}/git/commits/${job.commitSha}`,{headers,redirect:'manual',signal}),signal,65536);
  if(!commit||typeof commit!=='object'||!('sha' in commit)||commit.sha!==job.commitSha)throw new Error("REPOSITORY_CHANGED");
  const response=await request(`https://codeload.github.com/${encodeURIComponent(job.owner)}/${encodeURIComponent(job.repo)}/tar.gz/${job.commitSha}`,{
    headers:{'User-Agent':'CodeAtlas-AI-Worker'},redirect:'manual',signal,
  });
  if(!response.ok||!response.body){await response.body?.cancel();throw new Error(response.status>=500?'GITHUB_UNAVAILABLE':'REPOSITORY_UNAVAILABLE');}
  if(Number(response.headers.get('content-length'))>limits.ANALYSIS_MAX_COMPRESSED_BYTES){await response.body.cancel();throw new Error('ARCHIVE_LIMIT');}
  return readArchive(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream),limits,signal);
}
