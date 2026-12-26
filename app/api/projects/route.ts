import { type NextRequest } from "next/server";
import { z } from "zod";
import { apiResponse } from "@/lib/api";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { importRepository } from "@/lib/imports";

export async function POST(request: NextRequest) {
  return importRepository(request);
}

const pagination = z.object({
  offset: z.coerce.number().int().min(0).max(10000).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export async function GET(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user || user.is_anonymous) return apiResponse({ error: { code: "UNAUTHENTICATED" } }, 401);
  const parsed = pagination.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return apiResponse({ error: { code: "INVALID_PAGINATION" } }, 400);
  const { offset, limit } = parsed.data;
  const { data, error } = await supabase.from("projects").select("id, owner, repo, default_branch, created_at")
    .eq("user_id", user.id).order("created_at", { ascending: false }).order("id")
    .range(offset, offset + limit);
  if (error) return apiResponse({ error: { code: "PROJECTS_UNAVAILABLE" } }, 503);
  return apiResponse({ projects: data.slice(0, limit), nextOffset: data.length > limit ? offset + limit : null });
}
