import { z } from "zod";
import { sourceRedactionSchema } from "./source-display";
import type { GraphData, GraphFile } from "./graph";

export const fileSourceSchema=z.object({fileId:z.uuid(),snapshotId:z.uuid(),path:z.string().min(1).max(1024),commitSha:z.string().regex(/^[a-f0-9]{40}$/),redaction:sourceRedactionSchema,content:z.string().max(262144),totalLines:z.number().int().min(1).max(262145)});
export type FileSource=z.infer<typeof fileSourceSchema>;
export const fileFindingSchema=z.object({id:z.uuid(),ruleId:z.string().max(100),severity:z.enum(["info","low","medium","high","critical"]),confidence:z.enum(["low","medium","high"]),path:z.string().min(1).max(1024),lineStart:z.number().int().positive(),lineEnd:z.number().int().positive(),message:z.string().max(1000),remediation:z.string().max(1000)});
export const fileFindingsSchema=z.object({fileId:z.uuid(),snapshotId:z.uuid(),commitSha:z.string().regex(/^[a-f0-9]{40}$/),findings:z.array(fileFindingSchema).max(50),total:z.number().int().min(0).max(5000),offset:z.number().int().min(0).max(4950),hasMore:z.boolean()}).refine(value=>value.findings.length===Math.max(0,Math.min(50,value.total-value.offset))&&value.hasMore===(value.offset+value.findings.length<value.total),"Incomplete findings page");
export type FileFindings=z.infer<typeof fileFindingsSchema>;
export const codePageSize=200;
export function codePage(content:string,line=1,end=line){
  const lines=content.split(/\r\n|\r|\n/);
  if(!Number.isInteger(line)||!Number.isInteger(end)||line<1||end<line||end>lines.length)throw new Error("INVALID_LINE");
  const start=Math.floor((line-1)/codePageSize)*codePageSize+1;
  const last=Math.min(lines.length,start+codePageSize-1);
  return {total:lines.length,start,end:last,lines:lines.slice(start-1,last).map((text,index)=>({number:start+index,text,highlighted:start+index>=line&&start+index<=end})),clipped:end>last};
}
export function fileHref(projectId:string,snapshotId:string,fileId:string,line?:number,end?:number){
  const query=new URLSearchParams({view:"files",snapshot:snapshotId,file:fileId});
  if(line!==undefined)query.set("line",String(line));
  if(end!==undefined&&end!==line)query.set("end",String(end));
  return `/projects/${encodeURIComponent(projectId)}?${query}`;
}
export function fileConnections(graph:GraphData,file:GraphFile){
  const files=new Map(graph.files.map(item=>[item.id,item]));
  return {imports:graph.edges.filter(edge=>edge.source===file.id&&files.has(edge.target)).map(edge=>({edge,file:files.get(edge.target)!})),
    importedBy:graph.edges.filter(edge=>edge.target===file.id&&files.has(edge.source)).map(edge=>({edge,file:files.get(edge.source)!}))};
}
export function textMatches(content:string,query:string){
  if(!query)return [];
  const value=query.toLowerCase();
  return content.split(/\r\n|\r|\n/).flatMap((line,index)=>line.toLowerCase().includes(value)?[index+1]:[]);
}
