"use server";

import { enforceAuthAbuse } from "@/lib/auth-abuse";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getWebConfig } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const emailSchema = z.string().trim().pipe(z.email().max(254));

export async function requestPasswordReset(form: FormData) {
  await enforceAuthAbuse("recovery");
  const email = emailSchema.safeParse(form.get("email"));
  if (!email.success) redirect("/forgot-password?message=invalid");
  let code: string | undefined;
  try {
    const supabase = await createSupabaseServerClient(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email.data, {
      // Same allowlisted callback as signup; the SDK identifies recovery flows.
      redirectTo: `${getWebConfig().APP_URL}/auth/callback`,
    });
    code = error ? error.code ?? "unknown" : undefined;
  } catch {
    redirect("/forgot-password?message=unavailable");
  }
  if (code === "over_email_send_rate_limit" || code === "over_request_rate_limit") redirect("/forgot-password?message=rate-limit");
  // Never disclose whether this email belongs to an account.
  if (code && code !== "user_not_found") redirect("/forgot-password?message=unavailable");
  redirect("/forgot-password?message=sent");
}
