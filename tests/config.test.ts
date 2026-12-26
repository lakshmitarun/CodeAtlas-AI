import { describe, expect, it } from "vitest";
import { hasSupabaseConfig, parseAnalysisLimits, parseWebConfig } from "../lib/config";

const valid = {
  NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_example_test_key",
};

describe("web configuration", () => {
  it("allows local development and defaults to a fixed callback origin", () => {
    expect(parseWebConfig(valid).APP_URL).toBe("http://localhost:3000");
    expect(parseWebConfig({ ...valid, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" })).toBeDefined();
    expect(hasSupabaseConfig({})).toBe(false);
    expect(hasSupabaseConfig({ NEXT_PUBLIC_SUPABASE_URL: valid.NEXT_PUBLIC_SUPABASE_URL })).toBe(true);
  });
  it("rejects partial setup, secret keys and unsafe URLs without leaking values", () => {
    for (const overrides of [
      { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_secret_DO_NOT_PRINT" },
      { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "" },
      { NEXT_PUBLIC_SUPABASE_URL: "http://example.com" },
      { NEXT_PUBLIC_SUPABASE_URL: "https://user:secret@example.com" },
      { APP_URL: "https://example.com/redirect" },
      { APP_URL: "https://example.com?next=evil" },
    ]) {
      expect(() => parseWebConfig({ ...valid, ...overrides })).toThrow("Invalid configuration:");
    }
    try { parseWebConfig({ ...valid, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_secret_DO_NOT_PRINT" }); }
    catch (error) { expect(String(error)).not.toContain("DO_NOT_PRINT"); }
  });
  it("requires an explicit HTTPS origin in production", () => {
    expect(() => parseWebConfig({ ...valid, NODE_ENV: "production" })).toThrow("APP_URL");
    expect(() => parseWebConfig({ ...valid, NODE_ENV: "production", APP_URL: "http://localhost:3000" })).toThrow("HTTPS");
    expect(parseWebConfig({ ...valid, NODE_ENV: "production", APP_URL: "https://codeatlas.example" }).APP_URL).toBe("https://codeatlas.example");
  });
});

describe("analysis limits", () => {
  it("uses the blueprint limits", () => {
    expect(parseAnalysisLimits({})).toEqual({ ANALYSIS_MAX_FILES: 1000, ANALYSIS_MAX_BYTES: 31457280,
      ANALYSIS_MAX_COMPRESSED_BYTES: 10485760, ANALYSIS_MAX_FILE_BYTES: 262144, ANALYSIS_TIMEOUT_MS: 120000 });
  });
  it("rejects zero, negative, fractional, oversized and invalid limits", () => {
    for (const value of ["", "0", "-1", "1.5", "1001", "NaN"]) {
      expect(() => parseAnalysisLimits({ ANALYSIS_MAX_FILES: value })).toThrow("Invalid analysis limits");
    }
    expect(() => parseAnalysisLimits({ ANALYSIS_MAX_BYTES: "10" })).toThrow("per-file");
  });
});
