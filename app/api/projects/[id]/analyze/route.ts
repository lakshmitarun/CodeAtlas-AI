import { type NextRequest } from "next/server";
import { importRepository } from "@/lib/imports";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return importRepository(request, (await params).id);
}
