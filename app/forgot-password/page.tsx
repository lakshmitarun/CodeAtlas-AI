import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Brand } from "@/app/components/brand";
import { SubmitButton } from "@/app/login/submit-button";
import { hasSupabaseConfig } from "@/lib/config";
import { requestPasswordReset } from "./actions";

export const metadata: Metadata = { title: "Forgot password | CodeAtlas AI", robots: { index: false, follow: false } };

const messages: Record<string, string> = {
  sent: "If an account exists for that email, you’ll receive a password reset link. Check your inbox and spam folder. Open the latest link in this browser.",
  invalid: "Enter a valid email address.",
  "rate-limit": "Too many requests. Wait for the request limit to reset before requesting another reset email.",
  unavailable: "Password reset is currently unavailable. Please try again shortly.",
};

async function ResetRequest({ searchParams }: { searchParams: Promise<{ message?: string }> }) {
  const { message } = await searchParams;
  if (!hasSupabaseConfig(process.env)) return <p>Account access is not configured yet. Please contact the app owner.</p>;
  return <>
    {message && messages[message] && <p className="notice" role={message === "sent" ? "status" : "alert"}>{messages[message]}</p>}
    <form action={requestPasswordReset} className="stack">
      <label>Email address<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
      <SubmitButton label="Send reset link" pendingLabel="Sending reset link…" />
    </form>
    <p className="muted">Open the email on this device in the same browser. Reset links expire; if needed, request a new one here.</p>
  </>;
}

export default function ForgotPasswordPage({ searchParams }: { searchParams: Promise<{ message?: string }> }) {
  return <main className="shell narrow"><Link href="/" className="brand" aria-label="CodeAtlas AI home"><Brand /></Link><section className="panel stack">
    <h1>Forgot your password?</h1><p>Enter your account email and we’ll send you a link to choose a new password.</p>
    <Suspense fallback={<p>Loading password recovery…</p>}><ResetRequest searchParams={searchParams} /></Suspense>
    <Link href="/login">Back to sign in</Link>
  </section></main>;
}
