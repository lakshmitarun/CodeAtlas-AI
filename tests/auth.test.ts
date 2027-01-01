import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
vi.mock("../lib/auth-abuse", () => ({ enforceAuthAbuse: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`redirect:${path}`); } }));
vi.mock("../lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock("../lib/env", () => ({ getWebConfig: () => ({ APP_URL: "https://codeatlas.example" }) }));

import { createSupabaseServerClient } from "../lib/supabase/server";
import { authenticate, signOut } from "../app/login/actions";
import { GET as callback } from "../app/auth/callback/route";

const auth = { signUp: vi.fn(), signInWithPassword: vi.fn(), signOut: vi.fn(), exchangeCodeForSession: vi.fn() };
const credentials = (intent: string, password = "test-password-123") => {
  const form = new FormData();
  form.set("email", "test@example.com"); form.set("password", password); form.set("intent", intent);
  if (intent === "signup") form.set("confirmPassword", password);
  return form;
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createSupabaseServerClient).mockResolvedValue({ auth } as unknown as Awaited<ReturnType<typeof createSupabaseServerClient>>);
});

describe("auth actions", () => {
  it("rejects invalid credentials and intents before contacting Auth", async () => {
    await expect(authenticate(credentials("signin", ""))).rejects.toThrow("redirect:/login?message=invalid-signin");
    await expect(authenticate(credentials("delete-account"))).rejects.toThrow("redirect:/login?message=invalid");
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });
  it("lets Auth verify shorter existing passwords while retaining the stronger signup policy", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: null });
    const form=credentials("signin","legacy-8");form.set("email","  test@example.com  ");
    await expect(authenticate(form)).rejects.toThrow("redirect:/dashboard");
    expect(auth.signInWithPassword).toHaveBeenCalledWith({email:"test@example.com",password:"legacy-8"});
    await expect(authenticate(credentials("signup","legacy-8"))).rejects.toThrow("redirect:/signup?message=invalid");
    expect(auth.signUp).not.toHaveBeenCalled();
  });
  it("creates an account using only the configured confirmation origin", async () => {
    auth.signUp.mockResolvedValue({ error: null });
    await expect(authenticate(credentials("signup"))).rejects.toThrow("redirect:/login?message=confirm");
    expect(auth.signUp).toHaveBeenCalledWith(expect.objectContaining({ options: { emailRedirectTo: "https://codeatlas.example/auth/callback" } }));
    expect(createSupabaseServerClient).toHaveBeenCalledWith(true);
  });
  it("rejects mismatched signup passwords before contacting Auth", async () => {
    const form = credentials("signup");
    form.set("confirmPassword", "different-password");
    await expect(authenticate(form)).rejects.toThrow("redirect:/signup?message=mismatch");
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });
  it("keeps signup validation errors on the signup page", async () => {
    await expect(authenticate(credentials("signup", "short"))).rejects.toThrow("redirect:/signup?message=invalid");
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });
  it.each([
    ["over_email_send_rate_limit", "rate-limit"], ["signup_disabled", "disabled"],
    ["weak_password", "weak-password"], ["email_address_invalid", "invalid-email"],
    ["unexpected_failure", "failed"],
  ])("shows safe signup-specific feedback for %s", async (code, message) => {
    auth.signUp.mockResolvedValue({ error: { code, message: "private provider diagnostic" } });
    await expect(authenticate(credentials("signup"))).rejects.toThrow(`redirect:/signup?message=${message}`);
  });
  it("shows service unavailability instead of crashing on network failure", async () => {
    auth.signUp.mockRejectedValue(new Error("private network diagnostic"));
    await expect(authenticate(credentials("signup"))).rejects.toThrow("redirect:/signup?message=unavailable");
  });
  it("opens the dashboard when signup already returns a session", async () => {
    auth.signUp.mockResolvedValue({ data: { session: { access_token: "test-token" } }, error: null });
    await expect(authenticate(credentials("signup"))).rejects.toThrow("redirect:/dashboard");
  });
  it("keeps provider errors out of redirects and signs in on success", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: { message: "private provider diagnostic" } });
    await expect(authenticate(credentials("signin"))).rejects.toThrow("redirect:/login?message=failed");
    auth.signInWithPassword.mockResolvedValue({ error: null });
    await expect(authenticate(credentials("signin"))).rejects.toThrow("redirect:/dashboard");
  });
  it("signs out the local session through a writable cookie client", async () => {
    auth.signOut.mockResolvedValue({ error: null });
    await expect(signOut()).rejects.toThrow("redirect:/login");
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(createSupabaseServerClient).toHaveBeenCalledWith(true);
  });
});

describe("confirmation callback", () => {
  it("exchanges a code and ignores attacker-controlled redirect destinations and host", async () => {
    auth.exchangeCodeForSession.mockResolvedValue({ error: null });
    const response = await callback(new NextRequest("https://attacker.example/auth/callback?code=test-code&next=https://attacker.example"));
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith("test-code");
    expect(response.headers.get("location")).toBe("https://codeatlas.example/dashboard");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
  it("fails closed for missing, oversized and rejected codes", async () => {
    auth.exchangeCodeForSession.mockResolvedValue({ error: { message: "invalid code" } });
    for (const suffix of ["", "?code=bad", `?code=${"x".repeat(2049)}`]) {
      const response = await callback(new NextRequest(`https://codeatlas.example/auth/callback${suffix}`));
      expect(response.headers.get("location")).toBe("https://codeatlas.example/login?message=link-invalid");
    }
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });
});
