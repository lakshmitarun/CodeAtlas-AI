import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { resolvePublicRepository } from "../lib/github/client";

// Explicit opt-in: two real public GitHub API reads; no source download or writes.
it.skipIf(process.env.GITHUB_LIVE_TEST !== "1")("resolves GitHub's public sample repository", async () => {
  const result = await resolvePublicRepository({ owner: "octocat", repo: "Hello-World" });
  expect(result).toMatchObject({ owner: "octocat", repo: "Hello-World" });
  expect(result.githubRepoId).toBeGreaterThan(0);
  expect(result.commitSha).toMatch(/^[a-f0-9]{40}$/);
});
