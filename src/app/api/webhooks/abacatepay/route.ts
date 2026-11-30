import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import {
  claimWebhookEvent,
  findCheckoutOrderForPayment,
  finishWebhookEvent,
  updateCheckoutOrder,
} from '@/lib/checkout/repository';
import { provisionPaidOrder, applyPayment } from '@/lib/checkout/provisioning';
import type { AsaasPayment } from '@/lib/asaas/server';

export const runtime = 'nodejs';

// AbacatePay Webhook v2 — evento: "Checkout concluído"
// A AbacatePay envia o secret no header: "webhook-secret"
// Payload: { event, data: { bill: { id, status, metadata } } }

type AbacatePayBill = {
  id: string;
  status: string; // "PAID" | "PENDING" | "EXPIRED" | "CANCELLED" | ...
  amount?: number;
  metadata?: Record<string, string>;
  customer?: { email?: string; taxId?: string };
};

type AbacatePayWebhookBody = {
  event?: string;
  data?: {
    bill?: AbacatePayBill;
  };
  // Webhook v2 também pode vir em formato flat
  id?: string;
  status?: string;
  metadata?: Record<string, string>;
};

/** Valida o secret do webhook com comparação segura contra timing attacks. */
function validateSecret(request: NextRequest): boolean {
  const expected = process.env.ABACATEPAY_WEBHOOK_SECRET;
  if (!expected) return false;

  // AbacatePay v2 pode usar "webhook-secret" ou "x-webhook-secret"
  const received =
    request.headers.get('webhook-secret') ??
    request.headers.get('x-webhook-secret') ??
    '';

  const receivedBuf = Buffer.from(received);
  const expectedBuf = Buffer.from(expected);

  if (receivedBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(receivedBuf, expectedBuf);
}

/** Extrai o bill do payload (compatível com v2 e payloads flat de teste). */
function extractBill(body: AbacatePayWebhookBody): AbacatePayBill | null {
  if (body.data?.bill) return body.data.bill;
  // Payload flat (testes do dashboard)
  if (body.id && body.status) {
    return { id: body.id, status: body.status, metadata: body.metadata };
  }
  return null;
}

/** Mapeia um bill da AbacatePay para uma estrutura compatível com provisionamento. */
function billToPayment(bill: AbacatePayBill): AsaasPayment {
  return {
    id: bill.id,
    status: bill.status === 'PAID' ? 'RECEIVED' : bill.status,
    value: bill.amount ? bill.amount / 100 : 0,
    netValue: bill.amount ? bill.amount / 100 : 0,
    billingType: 'PIX',
    paymentDate: new Date().toISOString().split('T')[0],
    externalReference: bill.metadata?.orderId ?? '',
    subscription: null,
    customer: '',
    deleted: false,
    // Campos obrigatórios do tipo AsaasPayment com valores neutros
    dueDate: new Date().toISOString().split('T')[0],
    description: 'Pagamento AbacatePay',
    invoiceUrl: null,
    bankSlipUrl: null,
    pixTransaction: null,
    pixQrCodeId: null,
    anticipation: false,
    creditDate: null,
    estimatedCreditDate: null,
    originalDueDate: null,
    originalValue: null,
    interestValue: null,
    nossoNumero: null,
    invoiceNumber: null,
    transactionReceiptUrl: null,
    postalService: false,
    split: [],
    chargeback: null,
    refunds: null,
  } as unknown as AsaasPayment;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!validateSecret(request)) {
    return NextResponse.json({ received: false }, { status: 401 });
  }

  const body = await request.json().catch(() => null) as AbacatePayWebhookBody | null;
  if (!body) return NextResponse.json({ received: false }, { status: 400 });

  const bill = extractBill(body);
  if (!bill?.id) return NextResponse.json({ received: false }, { status: 400 });

  // Apenas processa pagamentos confirmados
  const isPaid = bill.status === 'PAID' || bill.status === 'COMPLETED';
  if (!isPaid) return NextResponse.json({ received: true });

  const orderId = bill.metadata?.orderId;
  if (!orderId) {
    // Sem orderId no metadata não conseguimos vincular ao pedido
    return NextResponse.json({ received: true });
  }

  let claimed = false;
  const eventId = `abacatepay_${bill.id}`;

  try {
    // Busca o pedido pelo orderId no metadata (externalReference guardado no momento do checkout)
    const order = await findCheckoutOrderForPayment({ externalReference: orderId, subscriptionId: null });

    if (!order) return NextResponse.json({ received: true });

    claimed = await claimWebhookEvent({
      id: eventId,
      eventType: body.event ?? 'checkout.completed',
      paymentId: bill.id,
    });

    if (!claimed) return NextResponse.json({ received: true });

    const payment = billToPayment(bill);

    if (!order.access_email_sent_at) {
      await provisionPaidOrder(order, payment);
    } else if (order.provisioned_user_id) {
      await applyPayment(order, payment);
    } else {
      throw new Error('PROVISIONED_USER_MISSING');
    }

    await finishWebhookEvent(eventId, 'processed');
    return NextResponse.json({ received: true });
  } catch {
    if (claimed) {
      await finishWebhookEvent(eventId, 'failed', 'PROCESSING_FAILED').catch(() => undefined);
    }
    return NextResponse.json({ received: false }, { status: 503 });
  }
}
