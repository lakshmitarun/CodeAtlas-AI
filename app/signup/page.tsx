import Link from "next/link";
import { Brand } from "@/app/components/brand";
import { Suspense } from "react";
import { hasSupabaseConfig } from "@/lib/config";
import { AuthForm } from "@/app/login/auth-form";
import { authMessages } from "@/app/login/messages";

async function SignupForm({ searchParams }: { searchParams: Promise<{ message?: string }> }) {
  const { message } = await searchParams;
  if (!hasSupabaseConfig(process.env)) return <p>Configure Supabase in .env.local to enable account creation. See the project README.</p>;
  const text = message === "failed" ? "Your account could not be created. Please try again later." : message ? authMessages[message] : undefined;
  return <>
    {text && <p role="alert" className="notice">{text}</p>}
    <AuthForm signup />
    <p className="muted">After registering, check your email for a confirmation link. Open it in this browser, then sign in.</p>
  </>;
}

export default function SignupPage({ searchParams }: { searchParams: Promise<{ message?: string }> }) {
  return <main className="shell narrow"><Link href="/" className="brand" aria-label="CodeAtlas AI home"><Brand /></Link><section className="panel stack">
    <h1>Create your account</h1><p>Get started with your engineering workspace.</p>
    <Suspense fallback={<p>Loading account creation…</p>}><SignupForm searchParams={searchParams} /></Suspense>
  </section></main>;
}
