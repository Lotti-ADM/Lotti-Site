// Webhook v2 da AbacatePay (checkout.completed e transparent.completed). Sem "server-only" para os
// testes rodarem em Node puro; a aplicação usa este módulo só pela rota
// src/app/api/webhooks/abacatepay/route.ts. Contrato: specs/pagamentos/2026-12-09-webhook-abacatepay-site.md
// (repositório da plataforma).
import { createHmac, timingSafeEqual } from "node:crypto";
import type { CheckoutOrder, CheckoutPayment } from "@/lib/lotti-api/checkout";

/**
 * Chave pública da AbacatePay para o HMAC do corpo, igual para todas as contas, como publicada em
 * https://docs.abacatepay.com/pages/notificacoes/seguranca. Prova só que o corpo chegou intacto;
 * quem prova a origem é o secret do webhook.
 */
export const ABACATEPAY_PUBLIC_KEY =
  "t9dXRhHHo3yDEj5pVDYz0frf7q6bMKyMRmxxCPIPp3RCplBfXRxqlC6ZpiWmOqj4L63qEaeUOtrCI8P0VMUgo6iIga2ri9ogaHFs0WIIywSMg0q7RmBfybe1E5XJcfC4IW3alNqym0tXoAKkzvfEjZxV6bE0oG2zJrNNYmUCKZyV0KZ3JS8Votf9EAWWYdiDkMkpbMdPggfh1EqHlVkMiTady6jOR3hyzGEHrIz2Ret0xHKMbiqkr9HS1JhNHDX9";

/** A doc exige secret de 32 caracteres ou mais. */
const SECRET_MINIMO = 32;

export type ResultadoAutenticacao = "ok" | "secret_nao_configurado" | "secret_invalido" | "assinatura_invalida";

function iguaisEmTempoConstante(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

function secretRecebido(headers: Headers, url: string): string {
  // Cabeçalho vazio conta como ausente, como no exemplo em Go da doc.
  const doCabecalho = headers.get("x-webhook-secret");
  if (doCabecalho) return doCabecalho;
  try {
    return new URL(url).searchParams.get("webhookSecret") ?? "";
  } catch {
    return "";
  }
}

/**
 * Secret (cabeçalho X-Webhook-Secret, senão ?webhookSecret=) e assinatura X-Webhook-Signature
 * (base64 do HMAC-SHA256 dos bytes do corpo), as duas em tempo constante.
 * Secret do ambiente ausente ou curto é erro nosso: a rota responde 503 para a AbacatePay tentar de novo.
 */
export function autenticarWebhook(input: {
  corpo: Uint8Array;
  headers: Headers;
  url: string;
  secret: string | undefined;
}): ResultadoAutenticacao {
  const configurado = input.secret?.trim() ?? "";
  if (configurado.length < SECRET_MINIMO) return "secret_nao_configurado";

  const recebido = secretRecebido(input.headers, input.url);
  if (!iguaisEmTempoConstante(Buffer.from(recebido, "utf8"), Buffer.from(configurado, "utf8"))) {
    return "secret_invalido";
  }

  const esperada = createHmac("sha256", ABACATEPAY_PUBLIC_KEY).update(input.corpo).digest("base64");
  const assinatura = input.headers.get("x-webhook-signature") ?? "";
  if (!iguaisEmTempoConstante(Buffer.from(assinatura, "utf8"), Buffer.from(esperada, "utf8"))) {
    return "assinatura_invalida";
  }
  return "ok";
}

// ---------------------------------------------------------------------------------------------
// Leitura do evento v2 e processamento
// ---------------------------------------------------------------------------------------------

/** Corpo acima disso nem é autenticado (a rota também confere o Content-Length antes de ler). */
export const LIMITE_CORPO_BYTES = 1_000_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Códigos da API que nenhuma nova entrega resolve: viram `failed` + alerta, com 200.
 * PLAN_NOT_FOUND e PROFILE_NOT_FOUND ficam de fora: são configuração nossa, corrigível dentro da
 * janela de retentativa (503).
 */
const ERROS_DE_NEGOCIO = new Set([
  "ACCOUNT_EMAIL_MISMATCH",
  "ANOTHER_SUBSCRIPTION_EXISTS",
  "PAYMENT_MISMATCH",
]);

type EventoTratado = "checkout.completed" | "transparent.completed";

/** Onde fica o objeto pago e que status contam como pago, por evento (doc: pages/webhooks/events/*). */
const EVENTOS: Record<EventoTratado, { campo: "checkout" | "transparent"; pago: ReadonlySet<string> }> = {
  "checkout.completed": { campo: "checkout", pago: new Set(["PAID"]) },
  "transparent.completed": { campo: "transparent", pago: new Set(["PAID", "APPROVED"]) },
};

/** Estorno, disputa e chargeback ainda não são tratados; chegam como alerta para ação manual. */
const ESTORNO_OU_DISPUTA = /\.(refunded|disputed|lost)$/;

export type CobrancaPaga = {
  evento: EventoTratado;
  entregaId: string;
  cobrancaId: string;
  pedidoId: string | null;
  valorCentavos: number;
  taxaClienteCentavos: number;
  /** YYYY-MM-DD em America/Sao_Paulo, do updatedAt do evento; null quando não vier. */
  pagoEm: string | null;
  /** frequency SUBSCRIPTION: o mesmo checkout volta pago a cada ciclo. */
  recorrente: boolean;
};

export type MotivoIgnorado = "teste" | "evento_nao_tratado" | "estorno_ou_disputa" | "nao_pago" | "upsell";

export type EventoLido =
  | { tipo: "paga"; cobranca: CobrancaPaga }
  | { tipo: "ignorar"; motivo: MotivoIgnorado }
  | { tipo: "incompleto"; motivo: string };

function objeto(valor: unknown): Record<string, unknown> | null {
  return valor !== null && typeof valor === "object" && !Array.isArray(valor) ? (valor as Record<string, unknown>) : null;
}

function texto(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim() ? valor.trim() : null;
}

function centavos(valor: unknown): number | null {
  return typeof valor === "number" && Number.isInteger(valor) && valor >= 0 ? valor : null;
}

/** YYYY-MM-DD do instante em America/Sao_Paulo (en-CA formata assim). */
export function diaEmSaoPaulo(instante: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(instante);
}

function dataEmSaoPaulo(valor: unknown): string | null {
  const iso = texto(valor);
  if (!iso) return null;
  const data = new Date(iso);
  return Number.isNaN(data.getTime()) ? null : diaEmSaoPaulo(data);
}

/** devMode vem booleano na doc; texto "true" também conta, para nunca provisionar evento de teste. */
function ehTeste(valor: unknown): boolean {
  return valor === true || (typeof valor === "string" && valor.trim().toLowerCase() === "true");
}

function uuid(valor: unknown): string | null {
  const id = texto(valor);
  return id && UUID.test(id) ? id : null;
}

/** Lê o envelope v2 ({ id, event, devMode, data }) sem confiar em nenhum campo. */
export function lerEvento(body: unknown): EventoLido {
  const envelope = objeto(body);
  if (!envelope) return { tipo: "incompleto", motivo: "envelope" };

  const nome = texto(envelope.event);
  if (ehTeste(envelope.devMode)) return { tipo: "ignorar", motivo: "teste" };
  if (nome && ESTORNO_OU_DISPUTA.test(nome)) return { tipo: "ignorar", motivo: "estorno_ou_disputa" };
  if (!nome || !Object.hasOwn(EVENTOS, nome)) return { tipo: "ignorar", motivo: "evento_nao_tratado" };

  const evento = nome as EventoTratado;
  const regra = EVENTOS[evento];
  const dados = objeto(envelope.data);
  const cobranca = objeto(dados?.[regra.campo]);
  if (!cobranca) return { tipo: "incompleto", motivo: `sem_${regra.campo}` };
  if (ehTeste(cobranca.devMode)) return { tipo: "ignorar", motivo: "teste" };

  const situacao = texto(cobranca.status);
  if (!situacao || !regra.pago.has(situacao)) return { tipo: "ignorar", motivo: "nao_pago" };
  if (cobranca.isUpSell === true) return { tipo: "ignorar", motivo: "upsell" };

  const cobrancaId = texto(cobranca.id);
  if (!cobrancaId) return { tipo: "incompleto", motivo: "sem_id" };
  const valorCentavos = centavos(cobranca.amount);
  if (valorCentavos === null) return { tipo: "incompleto", motivo: "sem_valor" };

  return {
    tipo: "paga",
    cobranca: {
      evento,
      entregaId: texto(envelope.id) ?? "",
      cobrancaId,
      pedidoId: uuid(cobranca.externalId) ?? uuid(objeto(cobranca.metadata)?.orderId),
      valorCentavos,
      taxaClienteCentavos: centavos(cobranca.customerFee) ?? 0,
      pagoEm: dataEmSaoPaulo(cobranca.updatedAt),
      recorrente: cobranca.frequency === "SUBSCRIPTION",
    },
  };
}

/** O que o webhook lê do pedido. */
export type PedidoWebhook = Pick<
  CheckoutOrder,
  "id" | "amount" | "asaas_payment_id" | "asaas_customer_id" | "provisioned_user_id"
>;

export type RegistroLog = {
  nivel: "info" | "warn" | "error";
  evento: string;
  cobrancaId?: string;
  pedidoId?: string | null;
  motivo?: string;
  codigo?: string;
  esperadoCentavos?: number;
  recebidoCentavos?: number;
};

export type DependenciasWebhook<P extends PedidoWebhook = PedidoWebhook> = {
  secret: string | undefined;
  buscarPedido(id: string): Promise<P | null>;
  reservarEvento(input: { id: string; eventType: string; paymentId: string }): Promise<boolean>;
  concluirEvento(id: string, status: "processed" | "failed", codigo?: string): Promise<void>;
  provisionar(pedido: P, pagamento: CheckoutPayment): Promise<void>;
  /** Log estruturado, sem e-mail, documento, secret nem corpo. */
  log(registro: RegistroLog): void;
  /** YYYY-MM-DD em America/Sao_Paulo. */
  hoje(): string;
};

export type RespostaWebhook = { status: 200 | 401 | 413 | 503 };

/** Evento ignorado responde 200; o que pode esconder dinheiro sem conta (ou conta sem dinheiro) alerta. */
const LOG_DO_IGNORADO: Record<MotivoIgnorado, RegistroLog> = {
  teste: { nivel: "info", evento: "abacatepay_ignorado", motivo: "teste" },
  evento_nao_tratado: { nivel: "info", evento: "abacatepay_ignorado", motivo: "evento_nao_tratado" },
  estorno_ou_disputa: { nivel: "error", evento: "abacatepay_estorno_ou_disputa", motivo: "estorno_ou_disputa" },
  nao_pago: { nivel: "warn", evento: "abacatepay_status_inesperado", motivo: "nao_pago" },
  upsell: { nivel: "error", evento: "abacatepay_upsell_ignorado", motivo: "upsell" },
};

/**
 * Lê o corpo da requisição em bytes, parando assim que passar do limite (corpo sem Content-Length,
 * enviado em pedaços, não é lido inteiro antes da autenticação). Null = passou do limite.
 */
export async function lerCorpoComLimite(
  stream: ReadableStream<Uint8Array> | null,
  limite: number = LIMITE_CORPO_BYTES,
): Promise<Uint8Array | null> {
  if (!stream) return new Uint8Array(0);
  const leitor = stream.getReader();
  const pedacos: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.byteLength;
    if (total > limite) {
      await leitor.cancel().catch(() => undefined);
      return null;
    }
    pedacos.push(value);
  }
  const corpo = new Uint8Array(total);
  let posicao = 0;
  for (const pedaco of pedacos) {
    corpo.set(pedaco, posicao);
    posicao += pedaco.byteLength;
  }
  return corpo;
}

function codigoDoErro(erro: unknown): string {
  const mensagem = erro instanceof Error ? erro.message : "";
  // Só o código (ex.: PROVISIONING_BUSY, CHECKOUT_ORDER_READ_FAILED:0), nunca texto livre.
  return /^[A-Z0-9_:]{1,80}$/.test(mensagem) ? mensagem : "ERRO_DESCONHECIDO";
}

/** Registra o evento como `failed` sem provisionar; falha da API aqui só vira aviso (o alerta sai igual). */
async function registrarFalhaSemProvisionar<P extends PedidoWebhook>(
  deps: DependenciasWebhook<P>,
  chave: string,
  cobranca: CobrancaPaga,
  codigo: string,
  base: { cobrancaId: string; pedidoId: string | null },
): Promise<void> {
  try {
    if (await deps.reservarEvento({ id: chave, eventType: cobranca.evento, paymentId: cobranca.cobrancaId })) {
      await deps.concluirEvento(chave, "failed", codigo);
    }
  } catch (erro) {
    deps.log({ nivel: "warn", evento: "abacatepay_registro_evento_falhou", ...base, codigo: codigoDoErro(erro) });
  }
}

/**
 * Processa uma entrega. Só devolve 200, 401, 413 ou 503 e nunca repassa status da API (410
 * desativaria o webhook). 503 = a AbacatePay tenta de novo (até 7 vezes em ~18 h); 200 = encerra.
 * Contrato e motivos de cada resposta: specs/pagamentos/2026-12-09-webhook-abacatepay-site.md.
 */
export async function processarWebhook<P extends PedidoWebhook>(
  req: { corpo: Uint8Array; headers: Headers; url: string },
  deps: DependenciasWebhook<P>,
): Promise<RespostaWebhook> {
  if (req.corpo.byteLength > LIMITE_CORPO_BYTES) {
    deps.log({ nivel: "warn", evento: "abacatepay_corpo_grande" });
    return { status: 413 };
  }

  const autenticacao = autenticarWebhook({ ...req, secret: deps.secret });
  if (autenticacao === "secret_nao_configurado") {
    deps.log({ nivel: "error", evento: "abacatepay_secret_nao_configurado" });
    return { status: 503 };
  }
  if (autenticacao === "secret_invalido") {
    // Alerta: um secret trocado no painel sem trocar no Railway derruba todo pagamento sem retentativa.
    deps.log({ nivel: "error", evento: "abacatepay_secret_invalido" });
    return { status: 401 };
  }
  if (autenticacao === "assinatura_invalida") {
    // A origem já foi provada pelo secret; corpo alterado no caminho ou chave pública trocada pela
    // AbacatePay é corrigível. 503 guarda a entrega para a retentativa em vez de perdê-la com 401.
    deps.log({ nivel: "error", evento: "abacatepay_assinatura_invalida" });
    return { status: 503 };
  }

  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(req.corpo));
  } catch {
    deps.log({ nivel: "error", evento: "abacatepay_corpo_invalido" });
    return { status: 503 };
  }

  const lido = lerEvento(body);
  if (lido.tipo === "ignorar") {
    deps.log(LOG_DO_IGNORADO[lido.motivo]);
    return { status: 200 };
  }
  if (lido.tipo === "incompleto") {
    deps.log({ nivel: "error", evento: "abacatepay_evento_incompleto", motivo: lido.motivo });
    return { status: 503 };
  }

  const cobranca = lido.cobranca;
  const base = { cobrancaId: cobranca.cobrancaId, pedidoId: cobranca.pedidoId };
  const chave = `abacatepay:${cobranca.cobrancaId}`;

  let pedido: P | null = null;
  try {
    pedido = cobranca.pedidoId ? await deps.buscarPedido(cobranca.pedidoId) : null;
  } catch (erro) {
    deps.log({ nivel: "error", evento: "abacatepay_api_indisponivel", ...base, codigo: codigoDoErro(erro) });
    return { status: 503 };
  }
  if (!pedido) {
    deps.log({ nivel: "error", evento: "abacatepay_sem_pedido", ...base });
    return { status: 503 };
  }

  const esperadoCentavos = Math.round(Number(pedido.amount) * 100);
  const recebidoCentavos = cobranca.valorCentavos - cobranca.taxaClienteCentavos;
  if (recebidoCentavos > esperadoCentavos) {
    deps.log({ nivel: "error", evento: "abacatepay_valor_divergente", ...base, esperadoCentavos, recebidoCentavos });
  }

  // Um pedido só gera uma cobrança (o checkout não chama a AbacatePay de novo para pedido existente),
  // então id gravado vazio com conta criada é esta mesma cobrança.
  if (pedido.provisioned_user_id) {
    if (!pedido.asaas_payment_id || pedido.asaas_payment_id === cobranca.cobrancaId) {
      // Numa assinatura o mesmo checkout volta pago a cada ciclo; renovação ainda não é aplicada.
      deps.log(cobranca.recorrente
        ? { nivel: "error", evento: "abacatepay_renovacao_nao_aplicada", ...base }
        : { nivel: "info", evento: "abacatepay_ja_processado", ...base });
      return { status: 200 };
    }
    await registrarFalhaSemProvisionar(deps, chave, cobranca, "COBRANCA_DUPLICADA", base);
    deps.log({ nivel: "error", evento: "abacatepay_cobranca_duplicada", ...base, codigo: "COBRANCA_DUPLICADA" });
    return { status: 200 };
  }

  if (recebidoCentavos < esperadoCentavos) {
    // Pago a menos que o plano (preço errado no painel, cupom): não libera; decisão manual (Rafael, 10/12).
    await registrarFalhaSemProvisionar(deps, chave, cobranca, "VALOR_MENOR", base);
    deps.log({ nivel: "error", evento: "abacatepay_valor_menor", ...base, esperadoCentavos, recebidoCentavos });
    return { status: 200 };
  }

  if (pedido.asaas_payment_id && pedido.asaas_payment_id !== cobranca.cobrancaId) {
    // O externalId autenticado amarra a cobrança ao pedido; provisiona com a que foi paga.
    deps.log({ nivel: "warn", evento: "abacatepay_cobranca_diferente_do_pedido", ...base });
  }

  let reservado: boolean;
  try {
    reservado = await deps.reservarEvento({ id: chave, eventType: cobranca.evento, paymentId: cobranca.cobrancaId });
  } catch (erro) {
    deps.log({ nivel: "error", evento: "abacatepay_api_indisponivel", ...base, codigo: codigoDoErro(erro) });
    return { status: 503 };
  }
  if (!reservado) {
    // Em andamento, travado ou falho em outra entrega: a trava do pedido na API impede conta dupla.
    deps.log({ nivel: "warn", evento: "abacatepay_reserva_ocupada", ...base });
  }

  const pagamento: CheckoutPayment = {
    id: cobranca.cobrancaId,
    status: "RECEIVED",
    value: Number(pedido.amount),
    dueDate: cobranca.pagoEm ?? deps.hoje(),
    customer: pedido.asaas_customer_id ?? "",
    subscription: null,
  };

  try {
    await deps.provisionar(pedido, pagamento);
  } catch (erro) {
    const codigo = codigoDoErro(erro);
    if (reservado) {
      await deps.concluirEvento(chave, "failed", codigo).catch(() => undefined);
    }
    if (ERROS_DE_NEGOCIO.has(codigo)) {
      deps.log({ nivel: "error", evento: "abacatepay_provisionamento_recusado", ...base, codigo });
      return { status: 200 };
    }
    deps.log({ nivel: "error", evento: "abacatepay_provisionamento_falhou", ...base, codigo });
    return { status: 503 };
  }

  // Conclui mesmo sem ter reservado: uma entrega anterior pode ter deixado o evento "failed".
  await deps.concluirEvento(chave, "processed").catch((erro: unknown) => {
    deps.log({ nivel: "warn", evento: "abacatepay_registro_evento_falhou", ...base, codigo: codigoDoErro(erro) });
  });
  deps.log({ nivel: "info", evento: "abacatepay_provisionado", ...base });
  return { status: 200 };
}
