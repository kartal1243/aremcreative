export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  auth: { user: string; pass: string };
  to: string;
}

/**
 * Resolves SMTP configuration from environment variables.
 * Prefers SMTP_USER / SMTP_PASS and falls back to GMAIL_USER / GMAIL_APP_PASSWORD.
 */
export function buildSmtpConfig(env: Record<string, string | undefined>): SmtpConfig | null {
  const user = env.SMTP_USER || env.GMAIL_USER;
  const pass = env.SMTP_PASS || env.GMAIL_APP_PASSWORD;

  if (!user || !pass) {
    return null;
  }

  const host = env.SMTP_HOST || "smtp.gmail.com";
  const port = Number(env.SMTP_PORT) || 465;
  const secure =
    env.SMTP_SECURE !== undefined && env.SMTP_SECURE !== ""
      ? env.SMTP_SECURE === "true"
      : port === 465;
  const to = env.LEAD_TO || "hello@aremcreative.com.tr";

  return {
    host,
    port,
    secure,
    auth: { user, pass },
    to,
  };
}
