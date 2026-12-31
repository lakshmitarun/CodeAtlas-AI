import Link from "next/link";
import { authenticate } from "./actions";
import { SubmitButton } from "./submit-button";
import { PasswordField } from "./password-field";

export function AuthForm({ signup = false }: { signup?: boolean }) {
  return <>
    <form action={authenticate} className="stack">
      <input type="hidden" name="intent" value={signup ? "signup" : "signin"} />
      <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
      <PasswordField name="password" label="Password" autoComplete={signup ? "new-password" : "current-password"} describedBy="password-help" minLength={signup ? 12 : 1} />
      <p className="muted" id="password-help">{signup ? "Use at least 12 characters." : "Enter your existing password."}</p>
      {signup && <PasswordField name="confirmPassword" label="Confirm password" autoComplete="new-password" />}
      <SubmitButton signup={signup} />
    </form>
    {!signup && <Link href="/forgot-password">Forgot password?</Link>}
    {signup ? <p>Already have an account? <Link href="/login">Sign in</Link></p>
      : <Link href="/signup" className="button secondary">Create account</Link>}
  </>;
}
