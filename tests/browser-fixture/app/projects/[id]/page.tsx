import {notFound} from "next/navigation";
import {ProjectWorkbench} from "@/app/projects/[id]/project-workbench";
import {ProjectHistory} from "@/app/projects/[id]/project-history";
import {project,latestId,commitSha,store} from "../../../fixture-store";
export default async function Page({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<Record<string,string>>}){
  const [{id},search]=await Promise.all([params,searchParams]);if(id!==project.id)notFound();
  if(search.view==="history")return <ProjectHistory project={project}/>;
  const snapshotId=search.snapshot??latestId,{db}=await store();
  if(!(await db.query("select id from snapshots where id=$1",[snapshotId])).rows.length)notFound();
  return <ProjectWorkbench project={project} snapshot={{id:snapshotId,commitSha,createdAt:"2026-01-02",analyzerVersion:"js-ts-v14",files:137,frameworks:[],unresolvedImports:0,excludedEntries:0,limitations:["Synthetic browser fixture"]}} findingCount={137} initialView={search.view??"findings"}/>;
}
