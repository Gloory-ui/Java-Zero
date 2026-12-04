import { randomInt } from "node:crypto";
import nodemailer from "nodemailer";

export type OtpPurpose = "signup" | "reset";

/** Настроен ли SMTP для отправки писем с 6-значными кодами. */
export function isSmtpEnabled(): boolean {
  return Boolean(process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim());
}

/** Сгенерировать криптостойкий 6-значный цифровой код подтверждения. */
export function generateOtpCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

function getTransport() {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  if (!host || !user || !pass) {
    throw new Error("Почтовый сервер не настроен (отсутствуют SMTP_HOST/SMTP_USER/SMTP_PASS).");
  }
  const port = Number(process.env.SMTP_PORT ?? 465);
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465;
  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
}

/** Отправить письмо с 6-значным кодом для регистрации или сброса пароля. */
export async function sendOtpEmail(params: { to: string; code: string; purpose: OtpPurpose }): Promise<void> {
  const transporter = getTransport();
  const from = process.env.SMTP_FROM?.trim() || process.env.SMTP_USER?.trim();
  const isReset = params.purpose === "reset";
  const subject = isReset ? "Java-Zero: код для сброса пароля" : "Java-Zero: код подтверждения почты";
  const lead = isReset
    ? "Код для восстановления пароля на Java-Zero:"
    : "Код для подтверждения регистрации на Java-Zero:";

  await transporter.sendMail({
    from,
    to: params.to,
    subject,
    text: `${lead} ${params.code}\n\nКод действует час. Если это был не ты, просто удали письмо.`,
    html: [
      "<h2>Java-Zero</h2>",
      `<p>${lead}</p>`,
      `<p><strong style="font-size:24px;letter-spacing:4px">${params.code}</strong></p>`,
      "<p>Код действует час. Если это был не ты, просто удали письмо.</p>",
    ].join("\n"),
  });
}
