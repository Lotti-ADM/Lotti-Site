import { NextResponse, type NextRequest } from "next/server";
import {
  LIMITE_CORPO_BYTES,
  diaEmSaoPaulo,
  lerCorpoComLimite,
  processarWebhook,
  type DependenciasWebhook,
  type RegistroLog,
} from "@/lib/abacatepay/webhook";
import {
  claimWebhookEvent,
  finishWebhookEvent,
  getCheckoutOrder,
  type CheckoutOrder,
} from "@/lib/checkout/repository";
import { provisionPaidOrder } from "@/lib/checkout/provisioning";

export const runtime = "nodejs";

// Webhook v2 da AbacatePay: checkout.completed (cartão/PIX no checkout) e transparent.completed (PIX do
// plano anual). Toda a regra está em src/lib/abacatepay/webhook.ts; aqui só se lê o corpo em bytes
// (a assinatura é sobre o corpo cru) e se ligam as funções do checkout.

function registrar(registro: RegistroLog): void {
  const linha = JSON.stringify({ origem: "webhook_abacatepay", ...registro });
  if (registro.nivel === "error") console.error(linha);
  else if (registro.nivel === "warn") console.warn(linha);
  else console.info(linha);
}

function dependencias(): DependenciasWebhook<CheckoutOrder> {
  return {
    secret: process.env.ABACATEPAY_WEBHOOK_SECRET,
    buscarPedido: getCheckoutOrder,
    reservarEvento: claimWebhookEvent,
    concluirEvento: finishWebhookEvent,
    provisionar: provisionPaidOrder,
    log: registrar,
    hoje: () => diaEmSaoPaulo(),
  };
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const declarado = Number(request.headers.get("content-length") ?? "0");
  if (declarado > LIMITE_CORPO_BYTES) {
    return NextResponse.json({ received: false }, { status: 413 });
  }

  const corpo = await lerCorpoComLimite(request.body);
  if (!corpo) {
    return NextResponse.json({ received: false }, { status: 413 });
  }
  const { status } = await processarWebhook({ corpo, headers: request.headers, url: request.url }, dependencias());
  return NextResponse.json({ received: status === 200 }, { status });
}
