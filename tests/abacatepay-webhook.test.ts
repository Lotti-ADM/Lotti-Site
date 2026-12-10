import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  ABACATEPAY_PUBLIC_KEY,
  autenticarWebhook,
  lerCorpoComLimite,
  processarWebhook,
  type DependenciasWebhook,
  type PedidoWebhook,
} from "../src/lib/abacatepay/webhook";
import type { CheckoutPayment } from "../src/lib/lotti-api/checkout";

const SECRET = "f".repeat(64);
const URL_WEBHOOK = "https://plataformalotti.com.br/api/webhooks/abacatepay";

/**
 * Vetor de assinatura calculado pelo exemplo em Python da doc oficial
 * (docs.abacatepay.com/pages/notificacoes/seguranca), fora do código em Node testado aqui.
 * A doc não publica um par corpo + assinatura; uma entrega real capturada substitui este.
 */
const CORPO_VETOR = '{"id":"log_teste","event":"checkout.completed","apiVersion":2,"devMode":false,"data":{}}';
const ASSINATURA_VETOR = "JjI66hwhe2IMVAQnyo50yoMQrefStHbwc1QSwD9/eQM=";

function bytes(texto: string): Uint8Array {
  return new TextEncoder().encode(texto);
}

function headers(valores: Record<string, string>): Headers {
  return new Headers(valores);
}

test("aceita secret no cabeçalho e assinatura do corpo cru", () => {
  const resultado = autenticarWebhook({
    corpo: bytes(CORPO_VETOR),
    headers: headers({ "X-Webhook-Secret": SECRET, "X-Webhook-Signature": ASSINATURA_VETOR }),
    url: URL_WEBHOOK,
    secret: SECRET,
  });
  assert.equal(resultado, "ok");
});

test("aceita secret só na query webhookSecret", () => {
  const resultado = autenticarWebhook({
    corpo: bytes(CORPO_VETOR),
    headers: headers({ "X-Webhook-Signature": ASSINATURA_VETOR }),
    url: `${URL_WEBHOOK}?webhookSecret=${SECRET}`,
    secret: SECRET,
  });
  assert.equal(resultado, "ok");
});

test("cabeçalho vale antes da query quando os dois vêm", () => {
  const resultado = autenticarWebhook({
    corpo: bytes(CORPO_VETOR),
    headers: headers({ "X-Webhook-Secret": "e".repeat(64), "X-Webhook-Signature": ASSINATURA_VETOR }),
    url: `${URL_WEBHOOK}?webhookSecret=${SECRET}`,
    secret: SECRET,
  });
  assert.equal(resultado, "secret_invalido");
});

test("recusa secret errado, ausente ou de outro tamanho", () => {
  for (const recebido of ["e".repeat(64), "", SECRET.slice(1), `${SECRET}f`]) {
    const valores: Record<string, string> = { "X-Webhook-Signature": ASSINATURA_VETOR };
    if (recebido) valores["X-Webhook-Secret"] = recebido;
    const resultado = autenticarWebhook({ corpo: bytes(CORPO_VETOR), headers: headers(valores), url: URL_WEBHOOK, secret: SECRET });
    assert.equal(resultado, "secret_invalido", `recebido com ${recebido.length} caracteres`);
  }
});

test("recusa corpo com um byte trocado", () => {
  const alterado = CORPO_VETOR.replace('"devMode":false', '"devMode":falsf');
  const resultado = autenticarWebhook({
    corpo: bytes(alterado),
    headers: headers({ "X-Webhook-Secret": SECRET, "X-Webhook-Signature": ASSINATURA_VETOR }),
    url: URL_WEBHOOK,
    secret: SECRET,
  });
  assert.equal(resultado, "assinatura_invalida");
});

test("recusa assinatura ausente ou em hex", () => {
  const hex = Buffer.from(ASSINATURA_VETOR, "base64").toString("hex");
  for (const assinatura of [undefined, hex]) {
    const valores: Record<string, string> = { "X-Webhook-Secret": SECRET };
    if (assinatura) valores["X-Webhook-Signature"] = assinatura;
    const resultado = autenticarWebhook({ corpo: bytes(CORPO_VETOR), headers: headers(valores), url: URL_WEBHOOK, secret: SECRET });
    assert.equal(resultado, "assinatura_invalida");
  }
});

test("secret do ambiente ausente ou curto é erro de configuração, não 401", () => {
  for (const configurado of [undefined, "", "   ", "a".repeat(31)]) {
    const resultado = autenticarWebhook({
      corpo: bytes(CORPO_VETOR),
      headers: headers({ "X-Webhook-Secret": configurado ?? "", "X-Webhook-Signature": ASSINATURA_VETOR }),
      url: URL_WEBHOOK,
      secret: configurado,
    });
    assert.equal(resultado, "secret_nao_configurado");
  }
});

// ---------------------------------------------------------------------------------------------
// processarWebhook: leitura do v2, pedido, dedup e respostas (Fatia 2)
// ---------------------------------------------------------------------------------------------

const PEDIDO_ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const COBRANCA = "bill_abc123";

function assinar(corpo: string): string {
  return createHmac("sha256", ABACATEPAY_PUBLIC_KEY).update(corpo).digest("base64");
}

function requisicao(evento: unknown, extra: { secret?: string; corpoCru?: string } = {}) {
  const corpo = extra.corpoCru ?? JSON.stringify(evento);
  return {
    corpo: bytes(corpo),
    headers: headers({ "X-Webhook-Secret": extra.secret ?? SECRET, "X-Webhook-Signature": assinar(corpo) }),
    url: URL_WEBHOOK,
  };
}

/** checkout.completed no formato da doc (pages/webhooks/events/checkout). */
function checkoutPago(checkout: Record<string, unknown> = {}, envelope: Record<string, unknown> = {}) {
  return {
    id: "log_123",
    event: "checkout.completed",
    apiVersion: 2,
    devMode: false,
    data: {
      checkout: {
        id: COBRANCA,
        externalId: PEDIDO_ID,
        amount: 19900,
        paidAmount: 19900,
        customerFee: 0,
        status: "PAID",
        devMode: false,
        metadata: null,
        updatedAt: "2026-12-10T01:30:00.000Z",
        ...checkout,
      },
      customer: { id: "cust_1", name: "Fulano", email: "fulano@example.com", taxId: "123.***.***-**" },
      payerInformation: { method: "CARD" },
    },
    ...envelope,
  };
}

/** transparent.completed no formato da doc (pages/webhooks/events/transparent). */
function transparentePago(transparent: Record<string, unknown> = {}) {
  return {
    id: "log_456",
    event: "transparent.completed",
    apiVersion: 2,
    devMode: false,
    data: {
      transparent: {
        id: "pix_char_1",
        externalId: PEDIDO_ID,
        amount: 19900,
        status: "PAID",
        devMode: false,
        updatedAt: "2026-12-09T15:00:00.000Z",
        ...transparent,
      },
    },
  };
}

type Log = { nivel: string; evento: string; [campo: string]: unknown };

/** API da Lotti falsa, com estado: provisionar liga a conta ao pedido. */
function cenario(opcoes: {
  pedido?: Partial<PedidoWebhook> | null;
  reservas?: boolean[];
  falhasProvisionar?: string[];
  buscarLanca?: boolean;
  reservarLanca?: boolean;
  concluirLanca?: boolean;
  /** Imita a trava do pedido na API: provisionar em curso faz a outra chamada receber PROVISIONING_BUSY. */
  travaDoPedido?: boolean;
  erroBusca?: string;
  secret?: string;
} = {}) {
  const pedido: PedidoWebhook | null = opcoes.pedido === null ? null : {
    id: PEDIDO_ID,
    amount: 199,
    asaas_payment_id: COBRANCA,
    asaas_customer_id: null,
    provisioned_user_id: null,
    ...opcoes.pedido,
  };
  const reservas = [...(opcoes.reservas ?? [])];
  const falhas = [...(opcoes.falhasProvisionar ?? [])];
  const provisionados: CheckoutPayment[] = [];
  const tentativas: CheckoutPayment[] = [];
  const conclusoes: Array<{ id: string; status: string; codigo?: string }> = [];
  const reservasFeitas: Array<{ id: string; eventType: string; paymentId: string }> = [];
  const logs: Log[] = [];
  const buscas: string[] = [];
  let emCurso = false;

  const deps: DependenciasWebhook = {
    secret: opcoes.secret ?? SECRET,
    async buscarPedido(id) {
      buscas.push(id);
      if (opcoes.buscarLanca) throw new Error(opcoes.erroBusca ?? "CHECKOUT_ORDER_READ_FAILED:0");
      return pedido && pedido.id === id ? { ...pedido } : null;
    },
    async reservarEvento(input) {
      reservasFeitas.push(input);
      if (opcoes.reservarLanca) throw new Error("CHECKOUT_EVENT_CLAIM_FAILED:0");
      return reservas.length ? reservas.shift()! : true;
    },
    async concluirEvento(id, status, codigo) {
      if (opcoes.concluirLanca) throw new Error("CHECKOUT_EVENT_FINISH_FAILED:0");
      conclusoes.push({ id, status, codigo });
    },
    async provisionar(alvo, pagamento) {
      tentativas.push(pagamento);
      if (opcoes.travaDoPedido) {
        if (emCurso) throw new Error("PROVISIONING_BUSY");
        emCurso = true;
        await new Promise((resolve) => setTimeout(resolve, 20));
        emCurso = false;
      }
      const falha = falhas.shift();
      if (falha) throw new Error(falha);
      provisionados.push(pagamento);
      if (pedido) pedido.provisioned_user_id = "user_1";
      assert.equal(alvo.id, PEDIDO_ID);
    },
    log(registro) {
      logs.push(registro as Log);
    },
    hoje: () => "2026-12-09",
  };
  return { deps, provisionados, tentativas, conclusoes, reservasFeitas, logs, buscas };
}

test("checkout.completed pago provisiona o pedido do externalId com o pagamento certo", async () => {
  const c = cenario();
  const { status } = await processarWebhook(requisicao(checkoutPago()), c.deps);
  assert.equal(status, 200);
  assert.deepEqual(c.provisionados, [{
    id: COBRANCA,
    status: "RECEIVED",
    value: 199,
    dueDate: "2026-12-09",
    customer: "",
    subscription: null,
  }]);
  assert.deepEqual(c.reservasFeitas, [{ id: `abacatepay:${COBRANCA}`, eventType: "checkout.completed", paymentId: COBRANCA }]);
  assert.deepEqual(c.conclusoes, [{ id: `abacatepay:${COBRANCA}`, status: "processed", codigo: undefined }]);
});

test("manda à API o cliente já gravado no pedido", async () => {
  const c = cenario({ pedido: { asaas_customer_id: "cust_gravado" } });
  await processarWebhook(requisicao(checkoutPago()), c.deps);
  assert.equal(c.provisionados[0].customer, "cust_gravado");
});

test("transparent.completed com PAID ou APPROVED provisiona (plano anual por PIX)", async () => {
  for (const situacao of ["PAID", "APPROVED"]) {
    const c = cenario({ pedido: { asaas_payment_id: "pix_char_1" } });
    const { status } = await processarWebhook(requisicao(transparentePago({ status: situacao })), c.deps);
    assert.equal(status, 200, situacao);
    assert.equal(c.provisionados.length, 1, situacao);
    assert.equal(c.provisionados[0].id, "pix_char_1");
    assert.equal(c.provisionados[0].dueDate, "2026-12-09");
  }
});

test("evento de teste (devMode) nunca provisiona", async () => {
  for (const evento of [checkoutPago({}, { devMode: true }), checkoutPago({ devMode: true })]) {
    const c = cenario();
    const { status } = await processarWebhook(requisicao(evento), c.deps);
    assert.equal(status, 200);
    assert.equal(c.tentativas.length, 0);
    assert.equal(c.reservasFeitas.length, 0);
  }
});

test("outros eventos e status não pagos respondem 200 sem provisionar", async () => {
  const casos = [
    checkoutPago({}, { event: "checkout.refunded" }),
    checkoutPago({ status: "PENDING" }),
    checkoutPago({ status: "APPROVED" }),
    transparentePago({ status: "PENDING" }),
  ];
  for (const evento of casos) {
    const c = cenario();
    const { status } = await processarWebhook(requisicao(evento), c.deps);
    assert.equal(status, 200);
    assert.equal(c.tentativas.length, 0);
  }
});

test("upsell é ignorado com alerta", async () => {
  const c = cenario();
  const { status } = await processarWebhook(requisicao(checkoutPago({ isUpSell: true })), c.deps);
  assert.equal(status, 200);
  assert.equal(c.tentativas.length, 0);
  assert.ok(c.logs.some((l) => l.nivel === "error" && l.evento === "abacatepay_upsell_ignorado"));
});

test("sem externalId usa metadata.orderId", async () => {
  const c = cenario();
  const { status } = await processarWebhook(
    requisicao(checkoutPago({ externalId: null, metadata: { orderId: PEDIDO_ID } })),
    c.deps,
  );
  assert.equal(status, 200);
  assert.deepEqual(c.buscas, [PEDIDO_ID]);
  assert.equal(c.provisionados.length, 1);
});

test("sem pedido identificável ou não achado responde 503 com alerta", async () => {
  const casos: Array<[unknown, Partial<PedidoWebhook> | null]> = [
    [checkoutPago({ externalId: null }), {}],
    [checkoutPago({ externalId: "pedido-123" }), {}],
    [checkoutPago(), null],
  ];
  for (const [evento, pedido] of casos) {
    const c = cenario({ pedido });
    const { status } = await processarWebhook(requisicao(evento), c.deps);
    assert.equal(status, 503);
    assert.equal(c.tentativas.length, 0);
    assert.ok(c.logs.some((l) => l.nivel === "error" && l.evento === "abacatepay_sem_pedido"));
  }
});

test("evento pago incompleto ou JSON inválido responde 503, nunca 4xx", async () => {
  const casos = [
    requisicao(checkoutPago({ id: undefined })),
    requisicao(checkoutPago({ amount: "199" })),
    requisicao({ id: "log_1", event: "checkout.completed", data: {} }),
    requisicao(null, { corpoCru: "{nao é json" }),
  ];
  for (const req of casos) {
    const c = cenario();
    const { status } = await processarWebhook(req, c.deps);
    assert.equal(status, 503);
    assert.equal(c.tentativas.length, 0);
  }
});

test("pedido que já tem conta com esta cobrança responde 200 sem provisionar de novo", async () => {
  for (const gravada of [COBRANCA, null]) {
    const c = cenario({ pedido: { provisioned_user_id: "user_1", asaas_payment_id: gravada } });
    const { status } = await processarWebhook(requisicao(checkoutPago()), c.deps);
    assert.equal(status, 200);
    assert.equal(c.tentativas.length, 0);
  }
});

test("pedido com conta e outra cobrança paga: não aplica, conclui failed e alerta", async () => {
  const c = cenario({ pedido: { provisioned_user_id: "user_1", asaas_payment_id: "bill_outra" } });
  const { status } = await processarWebhook(requisicao(checkoutPago()), c.deps);
  assert.equal(status, 200);
  assert.equal(c.tentativas.length, 0);
  assert.deepEqual(c.conclusoes, [{ id: `abacatepay:${COBRANCA}`, status: "failed", codigo: "COBRANCA_DUPLICADA" }]);
  assert.ok(c.logs.some((l) => l.nivel === "error" && l.evento === "abacatepay_cobranca_duplicada"));
});

test("reserva negada com pedido ainda sem conta segue para provisionar", async () => {
  const c = cenario({ reservas: [false] });
  const { status } = await processarWebhook(requisicao(checkoutPago()), c.deps);
  assert.equal(status, 200);
  assert.equal(c.provisionados.length, 1);
  // Conclui mesmo sem ter reservado, para o evento não ficar "failed" com o pagamento processado.
  assert.deepEqual(c.conclusoes, [{ id: `abacatepay:${COBRANCA}`, status: "processed", codigo: undefined }]);
});

test("pagamento a menor não libera a conta: conclui failed e alerta com os números (decisão do Rafael, 10/12)", async () => {
  const c = cenario();
  const { status } = await processarWebhook(requisicao(checkoutPago({ amount: 9900 })), c.deps);
  assert.equal(status, 200);
  assert.equal(c.tentativas.length, 0);
  assert.deepEqual(c.conclusoes, [{ id: `abacatepay:${COBRANCA}`, status: "failed", codigo: "VALOR_MENOR" }]);
  const alerta = c.logs.find((l) => l.nivel === "error" && l.evento === "abacatepay_valor_menor");
  assert.ok(alerta);
  assert.equal(alerta.esperadoCentavos, 19900);
  assert.equal(alerta.recebidoCentavos, 9900);

  // A taxa repassada ao cliente não conta como pagamento do plano.
  const d = cenario();
  await processarWebhook(requisicao(checkoutPago({ amount: 19900, customerFee: 500 })), d.deps);
  assert.equal(d.tentativas.length, 0);
  assert.ok(d.logs.some((l) => l.evento === "abacatepay_valor_menor" && l.recebidoCentavos === 19400));

  // Com a API fora ao registrar, o alerta sai do mesmo jeito e nada é liberado.
  const e = cenario({ reservarLanca: true });
  assert.equal((await processarWebhook(requisicao(checkoutPago({ amount: 100 })), e.deps)).status, 200);
  assert.equal(e.tentativas.length, 0);
  assert.ok(e.logs.some((l) => l.nivel === "error" && l.evento === "abacatepay_valor_menor"));
});

test("pagamento igual ou a mais libera; a mais gera alerta com os números e manda o valor do pedido", async () => {
  const c = cenario();
  const { status } = await processarWebhook(requisicao(checkoutPago({ amount: 20900, customerFee: 1000 })), c.deps);
  assert.equal(status, 200);
  assert.equal(c.provisionados[0].value, 199);
  assert.equal(c.logs.filter((l) => l.evento === "abacatepay_valor_divergente").length, 0);

  const d = cenario();
  await processarWebhook(requisicao(checkoutPago({ amount: 34900 })), d.deps);
  assert.equal(d.provisionados[0].value, 199);
  const alerta = d.logs.find((l) => l.evento === "abacatepay_valor_divergente");
  assert.ok(alerta);
  assert.equal(alerta.esperadoCentavos, 19900);
  assert.equal(alerta.recebidoCentavos, 34900);
});

test("erro de negócio da API conclui failed, alerta e responde 200; erro transitório ou de configuração responde 503", async () => {
  for (const codigo of ["ACCOUNT_EMAIL_MISMATCH", "ANOTHER_SUBSCRIPTION_EXISTS", "PAYMENT_MISMATCH"]) {
    const c = cenario({ falhasProvisionar: [codigo] });
    const { status } = await processarWebhook(requisicao(checkoutPago()), c.deps);
    assert.equal(status, 200, codigo);
    assert.deepEqual(c.conclusoes, [{ id: `abacatepay:${COBRANCA}`, status: "failed", codigo }]);
    assert.ok(
      c.logs.some((l) => l.nivel === "error" && l.evento === "abacatepay_provisionamento_recusado" && l.codigo === codigo),
      codigo,
    );
  }
  // Plano ou perfil faltando é configuração nossa: dá para corrigir dentro da janela de retentativa.
  for (const codigo of ["PROVISIONING_BUSY", "PROVISIONING_FAILED", "PROFILE_NOT_FOUND", "PLAN_NOT_FOUND"]) {
    const c = cenario({ falhasProvisionar: [codigo] });
    const { status } = await processarWebhook(requisicao(checkoutPago()), c.deps);
    assert.equal(status, 503, codigo);
    assert.deepEqual(c.conclusoes, [{ id: `abacatepay:${COBRANCA}`, status: "failed", codigo }]);
  }
  const c = cenario({ buscarLanca: true });
  assert.equal((await processarWebhook(requisicao(checkoutPago()), c.deps)).status, 503);
});

test("entrega repetida e concorrente: conta criada uma vez e nenhum pagamento perdido", async () => {
  // 1ª entrega reserva e falha depois; a 2ª acha a reserva ocupada mas o pedido sem conta.
  const c = cenario({ reservas: [true, false, false], falhasProvisionar: ["PROVISIONING_FAILED"] });
  assert.equal((await processarWebhook(requisicao(checkoutPago()), c.deps)).status, 503);
  assert.equal((await processarWebhook(requisicao(checkoutPago()), c.deps)).status, 200);
  assert.equal((await processarWebhook(requisicao(checkoutPago()), c.deps)).status, 200);
  assert.equal(c.provisionados.length, 1);
  assert.equal(c.tentativas.length, 2);
});

test("data do pagamento vem do updatedAt em São Paulo; sem ele, do relógio injetado", async () => {
  const c = cenario();
  await processarWebhook(requisicao(checkoutPago({ updatedAt: "2026-12-10T03:30:00.000Z" })), c.deps);
  assert.equal(c.provisionados[0].dueDate, "2026-12-10");

  const d = cenario();
  await processarWebhook(requisicao(checkoutPago({ updatedAt: undefined })), d.deps);
  assert.equal(d.provisionados[0].dueDate, "2026-12-09");
});

test("autenticação: secret não configurado 503, secret errado 401, corpo grande 413, sem tocar na API", async () => {
  const semSecret = cenario({ secret: "" });
  assert.equal((await processarWebhook(requisicao(checkoutPago()), semSecret.deps)).status, 503);

  const errado = cenario();
  assert.equal((await processarWebhook(requisicao(checkoutPago(), { secret: "e".repeat(64) }), errado.deps)).status, 401);

  const grande = cenario();
  const req = requisicao(checkoutPago());
  assert.equal((await processarWebhook({ ...req, corpo: new Uint8Array(1_000_001) }, grande.deps)).status, 413);

  for (const c of [semSecret, errado, grande]) {
    assert.equal(c.buscas.length + c.reservasFeitas.length + c.tentativas.length, 0);
  }
});

test("logs não carregam e-mail, CPF nem secret", async () => {
  const c = cenario({ falhasProvisionar: ["ACCOUNT_EMAIL_MISMATCH"] });
  await processarWebhook(requisicao(checkoutPago({ amount: 1 })), c.deps);
  const texto = JSON.stringify(c.logs);
  assert.ok(c.logs.length > 0);
  assert.equal(texto.includes("@"), false);
  assert.equal(texto.includes("123."), false);
  assert.equal(texto.includes(SECRET), false);
});

// ---------------------------------------------------------------------------------------------
// Achados da revisão independente
// ---------------------------------------------------------------------------------------------

test("assinatura vale sobre os bytes crus, não sobre o JSON re-serializado", () => {
  const cru = '{\n  "id": "log_1",\n  "event": "checkout.completed",\n  "nome": "Jos\u00e9"\n}';
  const reserializado = JSON.stringify(JSON.parse(cru));
  const base = { headers: undefined as unknown as Headers, url: URL_WEBHOOK, secret: SECRET };
  assert.equal(autenticarWebhook({
    ...base, corpo: bytes(cru), headers: headers({ "X-Webhook-Secret": SECRET, "X-Webhook-Signature": assinar(cru) }),
  }), "ok");
  assert.equal(autenticarWebhook({
    ...base, corpo: bytes(cru), headers: headers({ "X-Webhook-Secret": SECRET, "X-Webhook-Signature": assinar(reserializado) }),
  }), "assinatura_invalida");
});

test("cabeçalho do secret vazio cai na query; secret do ambiente é aparado", () => {
  assert.equal(autenticarWebhook({
    corpo: bytes(CORPO_VETOR),
    headers: headers({ "X-Webhook-Secret": "", "X-Webhook-Signature": ASSINATURA_VETOR }),
    url: `${URL_WEBHOOK}?webhookSecret=${SECRET}`,
    secret: SECRET,
  }), "ok");
  assert.equal(autenticarWebhook({
    corpo: bytes(CORPO_VETOR),
    headers: headers({ "X-Webhook-Secret": SECRET, "X-Webhook-Signature": ASSINATURA_VETOR }),
    url: URL_WEBHOOK,
    secret: `  ${SECRET}\n`,
  }), "ok");
});

test("secret certo com assinatura errada: 503 com alerta (dá tempo de corrigir), sem tocar na API", async () => {
  const c = cenario();
  const req = requisicao(checkoutPago());
  const adulterada = { ...req, headers: headers({ "X-Webhook-Secret": SECRET, "X-Webhook-Signature": assinar("{}") }) };
  assert.equal((await processarWebhook(adulterada, c.deps)).status, 503);
  assert.ok(c.logs.some((l) => l.nivel === "error" && l.evento === "abacatepay_assinatura_invalida"));
  assert.equal(c.buscas.length + c.reservasFeitas.length + c.tentativas.length, 0);
});

test("secret errado é alerta de nível error", async () => {
  const c = cenario();
  await processarWebhook(requisicao(checkoutPago(), { secret: "e".repeat(64) }), c.deps);
  assert.ok(c.logs.some((l) => l.nivel === "error" && l.evento === "abacatepay_secret_invalido"));
});

test("falha da API ao reservar o evento responde 503 sem provisionar", async () => {
  const c = cenario({ reservarLanca: true });
  assert.equal((await processarWebhook(requisicao(checkoutPago()), c.deps)).status, 503);
  assert.equal(c.tentativas.length, 0);
  assert.ok(c.logs.some((l) => l.nivel === "error" && l.evento === "abacatepay_api_indisponivel"));
});

test("falha ao concluir o evento não muda a resposta", async () => {
  const ok = cenario({ concluirLanca: true });
  assert.equal((await processarWebhook(requisicao(checkoutPago()), ok.deps)).status, 200);
  assert.equal(ok.provisionados.length, 1);
  assert.ok(ok.logs.some((l) => l.nivel === "warn" && l.evento === "abacatepay_registro_evento_falhou"));

  const falhou = cenario({ concluirLanca: true, falhasProvisionar: ["PROVISIONING_FAILED"] });
  assert.equal((await processarWebhook(requisicao(checkoutPago()), falhou.deps)).status, 503);
});

test("cobrança duplicada com a API fora ainda alerta e responde 200", async () => {
  const c = cenario({ pedido: { provisioned_user_id: "user_1", asaas_payment_id: "bill_outra" }, reservarLanca: true });
  assert.equal((await processarWebhook(requisicao(checkoutPago()), c.deps)).status, 200);
  assert.ok(c.logs.some((l) => l.nivel === "warn" && l.evento === "abacatepay_registro_evento_falhou"));
  assert.ok(c.logs.some((l) => l.nivel === "error" && l.evento === "abacatepay_cobranca_duplicada"));
});

test("duas entregas simultâneas: a trava do pedido deixa uma conta só e a outra volta depois", async () => {
  const c = cenario({ travaDoPedido: true });
  const respostas = await Promise.all([
    processarWebhook(requisicao(checkoutPago()), c.deps),
    processarWebhook(requisicao(checkoutPago()), c.deps),
  ]);
  assert.deepEqual(respostas.map((r) => r.status).sort(), [200, 503]);
  assert.equal(c.provisionados.length, 1);
  // A retentativa da que levou 503 acha a conta pronta.
  assert.equal((await processarWebhook(requisicao(checkoutPago()), c.deps)).status, 200);
  assert.equal(c.provisionados.length, 1);
});

test("erro com texto livre vira ERRO_DESCONHECIDO no log, sem dado pessoal", async () => {
  const c = cenario({ falhasProvisionar: ["falhou fulano@example.com 123.456.789-00"] });
  assert.equal((await processarWebhook(requisicao(checkoutPago()), c.deps)).status, 503);
  const d = cenario({ buscarLanca: true, erroBusca: "erro de fulano@example.com" });
  await processarWebhook(requisicao(checkoutPago()), d.deps);
  const texto = JSON.stringify([...c.logs, ...d.logs, ...c.conclusoes]);
  assert.equal(texto.includes("@"), false);
  assert.ok(c.logs.some((l) => l.codigo === "ERRO_DESCONHECIDO"));
});

test("pedido sem conta com outra cobrança gravada provisiona com a paga e avisa", async () => {
  const c = cenario({ pedido: { asaas_payment_id: "bill_outra" } });
  assert.equal((await processarWebhook(requisicao(checkoutPago()), c.deps)).status, 200);
  assert.equal(c.provisionados[0].id, COBRANCA);
  assert.ok(c.logs.some((l) => l.nivel === "warn" && l.evento === "abacatepay_cobranca_diferente_do_pedido"));
});

test("nome de evento herdado de objeto (toString) é ignorado sem tocar na API", async () => {
  const c = cenario();
  assert.equal((await processarWebhook(requisicao(checkoutPago({}, { event: "toString" })), c.deps)).status, 200);
  assert.equal(c.buscas.length, 0);
});

test("devMode como texto também é teste", async () => {
  const c = cenario();
  assert.equal((await processarWebhook(requisicao(checkoutPago({}, { devMode: "true" })), c.deps)).status, 200);
  assert.equal(c.tentativas.length, 0);
});

test("evento concluído com status inesperado é ignorado com aviso", async () => {
  const c = cenario();
  assert.equal((await processarWebhook(requisicao(checkoutPago({ status: "COMPLETED" })), c.deps)).status, 200);
  assert.ok(c.logs.some((l) => l.nivel === "warn" && l.evento === "abacatepay_status_inesperado"));
});

test("estorno, disputa e perda viram alerta (o tratamento fica para depois)", async () => {
  for (const nome of ["checkout.refunded", "checkout.disputed", "checkout.lost", "transparent.refunded"]) {
    const c = cenario();
    assert.equal((await processarWebhook(requisicao(checkoutPago({}, { event: nome })), c.deps)).status, 200, nome);
    assert.ok(c.logs.some((l) => l.nivel === "error" && l.evento === "abacatepay_estorno_ou_disputa"), nome);
    assert.equal(c.tentativas.length, 0);
  }
});

test("renovação de assinatura num pedido já provisionado alerta em vez de sumir", async () => {
  const c = cenario({ pedido: { provisioned_user_id: "user_1" } });
  assert.equal((await processarWebhook(requisicao(checkoutPago({ frequency: "SUBSCRIPTION" })), c.deps)).status, 200);
  assert.ok(c.logs.some((l) => l.nivel === "error" && l.evento === "abacatepay_renovacao_nao_aplicada"));
  assert.equal(c.tentativas.length, 0);
});

test("leitura do pedido e da data: transparente por metadata, externalId vence, updatedAt inválido usa hoje", async () => {
  const outro = "11111111-2222-4333-8444-555555555555";
  const a = cenario({ pedido: { asaas_payment_id: "pix_char_1" } });
  await processarWebhook(requisicao(transparentePago({ externalId: undefined, metadata: { orderId: PEDIDO_ID } })), a.deps);
  assert.deepEqual(a.buscas, [PEDIDO_ID]);

  const b = cenario();
  await processarWebhook(requisicao(checkoutPago({ metadata: { orderId: outro } })), b.deps);
  assert.deepEqual(b.buscas, [PEDIDO_ID]);

  const d = cenario();
  await processarWebhook(requisicao(checkoutPago({ updatedAt: "ontem" })), d.deps);
  assert.equal(d.provisionados[0].dueDate, "2026-12-09");
});

test("corpo de exatamente 1 MB não é recusado por tamanho", async () => {
  const c = cenario();
  const req = requisicao(checkoutPago());
  const { status } = await processarWebhook({ ...req, corpo: new Uint8Array(1_000_000) }, c.deps);
  assert.notEqual(status, 413);
});

function fluxo(pedacos: number[]): { stream: ReadableStream<Uint8Array>; lidos: () => number } {
  let lidos = 0;
  const fila = [...pedacos];
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const tamanho = fila.shift();
      if (tamanho === undefined) return controller.close();
      lidos += 1;
      controller.enqueue(new Uint8Array(tamanho).fill(97));
    },
  });
  return { stream, lidos: () => lidos };
}

test("lerCorpoComLimite junta os pedaços e para de ler ao passar do limite", async () => {
  const pequeno = fluxo([3, 4]);
  const corpo = await lerCorpoComLimite(pequeno.stream, 10);
  assert.equal(corpo?.byteLength, 7);

  const grande = fluxo([6, 6, 6, 6]);
  assert.equal(await lerCorpoComLimite(grande.stream, 10), null);
  assert.equal(grande.lidos(), 2);

  assert.equal((await lerCorpoComLimite(null, 10))?.byteLength, 0);
});
