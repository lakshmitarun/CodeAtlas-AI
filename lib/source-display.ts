import {z} from 'zod';

export const sourceRedactionSchema=z.object({version:z.literal(1),maskedValues:z.number().int().min(0).max(16384)}).strict();
export type SourceRedaction=z.infer<typeof sourceRedactionSchema>;
export function sourceRedactionMessage(redaction:SourceRedaction) {
  return redaction.maskedValues
    ? `${redaction.maskedValues} potential credential ${redaction.maskedValues===1?'value is':'values are'} hidden with *. The original file hash was verified before masking; source lines and positions are unchanged.`
    : 'Original file hash verified before display. Supported credential patterns are masked without changing source lines.';
}
