"use server";

import { contactConsent } from "@/content/demo-quiz";
import { headers } from "next/headers";
import { demoSchema } from "@/lib/demo-validation";
import { siteConfig, isPending } from "@/config/site";
import { form as formCopy } from "@/content/landing";

type FieldName = "name" | "whatsapp" | "email" | "creci" | "portfolio" | "leadVolume" | "attendance" | "consent";

export type DemoFormState = {
  status: "idle" | "success" | "error";
  message?: string;
  fieldErrors?: Partial<Record<FieldName, string>>;
  values?: Partial<Record<FieldName, string>>;
};

/**
 * Throttle best-effort por IP, em memória do processo (uma instância no
 * Railway). Segura repetição acidental e ruído de bot — não é proteção contra
 * ataque distribuído.
 */
const attempts = new Map<string, number[]>();
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 4;

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (attempts.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  attempts.set(ip, recent);
  return recent.length > MAX_PER_WINDOW;
}

/** E-mail de destino fixo para leads do site */
const LEAD_EMAIL = "uselottiapp@gmail.com";

/**
 * Escapa o que vai para o corpo HTML do e-mail. `name` e `creci` são texto
 * livre do visitante: sem isso, um lead com `<a href="...">` chega como link
 * clicável num e-mail que parece ter saído do nosso próprio sistema.
 */
function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Só convida ao WhatsApp quando o número existe: com whatsapp em PENDING o
 * botão não é renderizado, e apontar para um canal ausente deixa quem falhou
 * no envio sem saída. Volta a mencionar o canal sozinho quando o número for
 * preenchido em site.ts.
 */
function failureMessage(): string {
  return isPending(siteConfig.whatsapp)
    ? formCopy.genericError
    : formCopy.genericErrorWithWhatsapp;
}

export async function scheduleDemo(
  _prev: DemoFormState,
  formData: FormData,
): Promise<DemoFormState> {
  // Honeypot: só um bot preenche um campo escondido. Devolve sucesso para
  // não ensinar o bot qual foi o erro.
  if ((formData.get("empresa") as string | null)?.trim()) {
    return { status: "success" };
  }

  const raw = {
    consent: String(formData.get("consent") ?? ""),
    name: String(formData.get("name") ?? ""),
    whatsapp: String(formData.get("whatsapp") ?? ""),
    email: String(formData.get("email") ?? ""),
    creci: String(formData.get("creci") ?? ""),
    leadVolume: String(formData.get("leadVolume") ?? ""),
    attendance: String(formData.get("attendance") ?? ""),
    portfolio: String(formData.get("portfolio") ?? ""),
  };

  const parsed = demoSchema.safeParse(raw);

  if (!parsed.success) {
    const fieldErrors: Partial<Record<FieldName, string>> = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as FieldName | undefined;
      if (field && !fieldErrors[field]) fieldErrors[field] = issue.message;
    }
    return {
      status: "error",
      fieldErrors,
      values: raw,
      message: "Confira os campos destacados.",
    };
  }

  const requestHeaders = await headers();
  const ip =
    requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";

  if (isRateLimited(ip)) {
    return {
      status: "error",
      values: raw,
      message: "Muitos envios seguidos. Aguarde um minuto e tente de novo.",
    };
  }

  const lead = parsed.data;
  const apiKey = process.env.RESEND_API_KEY;
  const to = LEAD_EMAIL;
  const from = process.env.RESEND_FROM ?? "Lotti <onboarding@resend.dev>";

  if (!apiKey) {
    console.error(
      "[lotti] RESEND_API_KEY ausente.",
    );
    return { status: "error", values: raw, message: failureMessage() };
  }

  try {
    const consentReceivedAt = new Date().toISOString();
    const now = new Date(consentReceivedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      // Sem limite, um Resend travado deixava o botão em "Enviando…" para sempre.
      signal: AbortSignal.timeout(10_000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [to],
        reply_to: lead.email,
        subject: `🏠 Novo Lead: ${lead.name}`,
        html: `
          <div style="font-family: 'Segoe UI', Tahoma, sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #e5e7eb;">
            <div style="background: linear-gradient(135deg, #093323, #0d4a32); padding: 32px 24px; text-align: center;">
              <h1 style="color: #ffffff; font-size: 22px; margin: 0; font-weight: 600;">Novo Lead pelo Site</h1>
              <p style="color: rgba(255,255,255,0.7); font-size: 13px; margin-top: 6px;">Recebido em ${now}</p>
            </div>

            <div style="padding: 28px 24px;">
              <table style="width: 100%; border-collapse: collapse;">
                <tr>
                  <td style="padding: 12px 0; border-bottom: 1px solid #f3f4f6; color: #6b7280; font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; width: 140px;">Nome</td>
                  <td style="padding: 12px 0; border-bottom: 1px solid #f3f4f6; color: #111827; font-size: 15px;">${esc(lead.name)}</td>
                </tr>
                <tr>
                  <td style="padding: 12px 0; border-bottom: 1px solid #f3f4f6; color: #6b7280; font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em;">WhatsApp</td>
                  <td style="padding: 12px 0; border-bottom: 1px solid #f3f4f6; color: #111827; font-size: 15px;">
                    <a href="https://wa.me/${esc(lead.whatsapp)}" style="color: #093323; text-decoration: none; font-weight: 500;">${esc(lead.whatsapp)}</a>
                  </td>
                </tr>
                <tr>
                  <td style="padding: 12px 0; border-bottom: 1px solid #f3f4f6; color: #6b7280; font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em;">E-mail</td>
                  <td style="padding: 12px 0; border-bottom: 1px solid #f3f4f6; color: #111827; font-size: 15px;">
                    <a href="mailto:${esc(lead.email)}" style="color: #093323; text-decoration: none; font-weight: 500;">${esc(lead.email)}</a>
                  </td>
                </tr>
                <tr>
                  <td style="padding: 12px 0; border-bottom: 1px solid #f3f4f6; color: #6b7280; font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em;">CRECI</td>
                  <td style="padding: 12px 0; border-bottom: 1px solid #f3f4f6; color: #111827; font-size: 15px;">${esc(lead.creci || "Não informado")}</td>
                </tr>
                <tr>
                  <td style="padding: 12px 0; color: #6b7280; font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em;">Carteira</td>
                  <td style="padding: 12px 0; color: #111827; font-size: 15px; font-weight: 500;">${esc(lead.portfolio)}</td>
                </tr>
                <tr><td style="padding:12px 0;color:#6b7280;">Leads por mês</td><td style="padding:12px 0;color:#111827;">${esc(lead.leadVolume)}</td></tr>
                <tr><td style="padding:12px 0;color:#6b7280;">Atendimento atual</td><td style="padding:12px 0;color:#111827;">${esc(lead.attendance)}</td></tr>
                <tr><td style="padding:12px 0;color:#6b7280;">Autorização de contato</td><td style="padding:12px 0;color:#111827;">Confirmada pelo formulário.<br/>${esc(contactConsent.text)}<br/>Versão: ${esc(contactConsent.version)}<br/>Recebida em (UTC): ${esc(consentReceivedAt)}</td></tr>
              </table>
            </div>

            <div style="background: #f9fafb; padding: 16px 24px; text-align: center; border-top: 1px solid #e5e7eb;">
              <p style="color: #9ca3af; font-size: 12px; margin: 0;">Enviado automaticamente pelo site ${siteConfig.url}</p>
            </div>
          </div>
        `,
        text: [
          "Novo lead pelo site Lotti",
          "",
          `Nome:      ${lead.name}`,
          `WhatsApp:  ${lead.whatsapp}`,
          `E-mail:    ${lead.email}`,
          `CRECI:     ${lead.creci || "-"}`,
          `Carteira:  ${lead.portfolio}`,
          `Leads por mês: ${lead.leadVolume}`,
          `Atendimento atual: ${lead.attendance}`,
          "",
          `Recebido em: ${now}`,
          `Origem: ${siteConfig.url}`,
          `Autorização de contato: confirmada pelo formulário`,
          `Texto aceito: ${contactConsent.text}`,
          `Versão: ${contactConsent.version}`,
          `Autorização recebida em (UTC): ${consentReceivedAt}`,
        ].join("\n"),
      }),
    });

    if (!response.ok) {
      console.error("[lotti] Resend respondeu", response.status);
      return { status: "error", values: raw, message: failureMessage() };
    }
  } catch (error) {
    console.error("[lotti] Falha ao enviar lead:", error instanceof Error ? error.name : "Erro de rede");
    return { status: "error", values: raw, message: failureMessage() };
  }

  return { status: "success" };
}
