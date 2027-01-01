"use server";

import { enforceAuthAbuse } from "@/lib/auth-abuse";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const passwordSchema = z.string().min(12).max(128);

export async function updatePassword(form: FormData) {
  await enforceAuthAbuse("password");
  const password = passwordSchema.safeParse(form.get("password"));
  if (!password.success) redirect("/reset-password?message=invalid");
  if (form.get("confirmPassword") !== password.data) redirect("/reset-password?message=mismatch");

  const supabase = await createSupabaseServerClient(true).catch(() => redirect("/reset-password?message=unavailable"));
  let user;
  try {
    const result = await supabase.auth.getUser();
    user = !result.error ? result.data.user : null;
  } catch {
    redirect("/reset-password?message=unavailable");
  }
  if (!user || user.is_anonymous) redirect("/reset-password?message=expired");

  let code: string | undefined;
  try {
    // Only the authenticated account; never take an email/user ID from the form.
    const { error } = await supabase.auth.updateUser({ password: password.data });
    code = error ? error.code ?? "unknown" : undefined;
  } catch {
    redirect("/reset-password?message=unavailable");
  }
  if (code) {
    const message = code === "weak_password" ? "weak-password" : code === "same_password" ? "same-password"
      : code === "session_not_found" || code === "refresh_token_not_found" || code === "bad_jwt" ? "expired"
        : code === "over_request_rate_limit" ? "rate-limit" : "unavailable";
    redirect(`/reset-password?message=${message}`);
  }
  // Password is already saved. A logout failure must not suggest otherwise.
  try { await supabase.auth.signOut({ scope: "local" }); } catch { /* Best effort session cleanup. */ }
  redirect("/login?message=password-updated");
}
