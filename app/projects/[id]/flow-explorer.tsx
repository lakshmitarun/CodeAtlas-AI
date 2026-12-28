"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Database, GitFork, Info, Search } from "lucide-react";
import type { FlowAnalysis } from "@/lib/analysis-flow";
import { databaseAccessLabel, explainDatabaseOperation } from "@/lib/explanations";

function ConnectionJourney({ route, operation, link, source }: {
  route: FlowAnalysis["routes"][number]; operation: FlowAnalysis["operations"][number]; link: FlowAnalysis["links"][number];
  source: (path: string, line: number, end?: number) => ReactNode;
}) {
  if (!link.trace || link.basis === "import-reachability") return null;
  const functions = link.trace.filter(step => step.kind === "handler" || step.kind === "function");
  return <div className="flow-connection-journey"><h5>API → handler → database</h5><ol aria-label="API to database connection">
    <li><span>API route</span><code>{route.method} {route.route}</code>{source(route.path, route.line, route.end_line)}</li>
    {functions.map((step, index) => <li key={index}><span>{step.kind === "handler" ? "Handler / middleware" : "Helper function"}</span><strong>{step.name}</strong>{source(step.path, step.line, step.end_line)}</li>)}
    <li><span>Database operation</span><code>{operation.target}.{operation.operation}</code>{source(operation.path, operation.line, operation.end_line)}</li>
  </ol></div>;
}

export function FlowExplorer({ flows, sourceUrl, fileUrl, initialRouteId, allRoutesHref }: { flows?: FlowAnalysis; sourceUrl: (path: string, line?: number, end?: number) => string; fileUrl?: (path: string, line?: number, end?: number) => string | undefined; initialRouteId?: string; allRoutesHref?: string }) {
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("routes");
  const [candidates, setCandidates] = useState(false);
  const [page, setPage] = useState(0);
  const [focusedRoute, setFocusedRoute] = useState(initialRouteId);
  if (!flows) return <div className="empty-state"><GitFork size={30} /><h3>This snapshot predates flow detection</h3><p>Run the updated analysis to detect API routes and database operations. Existing results remain available.</p></div>;
  const query = search.toLowerCase();
  const db = new Map(flows.operations.map((operation) => [operation.id, operation]));
  const byRoute = new Map<string, FlowAnalysis["links"]>();
  for (const link of flows.links) {
    if (!byRoute.has(link.route_id)) byRoute.set(link.route_id, []);
    byRoute.get(link.route_id)!.push(link);
  }
  const routes = flows.routes.filter((route) => (!focusedRoute || route.id === focusedRoute) && `${route.route} ${route.method} ${route.path} ${route.handlers?.map(handler => `${handler.name} ${handler.path}`).join(" ") ?? ""} ${(byRoute.get(route.id) ?? []).filter(link => candidates || link.basis !== "import-reachability").map(link => { const operation = db.get(link.operation_id); return `${operation?.target} ${operation?.provider} ${operation?.operation} ${operation?.path} ${link.trace?.map(step => step.name).join(" ") ?? ""}`; }).join(" ")}`.toLowerCase().includes(query));
  const operations = flows.operations.filter((operation) => `${operation.provider} ${operation.target} ${operation.operation} ${operation.path}`.toLowerCase().includes(query));
  const items = kind === "routes" ? routes : operations;
  const databaseProviders = [...new Set(flows.operations.map((operation) => operation.provider))];
  const source = (path: string, line: number, end?: number) => {
    const internal = fileUrl?.(path, line, end);
    const label = `${path}:${line}${end && end > line ? `–${end}` : ""}`;
    return <span className="flow-source-links">{internal ? <Link href={internal}>{label}</Link> : <a href={sourceUrl(path, line, end)} target="_blank" rel="noopener noreferrer">{label}</a>}<a href={sourceUrl(path, line, end)} target="_blank" rel="noopener noreferrer" aria-label={`Open ${label} on GitHub`} title="Open pinned GitHub source"><ArrowUpRight size={12} /></a></span>;
  };
  return <section className="flow-explorer">
    <div className="flow-summary"><span><GitFork size={17} /><strong>{flows.routes.length}</strong> API routes</span><span><Database size={17} /><strong>{flows.operations.length}</strong> database operations</span></div>
    <div className="flow-databases"><strong>Database access found</strong>{databaseProviders.length ? databaseProviders.map((provider) => <span className="subtle-badge" key={provider}><Database size={14} />{databaseAccessLabel(provider)}</span>) : <span>Database type not identified by this scan.</span>}</div>
    <div className="plain-guide"><h3>Follow a request, step by step</h3><p>A route is an address your app responds to. Open one below to see which file handles the request and which database calls were found.</p><ol className="flow-journey"><li><strong>1. Request</strong><span>A browser or app calls an API address.</span></li><li><strong>2. Handler</strong><span>A function in your code handles it.</span></li><li><strong>3. Database</strong><span>The function may read or change stored data.</span></li></ol><p className="guide-caution"><Info size={15} />These connections come from reading code. They do not confirm what runs in every request or whether access is secure.</p></div>
    <div className="table-toolbar"><div className="search-field"><Search size={15} /><input aria-label="Search API and database flows" placeholder="Search routes, tables, models or files…" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} /></div><select aria-label="Flow view" value={kind} onChange={(event) => { setKind(event.target.value); setPage(0); }}><option value="routes">API routes</option><option value="operations">Database operations</option></select></div>
    {kind === "routes" && focusedRoute && <div className="repo-flow-focus"><span>Showing the route selected from the overview.</span>{allRoutesHref ? <Link className="button secondary small-button" href={allRoutesHref}>Show all routes</Link> : <button className="secondary small-button" onClick={() => {setFocusedRoute(undefined);setPage(0);setSearch("");}}>Show all routes</button>}</div>}
    {kind === "routes" && <label className="flow-candidates"><input type="checkbox" checked={candidates} onChange={(event) => { setCandidates(event.target.checked); setPage(0); }} /><span>Also show possible connections from imported files <small>These are less certain; an import does not prove the function is called.</small></span></label>}
    {!items.length && <div className="empty-state"><Database size={26} /><h3>{search ? "No matching results" : "No supported patterns detected"}</h3><p>Detection covers literal Express/Next app routes and recognized Prisma, Mongoose, native MongoDB and Supabase clients. Other patterns can remain undetected.</p></div>}
    {kind === "routes" ? routes.slice(page * 20, page * 20 + 20).map((route) => {
      const links = (byRoute.get(route.id) ?? []).filter((link) => candidates || link.basis !== "import-reachability");
      const tracedCount = links.filter(link => link.basis !== "import-reachability").length;
      return <details className="flow-card" key={route.id}><summary><span className="flow-method">{route.method}</span><code>{route.route}</code><span className="subtle-badge">{route.framework}{!route.mounted ? " · full address not confirmed" : ""}</span><span>{tracedCount ? `${tracedCount} database calls connected in source` : "Database behavior not confirmed"}{links.length > tracedCount ? ` · ${links.length - tracedCount} possible from imports` : ""}</span></summary>
        <div className="flow-detail"><h4>1. Where this request enters the app</h4><div>{source(route.path, route.line)}</div>{route.mount_evidence.map((mount, index) => <div key={index}>Router mounted at {source(mount.path, mount.line)}</div>)}{!route.mounted && <p>This router was found, but its parent address could not be confirmed. The displayed path may be only part of the full URL.</p>}<h4>2. Code that handles it</h4>{route.handlers?.length ? route.handlers.map((handler, index) => <div key={index}><strong>{handler.name}</strong> · {source(handler.path, handler.line, handler.end_line)}</div>) : route.handler_paths.length ? <p>{route.handler_paths.join(", ")}. Run updated analysis to see handler names and exact lines.</p> : <p>The handler could not be resolved by the supported patterns.</p>}<h4>3. Database work found in the code</h4>
          {!links.length && <p>No supported database call was connected to this route. It may use another service or a pattern the analyzer does not understand; this is not proof that it never accesses a database.</p>}
          {links.slice(0, 50).map((link) => {
            const operation = db.get(link.operation_id)!;
            return <div className="flow-operation" key={operation.id}>
              <strong><ArrowRight size={14} />{explainDatabaseOperation(operation.provider, operation.target, operation.operation)}</strong>
              <span>{databaseAccessLabel(operation.provider)}</span><code>{operation.target}.{operation.operation}</code>
              {operation.returns_rows && <p>This write also returns the affected rows. Its chained select is part of the same database operation.</p>}
              <span className="subtle-badge">{link.basis === "handler-body" ? "Found inside the handler" : link.basis === "handler-call" ? "Connected through a function call" : "Possible connection from imports · needs review"}</span>
              <ConnectionJourney route={route} operation={operation} link={link} source={source} />
              <span>Inspect this call: {source(operation.path, operation.line, operation.end_line)}</span>
              {link.trace && link.basis !== "import-reachability" && <details><summary>Follow the source path</summary><ol className="flow-call-path">
                {link.trace.map((step, index) => <li key={index}><span className="subtle-badge">{step.kind === "handler" ? "Handler" : step.kind === "call" ? "Calls" : step.kind === "function" ? "Function definition" : "Database operation"}</span><strong>{step.name}</strong>{source(step.path, step.line, step.end_line)}</li>)}
              </ol><p>These calls are connected in source. Branches may prevent them from running on a particular request.</p></details>}
              <details><summary>How we found this connection</summary><p>{link.basis === "import-reachability" ? "These files import each other. The analyzer has not confirmed a call path." : "The source identifies this handler or a function it calls. Conditions and runtime behavior still need review."}</p>{link.evidence.map((item, index) => <div key={index}>{source(item.path, item.line)}</div>)}</details>
            </div>;
          })}
          {links.length > 50 && <p>Showing 50 of {links.length} connections. Export the graph JSON for all records.</p>}
        </div></details>;
    }) : operations.slice(page * 20, page * 20 + 20).map((operation) => <div className="flow-card flow-detail" key={operation.id}><strong>{explainDatabaseOperation(operation.provider, operation.target, operation.operation)}</strong><span>{databaseAccessLabel(operation.provider)}</span><code>{operation.target}.{operation.operation}</code>{source(operation.path, operation.line, operation.end_line)}{operation.returns_rows && <p>Also returns the affected rows.</p>}<span className="subtle-badge">Found in source · execution not verified</span></div>)}
    <div className="table-pagination"><span>{items.length ? page * 20 + 1 : 0}–{Math.min(page * 20 + 20, items.length)} of {items.length}</span><div><button className="secondary small-button" disabled={!page} onClick={() => setPage((value) => value - 1)}>Previous</button><button className="secondary small-button" disabled={(page + 1) * 20 >= items.length} onClick={() => setPage((value) => value + 1)}>Next</button></div></div>
    <p className="coverage-inline">Unresolved route patterns: {flows.unresolved_routes} · unresolved database calls: {flows.unresolved_database_calls}. Counts include recognized dynamic patterns, not all possible unsupported code.</p>
  </section>;
}
