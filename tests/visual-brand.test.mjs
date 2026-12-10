import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const baseUrl = process.env.TEST_BASE_URL ?? "http://localhost:3000";

async function get(path) {
  const response = await fetch(`${baseUrl}${path}`);
  return { response, body: await response.text() };
}

test("serve as duas assinaturas lineares oficiais", async () => {
  const dark = await get("/brand/lotti-linear-dark.svg");
  const light = await get("/brand/lotti-linear-light.svg");

  assert.equal(dark.response.status, 200);
  assert.match(dark.body, /#093323/i);
  assert.match(
    dark.body,
    /stop-color="black"|stop-color="#000000"|<stop offset="1"\s*\/>/i,
  );

  assert.equal(light.response.status, 200);
  assert.match(light.body, /#093323/i);
  assert.match(light.body, /stop-color="white"|stop-color="#ffffff"/i);
});

test("renderiza a assinatura clara sobre as superfícies escuras", async () => {
  const { response, body } = await get("/");

  assert.equal(response.status, 200);
  // Header em pílula escura, CTA final e rodapé: todos usam a versão branca.
  assert.doesNotMatch(body, /\/brand\/lotti-linear-dark\.svg/);
  assert.ok((body.match(/\/brand\/lotti-white\.svg/g) ?? []).length >= 3);
  assert.match(body, /<title>Lotti(?: - [^<]+)?<\/title>/);
});

test("demonstra o produto no hero com interface em código, sem vídeo", async () => {
  const { response, body } = await get("/");

  assert.equal(response.status, 200);
  assert.match(body, /data-hero-video=""/);
  assert.match(body, /data-hero-demo=""/);
  assert.doesNotMatch(body, /hero-demo\.mp4|hero-demo-poster\.jpg|<video/);
  // A sequência: lead no WhatsApp, agente qualifica, funil, visita agendada.
  for (const passo of ["Agente Lotti", "Novo", "Qualificado", "Visita agendada"]) {
    assert.ok(body.includes(passo), `passo ausente na demonstração: ${passo}`);
  }

  const styles = await readFile(new URL("../src/app/globals.css", import.meta.url), "utf8");
  assert.match(styles, /prefers-reduced-motion[^}]*\{[^}]*\.hero-demo/);
});

test("usa verde Lotti no lado escuro do degradê do título do hero", async () => {
  const { body } = await get("/");
  const styles = await readFile(
    new URL("../src/app/globals.css", import.meta.url),
    "utf8",
  );

  assert.match(body, /text-gradient-forest/);
  assert.match(
    body,
    /aria-label="A IA qualifica seus leads\."/,
  );
  assert.match(
    styles,
    /\.text-gradient-forest\s*\{\s*background:\s*linear-gradient\(to right, #093323, #000000\)/,
  );
});

test("demonstra o funil de vendas com dados fictícios, sem print do app", async () => {
  const { response, body } = await get("/");

  assert.equal(response.status, 200);
  assert.match(body, /data-demo-funil=""/);
  assert.match(body, /<article[^>]*class="[^"]*lg:grid-cols-2/);
});

test("demonstra as fachadas com dados fictícios, sem print do app", async () => {
  const { response, body } = await get("/");

  assert.equal(response.status, 200);
  assert.match(body, /data-demo-fachadas=""/);
  // Mostra o caminho todo: celular lê o QR, abre a página do imóvel e o lead chega.
  for (const passo of ["data-demo-celular", "Quero visitar", "Novo lead"]) {
    assert.ok(body.includes(passo), `passo ausente nas fachadas: ${passo}`);
  }
  assert.match(body, /leading-\[1\.15\] pt-1/);
});

test("as três demonstrações rodam em loop e param para quem pede menos movimento", async () => {
  const { body } = await get("/");
  for (const demo of ["data-hero-demo", "data-demo-funil", "data-demo-fachadas", "data-demo-conversa"]) {
    assert.match(body, new RegExp(`${demo}=""[^>]*data-demo-loop=""|data-demo-loop=""[^>]*${demo}=""`), `${demo} sem loop`);
  }

  // O agente "digita" antes de responder.
  assert.match(body, /data-digitando/);

  const hook = await readFile(new URL("../src/components/site/useDemoLoop.ts", import.meta.url), "utf8");
  assert.match(hook, /setInterval/);
  assert.match(hook, /prefers-reduced-motion: reduce/);
});

for (const pagina of ["/", "/planos"]) {
  test(`perguntas frequentes no estilo numerado em ${pagina}`, async () => {
    const { response, body } = await get(pagina);

    assert.equal(response.status, 200);
    assert.match(body, /data-faq=""/);
    assert.match(body, />F\.01</);
    // Todas começam fechadas; quem lê abre a que quiser.
    const faq = body.slice(body.indexOf('data-faq=""'));
    assert.match(faq, /aria-expanded="false"/);
    assert.doesNotMatch(faq.slice(0, faq.indexOf("</section>")), /aria-expanded="true"/);
    // Fundo branco: o FAQ escuro se emendava com o CTA final e o rodapé.
    assert.doesNotMatch(body, /<section data-faq=""[^>]*bg-ink/);
    assert.match(body, /<section data-faq=""[^>]*bg-surface/);
  });
}

for (const pagina of ["/", "/planos"]) {
  test(`FAQ com exatamente 5 perguntas (tela e schema) em ${pagina}`, async () => {
    const { body } = await get(pagina);
    // Pedido do gestor (08/12): só as melhores, no máximo cinco.
    assert.equal((body.match(/>F\.\d\d</g) ?? []).length, 5);
    assert.equal((body.match(/"@type":"Question"/g) ?? []).length, 5);
  });
}

test("LP sem o aviso de exemplo ilustrativo", async () => {
  const { body } = await get("/");
  assert.doesNotMatch(body, /exemplo ilustrativo/i);
});

test("animações pausam fora da tela para a página não travar", async () => {
  const ler = (p) => readFile(new URL(p, import.meta.url), "utf8");
  const hook = await ler("../src/components/site/useDemoLoop.ts");
  assert.match(hook, /IntersectionObserver/);

  const beams = await ler("../src/components/ui/beams-background.tsx");
  assert.match(beams, /IntersectionObserver/);
  assert.match(beams, /visibilitychange/);

  // Desfoque de fundo sobre branco não aparece e custa caro em cards que se movem.
  const styles = await ler("../src/app/globals.css");
  const glass = styles.match(/\.glass\s*\{[^}]*\}/)?.[0] ?? "";
  assert.doesNotMatch(glass, /backdrop-filter/);
});

test("os diferenciais viram cards coloridos com ilustração, e Recursos fica numa lista enxuta", async () => {
  const { body } = await get("/");
  const diferenciais = body.slice(body.indexOf('id="diferenciais"'));
  assert.equal((diferenciais.match(/data-card-diferencial=""/g) ?? []).length, 4);
  for (const trecho of ["Compra ou aluguel?", "perto do metrô", "Corretor assumiu", "Resumo no CRM"]) {
    assert.ok(diferenciais.includes(trecho), `card sem: ${trecho}`);
  }

  assert.doesNotMatch(body, /data-card-recurso=""/);
  for (const recurso of ["Contratos por IA", "Aluguéis", "Assistente de IA", "Módulos de apoio"]) {
    assert.ok(body.includes(recurso), `recurso sumiu: ${recurso}`);
  }
});

test("botões do hero: texto rola, seta troca, brilho segue o mouse e o contorno enche a partir do cursor", async () => {
  const { body } = await get("/");
  const acoes = body.slice(body.indexOf("data-hero-actions"), body.indexOf("data-hero-video"));
  assert.equal((acoes.match(/class="btn-roll__texto"/g) ?? []).length, 2);
  assert.equal((acoes.match(/class="btn-roll__seta"/g) ?? []).length, 1);
  // Os dois enchem a partir do cursor: o principal fica todo verde, o de contorno todo branco.
  assert.equal((acoes.match(/class="btn-roll__fill"/g) ?? []).length, 2);
  // O texto duplicado da rolagem é decorativo: o nome acessível vem do aria-label.
  assert.match(acoes, /aria-label="Ver exemplo de qualificação"/);

  const styles = await readFile(new URL("../src/app/globals.css", import.meta.url), "utf8");
  assert.match(styles, /\.btn-roll:hover \.btn-roll__texto > span\s*\{[^}]*translateY\(-100%\)/);
  assert.match(styles, /\.btn-roll:hover \.btn-roll__fill\s*\{[^}]*scale\(1\)/);
  assert.match(styles, /\.btn-roll--primary \.btn-roll__fill\s*\{[^}]*var\(--color-forest\)/);
  // No principal o verde varre da esquerda para a direita e o texto não rola.
  assert.match(styles, /\.btn-roll--primary \.btn-roll__fill\s*\{[^}]*scaleX\(0\)[^}]*transform-origin:\s*left/);
  assert.match(styles, /\.btn-roll--primary:hover \.btn-roll__fill\s*\{[^}]*scaleX\(1\)/);
  assert.match(styles, /\.btn-roll--primary:hover \.btn-roll__texto > span\s*\{[^}]*transform:\s*none/);
  assert.match(styles, /\.btn-roll--primary:hover\s*\{[^}]*color:\s*var\(--color-paper\)/);
  assert.match(styles, /prefers-reduced-motion[^}]*\{[^}]*\.btn-roll/);
  assert.doesNotMatch(styles, /btn-kenlo/);
});

test("a barra de cima mostra a borda em toda a volta, sem a ponta esquerda sumir no fundo", async () => {
  const styles = await readFile(new URL("../src/app/globals.css", import.meta.url), "utf8");
  const pill = styles.match(/\.header-pill\s*\{[^}]*\}/)?.[0] ?? "";
  // O degradê não pode passar por baixo da borda (senão a borda some onde ele é preto).
  assert.match(pill, /background-clip:\s*padding-box/);
  // E não começa em preto puro, que se confunde com o fundo escuro do hero.
  assert.doesNotMatch(pill, /#000000 0%/);
});

test("não publica prints do app, que mostram dados reais de clientes", async () => {
  const { body } = await get("/");
  assert.doesNotMatch(body, /\/product\//);

  const { readdir } = await import("node:fs/promises");
  const arquivos = await readdir(new URL("../public/product/", import.meta.url)).catch(() => []);
  assert.deepEqual(arquivos, []);
});

test("preenche o carrossel sem lacunas e remove os quadros do CTA", async () => {
  const { body } = await get("/");
  const marqueeCopies = body.match(/data-marquee-copy=/g) ?? [];
  const trustCards = body.match(/data-trust-card=/g) ?? [];
  const reassuranceItems = body.match(/data-reassurance-item=/g) ?? [];

  assert.equal(marqueeCopies.length, 2);
  assert.equal(trustCards.length, 12);
  assert.equal(reassuranceItems.length, 0);
  assert.match(body, /data-final-logo=""/);
  assert.doesNotMatch(
    body,
    /data-final-logo=""[^>]*class="[^"]*hover:scale-105/,
  );
});

test("mantém o selo do plano destacado fora da camada que recorta o efeito", async () => {
  const { response, body } = await get("/planos");

  assert.equal(response.status, 200);
  assert.match(
    body,
    /data-pricing-card="highlighted"[^>]*class="[^"]*overflow-visible/,
  );
  assert.match(
    body,
    /data-pricing-beam=""[^>]*class="[^"]*border-beam-wrapper/,
  );
});

test("apresenta os limites comerciais revisados nos três planos", async () => {
  const { response, body } = await get("/planos");

  assert.equal(response.status, 200);
  for (const content of [
    "Leads atendidos pela IA", "100/mês", "250/mês", "600/mês",
    "Até 50", "Até 150", "Até 100", "Sem limite", "Agente de IA para atendimento e qualificação de leads",
  ]) {
    assert.ok(body.includes(content), `faltando conteúdo do plano: ${content}`);
  }
});

test("oferece somente os três planos com os novos valores mensais", async () => {
  const { response, body } = await get("/planos");
  const renderedText = body
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

  assert.equal(response.status, 200);
  assert.match(renderedText, /Lotti Inteligente[\s\S]*?R\$ 279/);
  assert.match(renderedText, /Lotti Profissional[\s\S]*?R\$ 399/);
  assert.match(renderedText, /Lotti Eficazes[\s\S]*?R\$ 799/);
  assert.doesNotMatch(renderedText, /Enterprise/i);
});

test("usa o símbolo oficial da Lotti no ícone da aba", async () => {
  const icon = await readFile(
    new URL("../src/app/icon.svg", import.meta.url),
    "utf8",
  );

  assert.match(icon, /M124\.5 74\.5L0 187\.5/);
  assert.match(icon, /stop-color="#093323"/);
  assert.match(icon, /stop-color="#000000"/);
});

test("mantém o seletor de planos próximo do título da seção", async () => {
  const pricingCards = await readFile(
    new URL("../src/components/site/pricing/PricingCards.tsx", import.meta.url),
    "utf8",
  );

  assert.match(pricingCards, /<section className="section pt-0 pb-16">/);
});

test("usa o verde Lotti como acento em ações e progresso", async () => {
  const styles = await readFile(
    new URL("../src/app/globals.css", import.meta.url),
    "utf8",
  );
  const header = await readFile(
    new URL("../src/components/site/Header.tsx", import.meta.url),
    "utf8",
  );
  const steps = await readFile(
    new URL("../src/components/site/HowItWorks.tsx", import.meta.url),
    "utf8",
  );

  assert.match(styles, /--color-forest: #093323/);
  assert.match(
    styles,
    /\.btn-primary\s*\{\s*background: linear-gradient\(to right, var\(--color-forest\), var\(--color-ink\)\)/,
  );
  assert.match(
    styles,
    /\.eyebrow::before\s*\{[^}]*background: linear-gradient\(to right, var\(--color-forest\), var\(--color-ink\)\)/,
  );
  assert.match(
    styles,
    /\.link-underline::after\s*\{[^}]*background: linear-gradient\(to right, var\(--color-forest\), var\(--color-ink\)\)/,
  );
  // No header escuro o verde aparece como acento no botão "Entrar".
  assert.match(header, /bg-\[#093323\]/);
  assert.match(
    styles,
    /\.checkout-progress \.is-current span,[\s\S]*?background: var\(--color-forest\)/,
  );
  assert.match(steps, /text-eyebrow uppercase text-forest/);
});

test("apresenta uma proposta de valor direta na página principal", async () => {
  const { response } = await get("/");
  const landing = await readFile(
    new URL("../src/content/landing.ts", import.meta.url),
    "utf8",
  );
  assert.equal(response.status, 200);
  for (const content of [
    "Entenda a procura. Organize o próximo passo.",
    "Uma conversa clara para o cliente. Um resumo útil para você.",
    "Escolha quantos leads sua IA vai atender.",
  ]) {
    assert.ok(landing.includes(content), `faltando copy estratégica: ${content}`);
  }
});

test("mostra os dados empresariais abaixo do rodapé", async () => {
  const footer = await readFile(
    new URL("../src/components/site/Footer.tsx", import.meta.url),
    "utf8",
  );
  const landing = await readFile(
    new URL("../src/content/landing.ts", import.meta.url),
    "utf8",
  );

  const termos = await readFile(
    new URL("../src/app/termos/page.tsx", import.meta.url),
    "utf8",
  );
  // O CNPJ saiu do rodapé e dos Termos (pedido de 08/12).
  for (const fonte of [landing, footer, termos]) {
    assert.doesNotMatch(fonte, /64\.279\.344|legal\.cnpj/);
  }
  assert.match(landing, /trindadeprobusiness@gmail\.com/i);
  assert.match(landing, /\+55 62 99337-0740/);
  assert.match(footer, /flex flex-col gap-3 border-t border-white\/8 pt-8 sm:flex-row/);
  assert.match(footer, /mt-5 flex flex-wrap justify-start gap-x-4 gap-y-2 border-t border-white\/8 pt-5 text-\[0\.75rem\] leading-5/);
  assert.match(footer, />Todos os direitos reservados\.</);
});

test("usa grafite no cabeçalho e verde Lotti no centro das lâminas", async () => {
  const styles = await readFile(
    new URL("../src/app/globals.css", import.meta.url),
    "utf8",
  );

  assert.match(
    styles,
    /\.header-pill\s*\{[\s\S]*?background:\s*linear-gradient\([\s\S]*?#000000[\s\S]*?#093323/,
  );
  assert.doesNotMatch(styles, /\.header-pill--top\s*\{[^}]*background:/s);
  assert.match(
    styles,
    /\.header-pill--scrolled\s*\{[^}]*rgba\(0, 0, 0, 0\.995\)[^}]*backdrop-filter:\s*blur\(24px\)/s,
  );
  assert.match(
    styles,
    /\.blade\s*\{[\s\S]*?background:\s*linear-gradient\([\s\S]*?#000000 1\.44231%[\s\S]*?#093323 50\.4808%[\s\S]*?#000000 100%[\s\S]*?\);/,
  );
  // A ponta da lâmina dissolve em vez de terminar num corte reto.
  assert.match(styles, /\.blade\s*\{[\s\S]*?mask-image:\s*linear-gradient\(to bottom/);
  assert.doesNotMatch(styles, /\.blade\s*\{[^}]*opacity:/s);
});

test("mantém o cabeçalho mais baixo e compacto", async () => {
  const header = await readFile(
    new URL("../src/components/site/Header.tsx", import.meta.url),
    "utf8",
  );

  assert.match(header, /justify-center pt-5/);
  assert.match(header, /rounded-full px-6 py-2 transition-all/);
  assert.doesNotMatch(header, /justify-center pt-3/);
  assert.doesNotMatch(header, /rounded-full px-6 py-3 transition-all/);
});

test("não usa mais o campo de lâminas no hero", async () => {
  const hero = await readFile(
    new URL("../src/components/site/Hero.tsx", import.meta.url),
    "utf8",
  );

  assert.doesNotMatch(hero, /BladeField|blade-field/);
});

test("mantém o lead do hero na largura de leitura", async () => {
  const hero = await readFile(
    new URL("../src/components/site/Hero.tsx", import.meta.url),
    "utf8",
  );

  assert.match(hero, /className="mt-6 max-w-\[64ch\] text-lead text-muted"/);
});

test("apresenta funcionalidades e produto na primeira dobra", async () => {
  const heroComponent = await readFile(
    new URL("../src/components/site/Hero.tsx", import.meta.url),
    "utf8",
  );
  const landing = await readFile(
    new URL("../src/content/landing.ts", import.meta.url),
    "utf8",
  );
  const styles = await readFile(
    new URL("../src/app/globals.css", import.meta.url),
    "utf8",
  );

  assert.match(heroComponent, /items-center text-center/);
  assert.match(heroComponent, /data-hero-actions/);
  // A faixa animada de funcionalidades foi removida do hero.
  assert.doesNotMatch(heroComponent, /hero-feature-track|hero-feature-viewport|HeroFeatureCopy/);
  assert.doesNotMatch(styles, /hero-feature-track|hero-feature-viewport/);
  assert.ok(
    heroComponent.indexOf("data-hero-actions") < heroComponent.indexOf("data-hero-video"),
    "as ações devem permanecer com a mensagem principal, antes do produto",
  );
  assert.match(
    heroComponent,
    /pt-\[calc\(var\(--header-h\)\+clamp\(2rem,4vw,3rem\)\)\]/,
  );
  assert.match(
    heroComponent,
    // O degradê cobre o h1 inteiro, não uma linha só.
    /<h1 className="[^"]*text-gradient-forest[^"]*"/,
  );
  assert.match(heroComponent, /hero-product-glow/);
  assert.match(heroComponent, /data-hero-video/);

  for (const capability of [
    "CRM imobiliário",
    "Contratos com IA",
    "Gestão de aluguéis",
    "Financeiro integrado",
    "Gestão de imóveis",
    "Funil de vendas",
    "Fachadas Inteligentes",
    "Assistente de IA",
    "Gestão jurídica",
    "Mídias com IA",
  ]) {
    assert.ok(landing.includes(capability), `funcionalidade ausente no hero: ${capability}`);
  }
});

test("leva cada plano mensal para o checkout", async () => {
  const { response, body } = await get("/planos");

  assert.equal(response.status, 200);
  assert.match(body, /\/checkout\?plano=essencial/);
  assert.match(body, /\/checkout\?plano=profissional/);
  assert.match(body, /\/checkout\?plano=imobiliaria/);
  assert.match(body, />Assinar agora</);
  assert.match(body, /Até 50/);
  assert.match(body, /Até 150/);
  assert.match(body, /Sem limite/);
  assert.doesNotMatch(body, /Faturado .* por ano|Economize 2 meses|Teste grátis por 14 dias/);
});

test("renderiza cartão à esquerda e Pix anual com 10 mensalidades", async () => {
  const { response, body } = await get("/checkout?plano=profissional");

  assert.equal(response.status, 200);
  assert.match(body, /Ambiente de pagamento seguro/);
  assert.match(body, /Lotti Profissional/);
  assert.match(body, /Pix/);
  assert.match(body, /Cartão/);
  assert.ok(body.indexOf("<strong>Cartão</strong>") < body.indexOf("<strong>Pix</strong>"));
  assert.match(body, /12 meses em um pagamento/);
  assert.match(body, /pelo preço de 10 mensalidades de/);
  assert.doesNotMatch(body, /referente a 12 mensalidades|Referente a 12 meses de/);
  assert.match(body, /R\$\s*3\.990,00/);
  assert.match(body, /R\$\s*399,00/);
  assert.match(body, /único endereço autorizado a criar a senha inicial/);
  assert.match(body, /Processado com segurança pelo Asaas/);
  assert.match(body, /Imóveis: Até 150 · Contratos de aluguel: Até 100/);
  assert.match(body, /Fachadas Inteligentes: Até 60/);
  assert.match(body, /renovação anual/i);
  assert.doesNotMatch(body, /Card Holder|Expiration Date|Complete all fields/);
});

test("mantém segredos e cartão fora do cliente e da persistência", async () => {
  const checkoutRoute = await readFile(
    new URL("../src/app/api/checkout/route.ts", import.meta.url),
    "utf8",
  );
  const repository = await readFile(
    new URL("../src/lib/checkout/repository.ts", import.meta.url),
    "utf8",
  );
  const migration = await readFile(
    new URL("../docs/historico/supabase-migrations/20260826090000_asaas_saas_checkout.sql", import.meta.url),
    "utf8",
  );
  const asaasServer = await readFile(
    new URL("../src/lib/asaas/server.ts", import.meta.url),
    "utf8",
  );
  const provisioning = await readFile(
    new URL("../src/lib/checkout/provisioning.ts", import.meta.url),
    "utf8",
  );

  const lottiApi = await readFile(
    new URL("../src/lib/lotti-api/core.ts", import.meta.url),
    "utf8",
  );
  const lottiApiServer = await readFile(
    new URL("../src/lib/lotti-api/server.ts", import.meta.url),
    "utf8",
  );

  assert.doesNotMatch(checkoutRoute, /NEXT_PUBLIC_(ASAAS|SUPABASE_SECRET|SUPABASE_SERVICE|LOTTI_API|CHECKOUT_API)/);
  assert.doesNotMatch(lottiApi, /NEXT_PUBLIC_/);
  assert.match(lottiApiServer, /^import "server-only";/);
  // O checkout não fala mais com o Supabase: tudo passa pela API da Lotti.
  for (const source of [checkoutRoute, repository, provisioning, lottiApi, lottiApiServer]) {
    assert.doesNotMatch(source, /@supabase|getSupabaseAdmin|SUPABASE_/);
  }
  const sensitiveColumn = /^\s*(card_number|credit_card_number|cvv|ccv)\s+/im;
  assert.doesNotMatch(repository, sensitiveColumn);
  assert.doesNotMatch(migration, sensitiveColumn);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /claim_asaas_checkout_event/);
  assert.match(migration, /claim_checkout_order_provisioning/);
  assert.match(migration, /REVOKE ALL ON TABLE public\.checkout_orders FROM PUBLIC, anon, authenticated/);
  assert.match(asaasServer, /input\.billingCycle === "annual" \? "YEARLY" : "MONTHLY"/);
  // O período (1 mês no cartão, 1 ano no Pix) é calculado por apply_checkout_payment na API.
  assert.match(provisioning, /checkoutApi\(getLottiApi\(\)\)\.provisionOrder/);
});
