import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import { openVideoStream } from "@/lib/video-io";

const VIDEO_DIR = path.join(process.cwd(), "public", "uploads", "videos");

export async function GET(req: Request, { params }: { params: { name: string } }) {
  const name = params.name;
  if (!/^[a-zA-Z0-9._-]+$/.test(name)) return new NextResponse("Geçersiz", { status: 400 });
  const file = path.join(VIDEO_DIR, name);
  if (!file.startsWith(VIDEO_DIR + path.sep) || !fs.existsSync(file)) {
    return new NextResponse("Yok", { status: 404 });
  }
  const result = openVideoStream(file, req.headers.get("range"));
  return new NextResponse(result.stream as any, {
    status: result.status,
    headers: result.headers,
  });
}
