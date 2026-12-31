"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Database, FileCode2, GitBranch, Info, LoaderCircle, Monitor, Server } from "lucide-react";
import type { GraphData } from "@/lib/graph";
import { buildRepositoryOverview, loadOverviewManifests, overviewManifests, type ManifestFacts, type OverviewEvidence } from "@/lib/repository-overview";
import { fileHref } from "@/lib/file-explorer";
import { explainDatabaseOperation } from "@/lib/explanations";

type Props = {
  graph: GraphData; projectId: string; sourceUrl: (path: string, line?: number, end?: number) => string;
  findingCount: number; unresolvedImports: number; excludedEntries: number; limitations: string[];
};
type ManifestState = { facts: ManifestFacts[]; unavailable: string[]; loading: boolean };

export function RepositoryOverview(props: Props) {
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<ManifestState & { key: string }>({ key: "", facts: [], unavailable: [], loading: true });
  const key = `${props.graph.snapshotId}:${retry}`;
  useEffect(() => {
    const controller = new AbortController();
    loadOverviewManifests(props.graph, controller.signal).then(result => {
      if (!controller.signal.aborted) setState({ ...result, key, loading: false });
    });
    return () => controller.abort();
  }, [props.graph, key]);
  const manifests = state.key === key ? state : { facts: [], unavailable: [], loading: true };
  return <RepositoryOverviewContent {...props} manifests={manifests} onRetry={() => setRetry(value => value + 1)} />;
}

export function RepositoryOverviewContent({ graph, projectId, sourceUrl, findingCount, unresolvedImports, excludedEntries, limitations, manifests, onRetry }: Props & { manifests: ManifestState; onRetry: () => void }) {
  const overview = buildRepositoryOverview(graph, manifests.facts);
  const manifestCount = overviewManifests(graph);
  const fileByPath = new Map(graph.files.map(file => [file.path, file]));
  const view = (name: string) => `/projects/${encodeURIComponent(projectId)}?view=${name}&snapshot=${graph.snapshotId}`;
  const source = (item: OverviewEvidence) => {
    const file = fileByPath.get(item.path);
    if (!file) return null;
    const label = `${item.path}${item.line ? `:${item.line}${item.end && item.end > item.line ? `–${item.end}` : ""}` : ""}`;
    return <span className="repo-evidence"><Link href={fileHref(projectId, graph.snapshotId, file.id, item.line, item.end)}><FileCode2 size={13} />{label}</Link><a href={sourceUrl(item.path, item.line, item.end)} target="_blank" rel="noopener noreferrer" aria-label={`Open ${label} on GitHub`} title="Open pinned GitHub source"><ArrowUpRight size={13} /></a></span>;
  };
  const declarations = (items: { name: string; development: boolean; path: string }[]) => !!items.length && <details className="repo-declarations"><summary>Declared libraries and tools</summary><ul>{items.map(item => <li key={`${item.path}:${item.name}`}><strong>{item.name}</strong><span>{item.development ? "Development dependency" : "Dependency"}</span>{source({ path: item.path })}</li>)}</ul><p>A package declaration does not by itself prove that the code uses that library.</p></details>;
  const front = overview.frontend, back = overview.backend, database = overview.database;

  return <div className="repository-overview">
    <section className="repo-purpose" aria-labelledby="repo-purpose-title"><span className="section-kicker">YOUR PROJECT, EXPLAINED</span><h2 id="repo-purpose-title">What is this project for?</h2>
      {manifests.loading && <p className="repo-manifest-status" role="status"><LoaderCircle className="spinning" size={16} />Reading the project’s package descriptions…</p>}
      {overview.descriptions.length ? overview.descriptions.map(manifest => <div className="repo-description" key={manifest.path}><blockquote>{manifest.description}</blockquote><p>Described by the project in <code>{manifest.path}</code>{manifest.name ? ` (${manifest.name})` : ""}.</p>{source({ path: manifest.path })}</div>) : !manifests.loading && <p className="repo-purpose-fallback">{manifests.unavailable.length ? "The package descriptions could not all be read. The source-based structure and flows are available below." : "The analyzed packages do not declare a project description. The structure and API areas below show what the supported scan can establish."}</p>}
      <p className="repo-purpose-scope">This overview describes commit <code>{graph.commitSha.slice(0, 7)}</code>. Project descriptions come from package files; structure and request paths come from the stored scan.</p>
      <div className="repo-overview-actions"><Link href={view("architecture")} className="button small-button">Explore architecture <ArrowRight size={14} /></Link><Link href={view("files")} className="button secondary small-button">Browse source files</Link></div>
    </section>

    {!!manifests.unavailable.length && <div className="notice repo-manifest-error" role="alert"><p>Could not load: {manifests.unavailable.join(", ")}. Descriptions and dependency declarations may be incomplete.</p><button className="secondary small-button" onClick={onRetry}>Retry package descriptions</button></div>}
    {manifestCount.total > manifestCount.files.length && <p className="coverage-inline">Reading {manifestCount.files.length} of {manifestCount.total} package manifests. Deeper packages may describe other parts of this repository.</p>}

    <section aria-labelledby="repo-structure-title"><div className="section-heading"><div><h2 id="repo-structure-title">How the code is organized</h2><p>Start with the interface, then follow the server code and database access.</p></div></div>
      <div className="repo-layer-grid">
        <article className="repo-layer"><div className="repo-layer-heading"><span><Monitor size={21} /></span><div><span className="section-kicker">INTERFACE</span><h3>Frontend</h3></div></div>
          <p>{front.count ? `${front.count} JSX/TSX source files suggest an interface layer. Some frameworks also render these files on the server.` : front.hinted ? "Frontend-named folders were found. Their role is a folder-based hint; this scan did not classify JSX/TSX interface files." : "A frontend could not be identified from the analyzed files. The repository may be an API, library or use an unsupported interface format."}</p>
          {front.evidence.map(item => <div key={item.path}>{source(item)}</div>)}{declarations(front.declarations)}
        </article>
        <article className="repo-layer"><div className="repo-layer-heading"><span><Server size={21} /></span><div><span className="section-kicker">REQUEST HANDLING</span><h3>Backend</h3></div></div>
          <p>{back.count ? `${back.count} API routes were detected. Their registrations, handlers and middleware show where requests enter the application.` : back.hinted ? "Server-named folders were found, but no supported API registration was confirmed. Open these files to inspect their role." : overview.hasFlowData ? "No supported API routes were detected. This does not rule out server code or another routing framework." : "This snapshot does not include route detection. Run updated analysis to identify supported API handlers."}</p>
          {back.evidence.map(item => <div key={item.path}>{source(item)}</div>)}{declarations(back.declarations)}
        </article>
        <article className="repo-layer"><div className="repo-layer-heading"><span><Database size={21} /></span><div><span className="section-kicker">STORED DATA</span><h3>Database access</h3></div></div>
          <p>{database.count ? `${database.count} database operations were recognized in the analyzed source, including any maintenance scripts.` : overview.hasFlowData ? "No supported database operations were detected. Declared libraries, if listed below, do not prove a database call." : "Database operation detection is unavailable in this older snapshot."}</p>
          <div className="repo-provider-list">{database.providers.map(provider => <div key={provider.label}><span className="subtle-badge">{provider.label}</span>{provider.evidence.map((ref,index)=><div key={index}>Configured in {source(ref)}</div>)}</div>)}</div>
          {database.targets.slice(0, 2).map(item => <div key={`${item.provider}:${item.target}`}>{source(item.evidence)}</div>)}{declarations(database.declarations)}
        </article>
      </div>
    </section>

    {!!overview.areas.length && <section className="repo-api-areas" aria-labelledby="repo-areas-title"><div className="section-heading"><div><h2 id="repo-areas-title">What the API is organized around</h2><p>These areas come from registered URL paths, rather than a guess about the project’s business purpose.</p></div></div><ul>{overview.areas.map(area => <li key={area.prefix}><strong>{area.label}</strong><span><code>{area.prefix}</code> · {area.count} registered routes</span>{source(area.evidence)}</li>)}</ul></section>}

    <section className="repo-main-flows" aria-labelledby="repo-flows-title"><div className="section-heading"><div><h2 id="repo-flows-title">Follow a request through the project</h2><p>Representative source-connected flows from different API areas. They are examples, not a ranking of real traffic.</p></div><Link href={view("flows")} className="button secondary small-button">All API & database flows <ArrowRight size={14} /></Link></div>
      {!overview.flows.length && <div className="repo-overview-empty"><GitBranch size={24} /><p>{overview.hasFlowData ? "No mounted API route has a supported handler-to-database connection in this snapshot. Explore the architecture and source files for other behavior." : "This older snapshot has no flow metadata. Run updated analysis to see supported API-to-database paths."}</p></div>}
      {overview.flows.map((item, index) => <details className="repo-sample-flow" key={item.route.id} open={index === 0}><summary><span className="flow-method">{item.route.method}</span><code>{item.route.route}</code><span>{item.operation.target}.{item.operation.operation}</span></summary><div>
        <p>{explainDatabaseOperation(item.operation.provider, item.operation.target, item.operation.operation)}</p>
        <ol className="repo-request-steps"><li><span>API request</span><strong>{item.route.method} {item.route.route}</strong>{source({ path: item.route.path, line: item.route.line, end: item.route.end_line })}</li>
          {item.link.trace ? item.link.trace.filter(step => step.kind === "handler" || step.kind === "function").map((step, stepIndex) => <li key={stepIndex}><span>{step.kind === "handler" ? "Handler / middleware" : "Helper function"}</span><strong>{step.name}</strong>{source({ path: step.path, line: step.line, end: step.end_line })}</li>) : <li><span>Handler</span><p>This older result does not record handler names and line ranges.</p></li>}
          <li><span>Database operation</span><strong>{item.operation.target}.{item.operation.operation}</strong>{source({ path: item.operation.path, line: item.operation.line, end: item.operation.end_line })}</li>
        </ol><Link href={`${view("flows")}&flow=${encodeURIComponent(item.route.id)}`}>Inspect this route and its connected calls <ArrowRight size={13} /></Link>
      </div></details>)}
    </section>

    {!!database.targets.length && <section className="repo-data-targets"><h2>Data models and collections found</h2><p>Names are taken from detected calls. Model names are not guesses at physical collection names.</p><ul>{database.targets.map(item => <li key={`${item.provider}:${item.target}`}><strong>{item.target}</strong><span>{item.count} detected operations · {item.provider}</span>{source(item.evidence)}</li>)}</ul><Link href={view("flows")}>Explore database operations and request paths <ArrowRight size={13} /></Link></section>}

    <details className="repo-overview-coverage"><summary><Info size={15} />What this overview can and cannot tell you</summary><p>Links stay on this snapshot. Folder names suggest organization; declarations show intended dependencies; detected calls provide source evidence. None of these prove what runs on every request, security, or deployment topology. Browser-to-API calls are not inferred here.</p><dl><div><dt>Analyzed files</dt><dd>{graph.files.length}</dd></div><div><dt>Potential findings</dt><dd>{findingCount}</dd></div><div><dt>Imports not mapped</dt><dd>{unresolvedImports}</dd></div><div><dt>Excluded archive entries</dt><dd>{excludedEntries}</dd></div></dl><ul>{limitations.map(item => <li key={item}>{item}</li>)}</ul></details>
  </div>;
}
