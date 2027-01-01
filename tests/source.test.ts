import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { loadPinnedSource } from "../lib/github/source";
import { sourceWindow } from "../lib/source-window";
afterEach(() => vi.unstubAllEnvs());
const content = 'import React from "react";\nconst html = "<script>unsafe()</script>";\nexport default function Page() { return null; }\n';
const input = { owner: "octocat", repo: "Hello-World", githubRepoId: 123, commitSha: "a".repeat(40), path: "app/page.tsx", contentHash: createHash("sha256").update(content).digest("hex"), sizeBytes: Buffer.byteLength(content), lineCount: 4 };
const metadata = { id: 123, name: "Hello-World", owner: { login: "octocat" }, private: false, visibility: "public", disabled: false, default_branch: "other-branch" };
const payload = (text = content) => ({ type: "file", path: input.path, encoding: "base64", content: Buffer.from(text).toString("base64"), size: Buffer.byteLength(text), download_url: "http://127.0.0.1/never-follow" });
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(data), { status, headers });

describe("bounded, pinned source loading", () => {
  it.each(['prisma/schema.prisma','.config/prisma.ts'])('loads pinned Prisma configuration evidence at %s',async path=>{
    const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(json(metadata)).mockResolvedValueOnce(json({...payload(),path}));
    expect((await loadPinnedSource({...input,path},fetcher)).path).toBe(path);
  });
  it("loads only from the fixed API host and pinned commit and validates the inventory hash", async () => {
    vi.stubEnv("GITHUB_TOKEN", "test-private-token");
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(metadata)).mockResolvedValueOnce(json(payload()));
    expect(await loadPinnedSource(input, fetcher)).toEqual({ redaction:{version:1,maskedValues:0}, content, commitSha: input.commitSha, path: input.path });
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(["https://api.github.com/repos/octocat/Hello-World", `https://api.github.com/repos/octocat/Hello-World/contents/app/page.tsx?ref=${input.commitSha}`]);
    expect(fetcher.mock.calls[0][1]?.headers).toHaveProperty("Authorization");
    expect(fetcher.mock.calls[1][1]?.headers).not.toHaveProperty("Authorization");
    expect(fetcher.mock.calls.every(([, options]) => options?.redirect === "manual" && options.cache === "no-store")).toBe(true);
  });
  it("matches the worker's UTF-8 BOM decoding and mixed newline line counts", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(metadata)).mockResolvedValueOnce(json(payload("\ufeff" + content)));
    expect((await loadPinnedSource(input, fetcher)).content).toBe(content);
  });
  it("accepts a valid source file at the worker's maximum size", async () => {
    const text = "x".repeat(262144);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(metadata)).mockResolvedValueOnce(json(payload(text)));
    const result = await loadPinnedSource({ ...input, contentHash: createHash("sha256").update(text).digest("hex"), sizeBytes: 262144, lineCount: 1 }, fetcher);
    expect(result.content.length).toBe(262144);
  });
  it.each(["../secret.ts", ".env", "src/.env.ts", "a/../../b.ts", "a\\b.ts", "/secret.ts", "https://evil.test/file.ts"])("rejects unsafe stored path %s before fetching", async (path) => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(loadPinnedSource({ ...input, path }, fetcher)).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE" });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([{ private: true }, { visibility: "internal" }, { disabled: true }, { id: 456 }, { name: "replaced" }])("denies unavailable or changed repository identity", async (change) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ ...metadata, ...change }));
    await expect(loadPinnedSource(input, fetcher)).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([payload("different source"), { ...payload(), path: "other.ts" }, { ...payload(), type: "symlink" }, { ...payload(), encoding: "none" }, { ...payload(), size: 999 }, { ...payload(), content: "!!!" }])("never displays mismatched or invalid source", async (body) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(metadata)).mockResolvedValueOnce(json(body));
    await expect(loadPinnedSource(input, fetcher)).rejects.toMatchObject({ code: expect.stringMatching(/^SOURCE_/) });
  });
  it("rejects binary and invalid UTF-8 even with matching metadata", async () => {
    for (const buffer of [Buffer.from([0, 1]), Buffer.from([0xff])]) {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(metadata)).mockResolvedValueOnce(json({ ...payload(), size: buffer.length, content: buffer.toString("base64") }));
      await expect(loadPinnedSource(input, fetcher)).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE" });
    }
  });
  it("bounds streamed contents, refuses redirects and preserves safe rate-limit guidance", async () => {
    const large = vi.fn<typeof fetch>().mockResolvedValueOnce(json(metadata)).mockResolvedValueOnce(new Response("x".repeat(524289)));
    await expect(loadPinnedSource(input, large)).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE" });
    const redirect = vi.fn<typeof fetch>().mockResolvedValueOnce(json(metadata)).mockResolvedValueOnce(json({}, 302, { location: "http://localhost/secret" }));
    await expect(loadPinnedSource(input, redirect)).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE" }); expect(redirect).toHaveBeenCalledTimes(2);
    const limited = vi.fn<typeof fetch>().mockResolvedValueOnce(json({}, 429, { "retry-after": "20" }));
    await expect(loadPinnedSource(input, limited)).rejects.toMatchObject({ code: "GITHUB_RATE_LIMIT", retryAfter: 20 });
  });
});

describe("source context and highlighting", () => {
  it("preserves CRLF/CR/newline line numbers and highlights exactly the reported range", () => {
    const result = sourceWindow("first\r\nsecond\rthird\nfourth\n", 2, 3, 1);
    expect(result.lines.map((line) => [line.number, line.highlighted])).toEqual([[1, false], [2, true], [3, true], [4, false]]);
    expect(result.lines[1].text).toBe("second"); expect(result.totalLines).toBe(5); expect(result.hasLater).toBe(true);
  });
  it("bounds large findings to a declared 200-line window", () => {
    const result = sourceWindow(Array.from({ length: 500 }, (_, i) => String(i)).join("\n"), 20, 480, 60);
    expect(result.lines).toHaveLength(200); expect(result.clippedFinding).toBe(true);
  });
  it.each([[0, 1, 15], [3, 2, 15], [1, 5, 15], [1, 1, 10000], [1.5, 2, 15]])("rejects invalid ranges and excessive context", (start, end, context) => {
    expect(() => sourceWindow("a\nb", start, end, context)).toThrow("SOURCE_RANGE_INVALID");
  });
});
