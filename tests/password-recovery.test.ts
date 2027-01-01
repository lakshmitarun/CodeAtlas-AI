import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
vi.mock("../lib/auth-abuse", () => ({ enforceAuthAbuse: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`redirect:${path}`); } }));
vi.mock("../lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock("../lib/env", () => ({ getWebConfig: () => ({ APP_URL: "https://codeatlas.example" }) }));
import { createSupabaseServerClient } from "../lib/supabase/server";
import { requestPasswordReset } from "../app/forgot-password/actions";
import { updatePassword } from "../app/reset-password/actions";
import { GET as callback } from "../app/auth/callback/route";

const auth = { resetPasswordForEmail: vi.fn(), getUser: vi.fn(), updateUser: vi.fn(), signOut: vi.fn(), exchangeCodeForSession: vi.fn() };
function emailForm(email: unknown = "test@example.com") {
  const form = new FormData();
  if (typeof email === "string") form.set("email", email);
  return form;
}
function passwordForm(password = "new-test-password-123", confirm = password) {
  const form = new FormData(); form.set("password", password); form.set("confirmPassword", confirm);
  return form;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(createSupabaseServerClient).mockResolvedValue({ auth } as unknown as Awaited<ReturnType<typeof createSupabaseServerClient>>);
  auth.getUser.mockResolvedValue({ data: { user: { id: "verified-user", is_anonymous: false } }, error: null });
  auth.resetPasswordForEmail.mockResolvedValue({ error: null });
  auth.updateUser.mockResolvedValue({ error: null });
  auth.signOut.mockResolvedValue({ error: null });
});

describe("requesting a password reset", () => {
  it.each(["bad-email", "", null, `${"a".repeat(250)}@test.example`])("rejects invalid email before contacting Auth: %s", async email => {
    await expect(requestPasswordReset(emailForm(email))).rejects.toThrow("redirect:/forgot-password?message=invalid");
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });
  it("uses a writable PKCE client and the configured callback, ignoring submitted redirect destinations", async () => {
    const form = emailForm(" test@example.com "); form.set("redirectTo", "https://attacker.example");
    await expect(requestPasswordReset(form)).rejects.toThrow("redirect:/forgot-password?message=sent");
    expect(createSupabaseServerClient).toHaveBeenCalledWith(true);
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith("test@example.com", { redirectTo: "https://codeatlas.example/auth/callback" });
  });
  it("returns the same confirmation if an email is not registered", async () => {
    auth.resetPasswordForEmail.mockResolvedValue({ error: { code: "user_not_found", message: "private email/account details" } });
    await expect(requestPasswordReset(emailForm())).rejects.toThrow("redirect:/forgot-password?message=sent");
  });
  it.each(["over_email_send_rate_limit", "over_request_rate_limit"])("handles %s without exposing provider diagnostics", async code => {
    auth.resetPasswordForEmail.mockResolvedValue({ error: { code, message: "private diagnostics" } });
    await expect(requestPasswordReset(emailForm())).rejects.toThrow("redirect:/forgot-password?message=rate-limit");
  });
  it("handles service errors and thrown failures safely", async () => {
    auth.resetPasswordForEmail.mockResolvedValue({ error: { code: "unexpected_failure", message: "private diagnostics" } });
    await expect(requestPasswordReset(emailForm())).rejects.toThrow("redirect:/forgot-password?message=unavailable");
    auth.resetPasswordForEmail.mockRejectedValue(new Error("private diagnostics"));
    await expect(requestPasswordReset(emailForm())).rejects.toThrow("redirect:/forgot-password?message=unavailable");
  });
});

describe("recovery callback", () => {
  it("opens the reset form only for the SDK-identified recovery exchange and drops callback secrets", async () => {
    auth.exchangeCodeForSession.mockResolvedValue({ data: { redirectType: "recovery" }, error: null });
    const flowId = "a".repeat(32);
    const response = await callback(new NextRequest(`https://attacker.example/auth/callback?code=one-time-code&sb_flow_id=${flowId}&next=https://attacker.example`));
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith("one-time-code", { flowId });
    expect(response.headers.get("location")).toBe("https://codeatlas.example/reset-password");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
  it("does not treat attacker-controlled recovery query flags as proof", async () => {
    auth.exchangeCodeForSession.mockResolvedValue({ data: { redirectType: null }, error: null });
    const response = await callback(new NextRequest("https://codeatlas.example/auth/callback?code=signup-code&type=recovery&next=/reset-password"));
    expect(response.headers.get("location")).toBe("https://codeatlas.example/dashboard");
  });
  it("handles expired, already-used and missing-verifier codes, and provider failures", async () => {
    for (const code of ["otp_expired", "flow_state_not_found", "pkce_code_verifier_not_found"]) {
      auth.exchangeCodeForSession.mockResolvedValue({ error: { code, message: "private diagnostics" } });
      const response = await callback(new NextRequest("https://codeatlas.example/auth/callback?code=bad"));
      expect(response.headers.get("location")).toBe("https://codeatlas.example/login?message=link-invalid");
    }
    auth.exchangeCodeForSession.mockRejectedValue(new Error("private diagnostic"));
    const response = await callback(new NextRequest("https://codeatlas.example/auth/callback?code=bad"));
    expect(response.headers.get("location")).toBe("https://codeatlas.example/login?message=link-invalid");
  });
});

describe("saving a new password", () => {
  it.each(["short", "a".repeat(129)])("validates length server-side before contacting Auth", async password => {
    await expect(updatePassword(passwordForm(password))).rejects.toThrow("redirect:/reset-password?message=invalid");
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });
  it("rejects mismatched confirmation", async () => {
    await expect(updatePassword(passwordForm("test-password-123", "different-password"))).rejects.toThrow("redirect:/reset-password?message=mismatch");
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });
  it.each([null, { id: "anonymous", is_anonymous: true }])("rejects unauthenticated/anonymous updates", async user => {
    auth.getUser.mockResolvedValue({ data: { user }, error: null });
    await expect(updatePassword(passwordForm())).rejects.toThrow("redirect:/reset-password?message=expired");
    expect(auth.updateUser).not.toHaveBeenCalled();
  });
  it("does not trust a user object returned alongside a verification error", async () => {
    auth.getUser.mockResolvedValue({ data: { user: { id: "not-verified" } }, error: { message: "invalid token" } });
    await expect(updatePassword(passwordForm())).rejects.toThrow("redirect:/reset-password?message=expired");
    expect(auth.updateUser).not.toHaveBeenCalled();
  });
  it("updates only the verified account's password and returns to sign in", async () => {
    const form = passwordForm(); form.set("userId", "other-user"); form.set("email", "other@example.com");
    await expect(updatePassword(form)).rejects.toThrow("redirect:/login?message=password-updated");
    expect(auth.getUser).toHaveBeenCalledOnce();
    expect(auth.updateUser).toHaveBeenCalledWith({ password: "new-test-password-123" });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(createSupabaseServerClient).toHaveBeenCalledWith(true);
  });
  it.each([["weak_password", "weak-password"], ["same_password", "same-password"], ["session_not_found", "expired"], ["bad_jwt", "expired"], ["over_request_rate_limit", "rate-limit"], ["unknown", "unavailable"]])("reports safe update feedback for %s", async (code, message) => {
    auth.updateUser.mockResolvedValue({ error: { code, message: "private diagnostics" } });
    await expect(updatePassword(passwordForm())).rejects.toThrow(`redirect:/reset-password?message=${message}`);
    expect(auth.signOut).not.toHaveBeenCalled();
  });
  it("does not claim the password failed to save if session cleanup fails", async () => {
    auth.signOut.mockRejectedValue(new Error("private diagnostics"));
    await expect(updatePassword(passwordForm())).rejects.toThrow("redirect:/login?message=password-updated");
  });
  it("handles verification and update network failures without exposing secrets", async () => {
    auth.getUser.mockRejectedValueOnce(new Error("private diagnostics"));
    await expect(updatePassword(passwordForm())).rejects.toThrow("redirect:/reset-password?message=unavailable");
    expect(auth.updateUser).not.toHaveBeenCalled();
    auth.updateUser.mockRejectedValueOnce(new Error("private diagnostics"));
    await expect(updatePassword(passwordForm())).rejects.toThrow("redirect:/reset-password?message=unavailable");
  });
});
