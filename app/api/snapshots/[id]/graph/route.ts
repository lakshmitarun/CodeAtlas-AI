import { type NextRequest } from "next/server";
import { z } from "zod";
import { apiResponse } from "@/lib/api";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadGraph } from "@/lib/graph-data";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user || user.is_anonymous) return apiResponse({ error: { code: "UNAUTHENTICATED" } }, 401);
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return apiResponse({ error: { code: "NOT_FOUND" } }, 404);
  const { data: snapshot, error } = await supabase.from("snapshots").select("id, project_id, status, commit_sha, analyzer_version, coverage").eq("id", id).maybeSingle();
  if (error) return apiResponse({ error: { code: "GRAPH_UNAVAILABLE" } }, 503);
  if (!snapshot) return apiResponse({ error: { code: "NOT_FOUND" } }, 404);
  const { data: project, error: ownerError } = await supabase.from("projects").select("id").eq("id", snapshot.project_id).eq("user_id", user.id).maybeSingle();
  if (ownerError) return apiResponse({ error: { code: "GRAPH_UNAVAILABLE" } }, 503);
  if (!project) return apiResponse({ error: { code: "NOT_FOUND" } }, 404);
  if (snapshot.status !== "succeeded") return apiResponse({ error: { code: "ANALYSIS_NOT_COMPLETE" } }, 409);
  try { return apiResponse({ graph: await loadGraph(supabase, snapshot) }); }
  catch { return apiResponse({ error: { code: "GRAPH_UNAVAILABLE" } }, 503); }
}
