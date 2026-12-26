import { type NextRequest } from "next/server";
import { z } from "zod";
import { apiResponse } from "@/lib/api";
import { importFailure, sameOrigin } from "@/lib/imports";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user || user.is_anonymous) return apiResponse({ error: { code: "UNAUTHENTICATED" } }, 401);
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return apiResponse({ error: { code: "NOT_FOUND" } }, 404);
  // RLS derives ownership from the snapshot/project; no foreign job is returned.
  const { data, error } = await supabase.from("analysis_jobs")
    .select("id, snapshot_id, status, progress, attempts, cancel_requested, error_code, created_at").eq("id", id).maybeSingle();
  if (error) return apiResponse({ error: { code: "JOBS_UNAVAILABLE" } }, 503);
  if (!data) return apiResponse({ error: { code: "NOT_FOUND" } }, 404);
  return apiResponse({ job: data });
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return apiResponse({ error: { code: "INVALID_ORIGIN" } }, 403);
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user || user.is_anonymous) return apiResponse({ error: { code: "UNAUTHENTICATED" } }, 401);
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return apiResponse({ error: { code: "NOT_FOUND" } }, 404);
  const { data, error } = await supabase.rpc("cancel_analysis_job", { p_job_id: id });
  if (error) return importFailure(error);
  if (!data) return apiResponse({ error: { code: "NOT_FOUND" } }, 404);
  return apiResponse({ cancelled: true });
}
