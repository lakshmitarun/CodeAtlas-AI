import "server-only";
import { redactSource } from "../source-redaction";
import { createHash } from "node:crypto";
import { z } from "zod";
import { ownerSchema, repoSchema, repositoryMetadataSchema } from "./repository";
import { getGitHubJson, GitHubError } from "./client";

const sourceInput = z.object({ owner: ownerSchema, repo: repoSchema, githubRepoId: z.coerce.number().int().positive().safe(),
  commitSha: z.string().regex(/^[a-f0-9]{40}$/), path: z.string().min(1).max(1024).refine((path) =>
    !/[\\:\x00-\x1f\x7f]/.test(path) && !path.startsWith("/") && path.split("/").every((part,index,parts) => part.length > 0 && part !== "." && part !== ".." && (!part.startsWith(".")||part===".config"&&index===parts.length-2&&/^prisma\.[cm]?[jt]s$/.test(parts[index+1])))),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/), sizeBytes: z.number().int().min(0).max(262144), lineCount: z.number().int().nonnegative() });
type SourceInput = z.input<typeof sourceInput>;
export class SourceError extends Error { constructor(public code: string, public status = 502) { super(code); } }

export async function loadPinnedSource(input: SourceInput, fetcher: typeof fetch = fetch) {
  const parsed = sourceInput.safeParse(input);
  if (!parsed.success) throw new SourceError("SOURCE_UNAVAILABLE", 404);
  const file = parsed.data;
  // Only inventory-supported text files can be viewed; never environment/hidden files.
  if (!/\.(?:[cm]?[jt]s|[jt]sx|json|prisma)$/.test(file.path)) throw new SourceError("SOURCE_UNAVAILABLE", 404);
  const signal = AbortSignal.timeout(10000);
  try {
    const root = `/repos/${encodeURIComponent(file.owner)}/${encodeURIComponent(file.repo)}`;
    const metadata = repositoryMetadataSchema.safeParse(await getGitHubJson(root, signal, fetcher));
    if (!metadata.success) throw new SourceError("SOURCE_UNAVAILABLE");
    const repo = metadata.data;
    // Recheck current public access even if a configured token could read private repos.
    if (repo.private || repo.visibility !== "public" || repo.disabled || repo.id !== file.githubRepoId || repo.owner.login.toLowerCase() !== file.owner.toLowerCase() || repo.name.toLowerCase() !== file.repo.toLowerCase()) throw new SourceError("SOURCE_UNAVAILABLE", 404);
    const path = file.path.split("/").map(encodeURIComponent).join("/");
    // Anonymous contents access cannot use a token's private-repository rights
    // if visibility changes between the metadata and file requests.
    const value = await getGitHubJson(`${root}/contents/${path}?ref=${file.commitSha}`, signal, fetcher, 524288, false);
    const payload = z.object({ type: z.literal("file"), path: z.literal(file.path), encoding: z.literal("base64"), size: z.number().int().min(0).max(262144), content: z.string().max(400000) }).safeParse(value);
    if (!payload.success) throw new SourceError("SOURCE_MISMATCH", 409);
    const encoded = payload.data.content.replace(/[\r\n]/g, "");
    if (encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) throw new SourceError("SOURCE_UNAVAILABLE");
    const buffer = Buffer.from(encoded, "base64");
    if (buffer.toString("base64") !== encoded) throw new SourceError("SOURCE_UNAVAILABLE");
    if (buffer.length !== payload.data.size) throw new SourceError("SOURCE_MISMATCH", 409);
    if (buffer.includes(0)) throw new SourceError("SOURCE_UNAVAILABLE");
    let content: string;
    try { content = new TextDecoder("utf-8", { fatal: true }).decode(buffer); } catch { throw new SourceError("SOURCE_UNAVAILABLE"); }
    // Match the worker's UTF-8 decoding, including removal of a UTF-8 BOM.
    if (Buffer.byteLength(content) !== file.sizeBytes || createHash("sha256").update(content).digest("hex") !== file.contentHash || content.split(/\r\n|\r|\n/).length !== file.lineCount) throw new SourceError("SOURCE_MISMATCH", 409);
    return { ...redactSource(content, file.path), commitSha: file.commitSha, path: file.path };
  } catch (error) {
    if (error instanceof SourceError) throw error;
    if (error instanceof GitHubError) {
      if (error.code === "GITHUB_RATE_LIMIT") throw error;
      throw new SourceError("SOURCE_UNAVAILABLE", error.status === 404 ? 404 : 503);
    }
    throw new SourceError(signal.aborted ? "SOURCE_TIMEOUT" : "SOURCE_UNAVAILABLE", 503);
  }
}
