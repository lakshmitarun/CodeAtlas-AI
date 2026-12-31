import { z } from "zod";
import { databaseGapSchema } from "./analysis-coverage";

const path = z.string().min(1).max(1024).refine((value) => !/[\\:\x00-\x1f\x7f]/.test(value) && !value.startsWith("/") && value.split("/").every((part) => part && part !== "." && part !== ".."));
const evidence = z.object({ path, line: z.number().int().positive(), end_line: z.number().int().positive().optional() });
const handler = evidence.extend({ name: z.string().min(1).max(200) });
export const prismaDatabaseSchema=z.object({engine:z.enum(["postgresql","mysql","sqlite","sqlserver","mongodb","cockroachdb"]),basis:z.enum(["prisma-schema","prisma-config"]),evidence:z.array(evidence).min(1).max(4)});
export type PrismaDatabase=z.infer<typeof prismaDatabaseSchema>;
export const flowAnalysisSchema = z.object({
  version: z.literal(1),
  routes: z.array(evidence.extend({ id: z.string().max(100), framework: z.enum(["express", "next-app"]), method: z.string().max(12),
    route: z.string().max(500), mounted: z.boolean(), mount_evidence: z.array(evidence).max(8), handler_paths: z.array(path).max(30), handlers: z.array(handler).max(30).optional(), confidence: z.enum(["high", "medium"]) })).max(2000),
  operations: z.array(evidence.extend({ id: z.string().max(100), provider: z.enum(["prisma", "mongoose", "mongodb", "supabase"]),
    operation: z.string().max(50), target: z.string().max(200), returns_rows: z.boolean().optional(), database:prismaDatabaseSchema.optional(), confidence: z.enum(["high", "medium"]) })).max(4000),
  links: z.array(z.object({ route_id: z.string().max(100), operation_id: z.string().max(100),
    basis: z.enum(["handler-body", "handler-call", "import-reachability"]), confidence: z.enum(["high", "low"]), evidence: z.array(evidence).min(1).max(17),
    trace: z.array(handler.extend({kind: z.enum(["handler", "call", "function", "database"])})).min(2).max(14).optional() })).max(8000),
  unresolved_routes: z.number().int().nonnegative(),
  unresolved_database_calls: z.number().int().nonnegative(),
  unresolved_database_details: z.array(databaseGapSchema).max(500).optional(),
});
export type FlowAnalysis = z.infer<typeof flowAnalysisSchema>;
