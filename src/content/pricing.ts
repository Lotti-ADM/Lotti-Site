import {
  Building2,
  Crown,
  Gauge,
  Headphones,
  Rocket,
} from "lucide-react";
import { officialPlans, planCodes, capacityLabel } from "@/content/plans";

export const pricingCopy = {
  title: "Sua plataforma e o primeiro atendimento no mesmo plano",
  subtitle:
    "Escolha uma franquia de leads atendidos pela IA. O agente entende a procura e organiza as informações; o corretor busca os imóveis e conduz a negociação.",
  highlightBadge: "PARA QUEM ESTÁ CRESCENDO",
  faqTitle: "Perguntas frequentes",
  ctaFinal: {
    title: "Escolha a estrutura certa para a sua operação.",
    subtitle: "Cartão com cobrança mensal ou Pix anual, processados pelo Asaas.",
    cta: "Assinar agora",
  },
} as const;

const planIcons = {
  essencial: Rocket,
  profissional: Crown,
  imobiliaria: Building2,
} as const;

export const plansData = planCodes.map((code) => ({
  ...officialPlans[code],
  icon: planIcons[code],
  highlighted: code === "profissional",
  cta: "Assinar agora",
}));

export const comparisonCategories = [
  { key: "capacidade", label: "Capacidade", icon: Gauge },
  { key: "atendimento", label: "Atendimento", icon: Headphones },
] as const;

export const comparisonFeatures = [
  ...[
    ["Leads atendidos pela IA / mês", "attendedLeads"],
    ["Imóveis ativos", "properties"],
    ["Contratos de aluguel ativos", "rentalContracts"],
    ["Fachadas Inteligentes", "facades"],
    ["Gerações ou análises de contrato com IA / mês", "aiContracts"],
  ].map(([label, key]) => ({
    category: "capacidade", label,
    ...Object.fromEntries(planCodes.map(code => [code, capacityLabel(officialPlans[code].capacity[key as keyof typeof officialPlans.essencial.capacity])])),
  })) as Array<{ category: string; label: string; essencial: string; profissional: string; imobiliaria: string }>,
  { category: "atendimento", label: "Preço", essencial: "R$ 199/mês ou R$ 1.990/ano", profissional: "R$ 349/mês ou R$ 3.490/ano", imobiliaria: "A partir de R$ 1.244/mês" },
  { category: "atendimento", label: "Suporte", essencial: "Por e-mail", profissional: "Prioritário", imobiliaria: "Prioritário" },
  { category: "atendimento", label: "Onboarding", essencial: "Não incluído", profissional: "Não incluído", imobiliaria: "Orientado" },
];

// Pedido do gestor (08/12): só as cinco de maior impacto. Respostas curtas (até 3 linhas no celular).
export const pricingFAQ = [
  { question: "O agente de IA está incluído no preço?", answer: "Sim. Todo plano inclui a franquia de IA: 100 leads/mês no Atende, 250 no Completo e 600 no White Label, após validação." },
  { question: "O agente serve para compra e aluguel?", answer: "Sim. O agente pergunta se a pessoa quer comprar ou alugar e adapta a conversa: região, orçamento, tipo de imóvel e prazo." },
  { question: "E se o interessado quiser falar com o corretor?", answer: "Ele pode pedir atendimento humano. Você recebe o resumo do que já foi conversado e continua sem repetir perguntas." },
  { question: "Posso cancelar a assinatura quando quiser?", answer: "No mensal, sim: sem multa e com acesso até o fim do mês pago. No anual, a renovação para e o acesso segue até os 12 meses." },
  { question: "Como funciona a garantia de reembolso (7 dias)?", answer: "Se pedir em até 7 dias corridos após a contratação, devolvemos 100% do valor, pelo WhatsApp ou e-mail de suporte." },
] as const;
