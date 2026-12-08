# Spec: LP — textos curtos, FAQ com 5, formulário de demonstração e CNPJ — V1

Status: implementada (08/12). Ajuste do Rafael depois da prévia: lead do hero em 3 linhas no celular; respostas do FAQ mais completas, 4 linhas a 390 px (pedido dele, acima do limite de 3 do card).
Repositório: Lotti-Site (pedido explícito do Rafael em 08/12). Nada sobe: prova só em localhost.

## Objetivo
Pedidos do gestor (vídeo 03:43–04:52) + rodapé:
1. Parágrafos das seções "De uma mensagem solta…", "Entre uma visita e outra…" e "Da primeira mensagem ao resumo…" com no máximo 3 linhas a 390 px; tirar o aviso "Exemplo ilustrativo…" e o texto auxiliar.
2. FAQ com exatamente 5 perguntas (home, /planos e JSON-LD), acordeão fechado e acessível por teclado.
3. Botão "Quero conhecer a Lotti" (etapa 4): reproduzir, corrigir o que estiver quebrado, erro claro com nova tentativa, sem duplo envio, evento de conversão.
4. Tirar o CNPJ do rodapé e dos Termos.

## Decisões do Rafael (08/12)
- Lead continua indo por e-mail (Resend, `src/app/actions/schedule-demo.ts:129-203`); integração com a API da plataforma fica fora.
- Conversão: `window.dataLayer.push({ event: "lead_demo" })` no sucesso, sem script de terceiro.
- CNPJ sai do rodapé (`Footer.tsx:135`, `landing.ts:302`) e dos Termos (`termos/page.tsx:60-61`).
- FAQ: "as de mais impacto" → escolha abaixo, a mesma lista nas duas páginas e no schema.

## Suposições (corrija se errado)
1. "Texto auxiliar correspondente" = a frase de `AgentExample.tsx:100` ("O atendimento é preparado… depende de configuração e validação"). O botão "Conversar sobre minha operação" fica.
2. Os limites de 3 linhas valem também para as bolhas do chat e o "Próximo passo" (o card pede conferir o chat no celular).
3. O "Selo" de 3 linhas é medido no navegador a 390 px (`getClientRects`/altura ÷ line-height), não por contagem de caracteres.
4. Sem Playwright no projeto; adicionar dependência é "perguntar antes". Proposta: teste de ponta a ponta feito no painel do navegador (localhost) e registrado; testes automáticos via `node --test` para a server action e para o cliente do formulário.

## Fatias

### F1 — Textos e aviso (≤ 4 arquivos)
Arquivos: `src/components/site/AgentExample.tsx`, `src/content/landing.ts`, `tests/visual-brand.test.mjs`.
Textos propostos:
- A, lead: "Perguntas certas ajudam o interessado a explicar o que precisa e mostram ao corretor por onde começar."
- A, bolhas: "Procuro apartamento para alugar, com dois quartos." / "Qual região você prefere? E até quanto por mês, com condomínio?" / "Centro, até R$ 2.800 no total. Preciso de vaga e quero mudar em até dois meses." / "Entendi: dois quartos, uma vaga e até R$ 2.800 com condomínio, no centro. Vou passar isso ao corretor."
- A, próximo passo: "Confirmar detalhes, buscar imóveis e apresentar as opções. A negociação continua com você."
- A: remover `:42` (aviso) e o texto de `:100`.
- B, lead: "Enquanto você está em visita, o agente conduz a conversa inicial e organiza a necessidade antes de você assumir."
- C, passos: "Defina canal, perguntas e quando passar a conversa ao corretor. A ativação vem após a validação." / "O agente pergunta sobre compra ou aluguel, região, orçamento e características, em linguagem simples." / "As respostas viram um perfil com preferências, prazo e pontos a confirmar." / "Com o contexto, o corretor busca imóveis, confirma detalhes e combina os próximos passos."
Aceite: nenhum parágrafo dessas 3 seções > 3 linhas a 390 px (medido); `grep -ri "exemplo ilustrativo" src` vazio e ausente do HTML do `next build`; sem buraco nem corte a 390 px e 1280 px.
Teste: `tests/visual-brand.test.mjs` ganha caso "sem 'Exemplo ilustrativo' no HTML" (vermelho antes).

### F2 — FAQ com 5 (≤ 3 arquivos)
Arquivos: `src/content/pricing.ts`, `tests/visual-brand.test.mjs` (o JSON-LD em `StructuredData.tsx:97-108` já lê `pricingFAQ`).
As 5: "O agente de IA está incluído no preço?" · "O agente serve para compra e aluguel?" · "E se o interessado quiser falar com o corretor?" · "Posso cancelar a assinatura quando quiser?" · "Como funciona a garantia de reembolso (7 dias)?" — respostas reescritas para ≤ 3 linhas a 390 px, sem mudar o sentido jurídico (cancelamento e art. 49 do CDC).
Aceite: exatamente 5 itens em `/` e `/planos` e 5 `Question` no FAQPage; todos `aria-expanded="false"`; Tab/Enter/Espaço abrem e fecham (já é `<button>`, conferir no navegador).
Teste: caso novo contando 5 `F.0x` e 5 `"@type":"Question"` (vermelho antes).

### F3 — Formulário (≤ 4 arquivos)
Arquivos: `src/components/ui/DemoForm.tsx`, `src/app/actions/schedule-demo.ts` (só se a reprodução mostrar defeito), teste novo `tests/demo-form.test.ts`, `package.json` (script de teste).
Passos: reproduzir no localhost a 390 px e 1280 px (com `RESEND_API_KEY` ausente e com fetch do Resend simulado) antes de editar — o mapeamento mostra que `add6fdf` já corrigiu a causa provável (campos limpos pelo React 19, envio vazio).
Mudanças previstas:
- Erro de rede/servidor (a server action rejeita ou o Resend falha): mensagem clara "Não foi possível enviar agora. Tente de novo." com `role="alert"` e botão habilitado de novo; dados preservados.
- Erros por campo anunciados (`role="alert"`/`aria-describedby`).
- `dataLayer.push({ event: "lead_demo" })` só no sucesso real (não no honeypot).
- Duplo clique: manter `if (pending) return` + `disabled`; teste prova uma chamada só.
Aceite: preencher → e-mail enviado (fetch simulado) e tela de sucesso; erro de rede → mensagem + nova tentativa funciona; 2 cliques → 1 envio; `dataLayer` recebe 1 evento.
Teste: `tests/demo-form.test.ts` com a server action e fetch simulado (vermelho antes onde houver mudança); ponta a ponta manual no painel do navegador, registrado.

### F4 — CNPJ (≤ 3 arquivos)
Arquivos: `src/content/landing.ts`, `src/components/site/Footer.tsx`, `src/app/termos/page.tsx`, `tests/visual-brand.test.mjs:323-339` (hoje EXIGE o CNPJ; passa a exigir a ausência).
Aceite: "64.279.344" fora de `src` e do HTML do build; Termos dizem "Lotti, doravante denominada…"; e-mail e telefone continuam.

## Comandos
- Dev: `npm run dev` (localhost:3000, via `.claude/launch.json` + preview).
- Testes, um por vez: `node --test tests/visual-brand.test.mjs`, `node --import tsx --test tests/demo-validation.test.ts`, `node --import tsx --test tests/demo-form.test.ts`.
- Tipos: `npx tsc --noEmit`. Lint: `npx eslint <arquivos tocados>`.

## Fronteiras
- Sempre: teste vermelho antes; medida a 390 px e 1280 px; nada de push/PR/deploy (Rafael quer ver em localhost).
- Perguntar antes: nova dependência (Playwright), qualquer mudança no destino do lead ou no Resend.
- Nunca: Asaas/checkout, plataforma, Railway.

## Fora de escopo (adiado)
- Criar o lead na API da plataforma (2 repositórios).
- GA4/Meta Pixel e banner de consentimento.
- Limite por IP em memória (some a cada deploy) e honeypot com autofill — riscos registrados, não tratados aqui.

## Casos sem cobertura automática
- Leitor de tela (manual — não verificado).
- Envio real ao Resend (só simulado; produção não é tocada).

## Adversarial (2 revisores) — respostas

Formulário (F3):
- ALTA rede caída entre navegador e servidor: a action rejeita e o React relança no error boundary (página some, dados perdidos). **Aceito**: `useActionState` recebe wrapper do cliente com try/catch → `{status:"error", message}`.
- ALTA duplo clique: `if (pending) return` lê o render anterior; dois submits rápidos passam. **Aceito**: trava síncrona por `useRef`, solta no `finally`.
- ALTA `node --test` não monta o componente; teste do DemoForm seria verde falso. **Aceito**: lógica do cliente vira função pura em `src/lib/demo-submit.ts` (`createDemoSubmitter({ send, push })`: trava, mapeamento de erro, evento) testada com `node --test`; ponta a ponta no painel do navegador com evidência.
- MÉDIA honeypot devolve o mesmo sucesso: **Aceito**: o cliente só dispara `lead_demo` com `empresa` vazio; push em efeito com guarda por ref (StrictMode).
- MÉDIA fetch ao Resend sem timeout prende "Enviando…": **Aceito**: `AbortSignal.timeout(10_000)` em `schedule-demo.ts:129`.
- MÉDIA rate limit com IP "unknown" junta todos: **Recusado nesta tarefa** (exige conferir cabeçalho no Railway = produção); registrado em Fora de escopo.
- BAIXA erros do servidor de etapas escondidas e mensagem que persiste: **Aceito** mesclar `state.fieldErrors` e limpar o erro geral ao editar (mesmo arquivo).

Textos/FAQ/CNPJ:
- ALTA ressalva "agente em implantação" sumiria: **Aceito**: resposta "IA incluída no preço?" mantém "ativação após configuração e validação com a equipe Lotti"; passo C já mantém.
- ALTA informação que só existe no FAQ (excedente sem cobrança automática, o que é lead atendido, acesso só pelo e-mail do checkout, agente não inventa preço): **Pergunta ao Rafael** (abaixo).
- MÉDIA cancelamento: **Aceito**: manter "plano mensal no cartão" + "anual: veja a política de cancelamento"; garantia mantém "7 dias corridos", art. 49 e canal.
- MÉDIA Termos sem CNPJ: **Aceito** redação "pela **Lotti**, doravante denominada **Contratada**"; razão social é pergunta ao Rafael.
- MÉDIA testes: só a linha 333 vira `doesNotMatch`; contador do JSON-LD casa com o formato real serializado. **Aceito**.
- BAIXA tom: **Aceito** "pode conduzir" no lead B e "podem ajudar" no lead A; rótulo curto "Exemplo" no card do chat **não** entra (o gestor pediu tirar o aviso) — fica a critério do Rafael.

## Perguntas abertas
- FAQ: /planos fica com as mesmas 5 (perdendo excedente, lead atendido, acesso por e-mail) ou /planos mantém as 17 e só a home fica com 5?
- Termos: colocar a razão social no lugar do CNPJ, ou só "Lotti"?
- Os textos propostos em F1/F2 estão bons ou quer ajustar a redação?
