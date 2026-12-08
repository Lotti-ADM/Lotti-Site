import assert from "node:assert/strict";
import test from "node:test";
import { createDemoSubmitter } from "../src/lib/demo-submit";

const ok = { status: "success" } as const;
const idle = { status: "idle" } as const;
const dados = () => { const d = new FormData(); d.set("empresa", ""); return d; };

test("dois cliques seguidos geram um envio só, e libera depois da resposta", async () => {
  let envios = 0;
  const s = createDemoSubmitter({ send: async () => { envios++; return ok; }, push: () => {}, erro: "x" });
  assert.equal(s.reservar(), true);
  assert.equal(s.reservar(), false); // segundo clique antes do re-render
  await s.enviar(idle, dados());
  assert.equal(envios, 1);
  assert.equal(s.reservar(), true); // depois da resposta pode enviar de novo
});

test("falha de rede vira mensagem e permite tentar de novo", async () => {
  let tentativa = 0;
  const s = createDemoSubmitter({
    send: async () => { tentativa++; if (tentativa === 1) throw new TypeError("Failed to fetch"); return ok; },
    push: () => {},
    erro: "Não foi possível enviar agora. Tente de novo.",
  });
  s.reservar();
  assert.deepEqual(await s.enviar(idle, dados()), { status: "error", message: "Não foi possível enviar agora. Tente de novo." });
  assert.equal(s.reservar(), true);
  assert.deepEqual(await s.enviar(idle, dados()), ok);
});

test("registra a conversão uma vez no sucesso real e nunca no honeypot", async () => {
  const eventos: string[] = [];
  const s = createDemoSubmitter({ send: async () => ok, push: e => eventos.push(e), erro: "x" });
  await s.enviar(idle, dados());
  const bot = new FormData(); bot.set("empresa", "Robô Ltda");
  await s.enviar(idle, bot);
  assert.deepEqual(eventos, ["lead_demo"]);
});

test("erro devolvido pelo servidor não registra conversão", async () => {
  const eventos: string[] = [];
  const s = createDemoSubmitter({ send: async () => ({ status: "error", message: "m" }), push: e => eventos.push(e), erro: "x" });
  await s.enviar(idle, dados());
  assert.deepEqual(eventos, []);
});

test("erro devolvido pelo servidor também solta a trava", async () => {
  const s = createDemoSubmitter({ send: async () => ({ status: "error", message: "m" }), push: () => {}, erro: "x" });
  s.reservar();
  await s.enviar(idle, dados());
  assert.equal(s.reservar(), true);
});
