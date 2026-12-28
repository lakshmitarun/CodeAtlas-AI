import type {NextRequest} from "next/server";
import {manageProject} from "@/lib/project-management-api";

type Context={params:Promise<{id:string}>};
export async function GET(request:NextRequest,{params}:Context){return manageProject(request,(await params).id,"history");}
export async function DELETE(request:NextRequest,{params}:Context){return manageProject(request,(await params).id,"cleanup");}
