/**
 * CRÉDITO DO GEMINI (24/12, dono). O pré-pago zerou na noite de 23/12: o texto do WhatsApp seguiu pelo Claude, mas a
 * transcrição de áudio só existe no Gemini, e dois clientes ouviram que o áudio "chegou sem som". Ninguém foi avisado.
 * Aqui: reconhece a falta de crédito, avisa o dono no celular (central de alertas, uma vez por ocorrência) e traduz o erro
 * do Google para a equipe. O Google não informa o saldo pela chave: o aviso sai na primeira recusa, não antes dela.
 * Roda no Edge e no Node.
 */
import { registrarAlerta } from './_alertas.js';

export const PAGINA_CREDITO = 'https://aistudio.google.com/projects';
/** Nome da verificação no health-check. A chave do alerta é a mesma dos dois lados: crédito de volta fecha o aviso. */
export const NOME_CHECK_CREDITO = 'Gemini — crédito';

/** A recusa é por falta de crédito? 429 é limite de uso, não saldo. Puro. */
export function semCreditoGemini(status, corpo = '') {
  return Number(status) === 402 || /prepayment credits|credits are depleted/i.test(String(corpo));
}

const PAUSA_MS = 30 * 60000;
let ultimoAviso = 0; // por instância: a central já segura a repetição, isto poupa chamada ao banco

/** Avisa o dono se a recusa foi por falta de crédito. Nunca lança; devolve se registrou agora. */
export async function avisarSeSemCredito(status, corpo = '', agora = Date.now()) {
  if (!semCreditoGemini(status, corpo) || agora - ultimoAviso < PAUSA_MS) return false;
  ultimoAviso = agora;
  try {
    const r = await registrarAlerta({
      chave: `health:${NOME_CHECK_CREDITO}`, origem: 'gemini', nivel: 'critico', titulo: 'O crédito do Gemini acabou',
      detalhe: `Áudios e documentos do WhatsApp não são lidos, e a pesquisa de mercado passa para o Claude. Recarregue em ${PAGINA_CREDITO}`,
      link: PAGINA_CREDITO,
    });
    if (!r.registrado) ultimoAviso = 0; // não gravou: a próxima recusa tenta de novo
    return !!r.registrado;
  } catch (e) {
    ultimoAviso = 0;
    console.error('[credito-gemini] aviso não registrado:', e?.message || e);
    return false;
  }
}

/** Motivo da falha de transcrição em português, para o painel da equipe. Puro. */
export function motivoLegivel(bruto) {
  const t = String(bruto || '').replace(/^transcrição falhou:\s*/i, '').trim();
  if (!t) return '';
  const status = Number(/Gemini HTTP (\d{3})/.exec(t)?.[1] || 0);
  if (semCreditoGemini(status, t)) return 'o crédito do Gemini acabou. Recarregue no Google AI Studio e transcreva de novo.';
  if (status === 429) return 'o limite de uso do Gemini foi atingido. Tente de novo em alguns minutos.';
  if (status >= 500) return 'o Gemini está fora do ar. Tente de novo em alguns minutos.';
  if (/timeout|aborted/i.test(t)) return 'o serviço demorou demais para responder. Tente de novo.';
  return t.slice(0, 200);
}
