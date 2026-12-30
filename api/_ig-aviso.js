/**
 * Aviso no celular do dono quando alguém questiona os números de um caso do vídeo (29/12, dono: "direcionar para mim e
 * me sinalize"). A classe não é autônoma: o rascunho espera por ele, e sem aviso ficava parado em /admin/instagram.
 */
import { avisarNoCelular } from './_push-equipe.js';
import { registrarAlerta } from './_alertas.js';

export const CLASSE_QUE_AVISA = 'analise_de_caso';
export const TELA = '/#/admin/instagram';
const uma = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };

/** Só comentário desta classe com rascunho esperando o dono. Puro. */
export const deveAvisar = (linha) => linha?.classe === CLASSE_QUE_AVISA && linha.acao === 'rascunho' && linha.origem === 'comentario';

/** O celular corta em 180 caracteres: o comentário primeiro, e o começo da sugestão no que sobrar. Puro. */
export function montarAviso({ linha, item }) {
  const sugestao = uma(linha.texto_sugerido, 75);
  return {
    title: `💬 ${item?.username ? `@${uma(item.username, 30)}` : 'Alguém'} questionou um caso seu`,
    body: `"${uma(item?.texto, 85)}"${sugestao ? ` Sugestão: ${sugestao}` : ' Sem sugestão pronta.'}`,
    url: TELA,
    tag: `ig-${linha.mid_origem}`,
  };
}

/** Avisa e nunca derruba o cron. Sem nenhum aparelho alcançado, vai para a central de alertas (resumo por e-mail). */
export async function avisarAnaliseDeCaso({ linha, item, sb }, d = { push: avisarNoCelular, alerta: registrarAlerta }) {
  if (!deveAvisar(linha)) return null;
  const aviso = montarAviso({ linha, item });
  try {
    const admins = (await sb('perfis?role=eq.admin&ativo=is.true&select=id')) || [];
    const p = await d.push(admins.map((a) => a.id), aviso);
    if (p?.enviados > 0) return 'celular';
    console.warn('[ig-aviso] sem celular, vai para a central:', p?.motivo || 'push não entregue');
  } catch (e) { console.error('[ig-aviso] push falhou, vai para a central:', e?.message || e); }
  try {
    const r = await d.alerta({ chave: `ig:caso:${linha.mid_origem}`, origem: 'instagram', nivel: 'agir', titulo: aviso.title, detalhe: aviso.body, link: TELA });
    return r?.registrado ? 'central' : 'nenhum';
  } catch (e) { console.error('[ig-aviso] o aviso não saiu por nenhum canal:', e?.message || e); return 'nenhum'; }
}
