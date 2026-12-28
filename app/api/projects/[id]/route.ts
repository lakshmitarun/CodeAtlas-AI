import { type NextRequest } from "next/server";
import { z } from "zod";
import { apiResponse } from "@/lib/api";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { manageProject } from "@/lib/project-management-api";

export async function DELETE(request:NextRequest,{params}:{params:Promise<{id:string}>}) {
  return manageProject(request,(await params).id,"delete");
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user || user.is_anonymous) return apiResponse({ error: { code: "UNAUTHENTICATED" } }, 401);
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return apiResponse({ error: { code: "NOT_FOUND" } }, 404);
  const { data, error } = await supabase.from("projects").select("id, owner, repo, default_branch, created_at")
    .eq("id", id).eq("user_id", user.id).maybeSingle();
  if (error) return apiResponse({ error: { code: "PROJECTS_UNAVAILABLE" } }, 503);
  if (!data) return apiResponse({ error: { code: "NOT_FOUND" } }, 404);
  return apiResponse({ project: data });
}
