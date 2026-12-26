"use client";

import { useFormStatus } from "react-dom";

export function SubmitButton({ signup = false }: { signup?: boolean }) {
  const { pending } = useFormStatus();
  return <button type="submit" disabled={pending} aria-disabled={pending}>
    {pending ? signup ? "Creating account…" : "Signing in…" : signup ? "Create account" : "Sign in"}
  </button>;
}
