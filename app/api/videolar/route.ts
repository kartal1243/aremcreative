import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import { addVideo, getVideos, removeVideo } from "@/lib/videos";
import {
  isRequestBodyTooLarge,
  resolveMaxVideoBytes,
  saveVideoStream,
  VideoTooLargeError,
} from "@/lib/video-io";

function ok(p: string | null) {
  return p && process.env.ADMIN_PASSWORD && p === process.env.ADMIN_PASSWORD;
}

export async function GET() {
  return NextResponse.json({ videos: getVideos() });
}

export async function POST(req: Request) {
  const maxBytes = resolveMaxVideoBytes(process.env);
  const maxMb = Math.round(maxBytes / (1024 * 1024));
  if (isRequestBodyTooLarge(req.headers.get("content-length"), maxBytes)) {
    return NextResponse.json(
      { ok: false, error: `Video çok büyük (maksimum ${maxMb} MB).` },
      { status: 413 }
    );
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Geçersiz veya kesilmiş yükleme isteği." },
      { status: 400 }
    );
  }

  const password = String(form.get("password") ?? "");
  const title = String(form.get("title") ?? "").slice(0, 100).trim();
  const description = String(form.get("description") ?? "").slice(0, 500).trim();
  const file = form.get("file");

  if (!ok(password)) return NextResponse.json({ ok: false, error: "Şifre hatalı." }, { status: 401 });
  if (!title) return NextResponse.json({ ok: false, error: "Başlık gerekli." }, { status: 400 });
  if (!(file instanceof File) || file.size === 0)
    return NextResponse.json({ ok: false, error: "Video dosyası gerekli." }, { status: 400 });
  if (!file.type.startsWith("video/"))
    return NextResponse.json({ ok: false, error: "Sadece video dosyası yüklenebilir." }, { status: 400 });

  if (file.size > maxBytes) {
    return NextResponse.json(
      { ok: false, error: `Video çok büyük (maksimum ${maxMb} MB).` },
      { status: 413 }
    );
  }

  const ext = (file.name.split(".").pop() || "mp4").toLowerCase().replace(/[^a-z0-9]/g, "") || "mp4";
  const name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const dir = path.join(process.cwd(), "public", "uploads", "videos");
  fs.mkdirSync(dir, { recursive: true });
  const destPath = path.join(dir, name);

  try {
    await saveVideoStream(file.stream() as ReadableStream<Uint8Array>, destPath, maxBytes);
  } catch (err) {
    if (err instanceof VideoTooLargeError) {
      return NextResponse.json(
        { ok: false, error: `Video çok büyük (maksimum ${maxMb} MB).` },
        { status: 413 }
      );
    }
    console.error("videolar: stream write error:", err);
    return NextResponse.json({ ok: false, error: "Video kaydedilemedi." }, { status: 500 });
  }

  const src = `/uploads/videos/${name}`;
  try {
    addVideo({ title, src, description: description || undefined, date: new Date().toISOString() });
  } catch (err) {
    try {
      fs.unlinkSync(destPath);
    } catch {}
    console.error("videolar: metadata write error:", err);
    return NextResponse.json({ ok: false, error: "Video kaydedilemedi." }, { status: 500 });
  }

  return NextResponse.json({ ok: true, src });
}

export async function DELETE(req: Request) {
  const body = await req.json().catch(() => ({}));
  if (!ok(String(body.password ?? "")))
    return NextResponse.json({ ok: false, error: "Şifre hatalı." }, { status: 401 });
  const src = String(body.src ?? "");
  if (!src.startsWith("/uploads/videos/")) return NextResponse.json({ ok: false, error: "Geçersiz." }, { status: 400 });
  removeVideo(src);
  return NextResponse.json({ ok: true });
}
