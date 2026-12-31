import Link from "next/link";
import { Boxes, ChevronRight, FileCode2, FolderGit2, GitBranch, History, House, Info, LayoutDashboard, LogOut, Network, ShieldCheck, Sparkles, TriangleAlert } from "lucide-react";
import { Brand } from "./brand";
import { signOut } from "@/app/login/actions";

export function WorkspaceShell({ children, email, project, active = "repositories", snapshotId }: {
  children: React.ReactNode; email?: string; project?: { id: string; owner: string; repo: string }; active?: string;snapshotId?:string;
}) {
  const links = project ? [
    { key: "overview", label: "Overview", icon: LayoutDashboard }, { key: "architecture", label: "Architecture map", icon: Network },
    { key: "flows", label: "API & database", icon: GitBranch },
    { key: "findings", label: "Code findings", icon: TriangleAlert }, { key: "files", label: "File explorer", icon: FileCode2 },
    { key: "coverage", label: "Analysis coverage", icon: Info },
    { key: "history", label: "Manage snapshots", icon: History },
  ] : [];
  return <div className="workspace">
    <a className="skip-link" href="#workspace-content">Skip to content</a>
    <aside className="workspace-sidebar">
      <div className="workspace-brand"><Brand compact iconHref="/" /></div>
      <div className="workspace-switch"><span className="personal-mark">P</span><div><strong>Personal workspace</strong><span>Your code, connected.</span></div></div>
      <div className="nav-caption">WORKSPACE</div>
      <nav aria-label="Workspace"><Link className="sidebar-link" href="/"><House size={18} />Home</Link><Link className={`sidebar-link ${!project ? "active" : ""}`} aria-current={!project?"page":undefined} href="/dashboard"><FolderGit2 size={18} />Repositories</Link></nav>
      {!!links.length && <><div className="nav-caption repository-nav-label" title={`${project!.owner}/${project!.repo}`}>{project!.repo}</div><nav aria-label="Repository">{links.map(({ key, label, icon: Icon }) =>
        <Link key={key} className={`sidebar-link ${active === key ? "active" : ""}`} aria-current={active===key?"page":undefined} href={`/projects/${project!.id}?view=${key}${snapshotId?`&snapshot=${snapshotId}`:""}`}><Icon size={18} />{label}</Link>)}</nav></>}
      <div className="sidebar-note"><div className="note-orbit"><Boxes size={23} /></div><strong>Understand the bigger picture.</strong><p>Every connection starts with evidence in your code.</p><span><ShieldCheck size={13} /> Read-only analysis</span></div>
      <div className="sidebar-footer"><span className="version-dot" /><span>CodeAtlas AI</span><span className="version-label">v0.1</span></div>
    </aside>
    <div className="workspace-main">
      <header className="workspace-topbar"><div className="breadcrumbs"><Link href="/dashboard"><LayoutDashboard size={15} />Workspace</Link><ChevronRight size={14} /><span>{project ? project.repo : "Repositories"}</span></div>
        <div className="topbar-account"><span className="private-pill"><ShieldCheck size={13} />Personal</span><span className="avatar" title={email ?? "Your account"}>{(email?.[0] ?? "U").toUpperCase()}</span>
          <form action={signOut}><button className="icon-button signout-button" title="Sign out" aria-label="Sign out"><LogOut size={17} /></button></form></div>
      </header>
      <main className="workspace-content" id="workspace-content" tabIndex={-1}>{children}</main>
      <footer className="workspace-footer"><span><GitBranch size={13} /> Built around your repository.</span><span><Sparkles size={13} /> Understand. Debug. Improve.</span></footer>
    </div>
  </div>;
}
