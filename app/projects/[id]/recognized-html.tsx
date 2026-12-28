import Link from "next/link";
import { Check, ArrowUpRight } from "lucide-react";
import type { HtmlRecognition } from "@/lib/html-recognition";

export function RecognizedHtml({ items, sourceUrl, fileUrl }: { items: HtmlRecognition[]; sourceUrl: (path: string, line?: number, end?: number) => string; fileUrl?: (path: string, line?: number, end?: number) => string | undefined }) {
  if (!items.length) return null;
  return <section className="plain-guide recognized-html"><h3><Check size={18} />HTML handling recognized</h3><p>{items.length} source location(s) match a supported HTML-handling pattern and are excluded from these HTML warnings. This is evidence about those expressions, not a whole-project safety verdict.</p><ul>
    {items.slice(0, 20).map((item, index) => {
      const internal = fileUrl?.(item.path, item.line_start, item.line_end);
      const label = `${item.path}:${item.line_start}${item.line_end > item.line_start ? `–${item.line_end}` : ""}`;
      return <li key={`${item.path}:${item.line_start}:${item.kind}:${index}`}><strong>{item.kind === "static-html" ? "Inert constant markup / cleared content" : "DOMPurify call recognized"}</strong><p>{item.kind === "static-html" ? "The recognized expression contains only fixed text and supported attribute-free tags, or clears the content." : "The source identifies an imported DOMPurify sanitizer with supported options and no detected relevant configuration changes. Runtime library/version and context still need appropriate maintenance."}</p>{internal ? <Link href={internal}>{label}</Link> : <a href={sourceUrl(item.path, item.line_start, item.line_end)} target="_blank" rel="noopener noreferrer">{label}</a>} <a href={sourceUrl(item.path, item.line_start, item.line_end)} target="_blank" rel="noopener noreferrer" aria-label={`Open ${label} on GitHub`}><ArrowUpRight size={13} /></a></li>;
    })}
  </ul>{items.length > 20 && <p>Showing the first 20 recognized locations.</p>}</section>;
}
