import { z } from "zod";
import { sourceRedactionSchema } from "./source-display";
export const sourceViewSchema = z.object({ redaction:sourceRedactionSchema, path: z.string().min(1).max(1024), commitSha: z.string().regex(/^[a-f0-9]{40}$/),
  lines: z.array(z.object({ number: z.number().int().positive(), text: z.string().max(262144), highlighted: z.boolean() })).min(1).max(200),
  totalLines: z.number().int().positive(), startLine: z.number().int().positive(), endLine: z.number().int().positive(),
  focusStart: z.number().int().positive(), focusEnd: z.number().int().positive(), hasEarlier: z.boolean(), hasLater: z.boolean(), clippedFinding: z.boolean() });
export type SourceView = z.infer<typeof sourceViewSchema>;
export type SourceLine = { number: number; text: string; highlighted: boolean };
export function sourceWindow(content: string, focusStart: number, focusEnd: number, context: number) {
  const lines = content.split(/\r\n|\r|\n/);
  if (![focusStart, focusEnd, context].every(Number.isInteger) || focusStart < 1 || focusEnd < focusStart || focusEnd > lines.length || context < 1 || context > 60) throw new Error("SOURCE_RANGE_INVALID");
  const start = Math.max(1, focusStart - context);
  const end = Math.min(lines.length, focusEnd + context, start + 199);
  return { lines: lines.slice(start - 1, end).map((text, index): SourceLine => ({ number: start + index, text, highlighted: start + index >= focusStart && start + index <= focusEnd })),
    totalLines: lines.length, startLine: start, endLine: end, focusStart, focusEnd, hasEarlier: start > 1, hasLater: end < lines.length, clippedFinding: focusEnd > end };
}
export type SourceWindow = ReturnType<typeof sourceWindow>;
