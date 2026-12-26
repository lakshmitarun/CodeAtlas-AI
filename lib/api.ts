import "server-only";
import { NextResponse } from "next/server";

export function apiResponse(body: unknown, status = 200) {
  const requestId = crypto.randomUUID();
  return NextResponse.json({ ...body as Record<string, unknown>, requestId }, {
    status, headers: { "Cache-Control": "private, no-store", "X-Request-ID": requestId },
  });
}
