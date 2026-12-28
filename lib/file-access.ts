import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SourceError } from "./github/source";

export async function ownedAnalyzedFile(supabase: SupabaseClient, userId: string, id: string) {
  const {data:file,error:fileError}=await supabase.from("repository_files").select("id,snapshot_id,path,content_hash,size_bytes,line_count").eq("id",id).maybeSingle();
  if(fileError)throw new SourceError("SOURCE_UNAVAILABLE",503);
  if(!file)throw new SourceError("NOT_FOUND",404);
  const {data:snapshot,error:snapshotError}=await supabase.from("snapshots").select("id,project_id,commit_sha,status").eq("id",file.snapshot_id).maybeSingle();
  if(snapshotError)throw new SourceError("SOURCE_UNAVAILABLE",503);
  if(!snapshot)throw new SourceError("NOT_FOUND",404);
  const {data:project,error:projectError}=await supabase.from("projects").select("id,owner,repo,github_repo_id").eq("id",snapshot.project_id).eq("user_id",userId).maybeSingle();
  if(projectError)throw new SourceError("SOURCE_UNAVAILABLE",503);
  if(!project)throw new SourceError("NOT_FOUND",404);
  if(snapshot.status!=="succeeded")throw new SourceError("ANALYSIS_NOT_COMPLETE",409);
  return {file,snapshot,project};
}
