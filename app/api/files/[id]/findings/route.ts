import { type NextRequest } from "next/server";
import { z } from "zod";
import { apiResponse } from "@/lib/api";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ownedAnalyzedFile } from "@/lib/file-access";
import { SourceError } from "@/lib/github/source";

export async function GET(request:NextRequest,{params}:{params:Promise<{id:string}>}){
  try{
    const supabase=await createSupabaseServerClient();
    const {data:{user},error}=await supabase.auth.getUser();
    if(error||!user||user.is_anonymous)return apiResponse({error:{code:"UNAUTHENTICATED"}},401);
    const {id}=await params;
    if(!z.uuid().safeParse(id).success)return apiResponse({error:{code:"NOT_FOUND"}},404);
    const offset=z.coerce.number().int().min(0).max(4950).multipleOf(50).safeParse(request.nextUrl.searchParams.get("offset")??"0");
    if(!offset.success)return apiResponse({error:{code:"INVALID_PAGE"}},400);
    const {file,snapshot}=await ownedAnalyzedFile(supabase,user.id,id);
    const {data,count,error:queryError}=await supabase.from("findings").select("id,rule_id,severity,confidence,line_start,line_end,message,remediation",{count:"exact"})
      .eq("file_id",file.id).eq("snapshot_id",snapshot.id).order("line_start").order("id").range(offset.data,offset.data+49);
    if(queryError||!data||count===null||count>5000)return apiResponse({error:{code:"FINDINGS_UNAVAILABLE"}},503);
    return apiResponse({fileId:file.id,snapshotId:snapshot.id,commitSha:snapshot.commit_sha,findings:data.map(item=>({id:item.id,ruleId:item.rule_id,severity:item.severity,confidence:item.confidence,path:file.path,lineStart:item.line_start,lineEnd:item.line_end,message:item.message,remediation:item.remediation})),total:count,offset:offset.data,hasMore:offset.data+data.length<count});
  }catch(error){
    if(error instanceof SourceError)return apiResponse({error:{code:error.code}},error.status);
    return apiResponse({error:{code:"FINDINGS_UNAVAILABLE"}},503);
  }
}
