import Link from "next/link";
import { Brand } from "@/app/components/brand";
import { Suspense } from "react";
import { hasSupabaseConfig } from "@/lib/config";
import { AuthForm } from "./auth-form";
import { authMessages } from "./messages";

async function LoginForm({ searchParams }: { searchParams: Promise<{ message?: string }> }) {
  const { message } = await searchParams;
  if (!hasSupabaseConfig(process.env)) return <p>Configure Supabase in .env.local to enable sign in. See the project README.</p>;
  const text = message === "failed" ? "Unable to sign in. Check your credentials and try again." : message ? authMessages[message] : undefined;
  return <>
    {text && <p role="status" className="notice">{text}</p>}
    <AuthForm />
  </>;
}

export default function LoginPage({ searchParams }: { searchParams: Promise<{ message?: string }> }) {
  return <main className="shell narrow"><Link href="/" className="brand" aria-label="CodeAtlas AI home"><Brand /></Link><section className="panel stack">
    <h1>Your engineering workspace</h1><p>Sign in to access your repository projects.</p>
    <Suspense fallback={<p>Loading sign in…</p>}><LoginForm searchParams={searchParams} /></Suspense>
  </section></main>;
}
