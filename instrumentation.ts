import { hasSupabaseConfig, parseAnalysisLimits, parseWebConfig } from "./lib/config";

export function register() {
  parseAnalysisLimits(process.env);
  if (hasSupabaseConfig(process.env)) parseWebConfig(process.env);
  else if (process.env.NODE_ENV === "production") throw new Error("Supabase configuration is required in production");
}
