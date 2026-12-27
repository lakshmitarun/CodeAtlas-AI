export function localImportQuotaEnabled(request: Request, env: Record<string, string | undefined>) {
  if (env.NODE_ENV !== "development" || env.LOCAL_DISABLE_IMPORT_HOURLY_LIMIT !== "1") return false;
  const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
  try {
    return loopback.has(new URL(request.url).hostname) && loopback.has(new URL(env.APP_URL ?? "http://localhost:3000").hostname);
  } catch { return false; }
}
