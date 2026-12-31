import type { Metadata } from "next";
import "./globals.css";
import "./workspace.css";
import "./architecture.css";
import "./explorers.css";
import "./file-explorer.css";
import "./brand.css";
import "./repository-overview.css";
import "./accessibility.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL ?? "http://localhost:3000"),
  title: "CodeAtlas AI",
  description: "Understand, debug and improve repositories with evidence-linked architecture and static analysis.",
  applicationName: "CodeAtlas AI",
  openGraph: {
    title: "CodeAtlas AI",
    description: "Understand your code. Follow every connection.",
    siteName: "CodeAtlas AI",
    type: "website",
  },
  twitter: { card: "summary_large_image", title: "CodeAtlas AI", description: "Understand your code. Follow every connection." },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      className="h-full antialiased"
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
