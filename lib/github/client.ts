import "server-only";
import { repositoryMetadataSchema, refSchema } from "./repository";

export class GitHubError extends Error {
  constructor(public code: string, public status: number, public retryAfter?: number) { super(code); }
}

function retryDelay(response: Response) {
  const seconds = Number(response.headers.get("retry-after"));
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(Math.ceil(seconds), 86400);
  const reset = Number(response.headers.get("x-ratelimit-reset"));
  return Number.isFinite(reset) && reset > Date.now() / 1000 ? Math.min(Math.ceil(reset - Date.now() / 1000), 86400) : 60;
}

export async function getGitHubJson(path: string, signal: AbortSignal, fetcher: typeof fetch, maxBytes = 65536, sendToken = true) {
  // Every URL is constructed here from validated identifiers. Never use URLs
  // supplied by callers or returned in GitHub JSON. No redirect is followed.
  const response = await fetcher(`https://api.github.com${path}`, {
    signal, redirect: "manual", cache: "no-store",
    headers: {
      Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2026-03-10", "User-Agent": "CodeAtlas-AI",
      ...(sendToken && process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
    },
  });
  if (response.status === 429 || response.status === 403 && (response.headers.get("x-ratelimit-remaining") === "0" || response.headers.has("retry-after"))) {
    await response.body?.cancel();
    throw new GitHubError("GITHUB_RATE_LIMIT", 429, retryDelay(response));
  }
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status >= 300 && response.status < 400) throw new GitHubError("REPOSITORY_MOVED", 422);
    if (response.status === 404) throw new GitHubError("REPOSITORY_NOT_FOUND", 404);
    if (response.status === 409) throw new GitHubError("EMPTY_REPOSITORY", 422);
    throw new GitHubError("GITHUB_UNAVAILABLE", 503);
  }
  if (Number(response.headers.get("content-length")) > maxBytes || !response.body) {
    await response.body?.cancel();
    throw new GitHubError("GITHUB_RESPONSE_TOO_LARGE", 502);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0, text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) { await reader.cancel(); throw new GitHubError("GITHUB_RESPONSE_TOO_LARGE", 502); }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally { reader.releaseLock(); }
  try { return JSON.parse(text) as unknown; }
  catch { throw new GitHubError("GITHUB_INVALID_RESPONSE", 502); }
}

export async function resolvePublicRepository(identifier: { owner: string; repo: string }, fetcher: typeof fetch = fetch) {
  const signal = AbortSignal.timeout(10000);
  try {
    const root = `/repos/${encodeURIComponent(identifier.owner)}/${encodeURIComponent(identifier.repo)}`;
    const metadata = repositoryMetadataSchema.safeParse(await getGitHubJson(root, signal, fetcher));
    if (!metadata.success) throw new GitHubError("GITHUB_INVALID_RESPONSE", 502);
    const repo = metadata.data;
    if (repo.private || repo.visibility !== "public") throw new GitHubError("PUBLIC_REPOSITORIES_ONLY", 422);
    if (repo.disabled) throw new GitHubError("REPOSITORY_DISABLED", 422);
    if (repo.owner.login.toLowerCase() !== identifier.owner.toLowerCase() || repo.name.toLowerCase() !== identifier.repo.toLowerCase()) {
      throw new GitHubError("REPOSITORY_MOVED", 422);
    }
    const ref = refSchema.safeParse(await getGitHubJson(`${root}/git/ref/heads/${encodeURIComponent(repo.default_branch)}`, signal, fetcher));
    if (!ref.success || ref.data.ref !== `refs/heads/${repo.default_branch}`) throw new GitHubError("GITHUB_INVALID_RESPONSE", 502);
    return { githubRepoId: repo.id, owner: repo.owner.login, repo: repo.name, defaultBranch: repo.default_branch, commitSha: ref.data.object.sha };
  } catch (error) {
    if (error instanceof GitHubError) throw error;
    throw new GitHubError(signal.aborted ? "GITHUB_TIMEOUT" : "GITHUB_UNAVAILABLE", 503);
  }
}
