import { z } from "zod";
import { apiResponse } from "@/lib/api";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ownedAnalyzedFile } from "@/lib/file-access";
import { loadPinnedSource, SourceError } from "@/lib/github/source";
import { GitHubError } from "@/lib/github/client";

export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){
  try{
    const supabase=await createSupabaseServerClient();
    const {data:{user},error}=await supabase.auth.getUser();
    if(error||!user||user.is_anonymous)return apiResponse({error:{code:"UNAUTHENTICATED"}},401);
    const {id}=await params;
    if(!z.uuid().safeParse(id).success)return apiResponse({error:{code:"NOT_FOUND"}},404);
    const {file,snapshot,project}=await ownedAnalyzedFile(supabase,user.id,id);
    const source=await loadPinnedSource({owner:project.owner,repo:project.repo,githubRepoId:project.github_repo_id,commitSha:snapshot.commit_sha,path:file.path,contentHash:file.content_hash,sizeBytes:file.size_bytes,lineCount:file.line_count});
    return apiResponse({source:{fileId:file.id,snapshotId:snapshot.id,path:source.path,commitSha:source.commitSha,content:source.content,redaction:source.redaction,totalLines:file.line_count}});
  }catch(error){
    if(error instanceof SourceError)return apiResponse({error:{code:error.code}},error.status);
    if(error instanceof GitHubError&&error.code==="GITHUB_RATE_LIMIT"){
      const response=apiResponse({error:{code:error.code}},429);response.headers.set("Retry-After",String(error.retryAfter??60));return response;
    }
    return apiResponse({error:{code:"SOURCE_UNAVAILABLE"}},503);
  }
}
