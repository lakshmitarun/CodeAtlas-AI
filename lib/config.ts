import { z } from "zod";

const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const safeUrl = z.url().refine((value) => {
  const url = new URL(value);
  return !url.username && !url.password && !url.search && !url.hash &&
    (url.protocol === "https:" || (url.protocol === "http:" && localHosts.has(url.hostname)));
}, "Use HTTPS, or HTTP on localhost, without credentials or query parameters.");
const webSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: safeUrl,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().startsWith("sb_publishable_").min(25),
  APP_URL: safeUrl.refine((value) => new URL(value).pathname === "/", "Use an origin without a path.")
    .default("http://localhost:3000"),
});

export function parseWebConfig(env: Record<string, string | undefined>) {
  const result = webSchema.safeParse(env);
  if (!result.success) {
    // Report names only: validation errors may contain credentials.
    throw new Error(`Invalid configuration: ${[...new Set(result.error.issues.map((issue) => issue.path[0]))].join(", ")}`);
  }
  if (env.NODE_ENV === "production" && !env.APP_URL) throw new Error("Invalid configuration: APP_URL is required in production");
  if (env.NODE_ENV === "production" && new URL(result.data.APP_URL).protocol !== "https:") {
    throw new Error("Invalid configuration: APP_URL must use HTTPS in production");
  }
  return result.data;
}

export function hasSupabaseConfig(env: Record<string, string | undefined>) {
  return Boolean(env.NEXT_PUBLIC_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
}

const boundedInt = (fallback: number, max: number) => z.coerce.number().int().positive().max(max).default(fallback);
const limitsSchema = z.object({
  ANALYSIS_MAX_FILES: boundedInt(1000, 1000),
  ANALYSIS_MAX_BYTES: boundedInt(31457280, 31457280),
  ANALYSIS_MAX_COMPRESSED_BYTES: boundedInt(10485760, 10485760),
  ANALYSIS_MAX_FILE_BYTES: boundedInt(262144, 262144),
  ANALYSIS_TIMEOUT_MS: boundedInt(120000, 120000),
});

export function parseAnalysisLimits(env: Record<string, string | undefined>) {
  const result = limitsSchema.safeParse(env);
  if (!result.success) throw new Error("Invalid analysis limits: use positive integers within the documented caps");
  if (result.data.ANALYSIS_MAX_FILE_BYTES > result.data.ANALYSIS_MAX_BYTES) throw new Error("Invalid analysis limits: per-file limit exceeds total limit");
  return result.data;
}
