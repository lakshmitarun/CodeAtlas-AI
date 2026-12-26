import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { parseRepository } from "../lib/github/repository";
import { resolvePublicRepository } from "../lib/github/client";

afterEach(() => vi.unstubAllEnvs());
const metadata = { id: 123, name: "Hello-World", owner: { login: "octocat" }, private: false,
  visibility: "public", disabled: false, default_branch: "main" };
const ref = { ref: "refs/heads/main", object: { type: "commit", sha: "a".repeat(40) } };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });

describe("repository identifier validation", () => {
  it.each(["octocat/Hello-World", " https://github.com/octocat/Hello-World ", "https://github.com/octocat/Hello-World.git/", "octocat/Hello-World.git"])("accepts %s", (input) => {
    expect(parseRepository(input)).toEqual({ owner: "octocat", repo: "Hello-World" });
  });
  it.each(["https://github.com.evil.test/a/b", "https://github.com@evil.test/a/b", "http://github.com/a/b", "https://github.com:443/a/b",
    "https://github.com/a/b?token=secret", "https://github.com/a/b#readme", "https://github.com/a/b/tree/main", "https://github.com/a/../b",
    "a/%2e%2e", "a/..", "../repo", "a/.git", "a/b/c", "git@github.com:a/b.git", "a/b\\secret", "a/b\nsecret", "a/" + "b".repeat(101)])("rejects %s", (input) => {
    expect(() => parseRepository(input)).toThrow("INVALID_REPOSITORY");
  });
});

describe("controlled GitHub resolution", () => {
  it("resolves canonical metadata and an immutable SHA with exactly two fixed-host calls", async () => {
    vi.stubEnv("GITHUB_TOKEN", "test-server-token");
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(metadata)).mockResolvedValueOnce(json(ref));
    expect(await resolvePublicRepository({ owner: "octocat", repo: "Hello-World" }, fetcher)).toEqual({
      githubRepoId: 123, owner: "octocat", repo: "Hello-World", defaultBranch: "main", commitSha: "a".repeat(40),
    });
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(["https://api.github.com/repos/octocat/Hello-World", "https://api.github.com/repos/octocat/Hello-World/git/ref/heads/main"]);
    for (const [, options] of fetcher.mock.calls) {
      expect(options).toMatchObject({ redirect: "manual", cache: "no-store" });
      expect(options?.headers).toMatchObject({ Authorization: "Bearer test-server-token" });
      expect(options?.signal).toBeInstanceOf(AbortSignal);
    }
  });
  it("encodes slash-containing branch names and works without a token", async () => {
    vi.stubEnv("GITHUB_TOKEN", "");
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ ...metadata, default_branch: "release/v1" }))
      .mockResolvedValueOnce(json({ ...ref, ref: "refs/heads/release/v1" }));
    await resolvePublicRepository({ owner: "octocat", repo: "Hello-World" }, fetcher);
    expect(fetcher.mock.calls[1][0]).toContain("heads/release%2Fv1");
    expect(fetcher.mock.calls[0][1]?.headers).not.toHaveProperty("Authorization");
  });
  it.each([
    [{ ...metadata, private: true }, "PUBLIC_REPOSITORIES_ONLY"],
    [{ ...metadata, visibility: "internal" }, "PUBLIC_REPOSITORIES_ONLY"],
    [{ ...metadata, disabled: true }, "REPOSITORY_DISABLED"],
    [{ ...metadata, id: "wrong" }, "GITHUB_INVALID_RESPONSE"],
    [{ ...metadata, name: "replacement" }, "REPOSITORY_MOVED"],
  ])("rejects unsupported repository metadata", async (body, code) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json(body));
    await expect(resolvePublicRepository({ owner: "octocat", repo: "Hello-World" }, fetcher)).rejects.toMatchObject({ code });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([[301, "REPOSITORY_MOVED"], [404, "REPOSITORY_NOT_FOUND"], [409, "EMPTY_REPOSITORY"], [500, "GITHUB_UNAVAILABLE"]])("handles GitHub %i without following redirects", async (status, code) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({}, status, { location: "http://127.0.0.1/internal" }));
    await expect(resolvePublicRepository({ owner: "octocat", repo: "Hello-World" }, fetcher)).rejects.toMatchObject({ code });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("surfaces rate-limit waits without returning provider messages", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({ message: "private diagnostic" }, 403, { "x-ratelimit-remaining": "0", "retry-after": "120" }));
    await expect(resolvePublicRepository({ owner: "octocat", repo: "Hello-World" }, fetcher)).rejects.toMatchObject({ code: "GITHUB_RATE_LIMIT", status: 429, retryAfter: 120 });
  });
  it("rejects oversized bodies with or without content-length", async () => {
    for (const headers of [new Headers({ "content-length": "70000" }), new Headers()]) {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("x".repeat(70000), { headers }));
      await expect(resolvePublicRepository({ owner: "octocat", repo: "Hello-World" }, fetcher)).rejects.toMatchObject({ code: "GITHUB_RESPONSE_TOO_LARGE" });
    }
  });
  it("rejects malformed JSON, unexpected refs and noncommit objects", async () => {
    const brokenJson = vi.fn<typeof fetch>().mockResolvedValue(new Response("{broken"));
    await expect(resolvePublicRepository({ owner: "octocat", repo: "Hello-World" }, brokenJson)).rejects.toMatchObject({ code: "GITHUB_INVALID_RESPONSE" });
    for (const body of [{ ...ref, ref: "refs/heads/other" }, { ...ref, object: { type: "tag", sha: "a".repeat(40) } }]) {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(metadata)).mockResolvedValueOnce(json(body));
      await expect(resolvePublicRepository({ owner: "octocat", repo: "Hello-World" }, fetcher)).rejects.toMatchObject({ code: "GITHUB_INVALID_RESPONSE" });
    }
  });
  it("fails safely on network errors", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("private token diagnostic"));
    await expect(resolvePublicRepository({ owner: "octocat", repo: "Hello-World" }, fetcher)).rejects.toMatchObject({ code: "GITHUB_UNAVAILABLE" });
  });
});
