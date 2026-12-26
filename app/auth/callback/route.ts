import { NextResponse, type NextRequest } from "next/server";
import { getWebConfig } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const origin = getWebConfig().APP_URL;
  if (code && code.length <= 2048) {
    const supabase = await createSupabaseServerClient(true);
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL("/dashboard", origin), { headers: { "Cache-Control": "private, no-store" } });
  }
  return NextResponse.redirect(new URL("/login?message=failed", origin), { headers: { "Cache-Control": "private, no-store" } });
}
