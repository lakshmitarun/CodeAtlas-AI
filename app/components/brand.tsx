import Image from "next/image";
import Link from "next/link";

/** Shared wordmark; the adjacent text names the decorative symbol accessibly. */
export function Brand({ compact = false, iconHref }: { compact?: boolean; iconHref?: string }) {
  const mark = <Image src="/brand/codeatlas-mark.svg" width={40} height={40} alt="" className="codeatlas-logo-mark" priority />;
  return <span className={`codeatlas-logo${compact ? " is-compact" : ""}`}>
    {iconHref ? <Link href={iconHref} aria-label="CodeAtlas AI home">{mark}</Link> : mark}
    <span className="codeatlas-wordmark">CodeAtlas<span className="codeatlas-ai-badge">AI</span></span>
  </span>;
}
