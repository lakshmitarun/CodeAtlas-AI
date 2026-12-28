import { NextResponse, type NextRequest } from "next/server";
import { getWebConfig } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const flowId = request.nextUrl.searchParams.get("sb_flow_id");
  const origin = getWebConfig().APP_URL;
  if (code && code.length <= 2048 && (!flowId || flowId.length <= 128)) {
    try {
      const supabase = await createSupabaseServerClient(true);
      const { data, error } = flowId
        ? await supabase.auth.exchangeCodeForSession(code, { flowId })
        : await supabase.auth.exchangeCodeForSession(code);
      // The SDK returns redirectType at runtime, but its public response type
      // omits that field. Narrow it explicitly instead of assuming its shape.
      const recovery = !!data && "redirectType" in data && data.redirectType === "recovery";
      if (!error) return NextResponse.redirect(new URL(recovery ? "/reset-password" : "/dashboard", origin), { headers: { "Cache-Control": "private, no-store" } });
    } catch { /* Invalid links and provider outages get safe retry guidance. */ }
  }
  return NextResponse.redirect(new URL("/login?message=link-invalid", origin), { headers: { "Cache-Control": "private, no-store" } });
}
