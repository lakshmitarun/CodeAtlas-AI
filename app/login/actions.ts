"use server";

import { enforceAuthAbuse } from "@/lib/auth-abuse";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getWebConfig } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const emailSchema = z.string().trim().pipe(z.email().max(254));
const signupSchema = z.object({ email: emailSchema, password: z.string().min(12).max(128) });
const signinSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) });

export async function authenticate(form: FormData) {
  const intent = form.get("intent");
  if (intent !== "signin" && intent !== "signup") redirect("/login?message=invalid");
  await enforceAuthAbuse(intent);
  const failurePage = intent === "signup" ? "/signup" : "/login";
  const parsed = (intent === "signup" ? signupSchema : signinSchema).safeParse({ email: form.get("email"), password: form.get("password") });
  if (!parsed.success) redirect(`${failurePage}?message=${intent === "signup" ? "invalid" : "invalid-signin"}`);
  if (intent === "signup" && form.get("confirmPassword") !== parsed.data.password) {
    redirect("/signup?message=mismatch");
  }
  const supabase = await createSupabaseServerClient(true);
  const emailRedirectTo = `${getWebConfig().APP_URL}/auth/callback`;
  let result;
  try {
    result = intent === "signup"
      ? await supabase.auth.signUp({ ...parsed.data, options: { emailRedirectTo } })
      : await supabase.auth.signInWithPassword(parsed.data);
  } catch {
    redirect(`${failurePage}?message=unavailable`);
  }
  if (result.error) {
    const code = result.error.code;
    const message = code === "over_email_send_rate_limit" || code === "over_request_rate_limit"
      ? "rate-limit" : code === "signup_disabled" || code === "email_provider_disabled"
        ? "disabled" : code === "weak_password" ? "weak-password"
          : code === "email_address_invalid" ? "invalid-email"
            : code === "email_not_confirmed" ? "not-confirmed" : "failed";
    redirect(`${failurePage}?message=${message}`);
  }
  if (intent === "signup" && !result.data?.session) redirect("/login?message=confirm");
  redirect("/dashboard");
}

export async function signOut() {
  await enforceAuthAbuse("signout");
  const supabase = await createSupabaseServerClient(true);
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) redirect("/login?message=failed");
  redirect("/login");
}
