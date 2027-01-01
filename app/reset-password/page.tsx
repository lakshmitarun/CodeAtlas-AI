import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Brand } from "@/app/components/brand";
import { PasswordField } from "@/app/login/password-field";
import { SubmitButton } from "@/app/login/submit-button";
import { hasSupabaseConfig } from "@/lib/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { updatePassword } from "./actions";

export const metadata: Metadata = { title: "Reset password | CodeAtlas AI", robots: { index: false, follow: false } };

const messages: Record<string, string> = {
  invalid: "Use a password between 12 and 128 characters.",
  mismatch: "Your passwords do not match. Enter the same password in both fields.",
  "weak-password": "Choose a stronger password with letters, numbers and symbols.",
  "same-password": "Choose a password different from your previous password.",
  "rate-limit": "Too many attempts. Wait for the request limit to reset before trying again.",
  unavailable: "Your password could not be updated. Please try again shortly.",
};

async function ResetForm({ searchParams }: { searchParams: Promise<{ message?: string }> }) {
  const { message } = await searchParams;
  if (!hasSupabaseConfig(process.env)) return <p>Account access is not configured yet. Please contact the app owner.</p>;
  let user;
  try {
    const supabase = await createSupabaseServerClient();
    const result = await supabase.auth.getUser();
    user = !result.error ? result.data.user : null;
  } catch {
    return <p className="notice" role="alert">Account access is currently unavailable. Please reload this page shortly.</p>;
  }
  if (!user || user.is_anonymous || message === "expired") return <>
    <p className="notice" role="alert">Open a valid reset link from your email to choose a new password. If the link expired or was opened in another browser, request a new one.</p>
    <Link href="/forgot-password" className="button">Request a new reset link</Link>
  </>;
  return <>
    {message && messages[message] && <p className="notice" role="alert">{messages[message]}</p>}
    <form action={updatePassword} className="stack">
      <PasswordField name="password" label="New password" autoComplete="new-password" describedBy="reset-password-help" />
      <p className="muted" id="reset-password-help">Use 12–128 characters. Choose a unique password you haven’t used elsewhere.</p>
      <PasswordField name="confirmPassword" label="Confirm new password" autoComplete="new-password" />
      <SubmitButton label="Save new password" pendingLabel="Saving new password…" />
    </form>
  </>;
}

export default function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ message?: string }> }) {
  return <main className="shell narrow"><Link href="/" className="brand" aria-label="CodeAtlas AI home"><Brand /></Link><section className="panel stack">
    <h1>Choose a new password</h1><p>After saving, sign in with your new password.</p>
    <Suspense fallback={<p>Checking your reset link…</p>}><ResetForm searchParams={searchParams} /></Suspense>
    <Link href="/login">Back to sign in</Link>
  </section></main>;
}
