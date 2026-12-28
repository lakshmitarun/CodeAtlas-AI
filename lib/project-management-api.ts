import "server-only";
import {z} from "zod";
import {apiResponse} from "./api";
import {readSmallJson,sameOrigin} from "./imports";
import {GitHubError} from "./github/client";
import {createSupabaseServerClient} from "./supabase/server";
import {projectDeletionSchema,projectDeletionResultSchema,snapshotCleanupSchema,snapshotCleanupResultSchema,snapshotHistorySchema} from "./project-management";

export function managementFailure(error:{code?:string;message?:string}){
  const statuses:Record<string,number>={UNAUTHENTICATED:401,NOT_FOUND:404,CONFIRMATION_REQUIRED:400,INVALID_SELECTION:400,INVALID_INPUT:400,SNAPSHOT_BUSY:409,LATEST_SNAPSHOT_PROTECTED:409};
  const code=error.message&&Object.hasOwn(statuses,error.message)?error.message:["PGRST202","42883"].includes(error.code??"")?"MANAGEMENT_SETUP_REQUIRED":"MANAGEMENT_UNAVAILABLE";
  return apiResponse({error:{code}},statuses[code]??503);
}
export async function manageProject(request:Request,id:string,action:"history"|"cleanup"|"delete"){
  if(action!=="history"&&!sameOrigin(request))return apiResponse({error:{code:"INVALID_ORIGIN"}},403);
  try{
    const supabase=await createSupabaseServerClient();
    const {data:{user},error:authError}=await supabase.auth.getUser();
    if(authError||!user||user.is_anonymous)return apiResponse({error:{code:"UNAUTHENTICATED"}},401);
    if(!z.uuid().safeParse(id).success)return apiResponse({error:{code:"NOT_FOUND"}},404);
    if(action==="history"){
      const input=new URL(request.url).searchParams;
      const offset=input.get("offset")??"0";
      if(!/^\d{1,5}$/.test(offset)||Number(offset)>10000||Number(offset)%50)return apiResponse({error:{code:"INVALID_INPUT"}},400);
      const {data,error}=await supabase.rpc("project_snapshot_history",{p_project:id,p_offset:Number(offset)});
      if(error)return managementFailure(error);
      const parsed=snapshotHistorySchema.safeParse(data);
      if(!parsed.success||parsed.data.projectId!==id||parsed.data.offset!==Number(offset))return managementFailure({});
      return apiResponse({history:parsed.data});
    }
    const body=await readSmallJson(request);
    if(action==="delete"){
      const input=projectDeletionSchema.safeParse(body);
      if(!input.success)return apiResponse({error:{code:"INVALID_INPUT"}},400);
      const {data,error}=await supabase.rpc("delete_repository_project",{p_project:id,p_confirmation:input.data.confirmation});
      if(error)return managementFailure(error);
      const result=projectDeletionResultSchema.safeParse(data);
      if(!result.success||result.data.projectId!==id)return managementFailure({});
      return apiResponse(result.data);
    }
    const input=snapshotCleanupSchema.safeParse(body);
    if(!input.success)return apiResponse({error:{code:"INVALID_SELECTION"}},400);
    const {data,error}=await supabase.rpc("delete_project_snapshots",{p_project:id,p_snapshots:input.data.snapshotIds,p_confirmation:input.data.confirmation});
    if(error)return managementFailure(error);
    const result=snapshotCleanupResultSchema.safeParse(data);
    if(!result.success||result.data.projectId!==id||result.data.deletedCount!==input.data.snapshotIds.length)return managementFailure({});
    return apiResponse(result.data);
  }catch(error){
    if(error instanceof GitHubError)return apiResponse({error:{code:error.code}},error.status);
    return managementFailure({});
  }
}
