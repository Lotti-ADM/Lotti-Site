import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isAbacatePayConfigured,
  getAbacatePayApiKey,
  AbacatePayError,
  createAbacatePayCheckoutSession,
  createAbacatePayTransparentPix,
  abacatePayProntoParaCobrar,
} from "../src/lib/abacatepay/server";
import { checkoutPlans } from "../src/lib/checkout/catalog";

const PEDIDO_ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const CLIENTE = { name: "Fulano de Tal", email: "fulano@example.com", taxId: "529.982.247-25", cellphone: "(11) 91234-5678" };

/** Troca o fetch global por um falso que guarda o corpo de cada chamada e responde na ordem dada. */
async function comFetchFalso(
  respostas: unknown[],
  executar: () => Promise<unknown>,
): Promise<Array<{ url: string; body: Record<string, unknown> }>> {
  const chamadas: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchOriginal = globalThis.fetch;
  const chaveOriginal = process.env.ABACATEPAY_API_KEY;
  process.env.ABACATEPAY_API_KEY = "abc_dev_teste";
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    chamadas.push({ url: String(input), body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(JSON.stringify({ data: respostas.shift(), error: null }), { status: 200 });
  }) as typeof fetch;
  try {
    await executar();
  } finally {
    globalThis.fetch = fetchOriginal;
    if (chaveOriginal === undefined) delete process.env.ABACATEPAY_API_KEY;
    else process.env.ABACATEPAY_API_KEY = chaveOriginal;
  }
  return chamadas;
}

test("checkout manda o pedido em externalId e metadata no topo, sem frequency", async () => {
  const chamadas = await comFetchFalso(
    [{ id: "cust_1", email: CLIENTE.email }, { id: "bill_1", url: "https://pay", amount: 19900, status: "PENDING" }],
    () => createAbacatePayCheckoutSession({
      orderId: PEDIDO_ID,
      amount: 199,
      plan: checkoutPlans.essencial,
      billingCycle: "monthly",
      appUrl: "https://plataformalotti.com.br",
      customer: CLIENTE,
    }),
  );
  const checkout = chamadas.find((c) => c.url.endsWith("/checkouts/create"));
  assert.ok(checkout);
  assert.equal(checkout.body.externalId, PEDIDO_ID);
  assert.deepEqual(checkout.body.metadata, { orderId: PEDIDO_ID });
  assert.equal("frequency" in checkout.body, false);
});

test("PIX transparente manda o pedido dentro de data, nunca no topo", async () => {
  const chamadas = await comFetchFalso(
    [{ id: "pix_char_1", amount: 19900, status: "PENDING", brCode: "000201", brCodeBase64: "data:image/png;base64,AAA", expiresAt: "2026-12-10" }],
    () => createAbacatePayTransparentPix({ orderId: PEDIDO_ID, amount: 199, plan: checkoutPlans.essencial, customer: CLIENTE }),
  );
  assert.equal(chamadas.length, 1);
  const { body } = chamadas[0];
  assert.deepEqual(Object.keys(body).sort(), ["data", "method"]);
  const data = body.data as Record<string, unknown>;
  assert.equal(data.externalId, PEDIDO_ID);
  assert.deepEqual(data.metadata, { orderId: PEDIDO_ID });
  assert.equal(data.amount, 19900);
});

test("identifica configuração da AbacatePay pela chave de API", () => {
  const original = process.env.ABACATEPAY_API_KEY;
  try {
    process.env.ABACATEPAY_API_KEY = "abc_prod_teste";
    assert.equal(isAbacatePayConfigured(), true);
    assert.equal(getAbacatePayApiKey(), "abc_prod_teste");

    delete process.env.ABACATEPAY_API_KEY;
    assert.equal(isAbacatePayConfigured(), false);
    assert.equal(getAbacatePayApiKey(), "");
  } finally {
    if (original !== undefined) {
      process.env.ABACATEPAY_API_KEY = original;
    } else {
      delete process.env.ABACATEPAY_API_KEY;
    }
  }
});

test("AbacatePayError preserva mensagem, código de status e dados de resposta", () => {
  const err = new AbacatePayError("Invalid taxId", 400, { success: false, error: "Invalid taxId" });
  assert.equal(err.message, "Invalid taxId");
  assert.equal(err.statusCode, 400);
  assert.deepEqual(err.data, { success: false, error: "Invalid taxId" });
  assert.equal(err.name, "AbacatePayError");
});

test("garante que os planos compráveis possuem códigos válidos no catálogo", () => {
  assert.ok(checkoutPlans.essencial);
  assert.ok(checkoutPlans.profissional);
  assert.equal(checkoutPlans.essencial.code, "essencial");
  assert.equal(checkoutPlans.profissional.code, "profissional");
});

test("só cobra pela AbacatePay com a API da Lotti e o secret do webhook configurados", () => {
  const pronto = {
    ABACATEPAY_API_KEY: "abc_prod_teste",
    ABACATEPAY_WEBHOOK_SECRET: "f".repeat(64),
    LOTTI_API_URL: "https://api.plataformalotti.com.br",
    CHECKOUT_API_TOKEN: "t".repeat(40),
  };
  assert.equal(abacatePayProntoParaCobrar(pronto), true);
  // Sem a API da Lotti o pedido ficaria só na memória e a conta nunca seria criada.
  assert.equal(abacatePayProntoParaCobrar({ ...pronto, LOTTI_API_URL: undefined }), false);
  assert.equal(abacatePayProntoParaCobrar({ ...pronto, CHECKOUT_API_TOKEN: "" }), false);
  // Sem secret válido todo webhook responderia 503 e o cliente pagaria sem conta.
  assert.equal(abacatePayProntoParaCobrar({ ...pronto, ABACATEPAY_WEBHOOK_SECRET: undefined }), false);
  assert.equal(abacatePayProntoParaCobrar({ ...pronto, ABACATEPAY_WEBHOOK_SECRET: "a".repeat(31) }), false);
  assert.equal(abacatePayProntoParaCobrar({ ...pronto, ABACATEPAY_API_KEY: " " }), false);
});
