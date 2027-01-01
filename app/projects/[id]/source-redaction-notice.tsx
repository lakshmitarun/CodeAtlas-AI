import { sourceRedactionMessage, type SourceRedaction } from "@/lib/source-display";

export function SourceRedactionNotice({redaction}:{redaction:SourceRedaction}) {
  return <p className="source-line-explanation">{sourceRedactionMessage(redaction)} Redaction checks the whole file and covers supported patterns; computed or unfamiliar secrets may remain. GitHub links open the original, unmasked source.</p>;
}
