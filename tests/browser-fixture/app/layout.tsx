import type {ReactNode} from "react";
import "../../../app/globals.css";
import "../../../app/workspace.css";
import "../../../app/architecture.css";
import "../../../app/brand.css";
import "../../../app/repository-overview.css";
import "../../../app/explorers.css";
import "../../../app/file-explorer.css";
import "../../../app/accessibility.css";
export default function Layout({children}:{children:ReactNode}){return <html lang="en" data-scroll-behavior="smooth"><body><div className="workspace" style={{gridTemplateColumns:"minmax(0,1fr)"}}><main className="shell"><p className="notice">LOCAL BROWSER FIXTURE · synthetic source · in-memory database · no Supabase access</p>{children}</main></div></body></html>;}
