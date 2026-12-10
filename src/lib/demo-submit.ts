import type { DemoFormState } from "@/app/actions/schedule-demo";

type Deps = {
  send: (prev: DemoFormState, data: FormData) => Promise<DemoFormState>;
  push: (event: string) => void;
  erro: string;
};

/**
 * Envio do formulário de demonstração no cliente.
 * - Trava síncrona (`reservar`, chamada no clique): o `pending` do React só
 *   muda no próximo render e o useActionState enfileira a segunda chamada,
 *   então dois cliques rápidos mandavam dois e-mails.
 * - Falha de rede ao chamar a server action vira mensagem; sem isso o React
 *   relança o erro no error boundary e a página perde o que foi digitado.
 * - Conversão só no sucesso real: o honeypot também devolve "success".
 */
export function createDemoSubmitter({ send, push, erro }: Deps) {
  let enviando = false;
  const reservar = () => {
    if (enviando) return false;
    enviando = true;
    return true;
  };
  const enviar = async (prev: DemoFormState, data: FormData): Promise<DemoFormState> => {
    try {
      const state = await send(prev, data);
      if (state.status === "success" && !String(data.get("empresa") ?? "").trim()) push("lead_demo");
      return state;
    } catch {
      return { status: "error", message: erro };
    } finally {
      enviando = false;
    }
  };
  return { reservar, enviar };
}
