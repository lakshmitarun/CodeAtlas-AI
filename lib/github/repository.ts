import { z } from "zod";

export const ownerSchema = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/);
export const repoSchema = z.string().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/).refine((value) => value !== "." && value !== "..");

export function parseRepository(input: string) {
  const raw = input.trim();
  if (raw.length > 250) throw new Error("INVALID_REPOSITORY");
  // Match the original text: URL normalization must not hide traversal or ports.
  const path = raw.startsWith("https://github.com/") ? raw.slice(19) : raw;
  const match = /^([^/]+)\/([^/]+)\/?$/.exec(path);
  if (!match) throw new Error("INVALID_REPOSITORY");
  const owner = match[1];
  const repo = match[2].replace(/\.git$/, "");
  if (!ownerSchema.safeParse(owner).success || !repoSchema.safeParse(repo).success) throw new Error("INVALID_REPOSITORY");
  return { owner, repo };
}

export const repositoryMetadataSchema = z.object({
  id: z.number().int().positive().safe(),
  name: repoSchema,
  owner: z.object({ login: ownerSchema }),
  private: z.boolean(),
  visibility: z.string(),
  disabled: z.boolean(),
  default_branch: z.string().min(1).max(255).refine((value) => !/[\x00-\x1f\x7f]/.test(value)),
});

export const refSchema = z.object({
  ref: z.string(),
  object: z.object({ type: z.literal("commit"), sha: z.string().regex(/^[a-f0-9]{40}$/) }),
});
