import { describe, expect, it, vi } from "vitest";
import { createServerClient } from "@supabase/ssr";

describe("installed Supabase PKCE recovery integration", () => {
  it("persists the verifier between server requests and identifies the exchange as recovery", async () => {
    const jar = new Map<string, string>();
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname === "/auth/v1/recover") return Response.json({});
      if (url.pathname === "/auth/v1/token") return Response.json({
        access_token: "fake-access-token", refresh_token: "fake-refresh-token", token_type: "bearer", expires_in: 3600,
        user: { id: "00000000-0000-4000-8000-000000000001", aud: "authenticated", email: "test@example.com", created_at: "2026-01-01T00:00:00Z", app_metadata: {}, user_metadata: {} },
      });
      throw new Error("Unexpected test-only Auth request");
    });
    const makeClient = () => createServerClient("https://auth.example", "sb_publishable_test_only", {
      global: { fetch: fetcher },
      cookies: {
        getAll: () => [...jar].map(([name, value]) => ({ name, value })),
        setAll: updates => { for (const { name, value } of updates) { if (value) jar.set(name, value); else jar.delete(name); } },
      },
    });
    const requester = makeClient();
    const sent = await requester.auth.resetPasswordForEmail("test@example.com", { redirectTo: "https://codeatlas.example/auth/callback" });
    expect(sent.error).toBeNull();
    expect([...jar.keys()].some(name => name.includes("code-verifier"))).toBe(true);
    const callbackClient = makeClient();
    const result = await callbackClient.auth.exchangeCodeForSession("fake-one-time-code");
    expect(result.error).toBeNull();
    expect(result.data && "redirectType" in result.data && result.data.redirectType).toBe("recovery");
    expect(result.data.user?.id).toBe("00000000-0000-4000-8000-000000000001");
    expect(fetcher).toHaveBeenCalledTimes(2);
    requester.auth.dispose();
    callbackClient.auth.dispose();
  });
});
