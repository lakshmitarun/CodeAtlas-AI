import { z } from "zod";

export const coveragePath = z.string().min(1).max(1024).refine(value => !value.startsWith("/") && !/[\\:\x00-\x1f\x7f]/.test(value) && value.split("/").every(part => part && part !== "." && part !== ".."));
const location = z.object({ path: coveragePath, line: z.number().int().positive(), end_line: z.number().int().positive() });
export const coverageDetailsSchema = z.object({
  version: z.literal(1),
  unresolved_imports: z.array(location.extend({ reason: z.enum(["dynamic-specifier", "local-target-not-found"]) })).max(500),
});
export const databaseGapSchema = location.extend({
  provider: z.enum(["prisma", "mongoose", "mongodb", "supabase"]),
  reason: z.enum(["dynamic-target", "unsupported-rpc", "unsupported-method", "raw-query"]),
});
export type CoverageDetails = z.infer<typeof coverageDetailsSchema>;
export type DatabaseGap = z.infer<typeof databaseGapSchema>;
export const coverageReasonLabel = {
  "dynamic-specifier": "The import path is computed at runtime.",
  "local-target-not-found": "The local or alias target could not be mapped to an analyzed file.",
  "dynamic-target": "The database target could not be resolved to a supported literal name.",
  "unsupported-rpc": "This Supabase RPC call is recognized, but its database function body is not traced.",
  "unsupported-method": "A call on a recognized database binding uses a method this analyzer does not trace.",
  "raw-query": "A raw database query is recognized, but its tables and operations are not parsed.",
} as const;
