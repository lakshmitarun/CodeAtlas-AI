"use client";

import { useFormStatus } from "react-dom";

export function SubmitButton({ signup = false, label, pendingLabel }: { signup?: boolean; label?: string; pendingLabel?: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" disabled={pending} aria-disabled={pending}>
    {pending ? pendingLabel ?? (signup ? "Creating account…" : "Signing in…") : label ?? (signup ? "Create account" : "Sign in")}
  </button>;
}
