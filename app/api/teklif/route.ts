import { NextResponse } from "next/server";
import nodemailer from "nodemailer";
import { buildSmtpConfig } from "@/lib/smtp-config";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const name = String(body.name ?? "").slice(0, 100).trim();
    const contactInfo = String(body.contact ?? "").slice(0, 100).trim();
    const service = String(body.service ?? "").slice(0, 100).trim();
    const message = String(body.message ?? "").slice(0, 2000).trim();

    if (!name || !contactInfo) {
      return NextResponse.json({ ok: false, error: "Ad ve iletişim zorunlu." }, { status: 400 });
    }

    const cfg = buildSmtpConfig(process.env);

    if (!cfg) {
      console.error("teklif: SMTP_USER/SMTP_PASS veya GMAIL_USER/GMAIL_APP_PASSWORD yok");
      return NextResponse.json({ ok: false, error: "Mail servisi kurulmadı." }, { status: 500 });
    }

    const transporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
      auth: cfg.auth,
    });

    await transporter.sendMail({
      from: `"Arem Site" <${cfg.auth.user}>`,
      to: cfg.to,
      replyTo: contactInfo.includes("@") ? contactInfo : undefined,
      subject: `Yeni teklif: ${name} — ${service || "genel"}`,
      text: `Ad: ${name}\nİletişim: ${contactInfo}\nHizmet: ${service}\n\n${message}`,
    });

    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("teklif hatası:", e);
    return NextResponse.json({ ok: false, error: "Gönderilemedi." }, { status: 500 });
  }
}
