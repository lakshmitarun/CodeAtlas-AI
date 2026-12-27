import type { Metadata } from "next";
import "./globals.css";
import "./workspace.css";
import "./architecture.css";
import "./explorers.css";

export const metadata: Metadata = {
  title: "CodeAtlas AI",
  description: "Understand, debug and improve repositories with evidence-linked architecture and static analysis.",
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
