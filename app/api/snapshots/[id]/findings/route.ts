import type {NextRequest} from "next/server";
import {z} from "zod";
import {apiResponse} from "@/lib/api";
import {createSupabaseServerClient} from "@/lib/supabase/server";
import {parseFindingQuery,snapshotFindingsPageSchema,findingsPageSize} from "@/lib/snapshot-findings";

export async function GET(request:NextRequest,{params}:{params:Promise<{id:string}>}){
  try{
    const supabase=await createSupabaseServerClient();
    const {data:{user},error:authError}=await supabase.auth.getUser();
    if(authError||!user||user.is_anonymous)return apiResponse({error:{code:"UNAUTHENTICATED"}},401);
    const {id}=await params;
    if(!z.uuid().safeParse(id).success)return apiResponse({error:{code:"NOT_FOUND"}},404);
    const query=parseFindingQuery(request.nextUrl.searchParams);
    if(!query.success)return apiResponse({error:{code:"INVALID_FILTERS"}},400);
    const {search,severity,confidence,sort,page}=query.data;
    const {data,error}=await supabase.rpc("snapshot_findings_page",{p_snapshot:id,p_search:search,p_severity:severity,p_confidence:confidence,p_sort:sort,p_offset:(page-1)*findingsPageSize});
    if(error){
      const statuses:Record<string,number>={UNAUTHENTICATED:401,NOT_FOUND:404,ANALYSIS_NOT_COMPLETE:409,INVALID_FILTERS:400};
      const code=error.message&&Object.hasOwn(statuses,error.message)?error.message:["PGRST202","42883"].includes(error.code??"")?"FINDINGS_SETUP_REQUIRED":"FINDINGS_UNAVAILABLE";
      return apiResponse({error:{code}},statuses[code]??503);
    }
    const parsed=snapshotFindingsPageSchema.safeParse(data);
    if(!parsed.success||parsed.data.snapshotId!==id||parsed.data.offset!==(page-1)*findingsPageSize||parsed.data.filters.search!==search||parsed.data.filters.severity!==severity||parsed.data.filters.confidence!==confidence||parsed.data.filters.sort!==sort)return apiResponse({error:{code:"FINDINGS_UNAVAILABLE"}},503);
    return apiResponse({page:parsed.data});
  }catch{return apiResponse({error:{code:"FINDINGS_UNAVAILABLE"}},503);}
}
