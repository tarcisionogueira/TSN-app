/**
 * Aquisição acompanhada pelo WhatsApp — fase 5 do "BidPro assessor pelo WhatsApp" (12/12, dono): habilitação no
 * leiloeiro → lance → arrematação → registro.
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * A equipe marca a ETAPA na oportunidade aprovada (api/oportunidades-cliente.js, acao=etapa_aquisicao), com uma nota que
 * o cliente lê. O cliente PERGUNTA ("como está a habilitação?", "ganhamos o leilão?", "e o registro?") e recebe, de cada
 * imóvel em aquisição: a etapa, o que falta dele (documentos da habilitação) e o andamento do registro (casos +
 * cartorio_servicos). Nada dispara sozinho. Determinístico, sem IA: nunca promete prazo nem resultado.
 *
 * Documento que ele manda na conversa enquanto há etapa `habilitacao_documentos` vira usuario_docs (pessoal_outro,
 * pessoais/<cliente>/…) pelo arquivarMidiasWa de _wa-parcelas.js, e a equipe classifica no perfil dele.
 */
import { lerLista } from './_atendimento-canal.js';
import { imovelCurto, brl } from './_wa-parcelas.js';

const BASE = 'https://www.bidprobrasil.com.br';
export const RE_PEDE_ANDAMENTO = /\bandamento\b|\bhabilita[çc]|\bganhamos\b|\barrematamos\b|\bresultado\s+do\s+leil|\bregistro\s+(?:do|da|de\s+meu|de\s+minha)\s+(?:im[óo]vel|casa|apartamento|terreno|matr[íi]cula)|\bcomo\s+(?:est[aá]|anda|ficou|foi)\s+(?:o\s+|a\s+|meu\s+|minha\s+)?(?:leil[ãa]o|lance|compra|aquisi[çc][ãa]o|processo|habilita)/i;

export const ETAPAS = {
  habilitacao_documentos: 'Habilitação no leiloeiro: aguardando seus documentos',
  habilitacao_enviada: 'Habilitação enviada ao leiloeiro, aguardando a aprovação dele',
  habilitado: 'Você está habilitado no leilão',
  habilitacao_recusada: 'O leiloeiro recusou a habilitação',
  lance_dado: 'Lance dado no leilão, aguardando o resultado',
  arrematado: 'Arrematado!',
  nao_arrematado: 'Não arrematado',
};

/** O que a habilitação pede do cliente. `outro` = recebido pelo WhatsApp e ainda não classificado pela equipe. */
const DOCS = [
  { rotulo: 'documento com foto e CPF (RG ou CNH)', tipos: ['pessoal_rg_cnh', 'pessoal_cpf'] },
  { rotulo: 'certidão de casamento ou de nascimento', tipos: ['pessoal_certidao'] },
  { rotulo: 'comprovante de residência', tipos: ['pessoal_comprovante_residencia'] },
];
export async function docsHabilitacao(userId) {
  const docs = await lerLista(`usuario_docs?user_id=eq.${userId}&tipo=like.pessoal_*&select=tipo&limit=100`);
  const tem = new Set(docs.map((d) => d.tipo));
  return { faltam: DOCS.filter((d) => !d.tipos.some((t) => tem.has(t))).map((d) => d.rotulo), aConferir: docs.filter((d) => d.tipo === 'pessoal_outro').length };
}

/** Oportunidade do cliente esperando documento da habilitação (para o arquivamento de mídia). */
export async function habilitacaoAberta(userId) {
  const [o] = await lerLista(`oportunidades_selecionadas?cliente_id=eq.${userId}&status=eq.aprovada&etapa_aquisicao=eq.habilitacao_documentos&select=id,imovel_id,selecionada_por,etapa_por,retrato&order=etapa_em.desc&limit=1`);
  return o || null;
}

const dataBR = (d) => (d ? new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '');
const ROT_CARTORIO = { aguardando_pagamento: 'cobrança do registro em aberto', custas_cobradas: 'custas do cartório em aberto', pago: 'pago, pedido sendo feito', liberado: 'pago, a equipe vai protocolar', protocolado: 'protocolado no cartório', custas_pagas: 'custas pagas, aguardando o cartório', concluido: 'concluído' };

function linhaRegistro(caso, servicos) {
  if (caso?.registro_em) return `Registro: concluído em ${dataBR(caso.registro_em)}.`;
  const s = servicos.find((x) => x.tipo === 'registro' && (String(x.imovel_id) === String(caso?.imovel_id) || (caso && x.caso_id === caso.id)));
  if (s) return `Registro no cartório: ${ROT_CARTORIO[s.status] || s.status}.`;
  return 'Registro: começa depois da carta (ou auto) de arrematação e do pagamento do ITBI; a equipe avisa o que precisar de você.';
}

/** O cliente perguntou pelo andamento. true = respondeu; false = não há aquisição (a IA segue). */
export async function mostrarAndamentoWa({ perfil, msgs, enviarTexto }) {
  if (!perfil?.id || !msgs.some((m) => RE_PEDE_ANDAMENTO.test(String(m.texto || '')))) return false;
  const desde = new Date(Date.now() - 180 * 864e5).toISOString();
  const [ops, casos, servicos, auts] = await Promise.all([
    lerLista(`oportunidades_selecionadas?cliente_id=eq.${perfil.id}&status=eq.aprovada&decidida_em=gt.${encodeURIComponent(desde)}&select=id,imovel_id,retrato,etapa_aquisicao,etapa_em,etapa_nota,valor_arrematado,teto_proposto&order=decidida_em.desc&limit=5`),
    lerLista(`casos?cliente_id=eq.${perfil.id}&concluido_em=is.null&select=id,imovel_id,imovel_endereco,arrematado_em,posse_em,registro_em&order=created_at.desc&limit=5`),
    lerLista(`cartorio_servicos?cliente_id=eq.${perfil.id}&tipo=eq.registro&select=id,tipo,status,imovel_id,caso_id&order=criado_em.desc&limit=5`),
    lerLista(`autorizacoes_lance?cliente_id=eq.${perfil.id}&revogada_em=is.null&select=oportunidade_id,valor_maximo`),
  ]);
  if (!ops.length && !casos.length) return false;
  const docs = ops.some((o) => o.etapa_aquisicao === 'habilitacao_documentos') ? await docsHabilitacao(perfil.id) : null;
  const blocos = [];
  const casosUsados = new Set();
  for (const o of ops) {
    const caso = casos.find((c) => String(c.imovel_id) === String(o.imovel_id));
    if (caso) casosUsados.add(caso.id);
    const aut = auts.find((a) => a.oportunidade_id === o.id);
    const l = [`🏠 ${imovelCurto(o.retrato?.lote || {})}`];
    if (!o.etapa_aquisicao) {
      l.push(aut ? `Lance autorizado até ${brl(aut.valor_maximo)}. A equipe vai iniciar a sua habilitação no leiloeiro.`
        : o.teto_proposto ? 'Falta a sua autorização de lance. Escreva "autorizar lance" para ver o valor proposto.'
          : 'Aprovado por você; a equipe está na análise jurídica e vai propor o valor máximo do lance.');
    } else {
      l.push(`${ETAPAS[o.etapa_aquisicao]}${o.etapa_aquisicao === 'arrematado' && o.valor_arrematado ? ` por ${brl(o.valor_arrematado)}` : ''} (${dataBR(o.etapa_em)}).`);
      if (o.etapa_nota) l.push(String(o.etapa_nota).slice(0, 300));
      if (o.etapa_aquisicao === 'habilitacao_documentos' && docs) {
        if (docs.faltam.length) l.push(`Faltam: ${docs.faltam.join('; ')}. Mande a foto ou o PDF aqui mesmo, um por mensagem.`);
        else l.push('Seus documentos estão conosco; a equipe está conferindo.');
        if (docs.aConferir) l.push(`${docs.aConferir} documento(s) recebido(s) por aqui aguardando a conferência da equipe.`);
      }
      if (o.etapa_aquisicao === 'arrematado') l.push(linhaRegistro(caso, servicos));
    }
    blocos.push(l.join('\n'));
  }
  for (const c of casos.filter((x) => !casosUsados.has(x.id) && x.arrematado_em)) {
    blocos.push([`🏠 ${(/atribu[íi]da pela equipe/i.test(c.imovel_endereco || '') || !c.imovel_endereco ? 'Seu imóvel arrematado' : String(c.imovel_endereco).slice(0, 80))}`, `Arrematado em ${dataBR(c.arrematado_em)}.`, linhaRegistro(c, servicos),
      ...(c.posse_em ? [`Posse: ${dataBR(c.posse_em)}.`] : [])].join('\n'));
  }
  if (!blocos.length) return false;
  await enviarTexto(`${blocos.join('\n\n')}\n\nDocumentos e detalhes ficam no app: ${BASE}/#/`);
  return true;
}
