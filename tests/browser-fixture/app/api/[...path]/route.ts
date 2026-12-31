import {handle} from "../../../fixture-store";
import type {NextRequest} from "next/server";
export async function GET(request:NextRequest,{params}:{params:Promise<{path:string[]}>}){return handle(request,(await params).path);}
export async function DELETE(request:NextRequest,{params}:{params:Promise<{path:string[]}>}){return handle(request,(await params).path);}
