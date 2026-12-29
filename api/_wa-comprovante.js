/**
 * COMPROVANTE DA COMPRA (24/12, dono): "encaminha o link de pagamento e pede um print do comprovante… o print é apenas para registro na
 * conversa, para saber se comprou ou não; o que libera o conteúdo de fato é a compensação do pagamento". Quem recebeu o link de venda e
 * manda a foto do comprovante ouve que foi registrado, e a equipe é avisada com a situação REAL do pagamento no banco. Nada aqui libera acesso.
 */
import { RE_LINK_VENDA } from './_wa-venda.js';

const JANELA_MS = 7 * 86400e3;
const PAGANTES = /^(top2|assessorado|clube|combo|veiculos)(_anual)?$/;
const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// 29/12, dono: sem compra no banco, nunca dizer que o comprovante ou o pagamento foi recebido. O texto vale também se a leitura da foto errar.
export const TEXTO_REGISTRADO = 'Recebi a sua imagem. O pagamento ainda não aparece aqui no sistema, então não consigo confirmar a compra por ela.\n\nSe você já pagou, o acesso é liberado automaticamente assim que o pagamento for compensado. Se precisar de algo, é só me chamar por aqui.';
export const TEXTO_CONFIRMADO = 'Recebi o seu comprovante, obrigado! O pagamento já consta como confirmado e o seu acesso está liberado.\n\nSe tiver qualquer dificuldade para entrar, me avisa por aqui.';

/** Quando saiu o link de venda mais recente (ms), ou null. `enviadas` = [{ texto, criado_em }]. Puro. */
export function linkDeVendaEm(enviadas = [], agora = Date.now()) {
  const t = enviadas.filter((m) => RE_LINK_VENDA.test(String(m.texto || ''))).map((m) => Date.parse(m.criado_em)).filter((x) => agora - x < JANELA_MS);
  return t.length ? Math.max(...t) : null;
}

/** Trata a foto/PDF `m` se for comprovante de uma compra oferecida aqui. false = não é o caso, segue o fluxo dos documentos. */
export async function tratarComprovanteDeCompra({ m, userId, ler, gravar, lerArquivo, enviar, avisar, temOperacao }) {
  const enviadas = await ler(`wa_mensagens?telefone=eq.${encodeURIComponent(m.telefone)}&direcao=eq.enviada&criado_em=lt.${encodeURIComponent(m.criado_em)}&select=texto,criado_em&order=criado_em.desc&limit=30`);
  const desde = linkDeVendaEm(enviadas || []);
  // Quem tem arremate ou cartório em andamento manda comprovante de parcela: continua no fluxo que pergunta de qual operação é.
  if (!desde || (userId && await temOperacao(userId))) return false;
  const leitura = await lerArquivo(m);
  // Sem valor lido não é prova de pagamento (28/12): uma das 56 fotos da Juçara virou "recebi o seu comprovante" sem ela ter pago.
  if (leitura?.tipo !== 'comprovante_pagamento' || !(Number(leitura.valor) > 0)) return false;
  let pago = false;
  if (userId) {
    const [compras, perfis] = await Promise.all([
      ler(`compras_produtos?user_id=eq.${userId}&status=eq.ativo&pago_em=gte.${encodeURIComponent(new Date(desde).toISOString())}&select=id&limit=1`),
      ler(`perfis?id=eq.${userId}&select=role`)]);
    pago = !!compras?.length || PAGANTES.test(perfis?.[0]?.role || '');
  }
  const situacao = pago ? 'pagamento confirmado' : 'aguardando a compensação';
  const valor = ` de ${brl(leitura.valor)}`;
  // Webhook e cron podem ver a mesma foto juntos: só quem marcou responde.
  const pega = await gravar('PATCH', `wa_mensagens?id=eq.${m.id}&midia_arquivado_em=is.null&select=id`,
    { midia_arquivado_em: new Date().toISOString(), midia_destino: `comprovante de compra${valor} (${situacao})` }, 'return=representation');
  if (!pega?.length) return true;
  await enviar(m.telefone, pago ? TEXTO_CONFIRMADO : TEXTO_REGISTRADO);
  try {
    const [[conv], admins] = await Promise.all([ler(`wa_conversas?telefone=eq.${encodeURIComponent(m.telefone)}&select=nome,chamado_id`), ler('perfis?role=eq.admin&ativo=eq.true&select=id')]);
    const [ch] = conv?.chamado_id ? await ler(`chamados?id=eq.${conv.chamado_id}&select=atendente_id`) : [];
    const r = await avisar([ch?.atendente_id, ...(admins || []).map((x) => x.id)].filter(Boolean), {
      title: `🧾 ${String(conv?.nome || 'Contato').slice(0, 60)} mandou o comprovante${valor}`, body: pago ? 'Pagamento confirmado, acesso liberado.' : 'O pagamento ainda não consta no sistema. O acesso sai na compensação.',
      url: '/atendimento/#/atendimento', tag: `wa-comprovante-${conv?.chamado_id || m.id}`,
    });
    if (!r?.enviados) console.warn('[wa-comprovante] aviso não chegou ao celular:', r?.motivo || 'motivo desconhecido');
  } catch (e) { console.warn('[wa-comprovante] equipe não avisada (a pessoa foi respondida):', e?.message || e); }
  return true;
}
