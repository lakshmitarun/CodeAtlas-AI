import Link from "next/link";
import {project,latestId} from "../fixture-store";
export default function Page(){return <><h1>Findings and cleanup browser fixture</h1><p>137 actual parser findings across three pages; two disposable scans.</p><Link className="button" href={`/projects/${project.id}?view=findings&snapshot=${latestId}`}>Browse findings</Link><p><Link href={`/projects/${project.id}?view=history`}>Manage disposable snapshots</Link></p></>;}
