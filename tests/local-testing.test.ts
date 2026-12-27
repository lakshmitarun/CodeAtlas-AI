import { describe, expect, it } from "vitest";
import { localImportQuotaEnabled } from "../lib/local-testing";
const enabled = { NODE_ENV: "development", LOCAL_DISABLE_IMPORT_HOURLY_LIMIT: "1", APP_URL: "http://localhost:3000" };
describe("local testing quota gate", () => {
  it("requires an explicit development flag and two loopback URLs", () => {
    expect(localImportQuotaEnabled(new Request("http://localhost:3000/api/projects"), enabled)).toBe(true);
    expect(localImportQuotaEnabled(new Request("http://127.0.0.1:3000/api/projects"), enabled)).toBe(true);
    expect(localImportQuotaEnabled(new Request("http://localhost:3000"), { ...enabled, LOCAL_DISABLE_IMPORT_HOURLY_LIMIT: undefined })).toBe(false);
    expect(localImportQuotaEnabled(new Request("http://localhost:3000"), { ...enabled, NODE_ENV: "production" })).toBe(false);
    expect(localImportQuotaEnabled(new Request("https://example.com"), enabled)).toBe(false);
    expect(localImportQuotaEnabled(new Request("http://localhost:3000"), { ...enabled, APP_URL: "https://example.com" })).toBe(false);
  });
});
