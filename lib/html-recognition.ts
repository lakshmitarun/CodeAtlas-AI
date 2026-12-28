import { z } from "zod";

export const htmlRecognitionSchema = z.object({
  path: z.string().min(1).max(1024).refine(path => !path.startsWith("/") && !/[\\:\x00-\x1f\x7f]/.test(path) && path.split("/").every(part => part && part !== "." && part !== "..")),
  line_start: z.number().int().positive(), line_end: z.number().int().positive(),
  kind: z.enum(["static-html", "dompurify"]),
}).refine(item => item.line_end >= item.line_start);
export type HtmlRecognition = z.infer<typeof htmlRecognitionSchema>;
