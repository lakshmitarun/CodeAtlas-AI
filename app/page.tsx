import Link from "next/link";
import { Brand } from "./components/brand";

export default function Home() {
  return <main className="shell stack">
    <nav className="row"><Link href="/" className="brand" aria-label="CodeAtlas AI home"><Brand /></Link><Link href="/login">Sign in</Link></nav>
    <section className="hero stack"><p className="eyebrow">UNDERSTAND. DEBUG. IMPROVE.</p>
      <h1>One repository.<br />One engineering workspace.</h1>
      <p className="intro">Explore how your code connects, trace potential issues to their source, and review improvements with evidence.</p>
      <div><Link className="button" href="/dashboard">Open workspace</Link></div>
    </section>
    <section className="grid" aria-label="Planned capabilities">
      <article className="panel"><h2>CodeAtlas</h2><p>Architecture maps, dependencies and API flows for public JavaScript and TypeScript repositories.</p></article>
      <article className="panel"><h2>AutoCodeSensei</h2><p>Static diagnostics with file and line evidence. Optional AI explanations and reviewable suggestions.</p></article>
    </section>
    <p className="notice">Import public repositories in your workspace. The separate analysis worker builds a file inventory, maps local imports and reports static findings.</p>
    <footer className="muted">Read-only analysis by design. Imported repository code will never be executed. Core analysis will work without AI.</footer>
  </main>;
}
