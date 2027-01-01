import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { checkAbuseLimit, requestAbuseScopes } from "./lib/abuse-protection";
import { apiResponse } from "./lib/api";
import { hasSupabaseConfig, parseWebConfig } from "./lib/config";

export async function proxy(request: NextRequest) {
  const protection = await checkAbuseLimit(requestAbuseScopes(request.nextUrl.pathname,request.method),request.headers);
  if (!protection.allowed) {
    const blocked = request.nextUrl.pathname.startsWith("/api/")
      ? apiResponse({error:{code:protection.code}},protection.status)
      : new NextResponse(protection.status===429?"Too many requests. Please wait before trying again.":"Request protection is temporarily unavailable. Please try again shortly.",{status:protection.status,headers:{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"private, no-store"}});
    blocked.headers.set("Retry-After",String(protection.retryAfter));
    return blocked;
  }
  let response = NextResponse.next({ request });
  response.headers.set("Cache-Control", "private, no-store");
  if (!hasSupabaseConfig(process.env)) return response;
  const config = parseWebConfig(process.env);
  const supabase = createServerClient(config.NEXT_PUBLIC_SUPABASE_URL, config.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (updates) => {
        for (const { name, value } of updates) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of updates) response.cookies.set(name, value, options);
        response.headers.set("Cache-Control", "private, no-store");
      },
    },
  });
  // Refresh only. Data access independently verifies the user.
  await supabase.auth.getUser();
  return response;
}

export const config = {
  matcher: ["/dashboard/:path*", "/projects/:path*", "/login", "/signup", "/forgot-password", "/reset-password", "/auth/:path*", "/api/:path*"],
};
