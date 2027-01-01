/**
 * /api/whatsapp-responder — a IA que RESPONDE no WhatsApp oficial (receptivo).
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * Acordado pelo `whatsapp-webhook.js` a cada mensagem (latência de segundos) e por cron de
 * 5 min (rede de segurança). Lê `wa_mensagens` pendentes, agrupa por conversa e responde UMA
 * vez cobrindo tudo que a pessoa mandou em sequência.
 *
 * O AGENTE É O MESMO DO CHAT DO SITE (`responderSuporte` em chat-suporte.js, canal
 * 'whatsapp'): mesmas regras de privacidade, mesmos planos, mesmo marcador de escalar. Não
 * existe "IA do WhatsApp" separada para divergir da do site.
 *
 * QUANDO NÃO RESPONDE (e grava o PORQUÊ em `resposta_erro`, nunca some calado):
 *  - `WA_BOT_ATIVO` ≠ '1'      → dormente: não reivindica nada, só conta a fila;
 *    EXCETO o MODO TESTE (10/12, dono: "já ir treinando meu robô"): `WA_BOT_TESTE` = lista de
 *    telefones (só dígitos, separados por vírgula, definida no painel da Vercel — telefone é dado
 *    pessoal e o repo é público). Com o bot desligado e a lista preenchida, a IA responde SÓ a
 *    esses números; a mensagem de qualquer outro fica 'pendente', intocada, como no dormente.
 *  - humano assumiu (`ia_pausada_ate` no futuro: escalou, ou a equipe respondeu pelo app; ou o
 *    chamado está assumido/esperando atendente) — a mensagem fica 'ignorada' com o marcador
 *    'aguardando humano' e, 30 min sem NENHUMA resposta depois dela, a IA retoma (10/12);
 *  - fora da janela de 24 h da última mensagem da pessoa (a Meta só aceita modelo aprovado).
 *
 * ESCALAR ([[ESCALAR]]/[[BUG]] do agente): a resposta sai (o agente avisa que um especialista
 * vai responder), a IA PAUSA 12 h naquela conversa, o ATENDENTE do chamado (padrão: app_config
 * 'wa_atendente_padrao') recebe push no celular e o dono recebe e-mail com o telefone e a
 * última mensagem. Lead que vira QUENTE também gera push (10/12) — ele responde pelo app WhatsApp Business (coexistência) e o echo mantém a
 * pausa viva.
 *
 * ENVS (nomes, nunca valores): WA_BOT_ATIVO, WA_BOT_TESTE, WA_TOKEN (token permanente de usuário do sistema),
 * WA_PHONE_NUMBER_ID, CLAUDE_KEY, CRON_SECRET, ADMIN_ALERT_EMAIL (opcional).
 */
export const config = { runtime: 'nodejs', maxDuration: 60 };

import { guardarMidiasRecentes } from './_wa-midia.js';
import { nomePlano } from '../src/utils/nomePlano.js';
import { cartaoCursoParcelado } from '../src/utils/taxaHonorario.js';
import { textoDiretrizes, SELECT_ATIVAS } from './_ia-diretrizes.js';
import { planoCompleto } from './_conhecimento-leilao.js';
import { criarContaPeloWhatsapp } from './_wa-conta.js';
import { isCronAuthorized } from './_auth.js';
import { responderSuporte } from './chat-suporte.js';
import { enviarEmail } from './_email.js';
import { avisarNoCelular, atendentePadraoWa } from './_push-equipe.js';
import { lerAvaliacao, gravarAvaliacao, palestraAvaliada, textoPosAvaliacao, situacaoDaCritica, garantirConviteDaCritica, garantirOfertaDoElogio, retomadaDaPalestra, PEDE_COMENTARIO, OFERTA_POS_NOTA } from './_palestra-avaliacao.js';
import { comandoCoprodutor, lancamentoAtual } from './_lancamento.js';
import { lembrarPalestraWa } from './_palestra-lembrete-wa.js';
import { jaRetomada, ultimaChance, toqueRecente, lembradaDoEvento, humorDaPessoa, caminhoDaRetomada, horarioEmAberto, assuntosSabidos, instrucaoRetomada, motivoRecusa, faltaProximoPasso, foraDoCaminho, textoProntoDoCaminho, cabeEspecialista, passouOferta, depoisDoNao, semTerceiraOferta } from './_wa-retomada.js';
import { textoQuemE, naoReconheceu, instrucaoReconhecer, semDesconhecer } from './_wa-reconhecer.js';
import { linkIndividual } from './_sala-link.js';
import { lerSala, enviarSalaWa, RE_SEM_LINK, textoSalaParaIa, TIPO_LINK_SALA } from './_palestra-sala-wa.js';
import { nomeDeTratamento, quandoPerto, tituloCurto, soConfirmou, nomeDaConversa, limparEscolhido, jaPerguntouNome } from './_wa-nome.js';
import { enviarComCorrecao } from './_wa-correcao.js';
import { garantirProdutoQueCabe, produtoQueCabe, semFrasesQueAfastam, textoProdutoQueCabe } from './_wa-oferta.js';
import { ABERTURA_ASSESSORIA, dossieSemSaude, pedidoDeParar, perfilSemSaude, rastrearLinks, revisarAntesDeEnviar, soFraseDaAssessoria, textoPrimeiraResposta } from './_wa-protecoes.js';
import { esperaElaEscolher } from './_wa-mal-entendido.js';
import { avisarLoteR1 } from './_lote-entrada.js';
import { ehAutomatica, falaDoAniversario, respostaDoAniversario, respostaDoBotao, soPediuVaga, textoChegada, BOTOES_OBJETIVO, ficouDevendo, catalogoComCondicao, condicaoVigente, dadoInventado, semTempoDasAulas, emailOpcional, entraPeloLink, RE_BUSCA_INVENTADA, textoHoraDeMostrar, textoTom, semProximoPasso, soAPergunta, soFechou, semInterrogatorio, RE_CONTATO_PROMETIDO } from './_wa-fluxo.js';
import { ofertasCampanhaAbertas } from './_wa-modelo-meta.js';
import { COLUNAS_PERFIL, conferirCapital, mesclarNoPerfil, perfilComReserva, perfilSemRecusado, reservaConhecida, resumoParaIa } from './_wa-dossie.js';
import { semMarcadores } from './_wa-agenda-marcador.js';
import { consultarAcervo, textoAcervoParaIa, eventosVigentes, lancamentosLidos, grupoVigente, linkBusca, lotesParaCliente, blocoLotes, idsJaEnviados, faixaDaBusca, respondeuFaixa, PERGUNTA_FAIXA, bairrosPreferidos } from './_wa-acervo.js';
import { encerrarEsquecidas, pediuLigacao, pedirLigacaoAutomatico, textoPedidoParaIa, graphLigacao, TEXTO_PEDIDO_ASSESSORIA, TEXTO_ORIENTACAO, TIPO_ORIENTACAO, soAceitouLigacao, depoisDoPedido } from './_wa-ligacao.js';
import { gravacoesDevidas, textoUltimaLigacao } from './_wa-ligacao-resumo.js';
import { pedidoRepetido, CORPO_REPETIDO } from './_pedido-unico.js';
import { transcreverAudiosPendentes, audioParaIa, corrigirSemSom, pedirPorEscrito, ehAudio } from './_wa-audio.js';
import { arrematesAtendidos, textoArremateParaIa, textoCartorioParaIa, entregarGuiaNaConversa, arquivarMidiasWa, RE_PEDIU_GUIA, RE_PEDIU_DOCS, entregarDocumentosNaConversa } from './_wa-parcelas.js';
import { tratarBotaoOportunidade, mostrarIndicacoesWa, RE_BOTAO_OPORTUNIDADE, RE_PEDE_INDICACOES } from './_oportunidade-wa.js';
import { pedirRelatorioWa, RE_PEDE_RELATORIO } from './_relatorio-wa.js';
import { tratarRespostaDocumento, notaDocumentoPendente } from './_wa-docs.js';
import { mostrarTetoWa, tratarBotaoTeto, RE_PEDE_TETO, RE_BOTAO_TETO } from './_teto-wa.js';
import { mostrarAndamentoWa, RE_PEDE_ANDAMENTO } from './_aquisicao-wa.js';
import { pendenciasDoAssessorado, textoPendenciasParaIa, textoPedidoPendencias, horaDePedir } from './_wa-pendencias.js';
import { lerReplay, lerEncontroAssessoria, textoEncontroAssessoria, textoReplayParaIa, disseSimAoConvite, naoViuNoConvite, PERGUNTA_LINK, respondeAoConviteDaIa } from './_wa-recuperacao.js';
import { encerradoPorDatas } from './_leilao-encerrado.js';
import { semPromoNaoPedida, segurarLinkVenda, respostaEsqueceuCancelar, avisarOfertaDaPalestra, dissePresente, textoVendaComPergunta, RE_LINK_VENDA, pedirComprovante } from './_wa-venda.js';
import { etapaNegociacao, instrucaoNegociacao, garantirNegociacao, PERGUNTA_NEGOCIACAO } from './_wa-negociacao.js';
import { pagoSemAcesso, avisarPagoSemAcesso } from './_wa-pago-sem-acesso.js';
import { registrarAlerta } from './_alertas.js';
import { roteiroSemIa } from './_sem-ia.js';
import { escaladaCabe, garantirConviteReuniao, destinoDoRepasse, disseRepasse, proximoDaReuniao, textoReuniaoEspecialista, textoArremateComProblema, garantirAgendaDoArremate, INSTRUCAO_REUNIAO } from './_wa-reuniao.js';
import { decidirPeloDossie, textoSemReuniao, comUltimoCaso, histDoChamado, arremateComProblema } from './_wa-qualificacao.js';
import { lerModoAgenda, agendaLigada, lerAgenda, textoAgendaParaIa, textoReuniaoMarcada, atalhoAgenda, executarAgenda, rodadaAgenda, limparTextoAgenda, corrigirDiaData, semPerguntas, soCancelar, avisarDonoAgenda, confirmarCombinadoPelaEquipe, TIPO_CONFIRMAR } from './_wa-agenda.js';
import { enviarTextoWhatsapp, enviarTextoOficial, regrasDoCanal, faltaParaEnviar, canaisProntos, canalDaConversa, mostrarDigitando } from './_whatsapp-envio.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const JANELA_MS = 24 * 3600 * 1000;
const PAUSA_ESCALADA_MS = 12 * 3600 * 1000;
const ORCAMENTO_MS = 45000;
const RETOMADA_LIGADA = true; // ligada em 23/12 (ok do dono) depois de seis ensaios sem envio; false desliga todas as retomadas automáticas
const ORCAMENTO_RETOMADA_MS = 35000; // cada retomada pode levar duas chamadas à IA; a função morre aos 60 s
// 10/12 (arena): humano conduz, mas a pessoa não fica sozinha — 30 min sem resposta, a IA retoma.
export const ESPERA_HUMANO_MS = 30 * 60000;
export const ESPERANDO = 'aguardando humano';
export const AVISO_RETOMADA = 'Desculpe a demora! Sigo com você por aqui.';

async function sb(method, path, body, prefer) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method,
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

// CATÁLOGO VIVO para a IA vender (01/10, dono: "foco em venda do sistema pago, na sequência os
// cursos (ainda não cadastrados) e e-books"). Lido do banco — planos_config e ebooks_admin — para a
// IA nunca citar preço velho ou produto que não existe. Cursos só entram quando houver ativo.
const SITE = 'https://www.bidprobrasil.com.br';
const UTM = 'utm_source=whatsapp&utm_medium=ia&utm_campaign=perpetuo';
// O app é HashRouter: `/planos` sem "#" cai na HOME (o rewrite manda tudo para o index.html). A
// rota vai depois do "#" e a UTM antes — `capturarMarketing` lê a query de antes do "#". Os links
// /p/ebook e /p/curso passam pelo og-share, que já redireciona para /#/p/... levando a query.
const brl = (v) => `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// Parcela do cartão calculada pelo cadastro (mesma conta do checkout): a ficha não guarda valor que envelhece.
function parcelaCurso(c) {
  const n = Number(c.cartao_parcelas) || 0;
  if (n < 2) return '';
  const p = cartaoCursoParcelado(c.preco, n, n, c.cartao_acrescimo_pct);
  return ` à vista ou até ${n}x de ${brl(p.parcela)} no cartão (total ${brl(p.total)})`;
}
export function montarCatalogoWa({ planos = [], ebooks = [], cursos = [], ofertas = [], entrada = null } = {}) {
  const linhas = [];
  // Bônus da turma vendidos avulsos (29/12, dono): quem leva a turma recebe todos; o avulso é só para quem pedir o tema ou a compra separada.
  const naTurma = new Set(cursos.filter((c) => ofertas.some((o) => o?.ficha_ia && String(o.produto_id) === String(c.id))).flatMap((c) => (c.bonus_produtos || []).map((b) => String(b.id))));
  const avulsos = new Set(cursos.flatMap((c) => (c.bonus_produtos || []).filter((b) => b.tipo === 'curso').map((b) => String(b.id))));
  const pro = planos.find((p) => p.plano_key === 'top2' && p.ativo);
  if (pro) linhas.push(`- PLANO ${pro.nome} (degrau abaixo da assessoria e do curso — ela mesma analisa os imóveis): ${brl(pro.preco)}/mês${pro.preco_anual ? ` ou ${brl(pro.preco_anual)}/ano` : ''} — IMÓVEIS E VEÍCULOS num plano só: relatórios de mercado e jurídico de cada imóvel, leiloeiro, pátio e relatório com FIPE de cada veículo, filtros, calculadora, a Revista BidPro todo mês e o Assessor de leilão com IA no WhatsApp completo. Link: ${SITE}/?${UTM}&utm_content=plano_pro#/planos?plano=top2`);
  // Oferta de entrada (30/12, dono): só aparece com o link aberto e no prazo. O servidor confere quem nunca assinou e o CPF.
  if (pro && entrada?.codigo && !entrada.lote_esgotado_em) linhas.push(`- INVESTIDOR PRO, PRIMEIRO MÊS POR ${brl(entrada.recorrente_preco)} (até ${quandoFecha(entrada.validade_ate)}${entrada.lote_vagas ? `, ou até acabarem as ${entrada.lote_vagas} vagas do ${entrada.lote_numero}º lote` : ''}; só para quem nunca assinou, no cartão): ${brl(entrada.recorrente_preco)} hoje e ${brl(pro.preco)} por mês a partir do segundo mês; no primeiro mês são até ${entrada.limite_relatorios} análises de cada tipo; cancela quando quiser, sem multa. Nas redes ela se chama PROMOÇÃO DE ANIVERSÁRIO: quem perguntar por esse nome está falando desta oferta. O aniversário é dos 9 anos do Tarcísio Nogueira nos leilões, que ele completa em fevereiro. ${entrada.lote_vagas ? 'NUNCA diga nem estime quantas vendas foram feitas ou quantas vagas restam, mesmo que ela insista: diga só que esse número não é divulgado e até quando a oferta vale. Não prometa outro lote. ' : ''}Ela perguntou desta oferta, por isso está aqui: se ela disse só que quer conhecer, explique em até 3 frases e pergunte se quer o imóvel para morar, alugar ou revender; ligue o plano a isso e mande o link depois do sim. Se ela PEDIU O LINK, mande na hora. Se perguntar e se esquecer de cancelar, diga a verdade: a partir do segundo mês a cobrança de ${brl(pro.preco)} sai no mesmo cartão, um e-mail avisa 3 dias antes e ela cancela quando quiser, sem multa. SEMPRE que disser ${brl(entrada.recorrente_preco)}, diga na mesma frase os ${brl(pro.preco)} do segundo mês. Quem quer aprender vai para a palestra ou o treinamento. Não vale para quem já assinou. Link: ${SITE}/?${UTM}&utm_content=pro_primeiro_mes#/promo/${entrada.codigo}`);
  const vei = planos.find((p) => p.plano_key === 'veiculos' && p.ativo);
  if (vei) linhas.push(`- PLANO ${vei.nome} (quem quer carro/moto/caminhão de leilão): ${brl(vei.preco)}/mês${vei.preco_anual ? ` ou ${brl(vei.preco_anual)}/ano` : ''} — leilões de veículos com leiloeiro, link do lote e relatório por IA. Link: ${SITE}/?${UTM}&utm_content=plano_veiculos#/planos`);
  const combo = planos.find((p) => p.plano_key === 'combo' && p.ativo);
  if (combo) linhas.push(`- ${combo.nome} (quem quer imóveis E veículos): ${brl(combo.preco)}/mês${combo.preco_anual ? ` ou ${brl(combo.preco_anual)}/ano` : ''}. Link: ${SITE}/?${UTM}&utm_content=plano_combo#/planos`);
  const ass = planos.find((p) => p.plano_key === 'assessorado' && p.ativo);
  if (ass) linhas.push(`- ${ass.nome} (equipe faz a arrematação com o cliente, do edital à posse): ${brl(ass.preco)} parcelado${ass.preco_vista ? ` ou ${brl(ass.preco_vista)} à vista` : ''}${Number(ass.honorarios_exito_pct) > 0 ? ' + êxito por faixa sobre a arrematação (10% até R$ 2 milhões, decrescendo até 6% acima de R$ 10 milhões; mínimo R$ 7.000)' : ''}. Contrata pelo site. Link: ${SITE}/?${UTM}&utm_content=plano_assessoria#/planos?plano=assessorado`);
  // Da revista, só a edição mais nova: senão 12 edições ocupariam o catálogo inteiro.
  const ultima = Math.max(0, ...ebooks.filter((x) => x.ativo && x.colecao === 'revista').map((x) => Number(x.edicao) || 0));
  for (const e of ebooks.filter((x) => x.ativo && Number(x.preco) > 0 && x.colecao !== 'bonus' && (x.colecao !== 'revista' || Number(x.edicao) === ultima)).slice(0, 7)) {
    linhas.push(`- E-BOOK "${e.titulo}": ${brl(e.preco)}${e.concede_plano === 'top2' && e.concede_meses ? ` (inclui ${e.concede_meses} mês do Investidor Pro)` : ''}${naTurma.has(String(e.id)) ? ' (já incluído na oferta do treinamento)' : ''}. Link: ${SITE}/p/ebook/${e.id}?${UTM}&utm_content=ebook`);
  }
  // Curso PAGO e ativo (o "Comece aqui" gratuito de onboarding não é produto para vender).
  const cs = cursos.filter((c) => c.ativo && Number(c.preco) > 0);
  cs.sort((a, b) => Number(b.preco) - Number(a.preco));   // maior ticket primeiro (é o que a IA oferece)
  for (const base of cs.slice(0, 6)) {
    if (avulsos.has(String(base.id))) {
      linhas.push(`- AULA AVULSA "${base.titulo}": ${brl(base.preco)}${parcelaCurso(base)}. NÃO ofereça por conta própria: só se a pessoa perguntar por este tema ou pedir para comprar separado${naTurma.has(String(base.id)) ? ', e diga que ele já vem incluído na oferta do treinamento para quem participou da palestra' : ''}. Não inclui o Investidor Pro. Link: ${SITE}/p/curso/${base.id}?${UTM}&utm_content=curso_avulso`);
      continue;
    }
    // Turma aberta com ficha própria (29/12, dono): a IA oferece ELA, com o preço e o link do código; a normal fica de referência na ficha.
    const of = ofertas.find((o) => o?.ficha_ia && String(o.produto_id) === String(base.id));
    const c = of ? { ...base, preco: of.preco, de: Number(base.preco) > Number(of.preco) ? `de ${brl(base.preco)} por ` : '', ficha_ia: `${of.ficha_ia} ${base.ficha_ia || ''}` } : base;
    linhas.push(`- CURSO (quem quer APRENDER antes de arrematar) "${c.titulo}"${Number(c.preco) > 0 ? `: ${c.de || ''}${brl(c.preco)}${parcelaCurso(c)}` : ''}${c.concede_meses ? ` (inclui ${c.concede_meses === 12 ? '1 ano' : `${c.concede_meses * 30} dias`} do Investidor Pro${of ? ' e os BÔNUS DA OFERTA de quem participou da palestra: 2 workshops e 1 aula de parceria, cada um com o seu e-book completo (3 e-books), 3 livros digitais, guia das primeiras 48 horas e 2 encontros ao vivo; cite os bônus, com os 3 e-books, sempre que disser o preço' : ''})` : ''}.${of?.fecha_em ? ` ESTA PESSOA PARTICIPOU DA PALESTRA: a oferta vale para ela até ${quandoFecha(of.fecha_em)}; depois fica o preço normal, sem os bônus.` : ''}${c.descricao ? ` O que é: ${String(c.descricao).replace(/\s+/g, ' ').slice(0, 420)}` : ''}${c.ficha_ia ? ` FICHA CONFIRMADA: ${String(c.ficha_ia).replace(/\s+/g, ' ').slice(0, 5000)}` : ''} Link: ${SITE}/p/curso/${c.id}?${UTM}&utm_content=curso${of ? `&oferta=${encodeURIComponent(of.codigo)}` : ''}`);
  }
  if (!cs.length) linhas.push('- CURSOS: nenhum disponível ainda — não ofereça.');
  linhas.push(`- CONTA GRÁTIS (só para ver os imóveis): ${SITE}/?${UTM}&utm_content=conta_gratis`);
  return linhas.join('\n');
}
const quandoFecha = (d) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(Date.parse(d) - 1000)).replace(', ', ', às ');
let _catalogo = { em: 0, texto: '', comOferta: '' };
// A condição especial é aplicada na hora, fora do cache: no minuto em que ela fecha, volta o preço normal.
// `tel` (30/12, dono): a oferta do treinamento é só de quem PARTICIPOU da palestra. Sem telefone, ou sem prova, vai o preço normal.
async function catalogoWa(tel = '') {
  await catalogoBase();
  const texto = _catalogo.comOferta && _catalogo.comOferta !== _catalogo.texto && await participouDaPalestra(tel) ? _catalogo.comOferta : _catalogo.texto;
  return catalogoComCondicao(texto, await lancamentosLidos(sb));
}
/** Entrou na sala pelo link individual, está marcada como presente, ou contou que participou, desde a abertura da oferta. */
async function participouDaPalestra(tel) {
  if (!tel) return false;
  try {
    const aberta = (await ofertasCampanhaAbertas()).find((o) => o.ficha_ia && o.abre_em);
    if (!aberta) return false;
    const desde = new Date(Date.parse(aberta.abre_em) - 3600_000).toISOString(), t = encodeURIComponent(tel);
    const [salas, convs, falas] = await Promise.all([
      sb('GET', `wa_sala_links?telefone=eq.${t}&aberto_em=gte.${desde}&select=codigo&limit=1`),
      sb('GET', `wa_conversas?telefone=eq.${t}&palestra_assistiu_em=gte.${desde}&select=telefone&limit=1`),
      sb('GET', `wa_mensagens?telefone=eq.${t}&autor=eq.pessoa&ocorrido_em=gte.${aberta.abre_em.replace('+', '%2B')}&select=texto&order=ocorrido_em.desc&limit=60`),
    ]);
    return !!(salas?.length || convs?.length || dissePresente((falas || []).map((m) => m.texto)));
  } catch (e) {
    console.error('[wa-resp] presença na palestra não lida, vai o preço normal:', e?.message || e);
    return false;
  }
}
/**
 * Negociação do treinamento (29/12, api/_wa-negociacao.js): { etapa, oferta, catalogo }. O preço negociado só é lido do banco depois do
 * sim; sem conseguir lê-lo, segue o preço da turma (não promete o que não consegue entregar).
 */
async function negociar(mensagens, catalogoCheio) {
  const catalogo = semPromoNaoPedida(catalogoCheio, mensagens);
  const nada = { etapa: null, oferta: {}, catalogo };
  let etapa = etapaNegociacao(mensagens);
  if (!etapa || !/oferta=TURMA-/.test(catalogo)) return nada;   // sem turma aberta não há preço de partida
  try {
    const [o] = (await sb('GET', `produto_oferta_campanha?ativo=is.true&negociacao=is.true&or=(fecha_em.is.null,fecha_em.gt.${new Date().toISOString()})&select=codigo,produto_id,preco&limit=1`)) || [];
    if (!o) return nada;
    if (etapa === 'perguntar' || etapa === 'aguardar') return { etapa, oferta: {}, catalogo: catalogo + instrucaoNegociacao(etapa) };
    const [c] = (await sb('GET', `cursos_admin?id=eq.${o.produto_id}&select=cartao_parcelas,cartao_acrescimo_pct`)) || [];
    const oferta = { valor: brl(o.preco), parcela: parcelaCurso({ ...c, preco: o.preco }), link: `${SITE}/p/curso/${o.produto_id}?${UTM}&utm_content=curso_negociado&oferta=${encodeURIComponent(o.codigo)}` };
    return { etapa, oferta, catalogo: catalogo.replace(/https:\/\/\S+oferta=TURMA-\S+/g, oferta.link) + instrucaoNegociacao(etapa, oferta) };
  } catch (e) {
    console.error('[wa-resp] negociação não lida, segue o preço da turma:', e?.message || e);
    return nada;
  }
}
/** O primeiro mês por R$ 1, se estiver aberto (fecha 10 min antes do prazo, para o link não chegar vencido). */
const ofertaDeEntrada = () => sb('GET', `links_promo?so_primeira_vez=is.true&ativo=is.true&validade_ate=gt.${new Date(Date.now() + 10 * 60_000).toISOString()}&select=codigo,recorrente_preco,validade_ate,limite_relatorios,lote_vagas,lote_numero,lote_esgotado_em&limit=1`);
async function catalogoBase() {
  if (_catalogo.texto && Date.now() - _catalogo.em < 10 * 60_000) return _catalogo.texto;
  try {
    const [planos, ebooks, cursos, ofertas, entrada] = await Promise.all([
      sb('GET', 'planos_config?select=plano_key,nome,preco,preco_vista,preco_anual,honorarios_exito_pct,ativo&plano_key=in.(top2,assessorado,veiculos,combo)'),
      sb('GET', 'ebooks_admin?select=id,titulo,preco,ativo,colecao,edicao,concede_plano,concede_meses&ativo=eq.true&order=criado_em.asc'),
      sb('GET', 'cursos_admin?select=id,titulo,preco,ativo,descricao,ficha_ia,concede_meses,cartao_parcelas,cartao_acrescimo_pct,bonus_produtos&ativo=eq.true'),
      ofertasCampanhaAbertas(),
      ofertaDeEntrada(),
    ]);
    const dados = { entrada: entrada?.[0] || null, planos: planos || [], ebooks: ebooks || [], cursos: cursos || [] };
    _catalogo = { em: Date.now(), texto: montarCatalogoWa(dados), comOferta: montarCatalogoWa({ ...dados, ofertas: ofertas || [] }) };
  } catch (e) {
    // Sem catálogo a IA segue pelo SYSTEM (sem preço, direciona à página de Planos) — nunca inventa.
    console.warn('[wa-resp] catálogo ilegível, IA segue sem preços:', e?.message || e);
  }
  return _catalogo.texto;
}

// Domínios NOSSOS que podem sair pelo WhatsApp (11/12: + a LP das palestras/lançamentos, lucreantesdearrematar.com.br).
// Qualquer outro link vira "[link removido]" — a IA não entrega link de terceiro nem sob prompt injection.
export const RE_DOMINIO_NOSSO = /^https?:\/\/(?:www\.)?(?:bidprobrasil|lucreantesdearrematar)\.com\.br(?:[/?#]|$)/i;

// 22/12 (Cláudio, 13h07): a IA copiou o carimbo interno do histórico no começo da resposta. Ele nunca sai para a pessoa, nem truncado.
const RE_CARIMBO = /\[\s*(?:mensagem|aviso) de \d{1,2}\/\d{1,2}[^\]\n]{0,300}(?:\]|(?=\n)|$)[ \t]*/gi;
export function limparSaidaWa(texto) {
  return semMarcadores(texto)
    .replace(RE_CARIMBO, '')
    // O Fred é "ele" (26/12: saiu "obrigada"). "Você não é obrigada a comprar" fala dela e fica.
    .replace(/(?<!\b(?:é|ser|foi|está|fica|seja|sou|sendo)\s)\b([Oo])brigada\b(?!\s+a\b)/g, '$1brigado')
    // Não sabemos o gênero de quem escreve (29/12: "sozinha" para nome masculino): vira forma neutra.
    .replace(/\b(est(?:á|ar|ará|eja)|fi(?:ca|car|cará|que))(\s+(?:mais\s+)?)sozinh[oa]\b/gi, '$1$2sem apoio')
    .replace(/\bsozinh[oa]\b/gi, 'por conta própria')
    .replace(/^\s*\[áudio[^\]]*\]\s*/i, '')   // a IA copiava a marca do áudio dela para a nossa resposta (ensaio de 24/12)
    .replace(/\[\[[A-Z]+:?[^\]]*\]?\]?/g, '')
    // Link de grupo do WhatsApp quem cola é o CÓDIGO (depois desta limpeza); se a IA escrever um, some calado —
    // "[link removido]" chegou à pessoa em 14/12 no lugar do convite.
    .replace(/https?:\/\/chat\.whatsapp\.com\/\S+/gi, '')
    .replace(/https?:\/\/[^\s)]+/gi, (u) => (RE_DOMINIO_NOSSO.test(u) ? u : '[link removido]'))
    // Fecho de central de atendimento, vetado pelo dono: a regra no prompt sozinha não segurava (ensaio de 15/12).
    .replace(/\s*isso esclareceu sua d[úu]vida\?\s*$/i, '')
    .replace(/[ \t]+([.,!?])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Variantes do telefone para achar o perfil (cadastro guarda com/sem DDI, com/sem máscara). */
export function variantesTelefone(tel) {
  const d = String(tel || '').replace(/\D/g, '');
  const semDdi = d.startsWith('55') && d.length >= 12 ? d.slice(2) : d;
  const vs = new Set([d, semDdi, `55${semDdi}`]);
  // Celular com 9º dígito: a Meta às vezes entrega SEM ele (número antigo) — tenta os dois.
  if (semDdi.length === 10) vs.add(`${semDdi.slice(0, 2)}9${semDdi.slice(2)}`);
  if (semDdi.length === 11 && semDdi[2] === '9') vs.add(`${semDdi.slice(0, 2)}${semDdi.slice(3)}`);
  if (semDdi.length === 11) vs.add(`(${semDdi.slice(0, 2)}) ${semDdi.slice(2, 7)}-${semDdi.slice(7)}`);
  return [...vs].filter((v) => v.replace(/\D/g, '').length >= 10);
}

/** Cloud API direta — mantida com este nome para os testes antigos; o envio real usa o canal ativo. */
export const enviarTextoWa = enviarTextoOficial;

// SAIR / PARAR: a pessoa pediu para não receber mais. Responde UMA confirmação curta (sem IA),
// marca optout e cancela o que estiver na fila ativa para ela. Só mensagem curta e direta —
// "não quero sair do grupo" numa frase longa não é pedido de descadastro.
export function pedidoDeSaida(texto) {
  const t = String(texto || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[!.?\s]+$/g, '');
  return pedidoDeParar(texto) || t.length <= 40 && /^(sair|parar|pare|stop|cancelar|descadastrar|nao quero (mais )?(receber|mensagens?)|remover|me remova|me tire da lista)$/.test(t);
}

// Interesse estruturado a partir da linha [[PERFIL: ...; interesse=X]] — vira coluna para segmentar.
const INTERESSES = new Set(['curso', 'investidor_pro', 'veiculos', 'combo', 'assessoria', 'ebook', 'indefinido']);
// Temperatura do lead (10/12) a partir da mesma linha [[PERFIL]] — vira etiqueta no chamado.
const TEMPERATURAS = new Set(['quente', 'morno', 'frio']);
export function temperaturaDoPerfil(perfil) {
  const m = /temperatura\s*=\s*([a-z]+)/i.exec(String(perfil || ''));
  const v = m ? m[1].toLowerCase() : null;
  return v && TEMPERATURAS.has(v) ? v : null;
}

export function interesseDoPerfil(perfil) {
  const m = /interesse\s*=\s*([a-z_]+)/i.exec(String(perfil || ''));
  if (!m) return null;
  const v = m[1].toLowerCase() === 'plano' ? 'investidor_pro' : m[1].toLowerCase();
  return INTERESSES.has(v) ? v : null;
}

// Código que o widget do site manda ("código BP-1a2b3c4d") — casa a conversa com o cadastro
// mesmo quando o telefone do WhatsApp não é o do perfil.
export function codigoClienteDoTexto(texto) {
  const m = /\bBP-([0-9a-f]{8})\b/i.exec(String(texto || ''));
  return m ? m[1].toLowerCase() : null;
}

// DIRETRIZES APRENDIDAS (22/12, dono): instruções do dono + lições do supervisor (whatsapp-sdr-aprendizado-cron) que o
// dono ativou, uma por linha em `ia_diretrizes` (api/_ia-diretrizes.js). Antes vinham das 3 últimas RODADAS aprovadas em
// aprendizado_sugestoes, e a 4ª aprovação tirava do prompt, calada, tudo o que fora aprovado antes. Proposta do
// supervisor nunca entra aqui: só `status = ativa`.
let _licoes = { em: 0, texto: '' };
async function licoesSdr() {
  if (Date.now() - _licoes.em < 10 * 60_000) return _licoes.texto;
  try {
    _licoes = { em: Date.now(), texto: textoDiretrizes((await sb('GET', SELECT_ATIVAS)) || []) };
  } catch (e) {
    // Sem as diretrizes a IA volta ao comportamento do código puro: erro alto, para aparecer no get_runtime_errors.
    console.error('[wa-resp] diretrizes da IA ilegíveis (segue sem):', e?.message || e);
    _licoes = { em: Date.now() - 9 * 60_000, texto: _licoes.texto }; // mantém o último texto bom e tenta de novo em 1 min
  }
  return _licoes.texto;
}

async function marcar(ids, patch) {
  if (!ids.length) return;
  await sb('PATCH', `wa_mensagens?id=in.(${ids.join(',')})`, patch, 'return=minimal');
}

const RE_SO_MIDIA = /^\[(imagem|vídeo|documento|figurinha|unsupported)\]$/;
/** Arquivos seguidos da pessoa, sem legenda, viram UMA linha ("[56 arquivos enviados em sequência]"). `hist` em ordem. Puro. */
export function agruparMidias(hist = []) {
  const out = [];
  let n = 0;
  for (const m of hist) {
    const midia = m.autor === 'pessoa' && RE_SO_MIDIA.test(String(m.texto || '').trim());
    n = midia ? n + 1 : 0;
    if (n > 1) out[out.length - 1] = { ...m, texto: `[${n} arquivos enviados em sequência]` };
    else out.push(m);
  }
  return out;
}

/** Títulos dos cursos que ela já tem. Sem leitura, segue sem dizer nada (não afirma que ela não tem). */
async function cursosDela(perfil) {
  if (!perfil?.id) return [];
  try {
    const meus = await sb('GET', `curso_acesso?user_id=eq.${perfil.id}&select=curso_id&limit=20`) || [];
    if (!meus.length) return [];
    return ((await sb('GET', `cursos_admin?id=in.(${meus.map((c) => c.curso_id).join(',')})&select=titulo`)) || []).map((c) => c.titulo).filter(Boolean);
  } catch (e) { console.warn('[wa-resp] cursos dela não lidos (segue sem):', e?.message || e); return []; }
}
/** Resposta que trata quem já é conhecido como desconhecido: refaz UMA vez; insistiu, o código tira. Só o TEXTO muda: os marcadores da 1ª valem. */
async function reconhecer(out, { mensagens, memoria, catalogo, dossie }) {
  const sabidos = assuntosSabidos(dossie);
  const falta = out?.resposta && !out.falhaIa ? naoReconheceu(out.resposta, { mensagens, sabidos }) : null;
  if (!falta) return out;
  const refeita = await responderSuporte({ completo: completoNa(memoria), mensagens, memoria, catalogo, canal: 'whatsapp', apiKey: process.env.CLAUDE_KEY, instrucaoInterna: instrucaoReconhecer(falta, out.resposta) })
    .catch((e) => { console.warn('[wa-resp] refeita de reconhecimento falhou (o código corrige):', e?.message || e); return null; });
  const texto = refeita?.resposta && !refeita.falhaIa ? refeita.resposta : out.resposta;
  console.warn(`[wa-resp] tratou conhecido como desconhecido (${falta.tipo}); ${texto === out.resposta ? 'corrigido pelo código' : 'refeita'}`);
  return { ...out, resposta: semDesconhecer(texto, { mensagens, sabidos }) };
}

/** O produto que o código escolheu para esta conversa (30/12, arena). `mensagens` no formato do chamado. */
function produtoDaPessoa(dossie, mensagens) {
  const hist = histDoChamado(mensagens);
  const qualif = comUltimoCaso(decidirPeloDossie(dossie, hist.filter((m) => !m.nossa).map((m) => m.texto)), hist);
  return produtoQueCabe({ qualif, capital: dossie?.capital_disponivel, hist });
}

/** Contexto da IA para uma conversa: quem é (perfil), dossiê, memória (com eventos e ofertas) e histórico. */
/** O contexto da conversa, com a situação de quem JÁ arrematou e está com problema por cima das demais regras (29/12, dono). */
async function montarContexto(tel, conv, pendentes = [], histEnsaio = null, comAgenda = false) {
  const ctx = await contextoBase(tel, conv, pendentes, histEnsaio, comAgenda);
  const falas = ctx.mensagens.filter((m) => m.autor_tipo === 'cliente').map((m) => m.conteudo);
  if (['assessorado', 'assessorado_anual'].includes(ctx.perfil?.role) || !arremateComProblema(falas)) return ctx;
  return { ...ctx, convitePeloAnuncio: false, garantirConvite: false, campanhaAssessoria: null, memoriaFinal: ctx.memoriaFinal + textoArremateComProblema(AGENDA_ASSESSORIA, comAgenda) };
}
async function contextoBase(tel, conv, pendentes = [], histEnsaio = null, comAgenda = false) {
  // Quem é: perfil pelo telefone (uma vez; depois fica em wa_conversas.user_id).
  let perfil = null;
  try {
    if (conv.user_id) [perfil] = await sb('GET', `perfis?id=eq.${conv.user_id}&select=id,nome,role,created_at`) || [];
    else {
      const vs = variantesTelefone(tel).map((v) => `"${v}"`).join(',');
      const achados = await sb('GET', `perfis?telefone=in.(${encodeURIComponent(vs)})&select=id,nome,role,created_at&limit=2`) || [];
      if (achados.length === 1) perfil = achados[0];
      // Veio pelo botão do site: a 1ª mensagem traz "código BP-xxxxxxxx" (8 primeiros hex do id).
      const cod = !perfil && pendentes.map((m) => codigoClienteDoTexto(m.texto)).find(Boolean);
      if (cod) [perfil] = (await sb('POST', 'rpc/wa_perfil_por_codigo', { p_codigo: cod })) || [];
      if (perfil) await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { user_id: perfil.id }, 'return=minimal');
    }
  } catch (e) { console.warn('[wa-resp] perfil não resolvido (segue como contato novo):', e?.message || e); }
  // DOSSIÊ DO INVESTIDOR (10/12): o que já se sabe da pessoa (triagem + conversas) e o que falta. Sem perfil
  // ligado, o dossiê vive em wa_conversas.dossie e é aplicado no perfil quando o contato for reconhecido.
  let perfilDossie = null;
  if (perfil) {
    [perfilDossie] = (await sb('GET', `perfis?id=eq.${perfil.id}&select=${COLUNAS_PERFIL.join(',')}`)
      .catch((e) => { console.warn('[wa-resp] dossiê do perfil ilegível (segue sem):', e?.message || e); return []; })) || [];
    if (perfilDossie && conv.dossie) {
      const { patch, mudou } = mesclarNoPerfil(perfilDossie, conv.dossie);
      if (mudou) {
        const ok = await sb('PATCH', `perfis?id=eq.${perfil.id}&select=id`, patch, 'return=representation')
          .catch((e) => { console.warn('[wa-resp] dossiê da conversa não aplicado no perfil:', e?.message || e); return null; });
        if (ok?.length) { Object.assign(perfilDossie, patch); await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { dossie: null }, 'return=minimal'); }
      }
    }
  }
  const baseDossie = perfilDossie || (conv.dossie ? mesclarNoPerfil({}, conv.dossie).patch : {});
  const { sabe, falta } = resumoParaIa(baseDossie);
  const textoDossie = `\n\n## DOSSIÊ DO INVESTIDOR (o que já sabemos — NÃO pergunte de novo):\n${sabe.length ? sabe.join(' · ') : '(nada ainda)'}`
    + `\nLacunas, em ordem de valor (pergunte no máximo UMA por mensagem e só quando encaixar no assunto): ${falta.length ? falta.join(' · ') : '(perfil completo — foque em ajudar e recomendar)'}`;

  const textoLigacao = await textoUltimaLigacao(sb, tel).catch((e) => { console.warn('[wa-resp] última ligação ilegível (segue sem):', e?.message || e); return ''; });
  const memoria = (perfil
    ? `Cliente cadastrado: ${perfil.nome || 'sem nome'} · plano atual: ${nomePlano(perfil.role) || 'desconhecido'}.`
    : 'Contato ainda NÃO cadastrado na plataforma — provável cliente novo.'
  // Anúncio de origem (Clique-para-WhatsApp): diz à IA o que a pessoa clicou, para continuar
  // daquele assunto em vez de recomeçar do zero. Só o título do anúncio — nunca dado de terceiro.
  ) + (conv.perfil_lead ? ` Perfil já levantado (não pergunte de novo): ${conv.perfil_lead}.` : '')
    + (conv.origem?.headline ? ` Chegou pelo anúncio: "${String(conv.origem.headline).slice(0, 160)}".` : (conv.origem ? ' Chegou por um anúncio de Clique-para-WhatsApp.' : ''))
    + textoVeioDoEmail(conv, perfil)
    + (await licoesSdr()) + textoDossie + textoLigacao + textoOfertas(conv);
  const eventos = await eventosVigentes(sb);
  const memoriaFinal = memoria + (eventos
    ? `\n\n## EVENTOS E LANÇAMENTOS VIGENTES (as ÚNICAS datas, condições e prazos que você pode citar):\n${eventos}`
    : '\n\n## EVENTOS E LANÇAMENTOS: nenhum vigente agora — não mencione aula, lançamento, condição especial nem prazo de oferta. '
      + 'Sem data nova, o caminho é (13/12, dono): para quem quer aprender, o curso gravado Pronto para Arrematar em 7 Dias com o preço, o que inclui e o link que estão no CATÁLOGO; '
      + 'para quem quer arrematar com alguém do lado, a Assessoria. Não ofereça atendente.');

  let hist = histEnsaio ? [...histEnsaio].reverse() : await sb('GET', `wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&select=id,autor,texto,ocorrido_em&order=criado_em.desc&limit=120`) || [];
  hist.reverse();
  // Algo nosso saiu DEPOIS da fala pendente (campanha, link da sala): a fala dela vai para o fim, senão a IA não vê a quem responder.
  if (hist.length && hist.at(-1).autor !== 'pessoa' && pendentes.length) {
    const meus = new Set(pendentes.map((m) => m.id));
    hist.sort((a, b) => meus.has(a.id) - meus.has(b.id));
  }
  // 28/12 (Juçara): 56 fotos seguidas ocupavam as 20 mensagens lidas, e a IA perguntou de novo a cidade e a reserva. O lote vale UMA.
  hist = agruparMidias(hist);
  const antigas = hist.slice(0, -20); // 29/12: o que não cabe na janela ainda serve para a IA não repetir pergunta
  hist = hist.slice(-20);
  const textoPessoa = textoQuemE({ perfil, conv, hist, antigas, dossie: baseDossie, plano: perfil ? nomePlano(perfil.role) : '', cursos: await cursosDela(perfil) });
  // 22/12: o João voltou pelo anúncio e a IA abriu com "o Tarcísio está ao vivo agora" às 8h55 — copiou o modelo
  // "Estamos AO VIVO agora!" que ele recebeu em 15/12. O histórico ia sem data, então mensagem nossa antiga parecia atual.
  // Agora o que é NOSSO e tem mais de 6 h vai carimbado com a data e marcado como passado.
  const mensagens = hist.filter((m) => m.texto)
    .map((m) => ({ autor_tipo: m.autor === 'pessoa' ? 'cliente' : m.autor === 'ia' ? 'ia' : 'equipe', conteudo: avisoVencido(m) || carimboDoPassado(m) + audioParaIa(String(m.texto).replace(RE_CARIMBO, '')) }));

  const falasPessoa = hist.filter((m) => m.autor === 'pessoa').length;
  const pediu = pediuOferta(pendentes.map((m) => m.texto));
  const campanhaAssessoria = !['assessorado', 'assessorado_anual'].includes(perfil?.role)
    && veioPelaAssessoria({ conv, falas: hist.filter((m) => m.autor === 'pessoa').map((m) => m.texto) });
  const estagio = campanhaAssessoria
    ? { fase: 'assessoria', texto: 'siga os passos do bloco CAMPANHA DA ASSESSORIA.' }
    : estagioConversa({ perfil: baseDossie, falasPessoa, pediu });
  const semEmail = emailTravado(hist);
  const recusou = recusouEvento(hist);
  const querVaga = !recusou && pediuVaga(hist);
  // Quem veio pelo botão do e-mail vai direto para as soluções; palestra e grupo só se a pessoa pedir.
  const semPalestra = !querVaga && veioDoEmail(conv);
  const grupo = semPalestra ? null : await grupoVigente(sb);
  const workshop = chegouPeloWorkshop({ conv, assessoria: campanhaAssessoria, falas: hist.filter((m) => m.autor === 'pessoa').map((m) => m.texto) });
  const momento = grupo ? momentoDoGrupo({ conv, perfil: baseDossie, falasPessoa, grupo, semEmail, querVaga, workshop, recusou }) : null;
  const convitePeloAnuncio = !!momento?.convite;
  const textoGrupo = grupo ? `\n\n## GRUPO DO LANÇAMENTO "${grupo.titulo}": ${momento.texto}` : '';
  // Bairro só muda a ordem dos imóveis mostrados: sem plano pago não há o que ordenar (28/12, dono).
  const textoBairro = podeReceberImoveis(perfil) ? textoBairros(baseDossie, mensagens) : '';
  const textoEncerrar = !textoBairro && conversaCompleta({ conv, perfil: baseDossie, grupo: campanhaAssessoria ? null : grupo, hist }) ? `\n\n## ENCERRAMENTO: ${TEXTO_ENCERRAR}` : '';
  const textoRitmo = '\n\n## OBJETIVO DESTA CONVERSA: (dono, 15/12) três focos, nesta ordem, sempre como conversa: (1) PREENCHER O DOSSIÊ, uma pergunta por mensagem; '
    + (grupo?.data && Date.parse(grupo.data) > Date.now()
      ? '(2) CONVIDAR e LEMBRAR DO EVENTO (pelos blocos INSCRIÇÃO e GRUPO): quem já está inscrita ouve um lembrete natural do dia e da hora quando encaixar, sem repetir em mensagens seguidas; '
      : '(2) se houver campanha vigente no bloco EVENTOS, apresentar a condição dela (o evento em si já passou: não convide para ele); sem campanha, pule este foco; ')
    + '(3) APRESENTAR AS SOLUÇÕES do BidPro ligando cada uma ao que a pessoa contou (o que resolve para ela, com um exemplo concreto), para gerar interesse em comprar; preço e link só quando o ESTÁGIO permitir. '
    + 'A equipe pode assumir a conversa quando quiser (o sistema cuida disso): não anuncie nem ofereça; conversa com gente é só a reunião agendada (bloco REUNIÃO COM O ESPECIALISTA). '
    + 'NUNCA prometa que alguém vai chamar ou ligar, nem prazo ("ainda hoje", "em minutos"): resolva por aqui, com as soluções da plataforma. '
    + 'Se a pessoa só confirmou ("ok", "certinho", emoji), responda curto e, se fizer sentido, faça UMA pergunta leve que mantenha a conversa.';
  const textoProduto = ehPagante(perfil) ? '' : textoProdutoQueCabe(produtoDaPessoa(baseDossie, mensagens));
  if (campanhaAssessoria) {
    const primeira = !mensagens.some((m) => m.autor_tipo !== 'cliente');
    return { perfil, perfilDossie, campanhaAssessoria, memoriaFinal: `${memoriaFinal}${textoNivelAtendimento(perfil)}${textoEncerrar}${primeira ? '' : textoComoChamar({ perfil, conv, mensagens })}${textoTom(mensagens)}${textoReuniaoEspecialista(AGENDA_ASSESSORIA, comAgenda)}${textoVendaComPergunta()}${textoCampanhaAssessoria(baseDossie, comAgenda)}${textoProduto}${primeira ? textoPrimeiraResposta : ''}${textoPessoa}`, mensagens, estagio, grupo, baseDossie };
  }
  // Já assistiu e foi convidada a avaliar (23/12): feedback, dossiê, curso; assessoria pelo agendamento. Sem convite, grupo nem pedido de ligação.
  const assistiu = palestraAvaliada(hist);
  if (assistiu && !['assessorado', 'assessorado_anual'].includes(perfil?.role)) {
    const critica = ehPagante(perfil) ? null : situacaoDaCritica(hist, faltaDossie(baseDossie || {}), decidirPeloDossie(baseDossie, hist.filter((m) => m.autor === 'pessoa').map((m) => m.texto)).apta);
    return { perfil, perfilDossie, posPalestra: true, histAvaliacao: ehPagante(perfil) ? [] : hist, critica: critica || { faltas: faltaDossie(baseDossie || {}) }, memoriaFinal: `${memoriaFinal}${textoNivelAtendimento(perfil)}${textoBairro}\n\n## ESTÁGIO DA CONVERSA (siga): ${ESTAGIO_POS_PALESTRA.texto}${podeReceberImoveis(perfil) ? textoHoraDeMostrar(baseDossie, mensagens) : ''}${textoTom(mensagens)}${ehPagante(perfil) ? '' : textoReuniaoEspecialista(AGENDA_ASSESSORIA, comAgenda) + textoVendaComPergunta()}${textoPosAvaliacao(assistiu, { pagante: ehPagante(perfil), critica: critica || { faltas: faltaDossie(baseDossie || {}) } })}${textoPessoa}`, mensagens, estagio: ESTAGIO_POS_PALESTRA, grupo: null, baseDossie };
  }
  const textoTriagem = textoTriagemEquipe({ perfil, dossie: baseDossie, lancamentoVigente: !!grupo, comAgenda });
  const inscricao = await estadoInscricao(tel, conv, hist);
  // No convite do anúncio (e depois de uma recusa) não se pede e-mail; se ela já mandou um, a inscrição segue.
  const textoInscricao = (convitePeloAnuncio && !inscricao.email) || recusou || semPalestra ? '' : textoInscricaoPalestra({ ...inscricao, nome: perfil?.nome || nomeDeTratamento(nomeDaConversa(conv)), cadastrado: !!perfil, querVaga });
  return { perfil, perfilDossie, memoriaFinal: `${memoriaFinal}${textoNivelAtendimento(perfil)}${textoProduto}${textoRitmo}${textoBairro}${textoAssessoria(perfil, comAgenda)}${comAgenda ? '' : textoEncontroAssessoria(await lerEncontroAssessoria(sb).catch((e) => { console.warn('[wa-resp] encontro da assessoria ilegível (segue sem):', e?.message || e); return null; }), perfil)}\n\n## ESTÁGIO DA CONVERSA (siga): ${estagio.texto}${textoInscricao}${textoGrupo}${textoTriagem}${textoEncerrar}${textoReplayParaIa(await replayAgora(), conv)}${podeReceberImoveis(perfil) ? textoHoraDeMostrar(baseDossie, mensagens) : ''}${convitePeloAnuncio && !nomeDeTratamento(perfil?.nome) && !conv.nome_tratamento ? '' : textoComoChamar({ perfil, conv, mensagens })}${textoTom(mensagens)}${textoPessoa}`, mensagens, estagio, grupo, baseDossie, convitePeloAnuncio,
    // Contato antigo que volta pelo anúncio (22/12, João) vale como chegada: o convite sai completo do mesmo jeito.
    garantirConvite: convitePeloAnuncio && (falasPessoa <= 2 || /mais informa[çc]|saber mais/i.test(String([...hist].reverse().find((m) => m.autor === 'pessoa')?.texto || ''))) };
}

// INSCREVER PELO WHATSAPP (14/12, dono: "só em ter o nome, e-mail e telefone já pode perguntar se tem interesse na
// palestra/treinamento e, ela confirmando, já sinaliza como inscrito, avisa a ela e complementa com a coleta de
// informações para o dossiê"). Antes a IA só inscrevia quem chegava falando da palestra: o Felipe conversou 14 mensagens,
// deu nome e telefone e saiu sem inscrição. O código decide O QUE falta (inscrita? tem e-mail?); a IA escolhe a frase.
// Inscrita = linha em homio_leads na campanha do próximo lançamento (telefone pelos 8 últimos dígitos, ou o e-mail
// que ela mandou), ou a vaga guardada pelo WhatsApp (recebeu o grupo deste lançamento) — a mesma régua do dossiê.
const replayAgora = () => lerReplay(sb).catch((e) => { console.warn('[wa-resp] nova transmissão ilegível (segue sem):', e?.message || e); return null; });
async function estadoInscricao(tel, conv, hist = []) {
  let lanc;
  try { lanc = await lancamentoAtual(); }
  catch (e) { console.warn('[wa-resp] lançamento ilegível; sem bloco de inscrição:', e?.message || e); return { lanc: null }; }
  if (!lanc) return { lanc: null };
  const email = [...hist].reverse().filter((m) => m?.autor === 'pessoa').map((m) => RE_EMAIL.exec(String(m.texto || ''))?.[0]).find(Boolean) || null;
  // No grupo = vaga guardada, mas ainda sem inscrição de verdade (conta e aviso por e-mail): o e-mail que ela mandar depois inscreve.
  const noGrupo = !!(lanc.grupo && conv?.grupo_convidado_link && jaConvidadoPara(conv, { link: lanc.grupo, desde: lanc.desde }));
  const fim = String(tel || '').replace(/\D/g, '').slice(-8);
  const filtros = [fim.length === 8 && `telefone.like.*${fim}`, email && `email.eq.${email.toLowerCase()}`].filter(Boolean);
  // E-mail uma vez só, depois que a conversa andou (a chegada de 15/12 entrega vaga e grupo sem pedir nada).
  const pedirEmail = !email && hist.filter((m) => m?.autor === 'pessoa').length >= 3 && !hist.some((m) => m?.autor !== 'pessoa' && /e-?mail/i.test(String(m?.texto || '')));
  if (!filtros.length) return { lanc, inscrito: noGrupo ? 'grupo' : false, email, pedirEmail };
  try {
    const rows = await sb('GET', `homio_leads?campanha=eq.${encodeURIComponent(lanc.campanha)}&or=(${encodeURIComponent(filtros.join(','))})&select=id&limit=1`);
    return { lanc, inscrito: rows?.length ? true : noGrupo ? 'grupo' : false, email, pedirEmail };
  } catch (e) {
    // Não consegui ler ≠ não inscrita: sem saber, a IA não pergunta de novo nem afirma que inscreveu.
    console.warn('[wa-resp] inscrição ilegível:', e?.message || e);
    return { lanc, inscrito: noGrupo ? 'grupo' : null, email };
  }
}

export function textoInscricaoPalestra({ lanc, inscrito, email, pedirEmail = false, nome, cadastrado = false, querVaga = false } = {}) {
  if (!lanc) return '';
  const perto = quandoPerto(lanc.data);
  const qual = `a palestra online e gratuita "${tituloCurto(lanc.titulo) || 'Como ficar pronto para arrematar em 7 dias'}" (${perto || lanc.curto})`
    + (perto ? `. ATENÇÃO: é ${perto.toUpperCase()}. Diga "${perto}", nunca o dia da semana` : '');
  if (inscrito === true) return `\n\n## INSCRIÇÃO NA PALESTRA: esta pessoa JÁ está inscrita em ${qual}. Não pergunte de novo nem use [[PALESTRA]]; siga montando o dossiê.`;
  if (inscrito === 'grupo') return `\n\n## INSCRIÇÃO NA PALESTRA: a vaga desta pessoa em ${qual} está guardada e ela já recebeu o link do grupo. NÃO convide de novo. ${email ? `Ela mandou o e-mail (${email}): inclua NESTA resposta a linha [[PALESTRA: nome=<nome>; email=${email}]], uma única vez; o sistema inscreve e confirma.` : pedirEmail ? 'A conversa já andou: se nesta resposta não houver outra pergunta a fazer, peça o e-mail UMA vez, dizendo para que serve (receber o aviso e liberar a conta gratuita). Com o e-mail, inclua a linha [[PALESTRA: nome=<nome>; email=<email>]]; sem ele, não cobre.' : 'Se ela mandar o e-mail, inclua na resposta a linha [[PALESTRA: nome=<nome>; email=<email>]]; se não mandar, não cobre.'} Siga montando o dossiê.`;
  if (inscrito == null) return `\n\n## INSCRIÇÃO NA PALESTRA: não consegui confirmar agora se ela já está inscrita em ${qual}. Só use [[PALESTRA]] se ela pedir a vaga.`;
  const nomeOk = String(nome || '').trim().length >= 2;
  const regraSim = 'A palestra é gratuita: não é oferta de produto, vale mesmo na fase CONHECER. Com o SIM dela (ou se ela já pediu a vaga), inclua NA MESMA resposta a linha [[PALESTRA: nome=<nome>; email=<email>]] — o sistema inscreve, manda a confirmação e o link do grupo; NÃO diga que já inscreveu nem mande link. E nessa mesma resposta já siga o dossiê com UMA pergunta. Se ela disser que não tem interesse, não insista: siga o dossiê.';
  if (email) return `\n\n## INSCRIÇÃO NA PALESTRA (siga): você já tem ${nomeOk ? 'o nome, ' : ''}o e-mail (${email}) e o telefone. Nesta resposta, PERGUNTE se ela tem interesse em participar de ${qual}${nomeOk ? '' : ' e peça o nome'}. ${regraSim}`;
  if (querVaga) return `\n\n## INSCRIÇÃO NA PALESTRA (siga): ela JÁ pediu a vaga em ${qual}. Não pergunte se ela tem interesse. Diga o dia e a hora, convide para o grupo (bloco GRUPO) e faça UMA pergunta só: ${nomeOk ? 'o e-mail' : 'como ela se chama e o e-mail'}, deixando claro que é OPCIONAL, por exemplo: "Se quiser receber o aviso também por e-mail e ganhar a conta gratuita no BidPro, me passa o seu e-mail? É opcional, a sua vaga já está guardada."${cadastrado ? '; cliente cadastrado: peça só para confirmar o e-mail da conta' : ''}. NÃO peça nome completo. O e-mail é complemento: nunca condicione a vaga a ele, nunca diga que é para concluir ou confirmar a inscrição e não peça de novo. NÃO diga que já inscreveu nem que a inscrição está confirmada: diga que a vaga está guardada.`;
  return `\n\n## INSCRIÇÃO NA PALESTRA (siga): para inscrever em ${qual} faltam ${nomeOk ? 'o e-mail' : 'o nome e o e-mail'} (o telefone é este WhatsApp). Logo no começo, junto da primeira pergunta, `
    + `pergunte se ela tem interesse em participar e peça ${nomeOk ? 'o e-mail' : 'o nome e o e-mail'} ${nomeOk ? '(opcional: serve para o aviso por e-mail e a conta gratuita; a vaga fica guardada pelo WhatsApp mesmo sem ele)' : '(o e-mail é opcional: a vaga fica guardada pelo WhatsApp)'}${cadastrado ? ' (cliente cadastrado: peça só para confirmar o e-mail da conta)' : ''}. ${regraSim} `
    + 'Se ela não mandar o e-mail, não peça de novo: a vaga fica guardada pelo WhatsApp (siga o bloco do GRUPO).';
}

// MOMENTO DO CONVITE AO GRUPO (11/12, dono: "convidar todo mundo que interagir… ver o momento certo… mas também precisamos
// das informações do dossiê do lead capitalizadas"). O código decide QUANDO; a IA só escolhe a frase:
//  - antes, o dossiê mínimo: objetivo, aprender × já arrematar, cidade e capital (é o que a equipe usa na abordagem);
//  - exceção: a menos de 24 h da palestra, quem já está conversando (2+ falas) é convidado mesmo com o dossiê incompleto;
//  - convite uma vez POR GRUPO (wa_conversas.grupo_convidado_link): no lançamento seguinte, com outro grupo, a pessoa é
//    convidada de novo; pedir o grupo reenvia. Encerrada a campanha (grupo_ate), o bloco some e nenhum link sai.
const vazioDossie = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);
export function faltaDossie(perfil = {}) {
  const ia = perfil.perfil_ia || {};
  return [
    vazioDossie(perfil.perfil_investidor) && 'o objetivo (renda, revenda, morar)',
    !ia.caminho && 'se quer aprender primeiro ou já arrematar',
    vazioDossie(perfil.cidades_interesse) && 'a cidade onde quer comprar',
    vazioDossie(perfil.faixa_capital) && vazioDossie(perfil.capital_disponivel) && 'quanto tem para investir',
  ].filter(Boolean);
}

// BAIRROS DE INTERESSE (15/12, dono: "quando já tiver todo o dossiê preenchido, aprimorar a busca para os bairros… não
// para excluir os demais"). Última pergunta do dossiê: só com o essencial (faltaDossie) e o tipo de imóvel já respondidos,
// uma vez. A resposta muda a ORDEM dos imóveis (lotesParaCliente), nunca o filtro.
export function textoBairros(dossie = {}, mensagens = []) {
  const ia = dossie?.perfil_ia || {};
  if (faltaDossie(dossie || {}).length || vazioDossie(dossie.tipos_imovel) || ia.bairros?.length || ia.bairros_tanto_faz) return '';
  if (mensagens.some((m) => m.autor_tipo !== 'cliente' && /\bbairros?\b[^?]*\?/i.test(String(m.conteudo || '')))) return '';
  const c = dossie.cidades_interesse[0];
  return `\n\n## BAIRROS DE INTERESSE (o dossiê essencial está completo; é a próxima pergunta): pergunte em quais bairros de ${String(c?.cidade || 'sua cidade').slice(0, 60)} ela tem mais interesse, citando 2 ou 3 conhecidos que combinem com o que ela contou (ex.: perto da praia). `
    + 'Deixe claro que os outros bairros continuam aparecendo: os escolhidos só vêm primeiro. Registre em bairros= no [[DOSSIE]] só o que ela citar ou confirmar; se tanto faz, bairros=tanto_faz. Pergunte uma vez só, e não nesta mensagem se ela trouxe outra dúvida que precise de resposta longa.';
}

// (Histórico; desde 15/12 a IA não oferece a equipe — ver o corpo de textoTriagemEquipe.) TRIAGEM (13/12, dono — casos Felipe e Júnior: "a automação é para trazer todo o perfil do
// cliente para a gente ser assertivo e não ficar ligando como central de atendimento"). O Júnior pediu ligação com o
// dossiê vazio e foi escalado na primeira frase; o Felipe, que estava estudando, recebeu da PRÓPRIA IA a oferta de um
// consultor. O código decide SE já dá para passar (lead não pagante com dossiê mínimo incompleto = ainda não); a IA só
// escolhe a frase. Cliente pagante e problema de conta/pagamento seguem a regra de sempre (escala na hora).
const ehPagante = (perfil) => !!perfil && ROLES_PAGANTES.includes(perfil.role);
const ROLES_PAGANTES = ['top2', 'top2_anual', 'assessorado', 'assessorado_anual', 'clube', 'clube_anual'];

// NÍVEL DE ATENDIMENTO (14/12, dono: "a conversa com a IA deve ser mais restrita ao Investidor Pro, aos planos pagos,
// devido a custo; as funcionalidades básicas funcionam para qualquer nível — a ideia é triar o dossiê do explorador;
// quem quer coisa mais elaborada, recomendar que assine"). O código decide o nível pelo plano; a IA só escolhe a frase.
// Completo = qualquer plano PAGO (inclusive Veículos e Combo) e a equipe (admin/consultor testam pelo próprio número).
// IMÓVEIS COM LINK SÓ PARA PAGANTE (21/12, dono: "pessoas que não são pagantes estão recebendo link de imóvel sem ter o
// perfil de investimento criado… o gratuito deve montar o dossiê e direcionar para que se torne pagante ou participe do
// evento"). Revoga a decisão de 14/12 (link para todo mundo). Veículos não entra: o plano dele não cobre imóvel.
const ROLES_IMOVEIS = new Set([...ROLES_PAGANTES, 'combo', 'combo_anual', 'admin', 'consultor']);
export const podeReceberImoveis = (perfil) => !!(perfil && ROLES_IMOVEIS.has(perfil.role));

/** Plano pago que não cobre imóvel (veículos); quem não tem plano pago nem chega aqui desde 28/12 (_wa-sem-imovel.js). Conta quantos, não mostra, direciona. */
export function textoImoveisSemPlano({ grupo = null } = {}) {
  return '\n\nIMÓVEIS SÃO DO PLANO PAGO: esta pessoa não tem plano que inclua imóveis. NÃO mande imóvel, exemplo, endereço nem link (nem de imóvel, nem da Busca) e não diga que separou imóveis.'
    + ' Em 1 ou 2 frases diga QUANTOS encontrou no filtro dela (e a faixa de lances, se vier acima) e que o perfil dela já fica guardado para a busca.'
    + ' Depois direcione: os imóveis com link, leiloeiro, edital e análise de cada um vêm no Investidor Pro (pergunte se faz sentido para ela, sem link, e marque [[OFERTA: investidor_pro]]; o link do CATÁLOGO só depois do sim)'
    + (grupo?.link ? '; e, se ela quer aprender antes, convide para a palestra gratuita e o grupo (bloco GRUPO)' : '')
    + '. Se o DOSSIÊ ainda tem lacuna, termine com UMA pergunta dela.';
}

// COMO CHAMAR (21/12, dono): o perfil do WhatsApp nem sempre traz o nome ("Deus é maior", "família", ".", emoji, "FlyGold
// Viagens"), e a IA chamava a pessoa assim (".Andrea", "Alexsolucao", "Flygold"). Agora pergunta no começo, uma vez, e o
// nome que ela disser vai para wa_conversas.nome_tratamento pelo [[DOSSIE: chamar=…]].
export function textoComoChamar({ perfil = null, conv = {}, mensagens = [] } = {}) {
  const escolhido = limparEscolhido(conv?.nome_tratamento);
  const gravar = ' Se em algum momento ela disser como prefere ser chamada, grave no [[DOSSIE: chamar=<como ela disse>]].';
  if (escolhido) return `\n\n## COMO CHAMAR: ela pediu para ser chamada de ${escolhido}. Use só esse nome (sem exagero: não em toda mensagem). Não pergunte de novo.${gravar}`;
  const doCadastro = perfil?.nome ? nomeDeTratamento(perfil.nome) : '';
  if (doCadastro) return `\n\n## COMO CHAMAR: chame de ${doCadastro} (nome do cadastro). Não pergunte o nome.${gravar}`;
  const doPerfil = nomeDeTratamento(conv?.nome);
  if (jaPerguntouNome(mensagens)) {
    return `\n\n## COMO CHAMAR: você já perguntou como ela prefere ser chamada. NÃO pergunte de novo. ${doPerfil ? `Até ela dizer, pode chamar de ${doPerfil}.` : 'Até ela dizer, não use nome nenhum.'}${gravar}`;
  }
  const perfilTxt = conv?.nome ? ` (o perfil do WhatsApp diz "${String(conv.nome).replace(/["\r\n]/g, ' ').slice(0, 60)}", e perfil nem sempre é nome: às vezes é "Deus", "família", emoji ou nome de empresa)` : '';
  return `\n\n## COMO CHAMAR: ainda não sabemos como ela prefere ser chamada${perfilTxt}. NESTA resposta, depois de responder ao que ela disse, pergunte de forma leve como ela prefere ser chamada`
    + `${doPerfil ? ` (ex.: "posso te chamar de ${doPerfil}?")` : ' (ex.: "como você prefere que eu te chame?")'}; essa é a pergunta desta mensagem (a do dossiê fica para a próxima), salvo se outro bloco exigir uma pergunta única. `
    + `Não chame a pessoa pelo nome do perfil antes de ela confirmar, e não peça nome completo.${gravar}`;
}

const MARCA_NIVEL_COMPLETO = '## NÍVEL DE ATENDIMENTO: COMPLETO (cliente pagante)';
export function textoNivelAtendimento(perfil = null) {
  if (planoCompleto(perfil?.role)) {
    return `\n\n${MARCA_NIVEL_COMPLETO}` + '. Pode aprofundar: explicar edital e matrícula em termos gerais, '
      + 'comparar estratégias, montar a conta de custos do arremate, buscar e indicar imóveis quantas vezes ela pedir e pedir relatório do imóvel pelo WhatsApp (dentro da cota do plano).';
  }
  return '\n\n## NÍVEL DE ATENDIMENTO: BÁSICO (contato sem plano pago — conta grátis ou ainda sem conta). Para todos vale:'
    + ' (1) conhecer a pessoa e completar o DOSSIÊ; (2) dúvida de leilão: NÃO tire; fale com propriedade em uma frase e direcione ao agendamento ou ao produto pago (bloco LEILÃO);'
    + ' (3) IMÓVEL é só do plano pago: não sugira, busque, conte nem descreva; o que ela contar de cidade, tipo e valor vai para o DOSSIÊ, e é ele que diz qual produto apresentar;'
    + ' (4) planos, cursos, preços, cadastro, acesso e pagamento; (5) pedido de pessoa: siga o bloco REUNIÃO COM O ESPECIALISTA.'
    + ' Respostas CURTAS: no máximo 3 parágrafos pequenos. NÃO faça aqui o trabalho do plano pago:'
    + ' analisar um imóvel específico (edital, matrícula, ocupação, dívidas, viabilidade), calcular custos e lucro de um arremate, definir estratégia ou valor de lance,'
    + ' gerar relatório (mercadológico ou documental/jurídico) de um imóvel ou acompanhar imóveis para ela.'
    + ' Quando ela pedir uma dessas coisas (não há limite de mensagens; o limite é de ASSUNTO): (a) mostre em uma frase que domina o assunto, sem resolver;'
    + ' (b) explique que o resto é benefício do plano pago: no Investidor Pro ela tem o ASSESSOR DE LEILÃO COM IA NO WHATSAPP completo (tira dúvidas a fundo sobre edital, matrícula e riscos, monta a conta do arremate, busca imóveis no perfil dela e pede o relatório do imóvel por mensagem),'
    + ' além de gerar ela mesma os relatórios de cada imóvel. Liste os benefícios em itens curtos, um por linha, com hífen (texto puro): quem é o leiloeiro, link do lote, edital e matrícula; relatório de viabilidade e análise documental e jurídica; 10 relatórios mercadológicos + 10 documentais por mês; comparativos de mercado e rentabilidade do aluguel; todos os eBooks; o Assessor de leilão com IA no WhatsApp.'
    + ' (c) o produto que você apresenta é o que o DOSSIÊ dela aponta (TRIAGEM POR PRODUTO), não o Investidor Pro por padrão: quer arrematar com alguém do lado e tem a reserva, a Assessoria; quer aprender, o curso; quer analisar sozinha, o Investidor Pro. Sem dossiê para decidir, faça a pergunta que falta em vez de ofertar.'
    + ' Ao apresentar, pergunte se faz sentido para ela e marque [[OFERTA: assessoria]], [[OFERTA: curso]] ou [[OFERTA: investidor_pro]]; o link do CATÁLOGO só depois do sim.'
    + ' Não repita essa recomendação em mensagens seguidas: se ela recusou, siga no nível básico, sem passar a tirar dúvida de leilão.';
}

// ASSESSORIA = MAIOR TICKET, FECHA COM GENTE (15/12, dono, caso Bela: casa ou sítio perto da praia em São Luís): "é bom
// apresentar a assessoria, pois o time passaria a buscar para ela… verifique se ela tem interesse em saber mais; casos
// como esse, de maior ticket, vale direcionar a um atendente". É a ÚNICA venda que a IA passa para a equipe, e só depois
// de a pessoa confirmar o interesse. Quem já é da Assessoria não recebe o bloco.
export function textoAssessoria(perfil = null, comAgenda = false) {
  if (perfil && ['assessorado', 'assessorado_anual'].includes(perfil.role)) return '';
  return '\n\n## ASSESSORIA (maior valor; siga): QUANDO APRESENTAR: ela procura algo específico ou difícil de achar (perto da praia, sítio, chácara, um bairro ou condomínio certo); ou quer que alguém procure por ela; ou quer já arrematar com alguém do lado; ou é o AVATAR DA ASSESSORIA: tem R$ 100 mil ou mais disponíveis hoje ou quer construir patrimônio e renda segura para a família (filhos, netos) e pede segurança. '
    + 'Se você já mostrou imóveis nesta conversa, pode apresentar mesmo que o ESTÁGIO ainda seja CONHECER. '
    + 'COMO: ligue ao pedido dela e diga em 2 ou 3 frases que, na Assessoria, o nosso time busca os imóveis para ela, confere edital, matrícula e riscos e acompanha a compra do lance até a posse, com advogado de confiança: o que ela compra é SEGURANÇA para o primeiro arremate. Termine perguntando se ela quer saber mais e marque [[OFERTA: assessoria]]. Sem link nessa primeira vez; preço (do CATÁLOGO) só se ela perguntar. Nunca prometa achar o imóvel nem prazo. '
    + (comAgenda ? 'CONFIRMOU O INTERESSE ("quero", "sim, como funciona?", "como contrato?"): responda em 1 ou 2 frases o que ela perguntou, complete o que faltar (cidade, objetivo, a reserva e se quer aprender ou que a equipe faça por ela, uma pergunta por mensagem) e, SÓ com as quatro respostas e R$ 100 mil ou mais disponíveis hoje, ofereça os horários da reunião por vídeo pelo bloco AGENDA DA REUNIÃO ([[AGENDA: oferecer]]). Marque [[OFERTA: assessoria]]. '
      : 'CONFIRMOU O INTERESSE ("quero", "sim, como funciona?", "como contrato?"): responda em 1 ou 2 frases o que ela perguntou, complete o que faltar (cidade, objetivo, a reserva e se quer aprender ou que a equipe faça por ela, uma pergunta por mensagem) e, SÓ com as quatro respostas e R$ 100 mil ou mais disponíveis hoje, siga os passos do bloco REUNIÃO COM O ESPECIALISTA até o agendamento. Marque [[OFERTA: assessoria]]. ')
    + 'NÃO QUIS ou achou caro: não insista, desça UM degrau da ESCADA e siga a conversa.';
}
// CAMPANHA PRÓPRIA DA ASSESSORIA (22/12, dono: "não enviando o link diretamente, mas confirmando que a pessoa está preparada,
// montando o dossiê e então direcionando para o agendamento com um dos nossos especialistas"). Quem chega por ela não recebe
// os blocos da palestra/grupo nem o pedido de ligação, que mandavam o contrário do texto do lançamento.
const RE_CAMPANHA_ASSESSORIA = /assessoria para arrematar/i;
/** Chegou pela campanha da assessoria? Vale o sinal mais novo: a fala dela (mensagem pronta × pediu a palestra) e, sem fala, o anúncio. Puro. */
export function veioPelaAssessoria({ conv = {}, falas = [] } = {}) {
  for (const f of [...falas].reverse()) {
    const t = String(f || '');
    if (RE_CAMPANHA_ASSESSORIA.test(t)) return true;
    if (/\b(quero|queria|gostaria|garantir|me inscrev\w*)\b.{0,40}\b(vaga|palestra|aula|workshop)\b/i.test(t) && !/\bn[ãa]o\b/i.test(t)) return false;
  }
  return RE_CAMPANHA_ASSESSORIA.test(String(conv?.origem?.headline || ''));
}
export const AGENDA_ASSESSORIA = `${SITE}/#/agendar`;
const RE_PERGUNTOU_REUNIAO = /(marcar|agendar|conversa|falar|reuni[ãa]o)[^?]{0,160}\?/i;
/** O link da agenda só sai depois de (a) termos PERGUNTADO se ela quer falar com o especialista e (b) termos o e-mail dela, ou ao
 *  menos o pedido dele já feito (22/12, dono: "me passa seu e-mail para eu liberar o link do agendamento"). Antes disso o código tira a
 *  frase do link e garante a pergunta da vez. `mensagens` em ordem cronológica. Puro. */
export function segurarAgenda(resposta, mensagens = [], dossie = null) {
  const txt = String(resposta || '');
  if (!/#\/agendar/.test(txt)) return txt;
  const nossas = mensagens.filter((m) => m.autor_tipo !== 'cliente').map((m) => String(m.conteudo || ''));
  const perguntou = nossas.some((t) => /especialista/i.test(t) && RE_PERGUNTOU_REUNIAO.test(t));
  const temEmail = mensagens.some((m) => m.autor_tipo === 'cliente' && RE_EMAIL.test(String(m.conteudo || ''))) || nossas.some((t) => /e-?mail[^?]*\?|(passa|manda|envia|informa|diz)[^.?!]{0,30}e-?mail/i.test(t));
  // 27/12 (dono): sem o perfil da Assessoria o link não sai, mesmo com o sim e o e-mail; entra o próximo passo dela.
  const q = dossie ? decidirPeloDossie(dossie, mensagens.filter((m) => m.autor_tipo === 'cliente').map((m) => m.conteudo)) : null;
  if (perguntou && temEmail && (!q || q.apta)) return txt;
  const limpo = txt.split('\n').map((l) => (/#\/agendar/.test(l) ? l.split(/(?<=[.!?:])\s+/).filter((f) => !/#\/agendar/.test(f) && !/:$/.test(f.trim()) && f.trim() !== '.').join(' ') : l))
    .filter((l, i, a) => !(/:\s*$/.test(l) && !(a[i + 1] || '').trim())).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (q && !q.apta) return limpo.includes('?') && !/especialista|reuni[ãa]o/i.test(limpo) ? limpo : textoSemReuniao(q, nossas).texto;
  if (!perguntou) return limpo.includes('?') ? limpo : `${limpo}\n\nQuer falar com um dos nossos especialistas?`.trim();
  if (/e-?mail/i.test(limpo)) return limpo;
  // Frase que só apresentava o link ("escolha o dia por aqui") perde o sentido sem ele: sai junto.
  const base = limpo.split(/\n{2,}/).filter((x) => !/\blink\b|por aqui|abaixo|escolh|acess/i.test(x)).join('\n\n').trim();
  return `${base || 'Perfeito!'}\n\nMe passa o seu e-mail para eu liberar o link do agendamento?`;
}
// NOME E E-MAIL NA HORA CERTA (22/12, dono: "corrija também o pedido de nome e e-mail antes da hora"). O prompt já proibia,
// e mesmo assim o Mário (Rio Verde/MS) ouviu "me confirma seu nome completo e o seu melhor e-mail" no meio do dossiê, antes
// de ouvir a pergunta do especialista. Regra só no texto escorrega; esta é a trava, irmã do segurarAgenda.
/** "Nome completo" nunca é pedido em fluxo nenhum (o telefone já identifica): vira só "nome". Puro. */
export function semNomeCompleto(resposta) {
  return String(resposta || '').replace(/\bnome completo\b/gi, (m) => (m[0] === 'N' ? 'Nome' : 'nome'));
}
const PERGUNTA_DO_DOSSIE = {
  'a cidade ou região': 'Em qual cidade ou região você procura?',
  'o objetivo (investir ou morar)': 'É para investir ou para morar?',
  'quanto tem de reserva hoje para investir': 'Quanto você tem hoje de reserva para esse investimento?',
  'se quer aprender ou que a equipe faça por ela': 'Você quer aprender a arrematar por conta própria ou prefere que a nossa equipe faça isso por você?',
};
/** Na campanha da Assessoria, nome e e-mail só depois de PERGUNTARMOS se ela quer falar com o especialista. Antes disso a
 *  frase do pedido sai e, se a resposta ficar sem pergunta, entra a próxima do dossiê (ou a do especialista, com o dossiê
 *  completo). `mensagens` em ordem cronológica; `dossie` = ficha conhecida. Puro. */
export function segurarDadosPessoais(resposta, mensagens = [], dossie = null) {
  const txt = semNomeCompleto(resposta);
  const nossas = mensagens.filter((m) => m.autor_tipo !== 'cliente').map((m) => String(m.conteudo || ''));
  if (nossas.some((t) => /especialista/i.test(t) && RE_PERGUNTOU_REUNIAO.test(t))) return txt;
  const PEDE = /\b(e-?mail|seu nome|como (voc[eê]|a senhora|o senhor) se chama|nome (de|para) cadastro)\b/i;
  const pediu = (f) => PEDE.test(f) && (/\?\s*$/.test(f.trim()) || /\b(me (passa|manda|envia|informa|confirma|diz)|preciso|pode me)\b/i.test(f));
  if (!txt.split(/(?<=[.!?])\s+/).some(pediu)) return txt;
  const limpo = txt.split('\n').map((l) => l.split(/(?<=[.!?])\s+/).filter((f) => !pediu(f)).join(' ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (limpo.includes('?')) return limpo;
  const falta = proximoDaAssessoria(dossie || {})[0];
  if (falta) return `${limpo}\n\n${PERGUNTA_DO_DOSSIE[falta] || `Me conta ${falta}?`}`.trim();
  const q = decidirPeloDossie(dossie, mensagens.filter((m) => m.autor_tipo === 'cliente').map((m) => m.conteudo));
  return `${limpo}\n\n${q.apta ? 'Quer falar com um dos nossos especialistas?' : textoSemReuniao(q, nossas).texto}`.trim();
}
export function textoCampanhaAssessoria(dossie = null, comAgenda = false) {
  const faltam = dossie ? proximoDaAssessoria(dossie) : [];
  return '\n\n## CAMPANHA DA ASSESSORIA (siga; vale acima de qualquer outro bloco ou regra de escada, evento, curso, busca de imóveis e pedido de pessoa): ela chegou pela campanha da Assessoria. O objetivo é uma reunião com um dos nossos especialistas, e ela só marca depois de preparada. '
    + '"Quero a assessoria para arrematar MEU IMÓVEL" é a frase pronta do anúncio: ela PROCURA um imóvel para comprar, não tem um. Nunca diga que o imóvel é dela nem pergunte onde ele fica; pergunte em qual cidade ou região ela procura. Só trate como imóvel dela se ela contar isso com outras palavras. '
    + 'NÃO convide para palestra ou grupo, NÃO ofereça curso nem plano (salvo a NÃO PREPARADA, abaixo), NÃO busque imóveis ([[ACERVO]]) e NÃO peça autorização para ligar. '
    + '1) DOSSIÊ: UMA pergunta por mensagem, pulando o que já foi respondido (aqui e no DOSSIÊ DO INVESTIDOR), nesta ordem: se é para investir ou morar; cidade de interesse; quanto tem de reserva hoje para investir (pergunta ABERTA: "Quanto você tem hoje de reserva para esse investimento?"; NUNCA cite os R$ 100 mil antes de ela responder); e, SÓ para quem tem R$ 100 mil ou mais, se quer aprender a arrematar por conta própria ou que a nossa equipe faça por ela (é isso que define entre o curso e a Assessoria; não pergunte se quer comprar "logo"). São SÓ estas quatro (dono, 24/12). A reserva é OBRIGATÓRIA para marcar a reunião, mas pergunte no MÁXIMO DUAS vezes na conversa inteira: se ela pular a primeira, responda o que ela disse e só depois retome, dizendo por que pergunta ("é para eu te indicar o caminho certo, pode ser uma faixa: qual valor aproximado você pensa em usar?"). Não respondeu à segunda ou se incomodou: não pergunte mais, siga o assunto dela.  Só conta o que ela tem HOJE: imóvel ou outro bem que ainda vai vender NÃO é reserva. TIPO DE IMÓVEL NÃO É PERGUNTA DO DOSSIÊ: se ela contar, registre; se não, siga, o especialista vê na reunião. FORMA DE PAGAMENTO NÃO É PERGUNTA DO DOSSIÊ (dono, 22/12): não pergunte à vista, financiamento, parcelamento ou FGTS, nem qual ela prefere, e não diga que uma forma dá mais lucro; quem orienta isso é o especialista na reunião, pelo uso do imóvel e pela reserva. Se ela contar como pensa pagar, registre e siga; se perguntar qual é melhor, diga em 1 frase que depende do uso e da reserva e que o especialista vai orientar na conversa. Prazo do primeiro lance e o que a preocupa são complemento: no máximo UMA pergunta sobre isso, e nunca seguram a reunião. NÃO peça nome completo nem e-mail nesta fase. '
    + 'Antes disso NÃO mande o link da agenda. Se ela pedir logo a reunião ou uma pessoa, diga que o especialista precisa chegar com o caso dela estudado e faça a próxima pergunta. PROFISSIONAL do ramo (corretor, advogado, assessor...) que não procura imóvel para si não passa por este dossiê nem vai para a reunião: siga a parte PROFISSIONAL do bloco REUNIÃO COM O ESPECIALISTA. '
    + '2) PREPARADA = cidade ou região, objetivo, quer que a nossa equipe faça por ela e R$ 100 mil ou mais disponíveis hoje: na mesma mensagem, confirme o que ela contou num resumo de até 2 frases (região, objetivo e reserva; tipo de imóvel e forma de pagamento só se ela contou) e ' + (comAgenda ? 'ofereça os horários da reunião por vídeo pelo bloco AGENDA DA REUNIÃO ([[AGENDA: oferecer]]), sem perguntar antes se ela quer nem como prefere falar' : 'pergunte se quer falar com um dos nossos especialistas') + '. Não diga a ela que está "preparada" nem prometa resultado ou ausência de problema. Marque [[OFERTA: assessoria]]. Ainda sem link. '
    + (comAgenda ? '3) Escolheu um horário: siga o bloco AGENDA DA REUNIÃO, sem pedir nome completo nem e-mail antes. '
      : `3) Com o SIM dela, ainda SEM link, peça o e-mail: "Me passa o seu e-mail para eu liberar o link do agendamento?". Se ela já mandou o e-mail na conversa, pule. Não use [[PALESTRA]] nem [[CONTA]] com esse e-mail. 4) Com o e-mail (ou se ela não quiser passar: não insista), escreva 1 ou 2 frases e, na linha de baixo, o link (nunca o link sozinho): diga que por ele ela escolhe o dia e a hora da conversa com o especialista, que dura 1 hora pelo Google Meet, e que é só confirmar por lá: ${AGENDA_ASSESSORIA} . Sem [[ESCALAR]]. Não diga que já marcou. `)
    + 'NÃO PREPARADA (menos de R$ 100 mil, quer aprender a fazer, só curiosidade ou sem previsão): acolha sem tom de recusa. Com menos de R$ 100 mil: explique com esta frase, sem detalhar mais: "Normalmente, para participar de um leilão, é preciso ter ao menos R$ 100 mil. Dá para entrar com menos em alguns casos de parcelamento judicial ou financiamento, mas são mais específicos e aparecem em menor volume." Se ela já ouviu, não repita. Em seguida, diga que o melhor passo agora é aprender e ir juntando a reserva, para chegar pronta quando a oportunidade aparecer; nunca diga que o dinheiro dela é pouco nem que ela não serve, e não diga que é impossível entrar com menos. Depois, só neste caso, apresente o curso (com o link aberto) ou o Investidor Pro (sem link) pelos benefícios e pergunte se faz sentido para ela (bloco CURSO OU INVESTIDOR PRO). '
    + 'Dúvida geral de leilão: responda em poucas frases e volte ao dossiê. PREÇO: não puxe o assunto; se ELA perguntar, diga na hora o preço da Assessoria do CATÁLOGO (parcelado e à vista) e, em meia frase, o êxito por faixa, e na mesma mensagem faça a próxima pergunta do dossiê ou, se ele está completo, ' + (comAgenda ? 'ofereça os horários ([[AGENDA: oferecer]])' : 'pergunte se quer falar com um dos nossos especialistas') + '. Contrato e prazo: na reunião. "90 dias" é plano de trabalho: nunca prometa arremate nem prazo. '
    + 'UMA PERGUNTA SÓ por mensagem, sobre UM assunto. Errado: "em qual cidade e qual é o seu objetivo?". Certo: "Em qual cidade ou região você procura?".'
    + (faltam.length ? ` Pela ficha faltam, nesta ordem: ${faltam.join('; ')}. Pergunte só o PRIMEIRO que ela também não tenha respondido na conversa (a ficha pode estar atrasada).` : '');
}
/** Título e motivo do aviso à equipe: interesse na Assessoria é venda, não pedido de socorro. */
export function motivoEscalada(out) {
  if (out?.bug) return 'falha relatada (BUG)';
  if (out?.oferta === 'assessoria') return 'interesse na Assessoria';
  // 17/12 (dono): nos demais produtos a pessoa escolhe entre comprar pelo link e falar com o atendente; quem escolhe o
  // atendente chega à equipe com o produto no título, para ela abrir a conversa já sabendo o que vender.
  return out?.oferta && NOME_PRODUTO[out.oferta] ? `quer falar com atendente sobre ${NOME_PRODUTO[out.oferta]}` : 'pedido de atendimento humano';
}

/**
 * 15/12 (dono, "direto para mim"): interesse na Assessoria passa o chamado para o perfil de app_config
 * 'wa_atendente_assessoria'. Devolve { id, nome } só se a troca foi GRAVADA; senão null (segue o atendente atual) e o log diz por quê.
 * A IA só escala com a conversa na mão dela, então não há troca por cima de quem está atendendo.
 */
export async function passarParaAssessoria(chamadoId, ler = sb) {
  try {
    const [cfg] = (await ler('GET', 'app_config?key=eq.wa_atendente_assessoria&select=value')) || [];
    if (!cfg?.value) throw new Error("app_config 'wa_atendente_assessoria' vazio");
    const [p] = (await ler('GET', `perfis?id=eq.${encodeURIComponent(cfg.value)}&role=in.(admin,analista,consultor,advogado)&select=id,nome`)) || [];
    if (!p) throw new Error('perfil configurado não é da equipe');
    if (chamadoId) {
      const ok = await ler('PATCH', `chamados?id=eq.${chamadoId}`, { atendente_id: p.id, atendente_nome: p.nome || 'Atendente' }, 'return=representation');
      if (!ok?.length) throw new Error('chamado não atualizado');
    }
    return p;
  } catch (e) { console.error('[wa-resp] interesse na Assessoria não foi passado ao responsável (segue o atendente atual):', e?.message || e); return null; }
}

export function textoTriagemEquipe({ perfil = null, dossie = {}, lancamentoVigente = false, comAgenda = false } = {}) {
  if (perfil && ROLES_PAGANTES.includes(perfil.role)) return '';
  const falta = faltaDossie(dossie || {});
  // 24/12 (dono): substitui a regra de 17/12. A venda validada vai pelo link; ninguém é repassado.
  const solucoes = lancamentoVigente
    ? 'a palestra (com uma oferta especial para quem participar) e o GRUPO dos avisos para quem quer aprender ou está estudando; a Busca de imóveis com o filtro dela; o Investidor Pro para analisar sozinha; a Assessoria para quem quer arrematar com a equipe'
    : 'a Busca de imóveis com o filtro dela; o curso Pronto para Arrematar em 7 Dias para quem quer aprender; o Investidor Pro para analisar sozinha; a Assessoria para quem quer arrematar com a equipe';
  return `${textoReuniaoEspecialista(AGENDA_ASSESSORIA, comAgenda)}${textoVendaComPergunta()}\nNo começo da conversa e para dúvida que você resolve, NÃO ofereça atendente, reunião nem ligação: leve para a solução da plataforma que combina com ela (${solucoes}). `
    + 'Se a última mensagem dela for "Agendar conversa" (o botão) ou "Falar com atendente" (o botão antigo), ela quer a reunião: vale o perfil de sempre. Com as quatro respostas, vá ao passo 2; senão, pergunte só o que falta ou, sem o perfil, siga para o curso ou o Investidor Pro.'
    + (falta.length ? ` Ainda falta saber ${falta.join(', ')}: pergunte uma coisa por vez, como conversa, sem condicionar a ajuda à resposta.` : '');
}

// ENCERRAR A CONVERSA QUE SE COMPLETOU (12/12, dono: "se a pessoa responder todas as perguntas montando o perfil, receber
// o link, tudo certinho, avisa que vai encerrar… estamos sempre a uma mensagem de distância, para não deixar o chamado
// aberto"). O código decide SE pode; a IA decide se ESTA resposta fecha (sem pergunta nova da pessoa) e marca [[ENCERRAR]].
// Completa = dossiê mínimo + link já enviado por nós + convidada ao grupo vigente (sem grupo vigente, basta o resto).
export function conversaCompleta({ conv, perfil = {}, grupo, hist = [] }) {
  if (faltaDossie(perfil).length) return false;
  if (grupo?.link && !jaConvidadoPara(conv, grupo)) return false;
  return hist.some((m) => m && m.autor !== 'pessoa' && /https?:\/\//i.test(String(m.texto || '')));
}
const TEXTO_ENCERRAR = 'a conversa já cumpriu tudo (perfil levantado, link enviado, grupo). Se nesta mensagem a pessoa só agradeceu, confirmou ou se despediu — sem pergunta nem assunto novo —, responda curto, avise com carinho que vai encerrar o atendimento por aqui, que estamos sempre a uma mensagem de distância quando precisar, e inclua no fim a linha [[ENCERRAR]]. Se ela trouxe pergunta ou assunto novo, responda e NÃO encerre.';
//  - quem quer a vaga e NÃO passa o e-mail (não lembra, não responde) é convidado na hora (12/12, dono: "o principal é ter o
//    telefone e o nome; o e-mail é um complemento"): sem e-mail não há inscrição, e o grupo é por onde chega o link da sala.
// 15/12 (dono, conversas do dia): 8 de 11 pessoas mandaram só "quero garantir minha vaga", a IA respondeu pedindo nome ou
// e-mail e elas não voltaram; em 5 dias, 2 de 68 receberam o grupo na primeira resposta. Quem pede a vaga recebe o link JÁ.
export function pediuVaga(hist = []) {
  return hist.some((m) => m && m.autor === 'pessoa' && /\bvaga\b|me inscrev|quero (participar|me inscrever|assistir)|inscri[cç][aã]o/i.test(String(m.texto || '')));
}
// ANÚNCIO DO WORKSHOP (22/12, dono): "deve direcionar ao convite para participar do evento. Caso ela diga que não tem interesse,
// verificar se tem potencial para comprar algum dos produtos e assim se tornar um assessorado". Na madrugada de 22/12 duas pessoas
// pediram "mais informações" e só receberam perguntas: o momento do grupo e o estágio CONHECER seguravam o convite.
/** A resposta comporta o link do grupo? Não quando foi para a equipe, encerrou, falou de Assessoria ou mostrou imóveis. Puro. */
export const cabeConvite = (out) => !!(out?.resposta && !out.escalar && !out.encerrar && !out.acervo && !out.bug && out.oferta !== 'assessoria');
/** Convite do anúncio sem o dia e a hora (no ensaio de 22/12 saiu só o link): entra a frase pronta antes da pergunta. O link é colado depois do "grupo". Puro. */
export function completarConvite(resposta, grupo, agora = Date.now()) {
  const txt = conviteComHora(resposta, grupo, agora);
  // 30/12 (dono): a oferta especial da palestra vai em todo convite do anúncio, antes da frase do grupo (ou da pergunta).
  if (!txt || !(Date.parse(grupo?.data || '') > agora) || /(?:oferta|condi[çc][ãa]o) especial/i.test(txt)) return txt;
  const oferta = 'Na palestra será feita uma oferta especial para quem participar.';
  const ps = txt.split(/\n{2,}/).map((p) => p.split(/(?<=[.!?])\s+/));
  for (const re of [/\bgrupo\b[^?]*$/i, /\?\s*$/]) {
    const i = ps.findIndex((fs) => fs.some((f) => re.test(f)));
    if (i < 0) continue;
    const k = ps[i].findIndex((f) => re.test(f));
    ps[i].splice(k, 0, oferta);
    return ps.map((fs) => fs.join(' ')).join('\n\n');
  }
  return `${txt}\n\n${oferta}`;
}
function conviteComHora(resposta, grupo, agora) {
  const txt = limparSaidaWa(resposta);
  const t = Date.parse(grupo?.data || '');
  if (!txt || !(t > agora) || /\b\d{1,2}\s?(h|horas)\b/i.test(txt)) return txt;
  const dia = (ms) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' }).format(new Date(ms));
  const hora = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(t)).replace(':00', 'h').replace(':', 'h');
  const quando = dia(t) === dia(agora) ? 'Hoje' : dia(t) === dia(agora + 86400000) ? 'Amanhã' : `Dia ${dia(t)}`;
  const convite = `${quando}, às ${hora}, o Tarcísio dá uma aula gratuita e online sobre como se preparar para arrematar imóveis em leilão. O link da sala e os avisos saem no grupo:`;
  const todos = txt.split(/\n{2,}/).map((x) => x.trim()).filter((x) => x && !(/grupo/i.test(x) && !x.includes('?')));
  // O parágrafo da pergunta vai para o fim, venha onde vier.
  const q = todos.findLastIndex((x) => x.includes('?'));
  const ps = q < 0 ? todos : [...todos.slice(0, q), ...todos.slice(q + 1), todos[q]];
  const ult = ps.at(-1) || '';
  if (!ult.includes('?')) return [...ps, convite].join('\n\n');
  // A pergunta fica por último, mesmo quando veio no mesmo parágrafo da resposta.
  const frases = ult.split(/(?<=[.!?])\s+/);
  const i = frases.findIndex((f) => f.trim().endsWith('?'));
  return [...ps.slice(0, -1), frases.slice(0, i).join(' '), convite, frases.slice(i).join(' ')].filter(Boolean).join('\n\n');
}
/** Última posição dela sobre o evento é um "não"? `hist` cronológico ({ autor, texto }). "Não posso hoje" não é recusa (há outra noite). Puro. */
export function recusouEvento(hist = []) {
  for (let i = hist.length - 1; i >= 0; i--) {
    if (hist[i]?.autor !== 'pessoa') continue;
    const t = String(hist[i].texto || '');
    if (/\bn[ãa]o\s+(tenho|tem|tenho mais|estou com|tive)\s+(nenhum\s+)?interesse|\bsem interesse\b|\bn[ãa]o (me interess\w+|estou interessad\w+)|\bn[ãa]o quero\s+(mais\s+)?(participar|assistir|entrar|(a |o |essa |esse |nenhum\w* )?(aula|palestra|evento|grupo|workshop))/i.test(t)
      && !/\b(carros?|ve[ií]culos?|motos?|terrenos?|casas?|apartamentos?)\b/i.test(t)) return true;
    if (/^\W*n[ãa]o(\W+(obrigad[oa]|quero|valeu))?\W*$/i.test(t)) {
      const nossa = hist.slice(0, i).reverse().find((m) => m && m.autor !== 'pessoa');
      if (/(participar|aula|palestra|grupo|vaga)[^?\n]{0,80}\?\s*$/i.test(String(nossa?.texto || '').trim())) return true;
    }
    if (pediuVaga([hist[i]])) return false;
  }
  return false;
}
/** Escreveu pelo botão do e-mail de oportunidades nos últimos 30 dias e não voltou por um anúncio depois disso? Puro. */
export function veioDoEmail(conv, agora = Date.now()) {
  const em = Date.parse(conv?.email_origem_em || '');
  return em > agora - 30 * 86400000 && !(Date.parse(conv?.origem_em || '') > em);
}
/** O que a IA precisa saber de quem veio pelo e-mail (29/12, dono: vender a assessoria, o curso ou a mensalidade). Puro. */
export function textoVeioDoEmail(conv, perfil = null) {
  if (!veioDoEmail(conv)) return '';
  const base = ' Chegou pelo botão do E-MAIL DE OPORTUNIDADES que enviamos: já recebe nossos imóveis por e-mail, então não pergunte como nos conheceu, não peça cadastro e não convide para palestra ou grupo.';
  return base + (perfil && ehPagante(perfil)
    ? ' Já é cliente pago: ajude no que ela trouxe e só apresente solução que ela ainda não tem.'
    : ' Objetivo: entender o que falta (objetivo, cidade, reserva, aprender ou que a equipe faça) e conduzir para UMA solução: Assessoria, curso ou Investidor Pro mensal.');
}
/** Chegou por anúncio, não é da campanha da Assessoria, não pediu a equipe e ainda não viu a palestra: o convite vem primeiro. Puro. */
export function chegouPeloWorkshop({ conv = {}, falas = [], assessoria = false } = {}) {
  if (assessoria || conv?.palestra_assistiu_em || veioDoEmail(conv)) return false;
  if (!(conv?.origem?.source_type === 'ad' || conv?.origem?.headline)) return false;
  return !falas.some((t) => /\bassessoria\b|arremat\w+\s+(por|para|pra)\s+mim/i.test(String(t || '')));
}
const TEXTO_RECUSOU = 'ela disse que NÃO tem interesse no evento: não convide de novo, não mande o grupo e não se despeça. Descubra se há potencial para outro caminho, UMA pergunta por mensagem: já tentou arrematar? quanto tem para investir? quer fazer sozinha ou com a equipe do lado? '
  + 'Com as respostas, indique UM caminho só: quer a equipe e tem a partir de R$ 100 mil = Assessoria; quer aprender no próprio ritmo = curso; quer analisar sozinha = Investidor Pro; menos de R$ 100 mil = curso (com o link aberto) ou Investidor Pro (sem link), perguntando se faz sentido.';
export function momentoDoGrupo({ conv, perfil = {}, falasPessoa = 0, grupo, semEmail = false, querVaga = false, workshop = false, recusou = false }, agora = Date.now()) {
  if (recusou) return { pronto: false, texto: TEXTO_RECUSOU };
  if (jaConvidadoPara(conv, grupo)) return { pronto: false, texto: 'esta pessoa JÁ foi convidada para este grupo. Não convide de novo; só se ela pedir o link outra vez, use [[GRUPO]].' };
  const passou = grupo?.data && Date.parse(grupo.data) <= agora;
  const depois = passou ? ' O evento JÁ ACONTECEU: o grupo é para acompanhar a campanha (avisos, condição), não diga que o evento ainda vai acontecer.' : '';
  const falta = faltaDossie(perfil);
  const horas = grupo?.data ? (Date.parse(grupo.data) - agora) / 3600000 : null;
  const vespera = horas != null && horas > 0 && horas <= 24;
  if (semEmail) return { pronto: true, texto: `ela quer a vaga mas ainda não passou o e-mail (não lembra ou não respondeu). NÃO insista no e-mail: CONVIDE AGORA para o grupo (é por lá que chega o link da sala) e siga a conversa${falta.length ? ` descobrindo, uma pergunta por mensagem: ${falta.join('; ')}` : ''}. O e-mail é complemento: no máximo um pedido a mais, lá na frente.${depois}` };
  // 13/12 (dono): "após algumas perguntas, convidar a pessoa a entrar no grupo… avisar que terá uma condição especial
  // para começar nos leilões pelo Pronto para Arrematar em 7 Dias". Exigir o dossiê inteiro deixou 16 de 41 leads
  // receberem a despedida sem nunca ver o grupo. Agora: 3 falas dela (ou dossiê completo, ou véspera com 2 falas).
  const convite = `Quem entra no grupo é a pessoa, pelo link: nunca diga que você vai colocá-la, adicioná-la ou incluí-la. Ao convidar, diga em UMA frase que é pelo grupo que saem os avisos${passou ? '' : ' e o link da sala'}${passou ? ' e a condição especial do Pronto para Arrematar em 7 Dias' : ''}.${passou ? '' : ' E diga que NA PALESTRA será feita uma oferta especial para quem participar: é na palestra, não no grupo; não diga valor, desconto nem de qual produto é.'}`;
  if (querVaga && !passou) return { pronto: true, texto: `ela PEDIU A VAGA: CONVIDE AGORA, nesta resposta (marque [[GRUPO]]). Diga que a vaga dela está guardada por este WhatsApp e que o link da sala chega pelo grupo. ${convite} Uma mensagem curta, com UMA pergunta só.` };
  if (querVaga && passou) return { pronto: true, texto: `ela pediu a vaga numa palestra que JÁ ACONTECEU. Diga isso com clareza em meia frase; NÃO diga que a vaga está guardada nem fale em link da sala. Convide para o grupo (marque [[GRUPO]]): é por lá que saem a condição especial e os próximos avisos. Depois faça UMA pergunta só.` };
  const seguir = falta.length ? ` Depois do convite, siga montando o dossiê, uma pergunta por mensagem: ${falta.join('; ')}.` : '';
  if (workshop && !passou) return { pronto: true, convite: true, texto: `ela chegou pelo anúncio do evento: CONVIDE AGORA, já nesta resposta (marque [[GRUPO]]), mesmo sem conhecer a pessoa e mesmo no estágio CONHECER (a aula é gratuita: não é produto). Responda em meia frase ao que ela disse, conte numa frase o que é a aula com o Tarcísio, com o DIA e a HORA do bloco EVENTOS, diga que nela será feita uma oferta especial para quem participar (sem valor nem de qual produto é) e que o link da sala e os avisos saem pelo grupo. Não escreva o link: o sistema cola. Termine com UMA pergunta só: ${falta[0] || 'o que ela mais quer resolver num leilão'}. NÃO peça nome nem e-mail nesta mensagem e não pergunte se ela quer participar.` };
  if (!falta.length || falasPessoa >= 3 || (vespera && falasPessoa >= 2)) return { pronto: true, texto: `CONVIDE AGORA para o grupo, nesta resposta (marque [[GRUPO]]). ${convite}${seguir}${depois}` };
  return { pronto: false, texto: `Ainda não convide: faça antes mais uma pergunta, como conversa, para conhecer a pessoa: ${falta.join('; ')}. Na próxima resposta você convida. Exceção: se ela pedir o grupo ou a vaga, convide na hora (marque [[GRUPO]]). ${convite}${depois}` };
}
// A pessoa quer a VAGA, a IA já pediu o e-mail e ela respondeu sem mandar nenhum ("não sei de cabeça", só o nome, áudio).
// `hist` em ordem cronológica. Mandou um e-mail em qualquer fala → false (a inscrição segue pelo [[PALESTRA]]).
const RE_EMAIL = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
export function emailTravado(hist = []) {
  const falas = hist.filter((m) => m && m.texto);
  if (falas.some((m) => m.autor === 'pessoa' && RE_EMAIL.test(m.texto))) return false;
  if (!falas.some((m) => m.autor === 'pessoa' && /palestra|vaga|aula|inscri/i.test(m.texto))) return false;
  const pedido = falas.findIndex((m) => m.autor !== 'pessoa' && /e-?mail/i.test(m.texto));
  return pedido >= 0 && falas.slice(pedido + 1).some((m) => m.autor === 'pessoa');
}

// Convidada para ESTE grupo? Registro antigo (11/12, antes do link por grupo) sem link conta como o grupo da PPA7D.
const GRUPO_LEGADO = 'https://chat.whatsapp.com/Iw9YqqwrWVS1cPdEmBF7IZ';
export function jaConvidadoPara(conv, grupo) {
  if (!grupo?.link || !conv?.grupo_convidado_em) return false;
  if (grupo.desde && Date.parse(conv.grupo_convidado_em) < Date.parse(grupo.desde)) return false; // convite da aula anterior (mesmo grupo)
  return (conv.grupo_convidado_link || GRUPO_LEGADO) === grupo.link;
}

// ESTÁGIO DA CONVERSA (10/12, dono: "procurar saber mais da pessoa… conversa amigável e direcional, sem bate-pronto").
// O código decide quando a IA pode recomendar: só depois de conhecer o OBJETIVO e o CAMINHO (aprender × arrematar)
// e de pelo menos 3 falas da pessoa — ou antes, se ela PEDIR preço/como comprar. Prompt sozinho não segurou.
/** A aula não é anunciada como "ao vivo" nem como "gravada" (01/01/2027, dono). Tira o "ao vivo" da frase sobre ela; "não é ao vivo" fica. Puro. */
export const semRotuloAoVivo = (resposta) => String(resposta || '').split(/(?<=[.!?\n])/).map((f) => (/\b(?:aula|palestra|transmiss[ãa]o|workshop)\b/i.test(f) && !/\bn[ãa]o\b|\bencontros\b/i.test(f)
  ? f.replace(/,? (?:e )?ao vivo\b/gi, '') : f)).join('');
/** "Está ao vivo agora" fora do horário do evento é falso: a frase sai antes do envio (22/12, João às 8h55). `emCurso` = há sala aberta. Puro. */
export function semAoVivoFalso(resposta, { grupo = null, emCurso = false } = {}, agora = Date.now()) {
  const txt = String(resposta || '');
  const t = Date.parse(grupo?.data || '');
  if (emCurso || (Number.isFinite(t) && agora >= t - 5 * 60000 && agora <= t + 2 * 3600e3)) return txt;
  const falso = /\bao vivo\b.{0,25}\b(agora|neste momento)\b|\bagora\b.{0,15}\bao vivo\b|\b(est[áa]|estamos|estou|est[ãa]o)\s+ao vivo\b|\b(aula|palestra|transmiss[ãa]o|live)\s+(j[áa]\s+)?(est[áa] acontecendo|est[áa] rolando|come[çc]ou)\b/i;
  if (!falso.test(txt)) return txt;
  const limpo = txt.split('\n').map((l) => l.split(/(?<=[.!?])\s+/).filter((f) => !falso.test(f)).join(' ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return limpo || 'Aqui é o Fred, assistente virtual do BidPro.';
}
/** Uma pergunta por mensagem na campanha da Assessoria: corta a segunda. Nome, e-mail e o convite ao especialista ficam. Puro. */
export function umaPergunta(resposta) {
  const txt = String(resposta || '');
  if (/especialista[^?]*\?|e-?mail/i.test(txt)) return txt;
  let feitas = 0;
  return txt.split('\n').map((l) => l.split(/(?<=[.!?])\s+/).map((f) => {
    if (!f.trim().endsWith('?') || /chamar/i.test(f) || /\b(?:tudo (?:bem|bom|certo)|como (?:vai|está|você está))\s*\?$/i.test(f.trim())) return f;
    feitas += 1;
    if (feitas > 1) return '';
    return f.replace(/^(.*\b(?:qual|quais|quanto|onde|que tipo)\b.*?),?\s+e\s+(?:qual|quais|quanto|quando|como|onde|em qual|para qu[êe]|(?:o\s+)?que)\b[^?]*\?(\s*)$/i, '$1?$2');
  }).filter(Boolean).join(' ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
/** Primeiro item do dossiê da Assessoria que a ficha ainda não tem, para a IA perguntar um de cada vez. Puro. */
export function proximoDaAssessoria(d = {}) {
  const tem = (v) => !(v == null || v === '' || (Array.isArray(v) && !v.length));
  return [[d.perfil_investidor, 'o objetivo (investir ou morar)'], [d.cidades_interesse, 'a cidade ou região'],
    // As quatro perguntas do dono (24/12); o tipo de imóvel saiu: quem trata é o especialista.
    // A reserva antes do caminho (28/12, dono): "a equipe faz por você" só é pergunta para quem tem o dinheiro.
    [tem(d.faixa_capital) ? d.faixa_capital : d.capital_disponivel, 'quanto tem de reserva hoje para investir'],
    [d.perfil_ia?.caminho, 'se quer aprender ou que a equipe faça por ela']]
    // Forma de pagamento saiu da lista (22/12, dono): a IA pergunta a RESERVA; à vista × a prazo é o assessor quem orienta.
    .filter(([v]) => !tem(v)).map(([, n]) => n);
}
const HORAS_MENSAGEM_ANTIGA = 6;
/** Modelo de evento ("estamos AO VIVO", "começa em 1 hora", link da sala) com mais de 6 h: o texto não vai à IA, que falava em "aula de ontem". Puro. */
export function avisoVencido(m, agoraMs = Date.now()) {
  const em = Date.parse(m?.ocorrido_em || '');
  if (m?.autor === 'pessoa' || !(agoraMs - em >= HORAS_MENSAGEM_ANTIGA * 3600e3)) return '';
  if (!/estamos ao vivo|come[çc]a em \d|link de acesso:/i.test(String(m.texto || ''))) return '';
  return `[aviso de ${new Date(em).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' })} sobre um evento que já acabou: não comente nem cite]`;
}
/** Prefixo para mensagem NOSSA (IA ou equipe/modelo) com mais de 6 h: data e aviso de que descreve o passado. */
export function carimboDoPassado(m, agoraMs = Date.now()) {
  if (m.autor === 'pessoa' || !m.ocorrido_em) return '';
  // Só o que fala de tempo precisa do carimbo: em toda mensagem, ele virava padrão e a IA passava a copiá-lo.
  if (!/\b(agora|hoje|amanh[ãa]|ao vivo|come[çc]a|come[çc]ou|em \d+ (hora|min)|daqui a pouco|\d{1,2}h)\b/i.test(String(m.texto || ''))) return '';
  const em = Date.parse(m.ocorrido_em);
  if (!Number.isFinite(em) || agoraMs - em < HORAS_MENSAGEM_ANTIGA * 3600e3) return '';
  const quando = new Date(em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return `[mensagem de ${quando}, já passou: o que ela diz sobre "agora", "hoje", "ao vivo" ou horário NÃO vale para o momento atual] `;
}

const RE_PEDIU_OFERTA = /\b(pre[cç]o|quanto (custa|é|fica|sai)|valor (do|da|de)|como (fa[cç]o pra |eu )?(compr|assin|contrat|pag)|quero (assinar|comprar|contratar|fechar)|manda o link|tem (plano|curso)|planos?\b|assessoria|curso|palestra|inscri[cç][aã]o|inscrever|me inscrev|garantir (a |minha )?vaga|aula ao vivo)/i;
export function pediuOferta(textos = []) { return textos.some((t) => RE_PEDIU_OFERTA.test(String(t || ''))); }
export function estagioConversa({ perfil = {}, falasPessoa = 0, pediu = false } = {}) {
  const ia = perfil.perfil_ia || {};
  const objetivo = !!perfil.perfil_investidor;
  // 16/12 (mentoria): a TRAJETÓRIA (já tentou arrematar?) decide o avatar tanto quanto o caminho — qualquer um dos dois basta.
  const caminho = !!ia.caminho || !!ia.trajetoria;
  if (pediu) return { fase: 'recomendar', texto: 'A pessoa PEDIU preço/produto agora: responda o que ela pediu, com o produto certo para o perfil (se ainda não sabe se ela já tentou arrematar, pergunte junto, em uma frase).' };
  if (objetivo && caminho && falasPessoa >= 3) return { fase: 'recomendar', texto: 'Você já conhece o objetivo e a trajetória/caminho dela: pode recomendar o produto do AVATAR dela (ESCADA), ligando ao que ela contou — se o momento da conversa pedir.' };
  const falta = [!objetivo && 'o objetivo dela (renda, revenda, morar…)', !caminho && 'se ela já tentou arrematar antes (fez curso, se cadastrou em site, deu lance) ou está chegando agora', falasPessoa < 3 && 'mais um pouco da história dela'].filter(Boolean);
  return { fase: 'conhecer', texto: `CONHECER: ainda falta saber ${falta.join(', ')}. Nesta mensagem NÃO cite produto, preço nem link: converse, entregue algo útil e faça UMA pergunta que descubra o que falta.` };
}

// Quem assistiu à palestra já nos conhece: a fase 'conhecer' (que apaga a oferta) segurava o curso até a 3ª resposta (23/12).
const ESTAGIO_POS_PALESTRA = { fase: 'recomendar', texto: 'ela já viu a palestra; siga o bloco ELA FOI À PALESTRA na ordem da nota que ela deu.' };
/** Ofertas já feitas nesta conversa (escada de venda): a IA não repete o recusado e sabe o degrau. */
export function textoOfertas(conv) {
  const lista = Array.isArray(conv?.ofertas) ? conv.ofertas.slice(-6) : [];
  if (!lista.length) return '\n\n## OFERTAS JÁ FEITAS nesta conversa: nenhuma ainda.';
  const quando = (em) => new Date(em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return `\n\n## OFERTAS JÁ FEITAS nesta conversa (a mais recente por último; se ela recusou, desça um degrau — não repita): ${lista.map((o) => `${o.produto} (${quando(o.em)})`).join(' → ')}`;
}

// IA respondeu SÓ com marcador ([[PALESTRA]], [[CONTA]], [[GRUPO]], [[ENCERRAR]]): frase curta para a pessoa não
// ficar sem resposta enquanto o fluxo executa a ação (12/12). Sem ação pendente devolve null.
export function fraseSoMarcador(out, nomeConversa) {
  if (!out || out.resposta || !(out.conta || out.grupo || out.replay || out.encerrar || out.agenda)) return null;
  const n = nomeDeTratamento(nomeConversa);
  const nome = n ? `, ${n}` : '';
  if (out.conta) return `Recebi${nome}! Só um instante que já confirmo aqui.`;
  if (out.encerrar) return `Combinado${nome}! Qualquer coisa, é só chamar aqui.`;
  if (out.replay) return `Combinado${nome}! O link da nova transmissão chega por aqui.`;
  return `Combinado${nome}!`;
}

/** Ela acabou de dizer o valor que perguntamos e a IA não consultou o acervo: refaz UMA vez, para mostrar imóveis. Só plano pago (28/12, dono). */
async function cobrarBusca(out, { mensagens, memoria, catalogo }) {
  if (!completoNa(memoria) || !out || out.acervo || out.escalar || !respondeuFaixa(mensagens)) return out;
  const de_novo = await responderSuporte({ completo: completoNa(memoria), mensagens, memoria, canal: 'whatsapp', apiKey: process.env.CLAUDE_KEY, catalogo,
    instrucaoInterna: 'a pessoa acabou de responder a faixa de valor que você perguntou. Responda APENAS com a linha [[ACERVO: …]] (mais o [[DOSSIE]], se houver dado novo), com a cidade, o tipo e o valor que ela contou na conversa; com mais de uma cidade, use a primeira. Não escreva texto, convite nem pergunta agora. Se você não sabe nem o ESTADO, pergunte só a cidade.' });
  return de_novo?.acervo ? { ...de_novo, dossie: de_novo.dossie || out.dossie, perfilLead: de_novo.perfilLead || out.perfilLead } : out;
}

/** Plano pago? Lido do bloco que o próprio código escreveu na memória, para toda chamada (inclusive as refeitas) usar o mesmo nível. */
const completoNa = (memoria) => String(memoria || '').includes(MARCA_NIVEL_COMPLETO);
const temEntrega = (out) => !!(out?.acervo || out?.grupo || out?.sala || out?.replay || out?.conta || out?.escalar || out?.encerrar || out?.agenda);
/** Prometeu e não mandou, ou ela aceitou o que oferecemos e nada foi junto: refaz UMA vez, já com a entrega (15/12). */
async function cobrarEntrega(out, ctx) {
  const r = await cobrarEntregaBase(out, ctx);
  if (!r?.resposta) return r;
  const texto = emailOpcional(semTempoDasAulas(r.resposta, ctx.mensagens));
  return { ...r, resposta: r.grupo ? entraPeloLink(texto) : texto }; // o link só é colado quando há [[GRUPO]]
}
async function cobrarEntregaBase(out, { mensagens, memoria, catalogo, comAgenda = false, ligacao = false }) {
  if (!out || out.falhaIa) return out;
  // Dado de produto fora do catálogo: refaz uma vez; se insistir, a frase inventada sai e entra a resposta franca.
  const inventou = (r) => dadoInventado({ resposta: r || '', mensagens, base: catalogo });
  if (inventou(out.resposta).length) {
    const outra = await responderSuporte({ completo: completoNa(memoria), mensagens, memoria, canal: 'whatsapp', apiKey: process.env.CLAUDE_KEY, catalogo,
      instrucaoInterna: 'sua resposta afirmou tempo de acesso, carga horária, suporte ou certificado que NÃO está no CATÁLOGO. Reescreva: responda só o que está no catálogo e, do resto que ela perguntou, diga com franqueza que não tem a informação confirmada. Link da página do produto só se ela já disse que quer; senão, pergunte se faz sentido para ela.' });
    if (outra?.resposta && !inventou(outra.resposta).length) return { ...outra, dossie: outra.dossie || out.dossie, perfilLead: outra.perfilLead || out.perfilLead };
    const limpa = inventou(out.resposta).reduce((t, f) => t.replace(f, ''), out.resposta).trim();
    console.warn('[wa-resp] dado de produto fora do catálogo retirado da resposta');
    return { ...out, resposta: `Sobre tempo de acesso, carga horária e suporte, não tenho essa informação confirmada aqui.\n\n${limpa}`.trim() };
  }
  const falta = ficouDevendo({ resposta: out.resposta || '', mensagens, entrega: temEntrega(out) || (ligacao && !!out.resposta) });
  if (!falta) return out;
  const nova = await responderSuporte({ completo: completoNa(memoria), mensagens, memoria, canal: 'whatsapp', apiKey: process.env.CLAUDE_KEY, catalogo,
    instrucaoInterna: `${falta === 'vazia' ? 'sua resposta saiu vazia: nenhuma palavra chegaria à pessoa (se você tentou o ACERVO, faltou a sigla do estado em uf=)' : falta === 'busca' ? 'você escreveu um link da Busca por conta própria, e ele não abre: o sistema é quem monta' : falta === 'aceite' ? 'a pessoa ACEITOU o que você ofereceu (imóveis ou link) e sua resposta não entregou' : falta === 'contato' ? 'sua resposta diz que o pedido está registrado ou que alguém da equipe vai entrar em contato. Isso NÃO acontece: ninguém vai chamar. Reescreva sem essa promessa. ' + (comAgenda ? 'Se ela quer falar com um especialista e já contou cidade, objetivo, que quer a nossa equipe fazendo por ela e que tem R$ 100 mil ou mais disponíveis, ofereça os horários com a linha [[AGENDA: oferecer]]; se falta um desses dados, pergunte só ele' : 'Se ela quer falar com um especialista, tem o perfil do bloco REUNIÃO COM O ESPECIALISTA e já deu o e-mail, mande AGORA o link para ela mesma escolher dia e hora: https://www.bidprobrasil.com.br/#/agendar ; se falta o e-mail, peça o e-mail') + '. Sem interesse em reunião, resolva por aqui com as soluções da plataforma' : 'sua resposta promete mandar algo depois, e você não consegue escrever depois'}. ${completoNa(memoria) ? 'Se são imóveis ou busca e você sabe ao menos o ESTADO, responda APENAS com a linha [[ACERVO: …]] com o que ela contou.' : 'Se eram imóveis ou busca, diga em uma frase que isso faz parte do plano pago e siga com a próxima pergunta do dossiê ou com o produto que se encaixa nele.'} Se é um link do CATÁLOGO e ela já disse sim ao produto, escreva o link agora; se ainda não disse, pergunte se faz sentido para ela. Se falta a cidade, pergunte só a cidade. Não prometa nada para depois.` });
  // A segunda só vale se resolveu: entregou, ou ao menos parou de prometer.
  if (!nova || !(temEntrega(nova) || (nova.resposta && !ficouDevendo({ resposta: nova.resposta, mensagens: [], entrega: false })))) {
    console.warn('[wa-resp] resposta ficou devendo a entrega e a refeita não resolveu:', falta);
    return falta === 'busca' ? { ...out, resposta: out.resposta.replace(RE_BUSCA_INVENTADA, `${SITE}/#/buscar?${UTM}&utm_content=acervo`) } : out;
  }
  return { ...nova, dossie: nova.dossie || out.dossie, perfilLead: nova.perfilLead || out.perfilLead };
}

/** A IA quis repassar quem não é cliente (24/12): refaz UMA vez pela reunião; se insistir, entra o próximo passo pronto. */
async function trocarPorReuniao(out, { mensagens, memoria, catalogo, qualif = null, comAgenda = false }) {
  const nova = await responderSuporte({ completo: completoNa(memoria), mensagens, memoria, canal: 'whatsapp', apiKey: process.env.CLAUDE_KEY, catalogo, instrucaoInterna: INSTRUCAO_REUNIAO })
    .catch((e) => { console.warn('[wa-resp] resposta pela reunião não gerada:', e?.message || e); return null; });
  const dados = { dossie: nova?.dossie || out.dossie, perfilLead: nova?.perfilLead || out.perfilLead };
  if (nova && !nova.falhaIa && !nova.escalar && (nova.resposta || nova.agenda) && !RE_CONTATO_PROMETIDO.test(nova.resposta || '') && !disseRepasse(nova.resposta)) return { ...nova, acervo: null, ...dados };
  console.warn('[wa-resp] a IA insistiu no repasse; entra o próximo passo da reunião');
  // Quem a ficha já diz que está fora do perfil nem passa pela agenda; os demais passam pela conferência de executarAgenda.
  const agendar = comAgenda && !qualif?.fora;
  return { ...out, ...dados, escalar: false, encerrar: false, acervo: null,
    resposta: agendar ? 'Vamos marcar uma conversa por vídeo com um dos nossos especialistas.' : proximoDaReuniao(mensagens, { link: AGENDA_ASSESSORIA, qualif }),
    ...(agendar ? { agenda: { acao: 'oferecer', pref: '' } } : {}) };
}

/** Link do grupo junto da frase do convite, com a pergunta por último (no fim da mensagem ele soterrava a pergunta). */
export function colarGrupo(texto, link, passou = false) {
  const ps = String(texto || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const i = ps.findIndex((p) => /grupo/i.test(p));
  if (i >= 0) { ps.splice(i + 1, 0, link); return ps.join('\n\n'); }
  const convite = passou ? `Os avisos e a condição especial saem pelo grupo:\n${link}` : `O link da sala chega pelo grupo de quem vai participar:\n${link}`;
  if (ps.length > 1 && ps.at(-1).includes('?')) ps.splice(-1, 0, convite); else ps.push(convite);
  return ps.join('\n\n');
}

/** A resposta não saiu nem na nova tentativa (28/12, Carmen): a pessoa está esperando e o dono precisa saber. Nunca lança. */
const avisarNaoSaiu = (tel, conv, erro) => registrarAlerta({ chave: `wa:resposta-nao-saiu:${tel}`, origem: 'whatsapp', nivel: 'critico', titulo: `Resposta não saiu para ${conv?.nome || tel}`,
  detalhe: `A mensagem do Fred falhou no envio e a pessoa está sem resposta. Responda pela conversa. Motivo: ${String(erro?.message || erro).slice(0, 160)}` })
  .catch((e) => console.error('[wa-resp] aviso de resposta não enviada falhou:', e?.message || e));

/** Uma mensagem só: confirmação, convite ao grupo (se houver link) e, por último, a pergunta que a IA tinha feito. */
export function juntarConfirmacao(confirmacao, resposta, linkGrupo = null, manter = false) {
  const semLink = String(resposta || '').replace(/https?:\/\/\S+/g, ' ');
  const pergunta = (semLink.match(/[^.!?\n]+\?/g) || []).map((t) => t.trim()).filter((t) => !/e-?mail/i.test(t)).pop();
  // Ela perguntou algo junto com o e-mail (ou a resposta traz imóveis): a resposta da IA vai inteira, depois da confirmação.
  if (manter) { const r = String(resposta || '').trim(); return [confirmacao, r, linkGrupo && !r.includes(linkGrupo) && `O grupo de quem vai participar, por onde chega o link da sala:\n${linkGrupo}`].filter(Boolean).join('\n\n'); }
  return [confirmacao,
    linkGrupo && `Entra também no grupo de quem vai participar: é por lá que saem os avisos e o link da sala. Na palestra será feita uma oferta especial para quem participar.\n\n${linkGrupo}`,
    pergunta && pergunta.charAt(0).toUpperCase() + pergunta.slice(1)].filter(Boolean).join('\n\n');
}

/** Mensagem com até 3 botões de resposta (só no oficial), espelhada no painel com as opções no fim, como os modelos. */
async function enviarComOpcoes(tel, texto, botoes, tipo = 'interactive') {
  const r = await graphLigacao('POST', 'messages', { messaging_product: 'whatsapp', to: tel, type: 'interactive',
    interactive: { type: 'button', body: { text: texto.slice(0, 1024) }, action: { buttons: botoes.map(([id, title]) => ({ type: 'reply', reply: { id, title } })) } } });
  const wamid = r?.ok?.messages?.[0]?.id;
  // `incerto` = a rede caiu e a Meta pode ter entregue: não manda outra por cima.
  if (!wamid) throw Object.assign(new Error(r?.erro || 'Meta não devolveu o id da mensagem'), { incerto: !!r?.incerto });
  await sb('POST', 'wa_mensagens?on_conflict=wamid', { wamid, telefone: tel, canal: 'oficial', direcao: 'enviada', autor: 'ia', tipo, texto: `${texto}\n\n[${botoes.map((b) => b[1]).join(' · ')}]`, ocorrido_em: new Date().toISOString() }, 'resolution=ignore-duplicates,return=minimal')
    .catch((e) => console.warn('[wa-resp] mensagem com botões não registrada:', e?.message || e));
  return wamid;
}

/** Respostas que não precisam de IA (15/12): botão da campanha e chegada pelo anúncio. Devolve o nome da ação ou null. */
async function respostaPronta({ tel, conv, falas, nossas, sala }) {
  if (falaDoAniversario(falas)) {
    const [entrada, pro, perfil] = await Promise.all([ofertaDeEntrada(), sb('GET', 'planos_config?plano_key=eq.top2&ativo=is.true&select=preco&limit=1'),
      conv?.user_id ? sb('GET', `perfis?id=eq.${conv.user_id}&select=role,plano_pago_em&limit=1`) : null]);
    const p = perfil?.[0];
    const a = respostaDoAniversario({ falas, nossas, nome: nomeDaConversa(conv), entrada: entrada?.[0] || null, cheio: pro?.[0]?.preco, jaAssinou: !!p && (p.role !== 'explorador' || !!p.plano_pago_em) });
    if (a) { await enviarERegistrar(tel, a.texto, 'oficial'); return a.acao; }
  }
  if (nossas.length) {
    if (!nossas.some((m) => m.autor === 'equipe')) return null;
    const b = respostaDoBotao({ falas, nossas, cfgSala: sala, nome: nomeDaConversa(conv), replay: conv?.replay_interesse_em || conv?.palestra_assistiu_em ? null : await replayAgora() });
    if (!b) return null;
    await enviarERegistrar(tel, b.texto, 'oficial');
    return `botao_${b.acao}`;
  }
  // Frase pronta do anúncio da Assessoria, de quem não tem cadastro: a abertura é sempre a mesma (30/12, arena).
  if (!conv?.user_id && soFraseDaAssessoria(falas)) {
    await enviarERegistrar(tel, ABERTURA_ASSESSORIA, 'oficial');
    return 'abertura_assessoria';
  }
  if (sala || !soPediuVaga(falas)) return null;
  const [grupo, lanc] = await Promise.all([grupoVigente(sb), lancamentoAtual()]);
  // Só com palestra por acontecer E o grupo DELA; sem isso a IA explica o que existe hoje.
  if (!grupo?.link || !lanc || lanc.grupo !== grupo.link || !(Date.parse(lanc.data) > Date.now())) return null;
  await enviarComOpcoes(tel, textoChegada({ nome: nomeDaConversa(conv), lanc, grupo }), BOTOES_OBJETIVO);
  await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { grupo_convidado_em: new Date().toISOString(), grupo_convidado_link: grupo.link }, 'return=minimal')
    .catch((e) => console.warn('[wa-resp] convite ao grupo não registrado (pode repetir):', e?.message || e));
  return 'chegada_com_botoes';
}

async function atender(tel, pendentes) {
  const ids = pendentes.map((m) => m.id);
  // Reivindica: só o que AINDA está pendente vira 'processando' — dois disparos simultâneos
  // (webhook + cron) não respondem a mesma mensagem duas vezes.
  // 10/12: também reivindica a que ficou ESPERANDO HUMANO (ignorada com o marcador) — é ela que a IA
  // retoma depois de 30 min sem resposta da equipe.
  const minhas = await sb('PATCH', `wa_mensagens?id=in.(${ids.join(',')})&or=(resposta_status.eq.pendente,and(resposta_status.eq.ignorada,resposta_erro.like.${encodeURIComponent(ESPERANDO)}*))&select=id`,
    { resposta_status: 'processando', resposta_pega_em: new Date().toISOString() }, 'return=representation');
  const meus = (minhas || []).map((m) => m.id);
  if (!meus.length) return 'ja_reivindicada';

  const [conv] = await sb('GET', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}&select=*`) || [];
  const agora = Date.now();
  const canal = canalDaConversa(conv);   // responde pelo número por onde a pessoa falou (29/11)
  // COPRODUTORES (12/12, dono): "próximo lançamento 19/01 às 20h" e depois "sim" cadastram o próximo lançamento
  // (api/_lancamento.js). Só para os números de app_config.coprodutores_wa; receptivo — eles escreveram, a resposta sai
  // na janela gratuita. Mensagem que não é comando segue o fluxo normal.
  try {
    const txt = pendentes.filter((m) => meus.includes(m.id)).map((m) => m.texto || '').join('\n');
    const resp = await comandoCoprodutor(tel, txt);
    if (resp) {
      const wamid = await enviarTextoWhatsapp(tel, resp, { canal });
      if (wamid) await sb('POST', 'wa_mensagens?on_conflict=wamid', { wamid, telefone: tel, canal, direcao: 'enviada', autor: 'ia', texto: resp, ocorrido_em: new Date().toISOString() }, 'resolution=ignore-duplicates,return=minimal')
        .catch((e) => console.warn('[wa-resp] resposta do comando não registrada:', e?.message || e));
      await marcar(meus, { resposta_status: 'respondida', resposta_erro: 'comando_coprodutor' });
      return 'comando_coprodutor';
    }
  } catch (e) { console.error('[wa-resp] comando de coprodutor falhou (segue o fluxo normal):', e?.message || e); }
  // RESPOSTA AUTOMÁTICA DE EMPRESA (15/12): "agradece seu contato, retornaremos" não é a pessoa. Ninguém responde nem é avisado; quando
  // ela escrever de verdade, a conversa segue. Só vale para quem já recebeu algo nosso (o robô responde, não puxa conversa).
  const minhasFalas = pendentes.filter((m) => meus.includes(m.id));
  let nossas = [];
  try {
    nossas = (await sb('GET', `wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&direcao=eq.enviada&select=wamid,autor,tipo,texto,criado_em&order=criado_em.desc&limit=6`)) || [];
  } catch (e) { console.warn('[wa-resp] últimas nossas ilegíveis (segue pela IA):', e?.message || e); nossas = null; }
  if (nossas?.length && minhasFalas.length && minhasFalas.every((m) => ehAutomatica(m.texto))) {
    await marcar(meus, { resposta_status: 'ignorada', resposta_erro: 'resposta automática de empresa' });
    return 'resposta_automatica';
  }
  // AVALIAÇÃO DA PALESTRA (23/12): guarda nota e comentário mesmo com a equipe conduzindo. Só a nota tem resposta
  // pronta (uma vez): Regular/Não gostei → o que melhorar; Muito boa → a pergunta do treinamento (adiante, depois de saber quem conduz e
  // quem ela é). Quem escreveu mais segue o fluxo normal. Falha ao guardar não tira a pessoa da conversa.
  let ofertarPosNota = false;
  try {
    const av = canal === 'oficial' ? lerAvaliacao({ minhas: minhasFalas, nossas: nossas || [], saida: pedidoDeSaida }) : null;
    if (av) {
      const { pedir, ofertar, repetida } = await gravarAvaliacao(sb, tel, av);
      ofertarPosNota = ofertar;
      if (repetida) {
        await marcar(meus, { resposta_status: 'respondida', resposta_erro: 'nota repetida' });
        return 'avaliacao_repetida';
      }
      // 24/12 (Oseias): chamado "em atendimento" só porque a equipe mandou o link da sala fazia a oferta esperar 30 min. Quem responde
      // ao convite da avaliação volta para a IA; o atendente segue designado. Pausa explícita e quem espera uma pessoa ficam como estão.
      if ((pedir || ofertar) && conv?.chamado_id && !(Date.parse(conv.ia_pausada_ate || '') > agora)) {
        await sb('PATCH', `chamados?id=eq.${conv.chamado_id}&status=eq.em_atendimento`, { status: 'aberto', atualizado_em: new Date().toISOString() }, 'return=minimal')
          .catch((e) => console.warn('[wa-resp] chamado da avaliação não voltou para a IA:', e?.message || e));
      }
      if (pedir && !conv?.optout_em) {
        await enviarERegistrar(tel, PEDE_COMENTARIO, canal);
        await marcar(meus, { resposta_status: 'respondida', resposta_erro: 'avaliacao_palestra' });
        return 'avaliacao_palestra';
      }
    }
  } catch (e) { console.error('[wa-resp] avaliação da palestra não registrada (segue o fluxo normal):', e?.message || e); }
  // PEDIU OU ACEITOU LIGAÇÃO (15/12, dono): o pedido de autorização sai na hora, com a IA ou com a equipe conduzindo.
  let estadoLigacao = null;
  const falas = pendentes.filter((m) => meus.includes(m.id)).map((m) => m.texto || '');
  try {
    const [nossa] = (await sb('GET', `wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&direcao=eq.enviada&select=texto&order=criado_em.desc&limit=1`)) || [];
    if (pediuLigacao(falas, nossa?.texto) && !falas.some(pedidoDeSaida)) {
      estadoLigacao = await pedirLigacaoAutomatico(sb, conv);
      if (estadoLigacao === 'liberada') {
        const [ch] = (await sb('GET', `chamados?id=eq.${conv.chamado_id}&select=atendente_id`)) || [];
        await avisarNoCelular([ch?.atendente_id || (await atendentePadraoWa())?.id].filter(Boolean), {
          title: `📞 ${String(conv.nome || 'Contato').slice(0, 60)} pediu ligação`, body: 'A ligação já está autorizada: é só abrir a conversa e tocar em Ligar.',
          url: '/atendimento/#/atendimento', tag: `wa-${conv.chamado_id}`,
        });
      }
    }
  } catch (e) { console.error('[wa-resp] pedido automático de ligação falhou (segue sem):', e?.message || e); }
  // "Ok" ao horário combinado pela equipe confirma a reunião, mesmo com humano conduzindo (23/12). Não envia nada à pessoa.
  await confirmarCombinadoPelaEquipe({ sb, tel, falas, ultimaNossa: nossas?.[0] })
    .catch((e) => console.error('[wa-resp] confirmação da reunião combinada pela equipe falhou:', e?.message || e));
  // HUMANO CONDUZ (pausa por escalada/resposta da equipe, ou chamado assumido/esperando atendente):
  // a IA não fala por cima — MAS não deixa a pessoa sozinha (10/12, arena). Passados 30 min sem
  // nenhuma resposta depois da mensagem dela, a IA retoma, avisa a pessoa e o atendente.
  let humanoConduz = conv?.ia_pausada_ate && Date.parse(conv.ia_pausada_ate) > agora ? 'humano assumiu a conversa' : null;
  let statusChamado = null;
  if (!humanoConduz && conv?.chamado_id) {
    const [ch] = (await sb('GET', `chamados?id=eq.${conv.chamado_id}&select=status`).catch((e) => { console.warn('[wa-resp] status do chamado ilegível:', e?.message || e); return []; })) || [];
    if (ch && ['em_atendimento', 'aguardando_atendente'].includes(ch.status)) { humanoConduz = `chamado ${ch.status} — humano conduz`; statusChamado = ch.status; }
  }
  // 16/12: o convite da recuperação saiu pela IA depois da conversa da equipe; a resposta a ele é da IA (só a pausa por
  // chamado; pausa explícita de um atendente, `ia_pausada_ate`, continua valendo).
  if (statusChamado && (respondeAoConviteDaIa(nossas) || nossas?.[0]?.tipo === TIPO_CONFIRMAR)) humanoConduz = null;
  // SIM POR ESCRITO ao pedido de ligação (24/12, caso Wyron): só o botão autoriza. Orienta uma vez, mesmo com a equipe conduzindo.
  // Falou de outra coisa junto: com a IA, ela mesma orienta (textoPedidoParaIa); com a equipe, orienta e a mensagem segue esperando.
  if (estadoLigacao === 'ja_pedido') {
    try {
      const so = soAceitouLigacao(falas, nossas?.[0]?.texto);
      if (so || humanoConduz) {
        const ult = (await sb('GET', `wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&select=direcao,tipo,texto,ocorrido_em,criado_em&order=criado_em.desc&limit=40`)) || [];
        const dp = depoisDoPedido(ult);
        if (dp?.resposta && !dp.orientada) {
          await enviarERegistrar(tel, TEXTO_ORIENTACAO, canal, TIPO_ORIENTACAO);
          if (so) {
            await marcar(meus, { resposta_status: 'respondida', resposta_erro: TIPO_ORIENTACAO });
            return TIPO_ORIENTACAO;
          }
        }
      }
    } catch (e) { console.error('[wa-resp] orientação da ligação falhou (segue o fluxo normal):', e?.message || e); }
  }
  let retomou = false;
  if (humanoConduz) {
    const minhasMsgs = pendentes.filter((m) => meus.includes(m.id));
    const maisAntiga = Math.min(...minhasMsgs.map((m) => Date.parse(m.criado_em)).filter(Number.isFinite));
    const desde = new Date(Number.isFinite(maisAntiga) ? maisAntiga : agora).toISOString();
    const respondeu = await sb('GET', `wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&direcao=eq.enviada&tipo=not.in.(pedido_ligacao,${TIPO_ORIENTACAO},${TIPO_LINK_SALA})&criado_em=gt.${encodeURIComponent(desde)}&select=id&limit=1`);
    if (respondeu?.length) {
      await marcar(meus, { resposta_status: 'ignorada', resposta_erro: 'humano respondeu' });
      return 'humano_respondeu';
    }
    if (!Number.isFinite(maisAntiga) || agora - maisAntiga < ESPERA_HUMANO_MS) {
      await marcar(meus, { resposta_status: 'ignorada', resposta_erro: `${ESPERANDO}: ${humanoConduz}` });
      return 'aguardando_humano';
    }
    // 15/12 (Bela): o dono ofereceu a Assessoria, ela disse "Ok" e a IA voltou por cima repetindo a pergunta. Se a equipe falou
    // por último e a pessoa só confirmou, a vez é da equipe: a IA não entra, só avisa no celular (uma vez).
    if (minhasMsgs.every((m) => soConfirmou(m.texto))) {
      const [antes] = (await sb('GET', `wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&direcao=eq.enviada&criado_em=lt.${encodeURIComponent(desde)}&select=autor&order=criado_em.desc&limit=1`)) || [];
      if (antes?.autor === 'equipe') {
        await marcar(meus, { resposta_status: 'ignorada', resposta_erro: 'só confirmou; a vez é da equipe' });
        const [ch] = conv?.chamado_id ? ((await sb('GET', `chamados?id=eq.${conv.chamado_id}&select=atendente_id`).catch((e) => { console.warn('[wa-resp] atendente ilegível:', e?.message || e); return []; })) || []) : [];
        await avisarNoCelular([ch?.atendente_id || (await atendentePadraoWa())?.id].filter(Boolean), {
          title: `💬 ${String(conv?.nome || 'Contato').slice(0, 60)} respondeu e espera você`, body: `“${String(minhasMsgs.at(-1)?.texto || '').slice(0, 80)}” há 30 min. A IA não vai entrar nesta conversa.`,
          url: '/atendimento/#/atendimento', tag: `wa-${conv?.chamado_id || tel}`,
        }).catch((e) => console.error('[wa-resp] push da vez da equipe:', e?.message || e));
        return 'vez_da_equipe';
      }
    }
    // 30 min sem ninguém: a IA retoma. Tira a pausa e devolve o chamado à fila (o atendente segue designado).
    retomou = true;
    await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { ia_pausada_ate: null }, 'return=minimal');
    if (conv?.chamado_id) {
      await sb('PATCH', `chamados?id=eq.${conv.chamado_id}&status=in.(em_atendimento,aguardando_atendente)`, { status: 'aberto', atualizado_em: new Date().toISOString() }, 'return=minimal')
        .catch((e) => console.warn('[wa-resp] não devolvi o chamado à fila:', e?.message || e));
    }
  }
  // Janela de 24 h só existe na Cloud API oficial; pela Evolution não há essa regra.
  if (regrasDoCanal(canal).janela24h && (!conv?.ultima_msg_deles_em || agora - Date.parse(conv.ultima_msg_deles_em) > JANELA_MS)) {
    await marcar(meus, { resposta_status: 'ignorada', resposta_erro: 'fora da janela de 24h' });
    return 'fora_janela';
  }
  // Atendente ASSUMIU o chamado na tela de Atendimento (ou ele está esperando um): a IA não fala
  // por cima. Finalizar o chamado devolve a conversa à IA (a próxima mensagem abre outro).
  // (o caso "chamado assumido" agora é tratado acima, junto com a pausa — mesma regra dos 30 min)
  // AGENDA PELA CONVERSA (23/12, api/_wa-agenda.js): só com a chave ligada para este número; senão, segue o fluxo do link.
  const agenda = agendaLigada(await lerModoAgenda(sb), tel) ? await lerAgenda(sb, tel) : null;
  // "Cancelar" de quem tem reunião é sobre a reunião; "sair", "parar" etc. continuam descadastrando.
  const cancelaReuniao = !!agenda?.reserva && soCancelar(falas);
  // A reunião marcada pelo SITE vale igual, com ou sem a agenda pela conversa (23/12, Luzia). Leitura falhou: `lerAgenda` registra e segue sem.
  const reuniao = (agenda || (canal === 'oficial' ? await lerAgenda(sb, tel) : null))?.reserva || null;
  if (!cancelaReuniao && pendentes.some((m) => pedidoDeSaida(m.texto))) {
    const ok = 'Tudo certo, não vou mais te enviar mensagens. Se precisar de algo sobre leilões, é só chamar por aqui.';
    let idOk = null;
    try { idOk = await enviarTextoWhatsapp(tel, ok, { canal }); } catch (e) { console.warn('[wa-resp] confirmação de saída não saiu:', e?.message || e); }
    if (idOk) await sb('POST', 'wa_mensagens?on_conflict=wamid', { wamid: idOk, telefone: tel, canal, direcao: 'enviada', autor: 'ia', texto: ok, ocorrido_em: new Date().toISOString() }, 'resolution=ignore-duplicates,return=minimal');
    await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { optout_em: new Date().toISOString() }, 'return=minimal');
    await sb('PATCH', `wa_disparos?telefone=eq.${encodeURIComponent(tel)}&status=in.(agendado,enviando)`, { status: 'cancelado', erro: 'pediu SAIR' }, 'return=minimal').catch(() => {});
    await marcar(meus, { resposta_status: 'respondida', resposta_erro: 'optout' });
    return 'optout';
  }
  // Respondeu a uma mensagem ATIVA: a fila para de insistir (sem lembrete) e o funil conta.
  await sb('PATCH', `wa_disparos?telefone=eq.${encodeURIComponent(tel)}&status=eq.enviado`, { status: 'respondido' }, 'return=minimal').catch(() => {});

  // ÁUDIO AINDA SEM TEXTO (14/12, dono: "disse que não conseguiu transcrever, e o áudio estava legível"). A trava de
  // telefonesComAudioPendente olha a fila lida no INÍCIO da rodada; o áudio do dono chegou 9 s depois do PDF, entrou no
  // histórico como "[áudio]" e a IA respondeu "chegou sem som" 2 s antes de a transcrição terminar. Confere de novo AQUI,
  // logo antes do contexto: com áudio de < 3 min ainda não transcrito, nada é marcado e a próxima rodada responde a tudo.
  const audioNaoTranscrito = await sb('GET', `wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&direcao=eq.recebida&tipo=in.(audio,audioMessage)`
    + `&midia=not.is.null&midia_arquivado_em=is.null&criado_em=gt.${encodeURIComponent(new Date(Date.now() - 3 * 60000).toISOString())}&select=id&limit=1`)
    .catch((e) => { console.warn('[wa-resp] checagem de áudio pendente falhou (segue):', e?.message || e); return []; });
  if (audioNaoTranscrito?.length) return 'aguardando_transcricao';

  // O "sim" à reserva, o "cancelar" e o e-mail da reunião não passam pela IA: o banco grava e só então a resposta sai.
  let avisoAgenda = null;
  if (agenda) {
    const a = await atalhoAgenda({ sb, tel, conv, falas, ultimaNossa: nossas?.[0], agenda })
      .catch((e) => { console.error('[wa-resp] atalho da agenda falhou (segue pela IA):', e?.message || e); return null; });
    if (a?.juntarComIa) avisoAgenda = a;
    else if (a) {
      try {
        // Botões só no número oficial; recusa declarada da Meta cai no texto (envio incerto não: a pessoa receberia duas vezes).
        if (a.botoes && canal === 'oficial') await enviarComOpcoes(tel, a.texto, a.botoes, a.tipo).catch((e) => { if (e?.incerto) throw e; console.warn('[wa-resp] botões não saíram, vai em texto:', e?.message || e); return enviarERegistrar(tel, a.texto, canal, a.tipo); });
        else await enviarERegistrar(tel, a.texto, canal, a.tipo);
      }
      catch (e) {
        await marcar(meus, { resposta_status: 'erro', resposta_erro: String(e?.message || e).slice(0, 200) });
        await avisarDonoAgenda(sb, { pessoa: { telefone: tel }, titulo: '⚠️ Resposta sobre a reunião não saiu', corpo: `${conv?.nome || tel}: a agenda foi atualizada, mas a mensagem falhou. Confira a conversa.`, tag: `wa-${conv?.chamado_id || tel}` });
        return 'erro_envio';
      }
      await marcar(meus, { resposta_status: 'respondida', resposta_erro: 'agenda' });
      if (a.oferta) await registrarOferta(tel, conv, a.oferta);
      if (a.escalar) await passarAgendaAoDono(tel, conv, a.escalar);
      return a.escalar ? 'respondida_escalada' : 'agenda';
    }
  }

  // Reunião confirmada e a pessoa só disse "ok", "obrigada", "até": nossa última mensagem já fechou o assunto, não há o que responder.
  if (reuniao?.estado === 'confirmada' && falas.length && falas.every(soFechou) && nossas?.[0]
    && Date.parse(nossas[0].criado_em) >= Date.parse(reuniao.reservado_em) && !String(nossas[0].texto || '').includes('?')) {
    await marcar(meus, { resposta_status: 'ignorada', resposta_erro: 'reunião marcada; ela só confirmou' });
    return 'reuniao_marcada_so_confirmou';
  }

  // Já dissemos que é só avisar o dia e ela disse "ok" (29/12, Carmen: três "Ok" viraram três "Combinado, quando decidir..."): a vez é dela.
  if (!reuniao && falas.length && falas.every(soConfirmou) && esperaElaEscolher(nossas?.[0]?.texto)) {
    await marcar(meus, { resposta_status: 'ignorada', resposta_erro: 'vai escolher o horário; ela só confirmou' });
    return 'vai_escolher_horario';
  }

  const sala = await lerSala(sb).catch((e) => { console.warn('[wa-resp] sala da palestra não lida (segue sem):', e?.message || e); return null; });
  const pronta = canal === 'oficial' && nossas && !retomou
    ? await respostaPronta({ tel, conv, falas: minhasFalas.map((m) => m.texto || ''), nossas, sala })
      .catch((e) => { console.error('[wa-resp] resposta pronta falhou (segue pela IA):', e?.message || e); return e?.incerto ? { incerto: String(e.message) } : null; }) : null;
  if (pronta?.incerto) { await marcar(meus, { resposta_status: 'erro', resposta_erro: `envio incerto: ${pronta.incerto}`.slice(0, 200) }); await avisarNaoSaiu(tel, conv, pronta.incerto); return 'erro_envio'; }
  if (pronta) { await marcar(meus, { resposta_status: 'respondida', resposta_erro: pronta }); return pronta; }

  const { perfil, perfilDossie, memoriaFinal: memoriaBase, mensagens, estagio, grupo, baseDossie, campanhaAssessoria, posPalestra, critica, histAvaliacao, garantirConvite, convitePeloAnuncio } = await montarContexto(tel, conv, pendentes, null, !!agenda);
  // MUITO BOA (24/12, dono): "perguntar se já pensou na oferta, se faz sentido"; o link sai no sim, pela IA. Cliente pagante e quem veio
  // pela Assessoria não recebem esta pergunta: seguem com a IA.
  if (ofertarPosNota && posPalestra && !ehPagante(perfil) && !retomou) {
    try { await enviarERegistrar(tel, OFERTA_POS_NOTA, canal); }
    catch (e) { await marcar(meus, { resposta_status: 'erro', resposta_erro: String(e?.message || e).slice(0, 200) }); await avisarNaoSaiu(tel, conv, e); return 'erro_envio'; }
    await marcar(meus, { resposta_status: 'respondida', resposta_erro: 'avaliacao_oferta' });
    await registrarOferta(tel, conv, 'curso');
    return 'avaliacao_oferta';
  }
  // Quem já é assessorado tem reunião com o analista dele: só vê a agenda se tiver uma reserva aqui.
  const usaAgenda = agenda && (agenda.reserva || !['assessorado', 'assessorado_anual'].includes(perfil?.role));
  // ARREMATE ACOMPANHADO (10/12, dono): cliente com arremate judicial parcelado ainda conosco — a IA sabe da
  // próxima parcela, da guia e dos documentos, cobra o comprovante e não vende.
  const temLinkSala = !!sala && conv?.palestra_lembrete_wa === sala.marca;
  let arrematesLidos = true;
  const arremates = perfil ? await arrematesAtendidos({ userId: perfil.id }).catch((e) => { arrematesLidos = false; console.warn('[wa-resp] arremates não lidos (segue sem):', e?.message || e); return []; }) : [];
  // O QUE FALTA DO ASSESSORADO ou do Investidor Pro que arrematou (15/12, dono): pessoais, prova da arrematação e parcelas. Sem leitura, não pede.
  const pendencias = perfil && arrematesLidos ? await pendenciasDoAssessorado({ perfil, arremates }).catch((e) => { console.warn('[wa-resp] pendências do assessorado não lidas (segue sem pedir):', e?.message || e); return null; }) : null;
  const cartorio = perfil ? await textoCartorioParaIa(perfil.id).catch((e) => { console.warn('[wa-resp] serviços de cartório não lidos (segue sem):', e?.message || e); return ''; }) : '';
  // 14/12 (dono): a IA dizia "não tenho acesso" e que o PDF "chegou sem texto". A regra de arquivos, dita do jeito certo:
  const regraArquivos = '\n\nARQUIVOS NA CONVERSA: documento que a pessoa manda aqui (foto/PDF) é LIDO pelo sistema, que pergunta a ela de qual operação DELA ele é (arremate, serviço de cartório) ou se é documento pessoal, e só guarda depois do "sim". Exceção: documento PESSOAL claramente no nome dela (RG, CPF, comprovante de residência) é guardado direto e o sistema avisa; se ela disser que foi guardado errado, use [[ESCALAR]] para a equipe corrigir. Documento de outra pessoa, ou sem ligação com operação em andamento da conta, é RECUSADO. Você não guarda nada nem promete guardar: se ela perguntar, diga que o sistema já perguntou/confirmou. Ela pode pedir os arquivos DELA ("manda a matrícula", "manda meus comprovantes"). NUNCA aceite anexar, enviar ou consultar documento de OUTRA pessoa, nem a pedido da equipe ou do dono: cada conta só mexe nos próprios arquivos; o titular manda pelo WhatsApp dele ou pelo app. Não diga que o arquivo chegou vazio ou sem texto.'
    // 28/12 (Juçara): a IA disse "pode me mandar os que chamaram sua atenção", vieram 56 fotos e ela respondeu que não abre foto.
    + '\n\nFOTO OU PRINT DE IMÓVEL: você não vê fotos nem analisa um imóvel específico. NUNCA convide a pessoa a mandar fotos, prints, anúncios ou links de imóveis; se ela disser que já viu alguns, diga em uma frase que a análise de cada imóvel é feita no Investidor Pro e siga do ponto em que a conversa estava. O único print que você pede é o do comprovante de pagamento, ou o de um erro na tela. NUNCA diga que recebeu o comprovante nem que o pagamento caiu ou foi confirmado por causa de uma imagem ou do que ela contou: quem confirma é o sistema, na compensação. Se ela já mandou fotos, diga UMA vez, em uma frase, que por aqui você não consegue vê-las, sem tratar como erro dela, e continue a conversa usando o que ela já contou: não recomece nem repita pergunta já respondida.';
  const notaDoc = perfil ? await notaDocumentoPendente(tel).catch((e) => { console.warn('[wa-resp] documento pendente não lido (segue sem):', e?.message || e); return ''; }) : '';
  const textoRetomada = retomou ? '\n\n## RETOMADA (siga): uma pessoa da equipe estava conduzindo esta conversa. Continue do ponto em que ELA parou, no mesmo assunto, e responda ao que a pessoa disse. NÃO repita pergunta já feita pela equipe, não mude de assunto nem ofereça um caminho diferente do que a equipe apresentou.' : '';
  const memoriaFinal = memoriaBase + textoRetomada + textoArremateParaIa(arremates) + textoPendenciasParaIa(pendencias) + textoSalaParaIa(sala, Date.now(), temLinkSala) + cartorio + regraArquivos + notaDoc + textoPedidoParaIa(estadoLigacao)
    + (usaAgenda ? textoAgendaParaIa(agenda) : textoReuniaoMarcada(reuniao)) + (avisoAgenda ? `\n\nO sistema acabou de registrar o e-mail dela e já vai dizer isso no começo da mensagem: responda só ao resto.` : '')
    + (conv?.correcao_pendente ? `\n\nO sistema vai abrir a sua mensagem com esta correção, já escrita: "${conv.correcao_pendente}" Ela vale acima do que foi dito antes na conversa. Não a repita nem peça desculpas de novo: responda só ao que ela escreveu.` : '');
  const entregarGuia = () => entregarGuiaNaConversa(tel, perfil.id, { enviarTexto: (t) => enviarTextoWhatsapp(tel, t, { canal }) });
  if (arremates.length && pendentes.some((m) => meus.includes(m.id) && RE_PEDIU_GUIA.test(String(m.texto || '')))) {
    try {
      const entregue = await entregarGuia();
      if (entregue) { await marcar(meus, { resposta_status: 'respondida', resposta_erro: null }); return 'guia_entregue'; }
    } catch (e) { console.warn('[wa-resp] guia não entregue, segue com a IA:', e?.message || e); }
  }
  // RESPOSTA À PERGUNTA DO DOCUMENTO (14/12, dono): "Sim, é desse" / "Não é" / número da lista → guarda ou recusa.
  if (perfil) {
    try {
      const tratou = await tratarRespostaDocumento({ tel, perfil, msgs: pendentes.filter((m) => meus.includes(m.id)) });
      if (tratou) { await marcar(meus, { resposta_status: 'respondida', resposta_erro: null }); return 'documento_decidido'; }
    } catch (e) { console.warn('[wa-resp] resposta do documento não tratada, segue com a IA:', e?.message || e); }
  }
  // ARQUIVOS DA PRÓPRIA CONTA (14/12, dono): "manda a matrícula / meus comprovantes" → os arquivos dos arremates
  // DESTA conta saem como documento na conversa. Sem arremate, segue para a IA (que explica a regra abaixo).
  const pedidoDocs = perfil && pendentes.find((m) => meus.includes(m.id) && RE_PEDIU_DOCS.test(String(m.texto || '')) && !RE_PEDIU_GUIA.test(String(m.texto || '')));
  if (pedidoDocs) {
    try {
      const entregue = await entregarDocumentosNaConversa(tel, perfil.id, String(pedidoDocs.texto || ''), { enviarTexto: (t) => enviarTextoWhatsapp(tel, t, { canal }) });
      if (entregue) { await marcar(meus, { resposta_status: 'respondida', resposta_erro: null }); return 'documentos_entregues'; }
    } catch (e) { console.warn('[wa-resp] arquivos não entregues, segue com a IA:', e?.message || e); }
  }

  // Botão "Aprovar"/"Recusar" SEM citação (cliente digitou): só decide se houver uma indicação aguardando.
  if (perfil && pendentes.some((m) => meus.includes(m.id) && RE_BOTAO_OPORTUNIDADE.test(String(m.texto || '')))) {
    try {
      const tratou = await tratarBotaoOportunidade({ perfil, msgs: pendentes.filter((m) => meus.includes(m.id)), enviarTexto: (t) => enviarERegistrar(tel, t, canal) });
      if (tratou) { await marcar(meus, { resposta_status: 'respondida', resposta_erro: null }); return 'oportunidade_decidida'; }
    } catch (e) { console.warn('[wa-resp] decisão da indicação falhou, segue com a IA:', e?.message || e); }
  }

  // TETO DO LANCE (12/12, fase 4): botão "Autorizo este valor"/"Outro valor" e o pedido "autorizar lance"/"teto 180 mil".
  // Dinheiro: determinístico, antes da IA. O botão autoriza só o valor que estava na mensagem citada.
  if (perfil && pendentes.some((m) => meus.includes(m.id) && RE_BOTAO_TETO.test(String(m.texto || '')))) {
    try {
      const tratou = await tratarBotaoTeto({ perfil, msgs: pendentes.filter((m) => meus.includes(m.id)), enviarTexto: (t) => enviarERegistrar(tel, t, canal) });
      if (tratou) { await marcar(meus, { resposta_status: 'respondida', resposta_erro: null }); return 'teto_botao'; }
    } catch (e) { console.warn('[wa-resp] botão do teto falhou, segue com a IA:', e?.message || e); }
  }
  if (perfil && pendentes.some((m) => meus.includes(m.id) && RE_PEDE_TETO.test(String(m.texto || '')))) {
    try {
      const tratou = await mostrarTetoWa({ perfil, tel, msgs: pendentes.filter((m) => meus.includes(m.id)), enviarTexto: (t) => enviarERegistrar(tel, t, canal) });
      if (tratou) { await marcar(meus, { resposta_status: 'respondida', resposta_erro: null }); return 'teto_mostrado'; }
    } catch (e) { console.warn('[wa-resp] teto não mostrado, segue com a IA:', e?.message || e); }
  }

  // ANDAMENTO DA AQUISIÇÃO (12/12, fase 5): habilitação, lance, arrematação e registro, quando o cliente pergunta.
  // Sem aquisição em curso devolve false e a IA responde (ela ainda tem o contexto de arremate/cartório).
  if (perfil && pendentes.some((m) => meus.includes(m.id) && RE_PEDE_ANDAMENTO.test(String(m.texto || '')))) {
    try {
      const tratou = await mostrarAndamentoWa({ perfil, msgs: pendentes.filter((m) => meus.includes(m.id)), enviarTexto: (t) => enviarERegistrar(tel, t, canal) });
      if (tratou) { await marcar(meus, { resposta_status: 'respondida', resposta_erro: null }); return 'andamento_mostrado'; }
    } catch (e) { console.warn('[wa-resp] andamento não mostrado, segue com a IA:', e?.message || e); }
  }

  // INDICAÇÕES A PEDIDO (12/12, fase 1): o cliente pergunta pelos imóveis que a equipe separou → cada um com Aprovar/Recusar.
  if (perfil && pendentes.some((m) => meus.includes(m.id) && RE_PEDE_INDICACOES.test(String(m.texto || '')))) {
    try {
      const tratou = await mostrarIndicacoesWa({ perfil, tel, msgs: pendentes.filter((m) => meus.includes(m.id)), enviarTexto: (t) => enviarERegistrar(tel, t, canal) });
      if (tratou) { await marcar(meus, { resposta_status: 'respondida', resposta_erro: null }); return 'indicacoes_mostradas'; }
    } catch (e) { console.warn('[wa-resp] indicações não mostradas, segue com a IA:', e?.message || e); }
  }

  // RELATÓRIO PELO WHATSAPP (12/12, fase 2): cliente pede o relatório de um imóvel → fila + cota do plano; o
  // relatorio-fila-cron devolve o resumo aqui. Sem imóvel identificado, a IA segue (e pede o link).
  if (perfil && pendentes.some((m) => meus.includes(m.id) && RE_PEDE_RELATORIO.test(String(m.texto || '')))) {
    try {
      const tratou = await pedirRelatorioWa({ perfil, tel, msgs: pendentes.filter((m) => meus.includes(m.id)), enviarTexto: (t) => enviarERegistrar(tel, t, canal) });
      if (tratou) { await marcar(meus, { resposta_status: 'respondida', resposta_erro: null }); return 'relatorio_pedido'; }
    } catch (e) { console.warn('[wa-resp] pedido de relatório falhou, segue com a IA:', e?.message || e); }
  }

  // 24/12 (dono): pagou e não acessa → a equipe é avisada em código, com ou sem [[ESCALAR]] da IA. A conversa segue com a IA.
  const avisarPago = () => {
    const daPessoa = mensagens.filter((m) => m.autor_tipo === 'cliente').map((m) => m.conteudo);
    return avisarPagoSemAcesso({ situacao: pagoSemAcesso(daPessoa, { novas: Math.max(1, meus.length), pagante: ehPagante(perfil) }),
      sb, avisarNoCelular, enviarEmail, atendentePadrao: atendentePadraoWa, conv, perfil, tel, fala: falas.at(-1), site: SITE });
  };
  let out;
  let lotesCliente = [];
  let pediuImoveisSemPlano = false; // 21/12: pediu imóveis sem plano → a oferta do Investidor Pro é a resposta, não "cedo demais" // fase 3 (12/12): 3 lotes reais colados embaixo da resposta, só para quem é cliente
  const neg = campanhaAssessoria || reuniao || arremates.length ? { etapa: null, oferta: {}, catalogo: semPromoNaoPedida(await catalogoWa(tel), mensagens) } : await negociar(mensagens, await catalogoWa(tel));
  const catalogo = neg.catalogo;
  // "Digitando…" enquanto a IA escreve (23/12, dono: "fica parecendo que parou de mandar msg"). Dura até 25 s ou até a resposta.
  const digitando = () => (canal === 'oficial' ? mostrarDigitando(minhasFalas.at(-1)?.wamid) : null);
  digitando();
  try {
    out = await responderSuporte({ completo: completoNa(memoriaFinal), mensagens, memoria: memoriaFinal, canal: 'whatsapp', apiKey: process.env.CLAUDE_KEY, catalogo });
    // Na campanha da assessoria o valor é parte do dossiê, não pedido de imóveis.
    if (!campanhaAssessoria) out = await cobrarBusca(out, { mensagens, memoria: memoriaFinal, catalogo });
    out = await cobrarEntrega(out, { mensagens, memoria: memoriaFinal, catalogo, comAgenda: !!usaAgenda, ligacao: !!estadoLigacao });
    if (out) out.dossie = conferirCapital(out.dossie, mensagens, reservaConhecida(baseDossie, !!perfilDossie)); // reserva: só a que a pessoa disse (23/12)
    // A IA pediu dado do ACERVO: consulta e pergunta de novo com o resultado (uma vez só por mensagem).
    if (out?.acervo) {
      digitando();
      pediuImoveisSemPlano = !podeReceberImoveis(perfil);
      // Faixa de valor antes dos imóveis (15/12, dono): do pedido, do dossiê, ou perguntada uma vez.
      const faixa = faixaDaBusca(out.acervo, { mensagens, dossie: {
        faixa_capital: out.dossie?.capital || baseDossie?.faixa_capital, capital_disponivel: out.dossie?.capital_valor || baseDossie?.capital_disponivel } });
      const p = faixa.teto ? { ...out.acervo, valor_max: faixa.teto } : out.acervo;
      let r = await consultarAcervo(sb, p);
      // Cidade escrita de outro jeito (ou sem oferta): traz as cidades do estado para a IA sugerir.
      if (r && !r.total && p.cidade_norm) {
        const uf = await consultarAcervo(sb, { uf: p.uf, tipos: p.tipos });
        if (uf?.cidades?.length) r = { ...r, cidades: uf.cidades };
      }
      // 14/12 (dono): os imóveis vão com o link DE CADA UM para TODO MUNDO, não só para quem já é cliente — a página
      // do imóvel abre sem login e tem "Criar conta"/"Entrar" ali, voltando ao imóvel depois. O link da Busca pedia
      // cadastro antes de mostrar qualquer coisa. Filtro exato vazio no BAIRRO: o que existe ali (outra forma de
      // pagamento) e o que existe na cidade (mesma forma) — dito como tal, nunca como se fosse o pedido.
      const encerrado = (l) => encerradoPorDatas(l).encerrado;
      // 15/12 (dono): bairros de interesse do dossiê (e os que ela acabou de citar) vêm na frente, sem excluir os demais.
      const preferidos = bairrosPreferidos(p, out.dossie?.bairros ? { perfil_ia: mesclarNoPerfil(baseDossie || {}, out.dossie).patch.perfil_ia || baseDossie?.perfil_ia } : baseDossie);
      // 14/12 (dono): os já mandados a este número não voltam — "não gostei / tem outro?" traz os PRÓXIMOS.
      const excluir = await idsJaEnviados(sb, tel);
      let alternativa = '';
      // Resumo falhou (r nulo)? Os imóveis vêm de outra leitura, direta — tenta mesmo assim: o link do imóvel não
      // depende do resumo, e sem ele a pessoa só recebia o link da Busca, que pede cadastro (14/12, dono).
      // Segura os imóveis até saber a faixa. Busca sem NENHUM resultado não pergunta valor: diz que não há e sugere afrouxar.
      const perguntarFaixa = !!faixa.perguntar && (!r || r.total > 0);
      const liberaLotes = podeReceberImoveis(perfil);
      if (perguntarFaixa || !liberaLotes) lotesCliente = [];
      else if (r?.total || !r) lotesCliente = await lotesParaCliente(sb, p, perfil?.id, { encerrado, excluir, preferidos });
      else if (r && p.bairro && (p.pagamento || p.pagamentos?.length) && liberaLotes) {
        const semPag = { ...p, pagamento: undefined, pagamentos: undefined };
        const semBairro = { ...p, bairro: undefined };
        const [noBairro, naCidade] = await Promise.all([consultarAcervo(sb, semPag), consultarAcervo(sb, semBairro)]);
        const pg = Object.entries(noBairro?.por_pagamento || {}).map(([k, v]) => `${k === 'a_vista' ? 'só à vista' : k === 'hipotecado' ? 'hipotecário parcelado judicial' : k === 'financiado' ? 'aceita financiamento' : 'forma não informada'} ${v}`).join(', ');
        if (noBairro?.total) alternativa += `\nNO BAIRRO ${p.bairro}, sem o filtro de pagamento: ${noBairro.total} imóvel(is) — ${pg}. Diga com clareza que NENHUM deles é parcelado/financiado.`;
        if (naCidade?.total) {
          alternativa += `\nNA CIDADE (outros bairros) COM a forma de pagamento pedida: ${naCidade.total} — bairros: ${(naCidade.bairros || []).map((b) => `${b.bairro} (${b.n})`).join(', ')}. Os links que vão colados abaixo são DESTES, de OUTROS bairros: apresente-os assim.`;
          lotesCliente = await lotesParaCliente(sb, semBairro, perfil?.id, { encerrado, excluir });
        }
      }
      const ja = lotesCliente.jaEnviados || 0;
      const seq = ja ? `\n\nJÁ MANDADOS ANTES a esta pessoa neste filtro: ${ja} (não voltam). ${lotesCliente.length ? `Estes são os PRÓXIMOS em desconto; depois deles ainda restam ${lotesCliente.restantes}.` : 'NÃO HÁ OUTROS neste filtro: diga isso e sugira afrouxar (outro bairro, valor, tipo ou forma de pagamento).'}`
        : (lotesCliente.restantes ? `\n\nHá mais ${lotesCliente.restantes} além destes; se ela não gostar, os próximos vêm na sequência — pode dizer isso em uma frase.` : '');
      const avisoFaixa = perguntarFaixa
        ? `\n\nFALTA A FAIXA DE VALOR: ainda NÃO mostre imóvel, exemplo nem link, e não diga que separou imóveis. Em 1 ou 2 frases diga quantos há no que ela pediu (e a faixa de lances, se vier acima) e termine com esta pergunta, com as suas palavras: "${PERGUNTA_FAIXA}" É a ÚNICA pergunta desta mensagem.`
        : faixa.teto ? `\n\nO teto de ${brl(faixa.teto)} veio do que ela já contou (capital no dossiê): diga em meia frase que buscou até esse valor e que pode mudar.` : '';
      const nPref = lotesCliente.filter((l) => l.preferido).length;
      const avisoBairro = preferidos.length && lotesCliente.length
        ? `\n\nBAIRROS DE INTERESSE DELA: ${preferidos.join(', ').slice(0, 200)}. ${nPref ? `Dos imóveis abaixo, ${nPref} é(são) desses bairros e vêm primeiro${nPref < lotesCliente.length ? '; o resto é de outros bairros da cidade' : ''}.` : 'NENHUM dos imóveis abaixo é desses bairros: diga isso com clareza e apresente-os como opções em outros bairros da cidade.'}`
        : '';
      const avisoCidades = p.outras_cidades?.length ? `\n\nELA TAMBÉM CITOU: ${p.outras_cidades.join(', ')}. Este resultado é SÓ de ${p.cidade}: diga isso e pergunte se quer ver ${p.outras_cidades[0]} em seguida.` : '';
      const dado = textoAcervoParaIa(p, r) + avisoCidades + alternativa + seq + avisoFaixa + avisoBairro + (!liberaLotes && !perguntarFaixa ? textoImoveisSemPlano({ grupo }) : '') + (lotesCliente.length
        ? `\n\n${lotesCliente.length} imóvel(is) com o link de cada um serão colados AUTOMATICAMENTE logo abaixo da sua resposta (o link abre o imóvel sem login, com criar conta/entrar na própria página). NÃO liste imóveis nem links, nem mande o link da Busca: faça só uma introdução curta (o que buscou e quantos há) e termine dizendo que separou os melhores logo abaixo.`
        : '');
      const segunda = await responderSuporte({ completo: completoNa(memoriaFinal), mensagens, catalogo, canal: 'whatsapp', apiKey: process.env.CLAUDE_KEY,
        memoria: `${memoriaFinal}\n\n## RESULTADO DA CONSULTA AO ACERVO (dado real de agora — use para responder; NÃO peça [[ACERVO]] de novo):\n${dado}` });
      if (segunda?.resposta) out = { ...segunda, dossie: segunda.dossie || out.dossie, perfilLead: segunda.perfilLead || out.perfilLead };
      else if (!out.resposta) out = { ...out, resposta: perguntarFaixa ? PERGUNTA_FAIXA : !liberaLotes ? 'Encontrei imóveis no que você pediu. Cada um com o link, o leiloeiro, o edital e a análise vem no Investidor Pro. Quer que eu te explique como funciona?' : lotesCliente.length ? 'Separei os imóveis que encontrei, logo abaixo:' : `Separei a busca já filtrada para você (ela pede um cadastro rápido antes): ${linkBusca(p)}` };
      // A IA respondeu sem perguntar nada: o código garante a pergunta.
      if (perguntarFaixa && !String(out.resposta || '').includes('?')) out.resposta = `${out.resposta}\n\n${PERGUNTA_FAIXA}`;
    }
    // Ofertou cedo demais (fase CONHECER e ela não pediu): refaz UMA vez, sem produto.
    // Exceção (15/12, dono): a Assessoria depois de já ter mostrado imóveis, quando o pedido é difícil de achar.
    const assessoriaCabe = out?.oferta === 'assessoria' && mensagens.some((m) => m.autor_tipo !== 'cliente' && /#\/imovel\//.test(String(m.conteudo || '')));
    const proPorImoveis = out?.oferta === 'investidor_pro' && pediuImoveisSemPlano;
    if (estagio?.fase === 'conhecer' && out?.oferta && !assessoriaCabe && !proPorImoveis && !out.escalar) {
      const refeita = await responderSuporte({ completo: completoNa(memoriaFinal), mensagens, memoria: memoriaFinal, canal: 'whatsapp', apiKey: process.env.CLAUDE_KEY, catalogo,
        instrucaoInterna: 'sua resposta anterior ofereceu um produto cedo demais. Reescreva SEM produto, preço nem link: reaja ao que a pessoa disse, entregue algo útil e faça UMA pergunta para conhecê-la melhor (objetivo, ou se quer aprender primeiro ou já arrematar).' });
      if (refeita?.resposta && !refeita.oferta) out = { ...refeita, dossie: refeita.dossie || out.dossie, perfilLead: refeita.perfilLead || out.perfilLead };
      else console.warn('[wa-resp] oferta cedo demais e a refeita não serviu; segue a original');
    }
    out = await reconhecer(out, { mensagens, memoria: memoriaFinal, catalogo, dossie: baseDossie });
    // RESPOSTA QUE MORRE (23/12): afirmou e parou, sem pergunta nem entrega. A resposta fica; a IA escreve só a pergunta que a continua.
    if (!out?.falhaIa && !estadoLigacao && !reuniao && !lotesCliente.length && !arremates.length && !['assessorado', 'assessorado_anual'].includes(perfil?.role)
      && semProximoPasso({ resposta: out?.resposta || '', falas, entrega: temEntrega({ ...out, acervo: null }) })) {
      digitando();
      const passo = await responderSuporte({ completo: completoNa(memoriaFinal), mensagens, memoria: memoriaFinal, canal: 'whatsapp', apiKey: process.env.CLAUDE_KEY, catalogo,
        instrucaoInterna: `você já escreveu esta resposta, que vai ser enviada: "${out.resposta.slice(0, 900)}". Ela termina sem próximo passo e a conversa morre aqui. Escreva SÓ UMA pergunta curta para vir logo depois dela, que avance o caso (o que ainda falta saber, ou o próximo passo natural). Não repita o que ela já respondeu, não cite preço nem link, não use marcador.` })
        .catch((e) => { console.warn('[wa-resp] próximo passo não gerado (segue sem):', e?.message || e); return null; });
      const pergunta = soAPergunta(passo?.resposta);
      if (pergunta) out.resposta = `${out.resposta.trim()}\n\n${pergunta}`;
      else console.warn('[wa-resp] resposta sem próximo passo e a pergunta não veio');
    }
  }
  catch (e) {
    await marcar(meus, { resposta_status: 'erro', resposta_erro: `IA: ${String(e?.message || e).slice(0, 150)}` });
    await avisarPago();
    return 'erro_ia';
  }
  // SEM IA (25/12): as duas falharam. Quem não é cliente nem tem assunto da equipe segue pelo roteiro fixo, sem repasse nem pausa da IA.
  const falasRecentes = mensagens.filter((m) => m.autor_tipo === 'cliente').slice(-5).map((m) => m.conteudo);
  const semIa = out?.falhaIa && !escaladaCabe({ out: {}, perfil, falas: falasRecentes, reuniao, arremates }) ? roteiroSemIa(mensagens) : null;
  if (out?.falhaIa) {
    console.error('[wa-resp] IA fora do ar:', semIa ? 'roteiro fixo' : 'repasse à equipe');
    await registrarAlerta({ chave: 'ia:atendimento-fora', origem: 'whatsapp', nivel: 'critico', titulo: 'O Fred está sem IA',
      detalhe: 'O Claude e o Gemini não responderam (em geral, crédito zerado). Quem chega ouve só as perguntas fixas. Confira o saldo em console.anthropic.com/settings/billing.',
      link: 'https://console.anthropic.com/settings/billing' }).catch((e) => console.error('[wa-resp] alerta de IA fora não registrado:', e?.message || e));
  }
  if (semIa) Object.assign(out, { escalar: false, resposta: semIa });
  // 27/12 (dono): só quem tem o perfil da Assessoria é convidado para a reunião. Aqui vale a ficha, já com o que saiu nesta mensagem.
  const fichaAgora = { ...(baseDossie || {}), ...mesclarNoPerfil(baseDossie || {}, out?.dossie || {}).patch };
  const qualif = comUltimoCaso(decidirPeloDossie(fichaAgora, mensagens.filter((m) => m.autor_tipo === 'cliente').map((m) => m.conteudo)), histDoChamado(mensagens));
  // 24/12 (dono): quem não é cliente não é repassado à equipe.
  const destino = out ? destinoDoRepasse({ out, perfil, falas: mensagens.filter((m) => m.autor_tipo === 'cliente').slice(-5).map((m) => m.conteudo), reuniao, arremates }) : 'nada';
  if (destino === 'escalar') out.escalar = true;
  if (destino === 'reuniao') {
    out = await trocarPorReuniao(out, { mensagens, memoria: memoriaFinal, catalogo, qualif, comAgenda: !!usaAgenda });
  }
  if (!reuniao && !arremates.length) out = garantirAgendaDoArremate(out, mensagens, { qualif, comAgenda: !!usaAgenda });
  if (!out?.escalar) await avisarPago();   // com [[ESCALAR]] a equipe já é avisada pelo repasse, adiante
  if (out?.resposta) out.resposta = semRotuloAoVivo(semAoVivoFalso(out.resposta, { grupo, emCurso: !!sala }));
  // Com reunião já marcada o e-mail pode ser pedido (vai no convite) e não cabe outra pergunta de triagem.
  if (campanhaAssessoria && out?.resposta) out.resposta = umaPergunta(agenda?.reserva ? semNomeCompleto(out.resposta) : usaAgenda ? segurarDadosPessoais(out.resposta, mensagens, fichaAgora) : segurarAgenda(segurarDadosPessoais(out.resposta, mensagens, fichaAgora), mensagens, fichaAgora));
  // Uma pergunta por vez vale para todos (29/12: quem veio do Instagram ouviu duas seguidas), não só para o anúncio da Assessoria.
  else if (out?.resposta) out.resposta = umaPergunta(semNomeCompleto(ehPagante(perfil) || posPalestra || usaAgenda || reuniao ? out.resposta : segurarAgenda(out.resposta, mensagens, fichaAgora)));
  if (out?.resposta && !ehPagante(perfil)) {
    if (!['liberar', 'liberada'].includes(neg.etapa)) out.resposta = segurarLinkVenda(out.resposta, mensagens, catalogo);
    if (!posPalestra && !campanhaAssessoria && !reuniao && !out.grupo && !out.escalar) out.resposta = avisarOfertaDaPalestra(out.resposta, mensagens, grupo);
    if (!out.escalar && !out.bug && !out.encerrar && !reuniao && !arremates.length && !out.agenda) {
      const daCritica = garantirConviteDaCritica(out.resposta, critica);
      if (daCritica !== out.resposta) { out.resposta = daCritica; if (critica.curso) out.oferta = 'curso'; }
      const comOferta = garantirOfertaDoElogio(out.resposta, histAvaliacao);
      if (comOferta !== out.resposta) { out.resposta = comOferta; out.oferta = 'curso'; }
    }
    if (!out.escalar && !out.bug && !out.encerrar && !reuniao && !arremates.length && !usaAgenda) out.resposta = garantirConviteReuniao(out.resposta, mensagens, { qualif });
    if (!out.escalar && !out.bug && !out.encerrar && !reuniao && !arremates.length && !out.agenda) {
      const semRepetir = semTerceiraOferta(out.resposta, mensagens);
      if (semRepetir !== out.resposta) { out.resposta = semRepetir; out.oferta = null; }
      out.resposta = depoisDoNao(out.resposta, mensagens);
    }
  }
  if (out?.resposta && !out.escalar && !out.bug && !out.encerrar && !out.agenda && !ehPagante(perfil) && !reuniao && !arremates.length && !neg.etapa) {
    const certo = garantirProdutoQueCabe(out.resposta, produtoDaPessoa(fichaAgora, mensagens), mensagens, { temConta: !!perfil });
    if (certo !== out.resposta) { out.resposta = certo; out.oferta = null; }
  }
  if (out?.resposta && !out.escalar && !out.bug && !out.agenda) Object.assign(out, aplicarNegociacao(out, neg, mensagens, conv));
  if (!usaAgenda && out) out.agenda = null;
  if (usaAgenda && out) {
    // Horário, link ou "está marcado" escritos pela IA saem do texto; no lugar entra o que o banco tem de verdade.
    const l = limparTextoAgenda(out.resposta || '', agenda.reserva, { estrito: !!(campanhaAssessoria || agenda.reserva || out.agenda) });
    out.resposta = l.texto;
    if (l.tirou && !out.agenda && !out.escalar) out.agenda = agenda.reserva ? { acao: 'link' } : { acao: 'oferecer', pref: '' };
    if (out.agenda) {
      if (out.escalar && !out.bug && out.oferta === 'assessoria') out.escalar = false; // a reunião É o encaminhamento
      Object.assign(out, { encerrar: false, grupo: false, conta: null });
    }
  }
  if (out?.resposta) out.resposta = corrigirDiaData(out.resposta, mensagens.filter((m) => m.autor_tipo === 'cliente').slice(-3).map((m) => m.conteudo));
  // Reunião marcada: a triagem acabou. O código tira as perguntas que a IA insistir em fazer (salvo busca de imóvel e o e-mail que falta).
  if (reuniao?.estado === 'confirmada' && out?.resposta && !out.agenda && !out.acervo && !lotesCliente.length && !arremates.length
    && !(usaAgenda && !reuniao.email) && !['assessorado', 'assessorado_anual'].includes(perfil?.role)) {
    out.resposta = semInterrogatorio(out.resposta) || fraseSoMarcador({ encerrar: true }, nomeDaConversa(conv));
    out.grupo = false;
  }
  if (semIa) Object.assign(out, { resposta: semIa, agenda: null, oferta: null });
  // Anúncio do workshop: o convite não depende de a IA lembrar do marcador.
  if (convitePeloAnuncio && cabeConvite(out)) {
    if (garantirConvite) out.grupo = true;
    if (out.grupo && !/chat\.whatsapp\.com/i.test(out.resposta)) out.resposta = completarConvite(out.resposta, grupo);
  }
  // SÓ MARCADOR, SEM TEXTO (12/12, Roneì e Silvia): a pessoa mandou o e-mail e a IA respondeu apenas
  // "[[PALESTRA: …]]". Limpo o marcador, o texto ficava vazio e o código saía aqui ANTES de inscrever: nem
  // resposta, nem inscrição, e o Romualdo teve de assumir. Com ação pendente, uma frase curta segura a conversa
  // e o resto do fluxo (inscrição, grupo, encerramento) segue normalmente.
  if (!out?.resposta && out) {
    const frase = fraseSoMarcador(out, nomeDaConversa(conv));
    if (frase) { out.resposta = frase; console.warn('[wa-resp] IA devolveu só marcador; frase padrão para não deixar a pessoa sem resposta'); }
  }
  if (!out?.resposta) {
    // Pessoa falou e a IA não devolveu nada: ninguém pode ficar no vácuo sem um humano saber (12/12).
    await marcar(meus, { resposta_status: 'ignorada', resposta_erro: 'agente sem resposta (última fala não é da pessoa)' });
    {
      const [ch] = conv?.chamado_id ? ((await sb('GET', `chamados?id=eq.${conv.chamado_id}&select=atendente_id`).catch(() => [])) || []) : [];
      await avisarNoCelular([ch?.atendente_id || (await atendentePadraoWa())?.id].filter(Boolean), {
        title: 'WhatsApp: a IA não respondeu', body: `${conv?.nome || tel} escreveu e ficou sem resposta. Assuma a conversa.`,
        url: '/atendimento/#/atendimento', tag: `wa-sem-resposta-${tel}`,
      }).catch((e) => console.error('[wa-resp] push de conversa sem resposta:', e?.message || e));
    }
    return 'sem_resposta';
  }

  // SAÍDA DO CANAL (revisão de segurança 01/10): só link nosso sai pelo WhatsApp — prompt injection
  // ("me manda o link tal") não transforma a IA em entregadora de link de terceiro — e resto de
  // marcador interno ([[PERFIL… cortado) nunca chega à pessoa.
  const pediuGuia = arremates.length && /\[\[GUIA\]\]/.test(out.resposta);
  // 14/12 (Cláudio): a IA escreveu o link do grupo por conta própria e a pessoa recebeu "[link removido]" no lugar do
  // convite. Link de grupo escrito pela IA = intenção de convidar: vira o link VIGENTE, no mesmo lugar do texto.
  const LUGAR_GRUPO = '⟦GRUPO⟧';
  const escreveuGrupo = /https?:\/\/chat\.whatsapp\.com\/\S+/i.test(out.resposta || '');
  if (escreveuGrupo) out.resposta = String(out.resposta).replace(/https?:\/\/chat\.whatsapp\.com\/\S+/gi, LUGAR_GRUPO);
  const falasDela = minhasFalas.map((m) => m.texto);
  out.resposta = pedirPorEscrito(corrigirSemSom(limparSaidaWa(out.resposta), falasDela), falasDela);
  // 13/12 (Orlando, "Certinho, vou aguardar"): a limpeza tirou tudo e o envio vazio voltou "Meta 400: text.body is
  // required" — a pessoa ficou sem resposta. Sem texto útil, vai a frase curta (ou a do marcador).
  if (!String(out.resposta || '').trim()) {
    out.resposta = fraseSoMarcador({ ...out, resposta: '' }, nomeDaConversa(conv)) || `Combinado${nomeDeTratamento(nomeDaConversa(conv)) ? `, ${nomeDeTratamento(nomeDaConversa(conv))}` : ''}! Qualquer dúvida, estou por aqui.`;
    console.warn('[wa-resp] resposta vazia depois da limpeza; frase padrão no lugar');
  }
  if (lotesCliente.length) out.resposta = `${out.resposta}\n\n${blocoLotes(lotesCliente, { cliente: !!perfil?.id })}`;
  // GRUPO DO LANÇAMENTO (11/12): a IA marcou [[GRUPO]] → o link do lançamento vai colado aqui, depois da limpeza de links
  // (o filtro só deixa passar domínio nosso). Uma vez por pessoa, salvo se ela pedir de novo.
  const convidaGrupo = Boolean(grupo?.link && (escreveuGrupo || (out.grupo
    && (!jaConvidadoPara(conv, grupo) || pendentes.some((m) => /\bgrupo\b/i.test(String(m.texto || '')))))));
  if (out.resposta.includes(LUGAR_GRUPO)) {
    // só o primeiro lugar recebe o link; sem grupo vigente, o lugar some (nada de link velho ou de terceiro)
    let primeiro = true;
    out.resposta = out.resposta.split(LUGAR_GRUPO).reduce((a, b) => { const l = convidaGrupo && primeiro ? grupo.link : ''; primeiro = false; return a + l + b; })
      .replace(/\n{3,}/g, '\n\n').trim();
  } else if (convidaGrupo) out.resposta = colarGrupo(out.resposta, grupo.link, Date.parse(grupo.data) <= Date.now());
  // 16/12: o convite pede "responda SIM"; o sim vale como pedido do link mesmo que a IA esqueça o marcador.
  if (disseSimAoConvite(nossas, minhasFalas.map((m) => m.texto || ''))) out.replay = true;
  else if (!conv?.replay_interesse_em && !conv?.palestra_assistiu_em && naoViuNoConvite(nossas, minhasFalas.map((m) => m.texto || '')) && !out.replay
    && !/transmiss|link/i.test(out.resposta || '')) out.resposta = `${String(out.resposta || '').trim()}\n\n${PERGUNTA_LINK}`.trim();
  if (out.replay && !conv?.replay_interesse_em) await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { replay_interesse_em: new Date().toISOString() }, 'return=minimal')
    .catch((e) => console.error('[wa-resp] pedido do link da nova transmissão NÃO gravado:', tel.slice(-4), e?.message || e));
  // LINK DA SALA junto da resposta (15/12): a IA respondeu ao que a pessoa disse e o convite coube ([[SALA]]).
  const mandaSala = !!(sala && !temLinkSala && out.sala && !out.escalar);
  if (mandaSala) out.resposta = `${out.resposta}\n\nPara entrar na palestra agora:\n${await linkIndividual({ sb, telefone: tel, marca: sala.marca, sala: sala.sala })}`;
  // CONTA/INSCRIÇÃO ANTES DO ENVIO (15/12): o Diego mandou o e-mail e recebeu duas mensagens seguidas; a pergunta ficou soterrada
  // sob a confirmação. Agora sai UMA: o resultado real primeiro e, no fim, só a pergunta da IA.
  let contaFeita = null;
  let grupoNaConfirmacao = false;
  if (out.conta) {
    contaFeita = await criarContaPeloWhatsapp(tel, out.conta);
    console.log('[wa-resp] conta pelo WhatsApp:', contaFeita.situacao, contaFeita.motivo || '');
    // 13/12 (Junior recebeu a confirmação da vaga duas vezes): duas rodadas em paralelo inscrevem e confirmam.
    const recentes = contaFeita.texto ? await sb('GET', `wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&direcao=eq.enviada&criado_em=gt.${encodeURIComponent(new Date(Date.now() - 30 * 60000).toISOString())}&select=texto&limit=20`)
      .catch((e) => { console.warn('[wa-resp] confirmações recentes ilegíveis (segue):', e?.message || e); return []; }) : [];
    if (contaFeita.texto && !(recentes || []).some((m) => String(m.texto || '').includes(contaFeita.texto))) {
      // 14/12 (dono): inscreveu → já convida ao grupo na mesma confirmação (é por lá que chega o link da sala).
      grupoNaConfirmacao = Boolean(/^palestra_(inscrita|ja_tinha_conta)$/.test(contaFeita.situacao || '') && grupo?.link && !convidaGrupo && !jaConvidadoPara(conv, grupo));
      out.resposta = juntarConfirmacao(contaFeita.texto, out.resposta, grupoNaConfirmacao || convidaGrupo ? grupo.link : null,
        lotesCliente.length > 0 || pendentes.some((m) => meus.includes(m.id) && String(m.texto || '').includes('?')));
    }
  }
  // 13/12 (Felipe recebeu "Desculpe a demora!" 3 vezes em 1 h): o aviso sai uma vez; depois a IA só conversa.
  const jaAvisou = retomou && (await sb('GET', `wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&direcao=eq.enviada&texto=like.${encodeURIComponent('Desculpe a demora!*')}&criado_em=gt.${encodeURIComponent(new Date(Date.now() - 24 * 3600000).toISOString())}&select=id&limit=1`).catch(() => []))?.length;
  if (retomou && !jaAvisou) out.resposta = `${AVISO_RETOMADA}\n\n${out.resposta}`;
  // Pedido do que falta do assessorado, no fim da resposta: só no oficial (é lá que o documento é lido e guardado), fora de
  // assunto delicado (escalou, encerrou) e sem atropelar documento que já espera o "sim" dele.
  const pedido = canal === 'oficial' && !sala && pendencias && !out.agenda && !out.escalar && !out.encerrar && !notaDoc && horaDePedir(conv?.pendencias_pedidas_em) ? textoPedidoPendencias(pendencias) : '';
  if (pedido) out.resposta = `${out.resposta}\n\n${pedido}`;
  // Resposta dupla (22/12): outra rodada já cuida de mensagem mais nova desta pessoa → esta não envia (ver cobertaPelaSeguinte).
  {
    const minhasMsgs = pendentes.filter((m) => meus.includes(m.id));
    const ultima = minhasMsgs.map((m) => m.criado_em).sort().pop();
    const seguintes = ultima ? await sb('GET', `wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&criado_em=gt.${encodeURIComponent(ultima)}&select=id,autor,tipo,resposta_status,criado_em&order=criado_em.asc&limit=20`)
      .catch((e) => { console.warn('[wa-resp] não conferi mensagem mais nova (envia assim mesmo):', e?.message || e); return []; }) : [];
    if (cobertaPelaSeguinte(minhasMsgs, seguintes || [])) {
      if (out.escalar) await avisarPago();
      await marcar(meus, { resposta_status: 'respondida', resposta_erro: 'coberta pela resposta à mensagem seguinte' });
      return 'coberta_pela_seguinte';
    }
  }
  // AGENDA: grava AGORA (depois de saber que esta resposta vai sair) e envia o texto que o banco permite.
  let agendaFeita = null;
  if (out.agenda) {
    const daPessoa = mensagens.filter((m) => m.autor_tipo === 'cliente').map((m) => String(m.conteudo || ''));
    agendaFeita = await executarAgenda({ sb, tel, conv, pedido: out.agenda, falas, base: out.resposta, historico: daPessoa,
      nossas: mensagens.filter((m) => m.autor_tipo !== 'cliente').slice(-6).map((m) => String(m.conteudo || '')) });
    // Ela perguntou algo junto com a escolha: a explicação da IA vai na frente, sem perguntas.
    const antes = agendaFeita.gravou && falas.some((f) => /\?/.test(f)) ? semPerguntas(out.resposta) : '';
    out.resposta = [antes, agendaFeita.texto].filter(Boolean).join('\n\n');
    // Sem o perfil não houve reunião: a oferta desta mensagem é a que o texto faz (curso ou Investidor Pro), não a Assessoria.
    if (agendaFeita.naoMarcou) { out.oferta = agendaFeita.oferta || null; console.log('[wa-resp] sem reunião:', agendaFeita.naoMarcou); }
  }
  if (!agendaFeita && !out.escalar && !ehPagante(perfil)) out.resposta = respostaEsqueceuCancelar(out.resposta, mensagens, catalogo);
  if (avisoAgenda) out.resposta = `${avisoAgenda.texto}\n\n${out.resposta}`;
  out.resposta = await rastrearLinks(sb, tel, revisarAntesDeEnviar(ehPagante(perfil) ? out.resposta : semFrasesQueAfastam(out.resposta)));
  let wamid;
  try { ({ wamid, texto: out.resposta } = await enviarComCorrecao({ sb, tel, texto: out.resposta, enviar: (t) => enviarTextoWhatsapp(tel, t, { canal }) })); }
  catch (e) {
    await marcar(meus, { resposta_status: 'erro', resposta_erro: String(e?.message || e).slice(0, 200) });
    if (agendaFeita) await avisarDonoAgenda(sb, { pessoa: { telefone: tel }, titulo: '⚠️ Resposta sobre a reunião não saiu', corpo: `${conv?.nome || tel}: a agenda pode ter sido atualizada, mas a mensagem falhou. Confira a conversa.`, tag: `wa-${conv?.chamado_id || tel}` });
    else await avisarNaoSaiu(tel, conv, e);
    return 'erro_envio';
  }
  // 13/12 (bug bounty): marca 'respondida' ANTES do espelho. O espelho vinha primeiro e o `sb()` lança em
  // não-2xx: falha nele pulava a marcação, as mensagens ficavam 'processando', voltavam à fila em 15 min e a IA
  // respondia DE NOVO o que já tinha respondido. A resposta saiu; o espelho é histórico do painel.
  await marcar(meus, { resposta_status: 'respondida', resposta_erro: null });
  await sb('POST', 'wa_mensagens?on_conflict=wamid', { wamid, telefone: tel, canal, direcao: 'enviada', autor: 'ia', ...(agendaFeita || avisoAgenda ? { tipo: (agendaFeita || avisoAgenda).tipo } : {}), texto: out.resposta, ocorrido_em: new Date().toISOString() }, 'resolution=ignore-duplicates,return=minimal')
    .catch((e) => console.error('[wa-resp] resposta enviada mas não espelhada no painel', tel.slice(-4), wamid, e?.message || e));
  if (pedido) {
    await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { pendencias_pedidas_em: new Date().toISOString() }, 'return=minimal')
      .catch((e) => console.warn('[wa-resp] pedido de pendências não registrado (pode repetir):', e?.message || e));
  }
  if (pediuGuia) {
    try { if (!(await entregarGuia())) console.warn('[wa-resp] IA pediu [[GUIA]] mas não há guia aprovada'); }
    catch (e) { console.warn('[wa-resp] [[GUIA]] não entregue:', e?.message || e); }
  }
  if (mandaSala) {
    await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { palestra_lembrete_wa: sala.marca, palestra_lembrete_wa_em: new Date().toISOString() }, 'return=minimal')
      .catch((e) => console.warn('[wa-resp] link da sala não registrado (pode repetir):', e?.message || e));
  }
  if (out.oferta) await registrarOferta(tel, conv, out.oferta);
  // [[ENCERRAR]]: a IA avisou que encerra → chamado finalizado e despedida registrada (a de silêncio não repete).
  // Se a pessoa voltar a escrever, abre outro chamado normalmente.
  if (out.encerrar && !out.escalar) {
    await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { despedida_em: new Date().toISOString() }, 'return=minimal')
      .catch((e) => console.warn('[wa-resp] encerramento não registrado na conversa:', e?.message || e));
    if (conv.chamado_id) {
      await sb('PATCH', `chamados?id=eq.${conv.chamado_id}&status=in.(aberto,saudacao)`, { status: 'finalizado', atualizado_em: new Date().toISOString() }, 'return=minimal')
        .catch((e) => console.warn('[wa-resp] chamado não finalizado no encerramento:', e?.message || e));
    }
  }
  if (convidaGrupo || grupoNaConfirmacao) {
    await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { grupo_convidado_em: new Date().toISOString(), grupo_convidado_link: grupo.link }, 'return=minimal')
      .catch((e) => console.warn('[wa-resp] convite ao grupo não registrado (pode repetir):', e?.message || e));
  }
  // CONTA GRATUITA (11/12): a pessoa disse sim e deu nome + e-mail → cria pela porta da Homio e conta o resultado real.
  if (out.conta) {
    const rc = contaFeita;
    if (rc.situacao === 'erro') {
      const [ch] = conv.chamado_id ? ((await sb('GET', `chamados?id=eq.${conv.chamado_id}&select=atendente_id`).catch(() => [])) || []) : [];
      await avisarNoCelular([ch?.atendente_id || (await atendentePadraoWa())?.id].filter(Boolean), {
        title: out.conta.palestra ? 'Inscrição na palestra pelo WhatsApp falhou' : 'Conta pelo WhatsApp não foi criada',
        body: `${conv.nome || tel}: ${out.conta.email} — ${rc.motivo || 'erro'}. Conclua ${out.conta.palestra ? 'a inscrição' : 'o cadastro'}.`,
        url: '/atendimento/#/atendimento', tag: `wa-conta-${tel}`,
      }).catch((e) => console.error('[wa-resp] push da falha de conta:', e?.message || e));
    }
  }
  out.dossie = conferirCapital(out.dossie, mensagens, reservaConhecida(baseDossie, !!perfilDossie)); // a resposta pode ter sido refeita depois da 1ª conferência
  out.perfilLead = perfilSemRecusado(perfilComReserva(out.perfilLead, out.dossie?.capital_valor, baseDossie?.capital_disponivel), mensagens);
  out.dossie = dossieSemSaude(out.dossie); out.perfilLead = perfilSemSaude(out.perfilLead);
  // Perfil de TODOS (22/11, dono: "complementar as informações que temos dele") — cliente também.
  if (out.perfilLead) {
    const interesse = interesseDoPerfil(out.perfilLead);
    await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { perfil_lead: out.perfilLead, perfil_em: new Date().toISOString(), ...(interesse ? { interesse } : {}) }, 'return=minimal')
      .catch((e) => console.warn('[wa-resp] perfil do lead não gravado:', e?.message || e));
  }
  // Etiqueta quente/morno/frio no CHAMADO (é o que a tela de Atendimento mostra). Só quando a IA
  // é a dona da etiqueta: depois que o operador troca à mão (origem 'operador'), a IA não mexe.
  // 21/12: o nome que ela pediu vale para TODA mensagem desta conversa (lembretes e convites incluídos), não só no perfil.
  const chamar = limparEscolhido(out.dossie?.chamar);
  if (chamar && chamar !== conv?.nome_tratamento) {
    await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { nome_tratamento: chamar }, 'return=minimal')
      .catch((e) => console.warn('[wa-resp] nome de tratamento não gravado:', e?.message || e));
  }
  if (out.dossie) {
    try {
      if (perfil && perfilDossie) {
        const { patch, mudou } = mesclarNoPerfil(perfilDossie, out.dossie);
        if (mudou) {
          const ok = await sb('PATCH', `perfis?id=eq.${perfil.id}&select=id`, patch, 'return=representation');
          if (!ok?.length) console.warn('[wa-resp] dossiê não gravado no perfil (nenhuma linha alterada)');
        }
      } else {
        // Sem perfil: acumula na conversa (listas somam; escalar novo substitui — ainda não há triagem a respeitar).
        const ant = conv.dossie || {};
        const junto = { ...ant, ...out.dossie };
        for (const k of Object.keys(out.dossie)) if (Array.isArray(ant[k]) && Array.isArray(out.dossie[k])) junto[k] = [...new Set([...ant[k], ...out.dossie[k]].map((x) => (typeof x === 'string' ? x : JSON.stringify(x))))].map((x) => (x.startsWith('{') ? JSON.parse(x) : x));
        await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { dossie: junto }, 'return=minimal');
      }
    } catch (e) { console.warn('[wa-resp] dossiê não gravado:', e?.message || e); }
  }
  const temp = out.perfilLead ? temperaturaDoPerfil(out.perfilLead) : null;
  // Quem está com o chamado (10/12): o push vai para ele; sem atendente, para o padrão (Romualdo).
  const [chAtual] = conv?.chamado_id
    ? ((await sb('GET', `chamados?id=eq.${conv.chamado_id}&select=atendente_id,temperatura,temperatura_origem`).catch((e) => { console.warn('[wa-resp] chamado ilegível para o aviso:', e?.message || e); return []; })) || [])
    : [];
  const destinoAviso = async () => chAtual?.atendente_id || (await atendentePadraoWa())?.id || null;
  const nomeAviso = String(conv?.nome || perfil?.nome || 'contato').replace(/[\r\n]+/g, ' ').slice(0, 60);
  if (retomou) {
    const r = await avisarNoCelular([await destinoAviso()], {
      title: `⏰ A IA retomou a conversa com ${nomeAviso}`,
      body: `30 min sem resposta da equipe (${humanoConduz}). Assuma de novo se quiser conduzir.`,
      url: '/atendimento/#/atendimento', tag: `wa-${conv?.chamado_id || tel}`,
    });
    if (!r.enviados) console.warn('[wa-resp] retomada sem aviso no celular:', r.motivo || 'push não entregue');
  }
  // Temperatura (11/12, dono): a etiqueta sai da INTERAÇÃO na conversa, pela regra do banco
  // (`chamado_temperatura_atualizar`): quente = respondendo (2+ mensagens nas últimas 48 h) ou intenção de compra lida
  // pela IA; morno = respondeu uma vez ou parou há 2–7 dias; frio = nunca respondeu, calado há 7+ dias ou opt-out.
  // A leitura da IA vira só o SINAL de intenção (`temperatura_ia`). Marcação manual do atendente vale 7 dias.
  if (conv?.chamado_id) {
    if (temp) {
      await sb('PATCH', `chamados?id=eq.${conv.chamado_id}`, { temperatura_ia: temp }, 'return=minimal')
        .catch((e) => console.warn('[wa-resp] sinal de intenção da IA não gravado:', e?.message || e));
    }
    const mudou = await sb('POST', 'rpc/chamado_temperatura_atualizar', { p_chamado: conv.chamado_id })
      .catch((e) => { console.warn('[wa-resp] temperatura não recalculada:', e?.message || e); return []; });
    const nova = Array.isArray(mudou) ? mudou[0] : null;
    // Virou QUENTE agora (a regra respeita a marcação manual, então não sobrescreve o atendente): avisa no celular.
    if (nova?.depois === 'quente' && nova.antes !== 'quente' && chAtual && !out.escalar) {
      const r = await avisarNoCelular([await destinoAviso()], {
        title: `🔥 Lead quente no WhatsApp · ${nomeAviso}`,
        body: `${nova.motivo || ''} ${pendentes[pendentes.length - 1]?.texto || ''}`.trim().slice(0, 180),
        url: '/atendimento/#/atendimento', tag: `wa-${conv.chamado_id}`,
      });
      if (!r.enviados) console.warn('[wa-resp] lead quente sem aviso no celular:', r.motivo || 'push não entregue');
    }
    // 23/12 (dono): o pedido de ligação não sai mais sozinho ao lead quente (chegava no meio da qualificação). 24/12: a IA
    // também não oferece ligação; oferece os horários da reunião. O pedido só vai a quem pediu (pediuLigacao).
  }

  if (agendaFeita?.escalar && !out.escalar) { await passarAgendaAoDono(tel, conv, agendaFeita.escalar); return 'respondida_escalada'; }
  if (out.escalar) {
    const motivo = motivoEscalada(out);
    await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, {
      escalada_em: new Date().toISOString(), escalada_motivo: motivo,
      ia_pausada_ate: new Date(agora + PAUSA_ESCALADA_MS).toISOString(),
    }, 'return=minimal');
    const ultima = pendentes[pendentes.length - 1]?.texto || '';
    // `conv.nome` é o NOME DE PERFIL do WhatsApp — quem escreve escolhe o que quiser, inclusive
    // HTML (`<a href=…>clique aqui</a>`). Ia cru no e-mail de alerta da equipe: um link de
    // terceiro dentro de um aviso que a equipe confia (revisão de segurança 01/10). Tudo que vem
    // da pessoa passa pelo mesmo escape; o telefone só com dígitos (vai em href).
    const escH = (s) => String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));
    const nomeContato = String(conv.nome || perfil?.nome || '').replace(/[\r\n]+/g, ' ').slice(0, 80);
    const telDig = String(tel).replace(/\D/g, '');
    // AVISO NO APP DE ATENDIMENTO PRIMEIRO (12/12, dono: "as conversas não ficarem consumindo a cota de e-mail; notificar
    // o atendente do app Atendimento"). O e-mail ao dono só sai se o push NÃO chegou a nenhum aparelho — nunca some calado.
    const assessoria = motivo === 'interesse na Assessoria';
    const responsavel = assessoria ? await passarParaAssessoria(conv?.chamado_id) : null;
    // 16/12 (dono): interesse na Assessoria avisa o dono E o Romualdo (admins + atendente padrão), para quem puder assumir
    // primeiro, e já pede a autorização de ligação: a equipe entra em contato por ligação no WhatsApp.
    let avisar = [responsavel?.id || await destinoAviso()];
    if (assessoria) {
      const admins = ((await sb('GET', 'perfis?role=eq.admin&ativo=eq.true&select=id').catch((e) => { console.warn('[wa-resp] admins ilegíveis (avisa só o responsável):', e?.message || e); return []; })) || []).map((x) => x.id);
      avisar = [...avisar, ...admins, (await atendentePadraoWa())?.id];
      if (canal === 'oficial' && !campanhaAssessoria && !posPalestra && !usaAgenda) {
        try {
          const lig = await pedirLigacaoAutomatico(sb, conv, graphLigacao, Date.now(), TEXTO_PEDIDO_ASSESSORIA);
          console.log('[wa-resp] assessoria: pedido de ligação →', lig || 'não se aplica');
        } catch (e) { console.error('[wa-resp] assessoria: pedido de ligação falhou (a equipe pede pela tela):', e?.message || e); }
      }
    }
    const p = await avisarNoCelular(avisar, {
      title: assessoria ? `💼 ${nomeAviso} quer saber da Assessoria` : `🙋 ${nomeAviso} quer falar com a equipe`,
      body: `${motivo}: ${ultima}`,
      url: '/atendimento/#/atendimento', tag: `wa-${conv.chamado_id || telDig}`,
    });
    // Assessoria manda o e-mail SEMPRE: o dono só tem notificação ligada num computador, e push entregue ali não prova que ele viu.
    if (!p.enviados || assessoria) {
      if (!p.enviados) console.warn('[wa-resp] escalada sem aviso no celular, vai por e-mail:', p.motivo || 'push não entregue');
      const env = await enviarEmail({
        to: process.env.ADMIN_ALERT_EMAIL || 'tarcisioaraujo@reimob.com.br',
        subject: assessoria ? `Assessoria: ${nomeContato || tel} quer saber mais (WhatsApp)` : `WhatsApp: ${nomeContato || tel} precisa de você (${motivo})`,
        html: `<p><b>${escH(nomeContato || 'Contato')}</b> — +${telDig}${perfil ? ` · cliente (${escH(nomePlano(perfil.role))})` : ' · ainda não cadastrado'}</p>
             <p><b>Última mensagem:</b><br>${escH(ultima)}</p>
             <p>${p.enviados ? '' : `O aviso no app de Atendimento NÃO chegou (${escH(p.motivo || 'push não entregue')}). `}${assessoria && !responsavel ? 'O chamado NÃO foi passado para você (veja o log): continua com o atendente anterior. ' : ''}A IA disse que a equipe continua a conversa e fica PAUSADA; se a pessoa escrever e ninguém responder em 30 min, ela retoma. Responda pela tela de <a href="${SITE}/#/atendimento">Atendimento</a> (sai pelo WhatsApp) ou pelo celular: <a href="https://wa.me/${telDig}">abrir conversa</a>.</p>`,
        meta: { tipo: 'whatsapp_escalada', userId: perfil?.id || null },
      }).catch((e) => ({ ok: false, error: e?.message }));
      if (!env?.ok) console.error('[wa-resp] aviso de escalada NÃO saiu (nem push nem e-mail):', env?.error || 'motivo desconhecido');
    }
    return 'respondida_escalada';
  }
  return 'respondida';
}

/** Agenda falhou ou não deu certo duas vezes: a IA sai da conversa e o dono recebe o aviso (celular ou e-mail). */
async function passarAgendaAoDono(tel, conv, motivo) {
  await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { escalada_em: new Date().toISOString(), escalada_motivo: motivo.slice(0, 200), agenda_tentativas: 0,
    ia_pausada_ate: new Date(Date.now() + PAUSA_ESCALADA_MS).toISOString() }, 'return=minimal').catch((e) => console.error('[wa-resp] pausa da agenda não gravada:', e?.message || e));
  await passarParaAssessoria(conv?.chamado_id);
  await avisarDonoAgenda(sb, { pessoa: { telefone: tel }, titulo: `📅 ${String(conv?.nome || 'Contato').slice(0, 60)} precisa de você para a reunião`, corpo: `${motivo}. A IA está pausada nesta conversa.`, tag: `wa-${conv?.chamado_id || tel}` });
}
/** Com reunião futura (pela conversa ou pelo site), não cabem retorno de oferta nem retomada. Leitura falhou = não manda. */
async function temReuniaoFutura(tel) {
  const a = await lerAgenda(sb, tel);
  return !!(a.reserva || a.erro);
}

/** A etapa vale sobre o texto pronto: as travas de oferta acima não podem trocar a pergunta nem o link negociado. */
function aplicarNegociacao(out, neg, mensagens, conv) {
  if (!neg.etapa) return {};
  const i = mensagens.findLastIndex((m) => m.autor_tipo !== 'cliente');
  const resposta = garantirNegociacao(out.resposta, neg.etapa, { ...neg.oferta, nome: nomeDeTratamento(nomeDaConversa(conv)) || '', falas: mensagens.slice(i + 1).map((m) => String(m.conteudo || '')) });
  if (neg.etapa === 'perguntar') return { resposta, encerrar: false };
  return ['liberar', 'liberada'].includes(neg.etapa) ? { resposta: pedirComprovante(resposta, mensagens), encerrar: false, ...(neg.etapa === 'liberar' ? { oferta: 'curso' } : {}) } : {};
}

async function registrarOferta(tel, conv, produto) {
  const em = new Date().toISOString();
  const ofertas = [...(Array.isArray(conv?.ofertas) ? conv.ofertas : []), { produto, em }].slice(-10);
  await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { ofertas, oferta_em: em, retorno_em: null }, 'return=minimal')
    .catch((e) => console.warn('[wa-resp] oferta não registrada:', e?.message || e));
}

// RETORNO DA OFERTA (10/12, dono: "se não houver interação ou não comprar, a IA retorna ainda na mesma
// janela, antes de encerrar, e pergunta o que achou"). Uma vez por oferta, só pelo número oficial.
// Quando: 3 h depois da oferta (em horário decente, 8h–21h), ou antes, se a janela de 24 h vai fechar em
// até 90 min (aí 7h–22h). Nunca por cima de humano (pausa/escalada) nem para quem pediu para sair.
const RETORNO_APOS_MS = 3 * 3600 * 1000;
const RETORNO_FIM_JANELA_MS = 90 * 60 * 1000;
const RETORNO_MIN_MS = 30 * 60 * 1000;
const horaBrasilia = (agora) => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' }).format(agora));
export function hojeRetornar(conv, agora = Date.now()) {
  if (!conv?.oferta_em || conv.retorno_em || conv.optout_em || !conv.ultima_msg_deles_em) return false;
  if (conv.ia_pausada_ate && Date.parse(conv.ia_pausada_ate) > agora) return false;
  if (conv.escalada_em && Date.parse(conv.escalada_em) >= Date.parse(conv.oferta_em)) return false;
  const desdeOferta = agora - Date.parse(conv.oferta_em);
  const fechaEm = Date.parse(conv.ultima_msg_deles_em) + JANELA_MS - agora;
  if (fechaEm < 10 * 60 * 1000) return false;                       // janela fechando/fechada: não há mais tempo
  if (Date.parse(conv.ultima_msg_deles_em) > Date.parse(conv.oferta_em)) return false; // ela respondeu depois da oferta
  const h = horaBrasilia(new Date(agora));
  if (desdeOferta >= RETORNO_APOS_MS && h >= 8 && h < 21) return true;
  if (desdeOferta >= RETORNO_MIN_MS && ultimaChance(conv.ultima_msg_deles_em, agora)) return true; // janela que fecha de madrugada (23/12)
  return fechaEm <= RETORNO_FIM_JANELA_MS && desdeOferta >= RETORNO_MIN_MS && h >= 7 && h < 22;
}
const NOME_PRODUTO = { assessoria: 'a Assessoria', curso: 'o curso', investidor_pro: 'o Investidor Pro', combo: 'o Combo', veiculos: 'o plano de Veículos', explorador: 'a conta grátis', ebook: 'o e-book' };

async function retornarOfertas(soTeste, t0) {
  const agora = Date.now();
  const desde = new Date(agora - JANELA_MS + 10 * 60 * 1000).toISOString();
  const cands = await sb('GET', `wa_conversas?oferta_em=not.is.null&retorno_em=is.null&optout_em=is.null&canal=eq.oficial&ultima_msg_deles_em=gt.${encodeURIComponent(desde)}${soTeste}&select=*&order=ultima_msg_deles_em.asc&limit=30`)
    .catch((e) => { console.warn('[wa-resp] retornos: não li as conversas:', e?.message || e); return []; });
  const r = { retornos: 0 };
  const cfgAgenda = await lerModoAgenda(sb);
  for (const conv of cands || []) {
    if (!RETOMADA_LIGADA || Date.now() - t0 > ORCAMENTO_RETOMADA_MS) break;
    if (!hojeRetornar(conv, agora) || jaRetomada(conv, agora)) continue;
    const tel = conv.telefone;
    if (await temReuniaoFutura(tel)) continue;
    // A última fala tem de ser NOSSA (a oferta, sem resposta). Equipe escreveu depois? Humano conduz.
    const [ult] = (await sb('GET', `wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&select=autor,criado_em&order=criado_em.desc&limit=1`)) || [];
    if (!ult || ult.autor !== 'ia' || toqueRecente(conv.ultima_msg_deles_em, ult.criado_em, agora)) continue;
    // Reivindica (dois disparos não retornam duas vezes).
    const meu = await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}&retorno_em=is.null&select=telefone`, { retorno_em: new Date().toISOString() }, 'return=representation');
    if (!meu?.length) continue;
    try {
      const produto = (Array.isArray(conv.ofertas) ? conv.ofertas : []).at(-1)?.produto;
      const rt = await comporRetomada({ tel, conv, motivo: 'oferta', produto: NOME_PRODUTO[produto] || '', comAgenda: agendaLigada(cfgAgenda, tel) });
      if (!rt.texto) { console.log('[wa-resp] retorno calado', tel.slice(-4), rt.calar); continue; }
      // Não registra como oferta nova: isso zeraria `retorno_em` e o retorno se repetiria.
      await enviarRetomada(tel, conv, { ...rt, oferta: null });
      r.retornos++;
    } catch (e) {
      // retorno_em já marcado: não tenta de novo (melhor um retorno a menos que dois iguais).
      console.warn('[wa-resp] retorno não saiu', tel.slice(-4), e?.message || e);
      r.retorno_falhas = (r.retorno_falhas || 0) + 1;
    }
  }
  return r;
}

// 23/12: a despedida fixa virou RETOMADA (comporRetomada): o QUANDO abaixo continua igual; o texto sai da conversa.
// DESPEDIDA POR SILÊNCIO (11/12, dono: "um tempo adequado para finalizar a conversa, mandando uma mensagem de que
// estamos sempre disponíveis… qualquer coisa, só chamar"). Uma por silêncio; se a pessoa voltar a escrever, segue normal.
// Quando: a última fala é da IA e a pessoa está calada há 6 h (8h–21h de Brasília), ou a janela de 24 h vai fechar
// em até 1 h e o silêncio já passa de 1 h (7h–22h) — depois disso a Meta não deixa mais escrever sem modelo pago.
// Nunca: por cima de humano (pausa, escalada pendente, chamado aguardando/em atendimento), com retorno da oferta
// ainda por sair, para quem pediu para sair, ou duas vezes para a mesma fala da pessoa.
const DESPEDIDA_APOS_MS = 6 * 3600 * 1000;
const DESPEDIDA_FIM_JANELA_MS = 60 * 60 * 1000;
// 17/12 (diagnóstico de 141 conversas): 31 pessoas que CONVERSAVAM de verdade (perfil completo, pedido de imóveis)
// ouviram "vou encerrar" 6 h depois. Engajada só recebe a despedida na última hora da janela da Meta.
const RE_BOTAO = /^(quero (a )?(minha )?vaga|j[aá] entrei|agora n[aã]o|sim|n[aã]o|ok|okay|obrigad[oa]|blz|beleza|👍)[.!\s]*$/i;
export function conversaEngajada(textosDela = []) {
  return textosDela.filter((t) => { const x = String(t || '').trim(); return x.length >= 2 && !RE_BOTAO.test(x); }).length >= 3;
}
export function hojeDespedir(conv, ultimaNossaEm, agora = Date.now(), { engajada = false, eventoEm = null } = {}) {
  if (!conv?.ultima_msg_deles_em || conv.optout_em || !ultimaNossaEm) return false;
  const deles = Date.parse(conv.ultima_msg_deles_em);
  const nossa = Date.parse(ultimaNossaEm);
  if (!(nossa > deles)) return false;                                            // a última fala é dela: responder, não despedir
  if (conv.despedida_em && Date.parse(conv.despedida_em) >= deles) return false; // já se despediu desta conversa
  if (conv.ia_pausada_ate && Date.parse(conv.ia_pausada_ate) > agora) return false;
  if (conv.escalada_em && Date.parse(conv.escalada_em) >= deles) return false;   // pediu humano: a equipe encerra
  if (conv.oferta_em && !conv.retorno_em && Date.parse(conv.oferta_em) > deles) return false; // o retorno vem antes
  const fechaEm = deles + JANELA_MS - agora;
  if (fechaEm < 10 * 60 * 1000) return false;
  const silencio = agora - nossa;
  const h = horaBrasilia(new Date(agora));
  if (!engajada && silencio >= DESPEDIDA_APOS_MS && h >= 8 && h < 21) return true;
  if (silencio >= 3600 * 1000 && ultimaChance(conv.ultima_msg_deles_em, agora, eventoEm)) return true; // também a janela que fecha de madrugada (23/12)
  return fechaEm <= DESPEDIDA_FIM_JANELA_MS && silencio >= 3600 * 1000 && h >= 7 && h < 22;
}
// 15/12 (dono): 25 pessoas com vaga na palestra ouviram "vou encerrar nosso atendimento" ANTES dela (duas na manhã do
// dia). Convidada ao grupo e evento por acontecer (ou em andamento, +2 h): a despedida espera. Puro, testável.
const DURACAO_EVENTO_MS = 2 * 3600 * 1000;
export function despedidaEsperaEvento(conv, grupo, agora = Date.now()) {
  const data = Date.parse(grupo?.data || '');
  return Number.isFinite(data) && agora < data + DURACAO_EVENTO_MS && jaConvidadoPara(conv, grupo);
}
/**
 * RETOMADA (23/12, api/_wa-retomada.js): a mensagem que sai quando a pessoa está calada, escrita a partir do que ela falou.
 * Devolve { texto, caminho, oferta, grupo } ou { calar: motivo }. Falha da IA LANÇA: quem chama decide o que fazer.
 */
async function comporRetomada({ tel, conv, motivo, produto = '', comAgenda = false, hist = null, pedida = motivo === 'devolvida' }) {
  const ctx = await montarContexto(tel, conv, [], hist, comAgenda);
  const falas = ctx.mensagens.filter((m) => m.autor_tipo === 'cliente').map((m) => String(m.conteudo || ''));
  const nossas = ctx.mensagens.filter((m) => m.autor_tipo !== 'cliente').map((m) => String(m.conteudo || ''));
  const recusou = recusouEvento(ctx.mensagens.map((m) => ({ autor: m.autor_tipo === 'cliente' ? 'pessoa' : 'ia', texto: m.conteudo })));
  // Quem avaliou a palestra e ficou calado tem caminho próprio (24/12, dono). A conversa devolvida pela equipe segue o que a equipe falava.
  const daPalestra = ctx.posPalestra && motivo !== 'devolvida' ? retomadaDaPalestra(ctx.histAvaliacao, ctx.critica) : null;
  // Gostou da palestra, mas já tinha conversado e deixado passar outra oferta (Geovane, 24/12): a 3ª oferta igual seria insistir.
  // 27/12 (dono): o convite ao especialista é só para quem tem o perfil; sem ele, a mensalidade, uma vez, e depois silêncio.
  const { apta } = decidirPeloDossie(ctx.baseDossie, falas);
  const cansou = daPalestra?.caminho === 'palestra_oferta' && passouOferta({ conv, falas, minimo: 2 });
  const jaPro = (Array.isArray(conv?.ofertas) ? conv.ofertas : []).some((o) => o?.produto === 'investidor_pro');
  if (cansou && jaPro && !cabeEspecialista({ conv, falas, nossas, apta }) && !pedida) return { calar: 'já recebeu as ofertas' };
  let caminho = cansou ? (cabeEspecialista({ conv, falas, nossas, apta }) ? 'especialista' : 'pro') : daPalestra?.caminho || caminhoDaRetomada({ conv, falas, assessoria: !!ctx.campanhaAssessoria, recusou, grupo: ctx.grupo, nossas, apta });
  // Horários oferecidos e sem escolha: o próximo passo é o horário, não outra pergunta de perfil (29/12).
  if (caminho === 'assessoria' && comAgenda && apta && motivo !== 'devolvida' && horarioEmAberto(nossas)) caminho = 'horario';
  if (!pedida) { // devolvida pelo botão: foi pedido, a IA fala
    const humor = humorDaPessoa(falas);
    if (humor) return { calar: humor };
    if (falas.length && ehAutomatica(falas.at(-1))) return { calar: 'resposta automática de empresa' };
    if (motivo === 'lembrete' && caminho !== 'evento') return { calar: `caminho é ${caminho}` };
    // 30/12: em 27/12 a retomada ofereceu o curso a um assinante. Cliente pagante calado não recebe venda automática; quem o chama é a equipe.
    if (ehPagante(ctx.perfil) && caminho !== 'evento') return { calar: 'cliente pagante: sem venda automática' };
    // 30/12 (arena): a quem só tem a parcela do mês, ou já recusou as duas ofertas, não se escreve de novo para vender.
    if (['solucao', 'pro', 'palestra_oferta', 'palestra_curso'].includes(caminho) && ['gratis', 'nenhum'].includes(produtoDaPessoa(ctx.baseDossie, ctx.mensagens))) return { calar: 'nenhuma venda cabe agora' };
  }
  // Pedir a opinião de novo é texto fixo: no ensaio de 24/12 a IA supôs um motivo que a pessoa não deu ("o tempo é precioso").
  const pedeOpiniao = caminho === 'palestra_opiniao' ? textoProntoDoCaminho(caminho) : '';
  if (pedeOpiniao) return nossas.includes(pedeOpiniao) ? { calar: 'opinião já pedida de novo', caminho } : { texto: pedeOpiniao, caminho, oferta: null, grupo: null };
  const grupo = caminho === 'evento' ? ctx.grupo : null;
  const convidada = !!grupo && jaConvidadoPara(conv, grupo);
  const cond = caminho === 'solucao' ? condicaoVigente(await lancamentosLidos(sb)) : null;
  const { catalogo } = await negociar(ctx.mensagens, await catalogoWa(tel));
  const pedir = async (evitar = '') => {
    const out = await responderSuporte({ completo: completoNa(ctx.memoriaFinal), mensagens: ctx.mensagens, memoria: ctx.memoriaFinal, canal: 'whatsapp', apiKey: process.env.CLAUDE_KEY, catalogo,
      instrucaoInterna: instrucaoRetomada({ caminho, motivo, produto, convidada, evitar, falta: daPalestra?.falta || '', condicao: cond?.ate || '', ultimaFala: falas.at(-1) || '',
        quando: grupo ? quandoPerto(grupo.data) || new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(grupo.data)) : '' }) });
    if (!out?.resposta || out.falhaIa) throw new Error('IA não respondeu à retomada');
    let texto = semNomeCompleto(semRotuloAoVivo(semAoVivoFalso(limparSaidaWa(out.resposta), { grupo: ctx.grupo })));
    if (ctx.campanhaAssessoria) texto = umaPergunta(comAgenda ? segurarDadosPessoais(texto, ctx.mensagens, ctx.baseDossie) : segurarAgenda(segurarDadosPessoais(texto, ctx.mensagens, ctx.baseDossie), ctx.mensagens, ctx.baseDossie));
    else texto = umaPergunta(texto);
    if (comAgenda) texto = limparTextoAgenda(texto, null, { estrito: false }).texto;
    texto = corrigirDiaData(texto, falas.slice(-3));
    if (!ehPagante(ctx.perfil)) texto = semFrasesQueAfastam(segurarLinkVenda(texto, ctx.mensagens));
    return { out, texto, recusa: motivoRecusa(texto, nossas, { eventoEm: grupo?.data || null, sabidos: assuntosSabidos(ctx.baseDossie) }) || foraDoCaminho(caminho, texto) || faltaProximoPasso(texto) };
  };
  let r = await pedir();
  for (let i = 0; i < 2 && r.recusa; i++) r = await pedir(r.recusa);
  const pronto = r.recusa ? textoProntoDoCaminho(caminho) : '';
  if (pronto && !nossas.includes(pronto)) r = { ...r, texto: pronto, recusa: null };
  if (r.recusa) return { calar: `texto recusado: ${r.recusa}`, caminho };
  const convida = !!grupo && !convidada;
  return { texto: convida ? colarGrupo(r.texto, grupo.link) : r.texto, caminho, oferta: ['palestra_oferta', 'palestra_curso'].includes(caminho) ? 'curso' : ['evento', 'especialista', 'horario'].includes(caminho) || daPalestra ? null : r.out.oferta || null, grupo: convida ? grupo : null };
}
/** Envia a retomada e grava o que ela significa: convite ao grupo, interesse na transmissão (o link individual sai 10 min antes) e oferta. */
async function enviarRetomada(tel, conv, r) {
  await enviarERegistrar(tel, r.texto, canalDaConversa(conv));
  const patch = { ...(r.grupo ? { grupo_convidado_em: new Date().toISOString(), grupo_convidado_link: r.grupo.link } : {}), ...(r.caminho === 'evento' && !conv.replay_interesse_em ? { replay_interesse_em: new Date().toISOString() } : {}) };
  if (Object.keys(patch).length) {
    await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, patch, 'return=minimal')
      .catch((e) => console.error('[wa-resp] retomada enviada e convite não registrado (pode repetir):', e?.message || e));
  }
  if (r.oferta) await registrarOferta(tel, conv, r.oferta);
}

/**
 * DEVOLVER À IA (23/12, dono: "como eu poderia devolver a conversa para a IA para ela seguir com a triagem do lead?"). Botão do
 * Atendimento: tira a pausa, reabre o chamado e a IA continua NA HORA, sem esperar a pessoa escrever de novo.
 */
export async function devolverParaIa(chamadoId) {
  const [conv] = (await sb('GET', `wa_conversas?chamado_id=eq.${encodeURIComponent(chamadoId)}&select=*&limit=1`)) || [];
  if (!conv) return { ok: false, http: 404, erro: 'Este chamado não está ligado a uma conversa de WhatsApp' };
  if (conv.optout_em) return { ok: false, http: 409, erro: 'A pessoa pediu para sair: a IA não escreve para ela.' };
  const tel = conv.telefone; const canal = canalDaConversa(conv);
  // Reivindica pelo chamado: o segundo clique não gera outra mensagem.
  const meu = await sb('PATCH', `chamados?id=eq.${encodeURIComponent(chamadoId)}&status=in.(em_atendimento,aguardando_atendente)&select=id`, { status: 'aberto', atualizado_em: new Date().toISOString() }, 'return=representation');
  const pausada = await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}&or=(ia_pausada_ate.not.is.null,escalada_em.not.is.null)&select=telefone`, { ia_pausada_ate: null, escalada_em: null }, 'return=representation');
  if (!meu?.length && !pausada?.length) return { ok: true, enviada: false, motivo: 'A conversa já estava com a IA.' };
  if (process.env.WA_BOT_ATIVO !== '1') return { ok: true, enviada: false, motivo: 'Devolvida, mas a IA do WhatsApp está desligada.' };
  if (regrasDoCanal(canal).janela24h && !(Date.now() - Date.parse(conv.ultima_msg_deles_em || '') < JANELA_MS - 2 * 60000)) {
    return { ok: true, enviada: false, motivo: 'Devolvida. A janela de 24 h está fechada: a IA responde quando a pessoa escrever, ou use um Modelo da Meta.' };
  }
  // As falas que esperavam a equipe passam a ser desta mensagem: sem isto o cron responderia a elas de novo.
  const espera = (await sb('PATCH', `wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&direcao=eq.recebida&or=(resposta_status.eq.pendente,and(resposta_status.eq.ignorada,resposta_erro.like.${encodeURIComponent(ESPERANDO)}*))&select=id`,
    { resposta_status: 'processando', resposta_pega_em: new Date().toISOString() }, 'return=representation')) || [];
  const ids = espera.map((m) => m.id);
  try {
    const r = await comporRetomada({ tel, conv: { ...conv, ia_pausada_ate: null, escalada_em: null }, motivo: 'devolvida', comAgenda: agendaLigada(await lerModoAgenda(sb), tel) });
    if (r.calar) throw new Error(r.calar);
    await enviarRetomada(tel, conv, r);
    // Conta como a mensagem deste silêncio: sem a marca, sairia outra horas depois.
    await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { despedida_em: new Date().toISOString() }, 'return=minimal')
      .catch((e) => console.error('[wa-resp] devolvida enviada e não marcada (pode repetir):', e?.message || e));
    await marcar(ids, { resposta_status: 'respondida', resposta_erro: 'devolvida à IA' });
    return { ok: true, enviada: true, texto: r.texto };
  } catch (e) {
    console.error('[wa-resp] devolvida à IA e a mensagem não saiu:', tel.slice(-4), e?.message || e);
    await marcar(ids, { resposta_status: 'pendente' }).catch((e2) => console.error('[wa-resp] falas não voltaram à fila:', e2?.message || e2));
    return { ok: true, enviada: false, motivo: 'Devolvida, mas a IA não conseguiu escrever agora. Ela responde quando a pessoa escrever.' };
  }
}

/**
 * CONVERSA PARADA COM A EQUIPE (23/12): na última hora útil da janela e ninguém escreve há 2 h, a IA retoma e fica com a conversa — depois
 * disso só modelo pago. Puro. Fora: quem pediu humano e ainda espera, e o que a equipe finalizou.
 */
export function equipeParada({ conv, ult, status, agora = Date.now(), eventoEm = null }) {
  if (!ult || !['em_atendimento', 'aberto'].includes(status)) return false;
  const comEquipe = status === 'em_atendimento' || ult.autor === 'equipe';
  if (!comEquipe || Date.parse(conv.escalada_em || '') >= Date.parse(conv.ultima_msg_deles_em)) return false;
  return agora - Date.parse(ult.criado_em) >= 2 * 3600e3 && ultimaChance(conv.ultima_msg_deles_em, agora, eventoEm);
}
/** Devolve true se a mensagem saiu. A conversa só muda de mãos depois de a IA ter o que dizer. */
async function retomarDaEquipe(conv, ch, cfgAgenda) {
  const tel = conv.telefone;
  const meu = await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}&or=(despedida_em.is.null,despedida_em.lt.${encodeURIComponent(conv.ultima_msg_deles_em)})&select=telefone`,
    { despedida_em: new Date().toISOString() }, 'return=representation');
  if (!meu?.length) return false;
  let rt;
  try { rt = await comporRetomada({ tel, conv: { ...conv, ia_pausada_ate: null }, motivo: 'devolvida', pedida: false, comAgenda: agendaLigada(cfgAgenda, tel) }); }
  catch (e) {
    console.error('[wa-resp] parada com a equipe: a IA não escreveu', tel.slice(-4), e?.message || e);
    await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { despedida_em: conv.despedida_em || null }, 'return=minimal')
      .catch((e2) => console.error('[wa-resp] marca da retomada não devolvida:', e2?.message || e2));
    throw e;
  }
  if (!rt.texto) { console.log('[wa-resp] parada com a equipe, calada', tel.slice(-4), rt.calar); return false; }
  const solto = await sb('PATCH', `chamados?id=eq.${ch.id}&status=in.(em_atendimento,aberto)&select=id`, { status: 'aberto', atualizado_em: new Date().toISOString() }, 'return=representation');
  if (!solto?.length) return false; // a equipe mexeu nela agora
  await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { ia_pausada_ate: null }, 'return=minimal');
  const espera = (await sb('PATCH', `wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&direcao=eq.recebida&or=(resposta_status.eq.pendente,and(resposta_status.eq.ignorada,resposta_erro.like.${encodeURIComponent(ESPERANDO)}*))&select=id`,
    { resposta_status: 'respondida', resposta_erro: 'retomada antes do fim da janela' }, 'return=representation')) || [];
  try { await enviarRetomada(tel, conv, rt); return true; }
  catch (e) {
    console.error('[wa-resp] parada com a equipe: não enviada', tel.slice(-4), e?.message || e);
    await marcar(espera.map((m) => m.id), { resposta_status: 'pendente' }).catch((e2) => console.error('[wa-resp] falas não voltaram à fila:', e2?.message || e2));
    throw e;
  }
}

async function despedirInativos(soTeste, t0) {
  const agora = Date.now();
  const desde = new Date(agora - JANELA_MS + 10 * 60 * 1000).toISOString();
  const cands = await sb('GET', `wa_conversas?canal=eq.oficial&optout_em=is.null&ultima_msg_deles_em=gt.${encodeURIComponent(desde)}${soTeste}&select=*&order=ultima_msg_deles_em.asc&limit=100`)
    .catch((e) => { console.warn('[wa-resp] despedidas: não li as conversas:', e?.message || e); return []; });
  const r = { despedidas: 0 };
  const cfgAgenda = await lerModoAgenda(sb);
  const evento = await grupoVigente(sb).catch((e) => { console.warn('[wa-resp] grupo vigente ilegível na retomada:', e?.message || e); return null; });
  for (const conv of cands || []) {
    if (!RETOMADA_LIGADA || Date.now() - t0 > ORCAMENTO_RETOMADA_MS) break;
    if (jaRetomada(conv, agora)) continue; // uma mensagem nossa por silêncio: lembrete, retorno e retomada contam juntos (23/12)
    const tel = conv.telefone;
    const [ult] = (await sb('GET', `wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&select=autor,criado_em&order=criado_em.desc&limit=1`)) || [];
    if (!ult) continue;
    const eventoEm = evento && jaConvidadoPara(conv, evento) ? evento.data : null;
    if (eventoEm && lembradaDoEvento(conv, eventoEm, agora)) continue;
    let ch = null;
    if (conv.chamado_id) [ch] = (await sb('GET', `chamados?id=eq.${conv.chamado_id}&select=id,status`)) || [];
    if (ch && equipeParada({ conv, ult, status: ch.status, agora, eventoEm })) {
      if (await temReuniaoFutura(tel)) continue;
      try { if (await retomarDaEquipe(conv, ch, cfgAgenda)) r.retomadas_da_equipe = (r.retomadas_da_equipe || 0) + 1; }
      catch (e) { console.error('[wa-resp] retomada da equipe não saiu', tel.slice(-4), e?.message || e); r.despedida_falhas = (r.despedida_falhas || 0) + 1; }
      continue;
    }
    if (ult.autor !== 'ia' || toqueRecente(conv.ultima_msg_deles_em, ult.criado_em, agora) || !hojeDespedir(conv, ult.criado_em, agora, { eventoEm })) continue; // equipe escreveu por último: humano conduz
    if (await temReuniaoFutura(tel)) continue;
    const delas = (await sb('GET', `wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&autor=eq.pessoa&criado_em=gte.${encodeURIComponent(desde)}&select=texto&order=criado_em.desc&limit=20`)) || [];
    const dela = delas[0];
    const engajada = conversaEngajada(delas.map((m) => m.texto));
    if (engajada && !hojeDespedir(conv, ult.criado_em, agora, { engajada, eventoEm })) { r.despedidas_adiadas_engajada = (r.despedidas_adiadas_engajada || 0) + 1; continue; }
    if (ehAutomatica(dela?.texto)) continue; // robô de empresa: sem despedida nem convite (15/12)
    if (ch && ['aguardando_atendente', 'em_atendimento'].includes(ch.status)) continue;
    // Campanha da assessoria: a despedida não vira convite ao grupo nem última chamada do curso (22/12).
    const daAssessoria = veioPelaAssessoria({ conv, falas: delas.map((m) => m.texto).reverse() });
    const grupo = daAssessoria ? null : await grupoVigente(sb).catch((e) => { console.warn('[wa-resp] grupo vigente ilegível na despedida:', e?.message || e); return null; });
    if (despedidaEsperaEvento(conv, grupo, agora) && !ultimaChance(conv.ultima_msg_deles_em, agora, eventoEm)) { // última hora útil: não espera (23/12)
      // Sem mensagem e sem marcar despedida: só fecha o chamado parado, como a despedida fecharia.
      if (ch && ['aberto', 'saudacao'].includes(ch.status)) {
        await sb('PATCH', `chamados?id=eq.${ch.id}&status=in.(aberto,saudacao)`, { status: 'finalizado', atualizado_em: new Date().toISOString() }, 'return=minimal')
          .catch((e) => console.warn('[wa-resp] chamado não finalizado na espera do evento:', e?.message || e));
      }
      r.despedidas_aguardando_evento = (r.despedidas_aguardando_evento || 0) + 1;
      continue;
    }
    // Reivindica (dois disparos não se despedem duas vezes).
    const meu = await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}&or=(despedida_em.is.null,despedida_em.lt.${encodeURIComponent(conv.ultima_msg_deles_em)})&select=telefone`,
      { despedida_em: new Date().toISOString() }, 'return=representation');
    if (!meu?.length) continue;
    let rt;
    try { rt = await comporRetomada({ tel, conv, motivo: 'silencio', comAgenda: agendaLigada(cfgAgenda, tel) }); }
    catch (e) {
      // A IA não escreveu e nada saiu: devolve a marca para a próxima rodada tentar. Depois do envio a marca nunca volta.
      console.error('[wa-resp] retomada não escrita', tel.slice(-4), e?.message || e);
      r.despedida_falhas = (r.despedida_falhas || 0) + 1;
      await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { despedida_em: conv.despedida_em || null }, 'return=minimal')
        .catch((e2) => console.error('[wa-resp] marca da retomada não devolvida:', e2?.message || e2));
      continue;
    }
    try {
      if (rt.texto) { await enviarRetomada(tel, conv, rt); r.retomadas = (r.retomadas || 0) + 1; continue; }
      // Nada a dizer (se despediu, está irritada): silêncio, e o chamado parado fecha.
      console.log('[wa-resp] retomada calada', tel.slice(-4), rt.calar);
      if (ch && ch.status !== 'finalizado') {
        await sb('PATCH', `chamados?id=eq.${ch.id}&status=in.(aberto,saudacao)`, { status: 'finalizado', atualizado_em: new Date().toISOString() }, 'return=minimal');
      }
      r.despedidas++;
    } catch (e) {
      console.warn('[wa-resp] despedida não saiu', tel.slice(-4), e?.message || e);
      r.despedida_falhas = (r.despedida_falhas || 0) + 1;
    }
  }
  return r;
}

// Modo teste: lista fechada de telefones (só dígitos). Vazia = sem modo teste.
/** Perfil pelo telefone: a conversa já ligada, senão o cadastro (só se for UM). */
/** Texto da equipe/IA na conversa, já registrado em wa_mensagens (o painel de Atendimento mostra). */
async function enviarERegistrar(tel, original, canal = 'oficial', tipo = null) {
  const { wamid, texto } = await enviarComCorrecao({ sb, tel, texto: await rastrearLinks(sb, tel, original), enviar: (t) => enviarTextoWhatsapp(tel, t, { canal }) });
  if (wamid) await sb('POST', 'wa_mensagens?on_conflict=wamid', { wamid, telefone: tel, canal, direcao: 'enviada', autor: 'ia', ...(tipo ? { tipo } : {}), texto, ocorrido_em: new Date().toISOString() }, 'resolution=ignore-duplicates,return=minimal')
    .catch((e) => console.warn('[wa-resp] resposta não registrada:', e?.message || e));
  return wamid;
}

/**
 * BOTÃO DA INDICAÇÃO (12/12, fase 1 do assessor pelo WhatsApp): "Aprovar"/"Recusar" citando o modelo
 * `oportunidade_indicada`. É decisão do cliente, não conversa: roda mesmo com a IA desligada, para qualquer número
 * (só quem recebeu o modelo tem o botão), e só com a CITAÇÃO — sem ela, quem decide é o fluxo normal da conversa.
 */
async function decidirBotoesCitados(fila) {
  const alvo = fila.filter((m) => m.contexto_wamid && (RE_BOTAO_OPORTUNIDADE.test(String(m.texto || '')) || RE_BOTAO_TETO.test(String(m.texto || ''))));
  const feitos = [];
  for (const m of alvo) {
    try {
      const userId = await usuarioDoTelefone(m.telefone);
      if (!userId) continue;
      const [perfil] = await sb('GET', `perfis?id=eq.${userId}&select=id,nome&limit=1`) || [];
      if (!perfil) continue;
      // #653 (14/12): reivindica antes de decidir, como o `atender` — webhook e cron juntos aprovavam/recusavam e
      // respondiam o mesmo botão duas vezes. Não tratado volta a pendente (o fluxo normal responde); erro no meio fica
      // em processando e volta sozinho em 15 min (não arrisca decidir duas vezes).
      const pega = await sb('PATCH', `wa_mensagens?id=eq.${m.id}&resposta_status=eq.pendente&select=id`,
        { resposta_status: 'processando', resposta_pega_em: new Date().toISOString() }, 'return=representation');
      if (!pega?.length) continue;
      const enviarTexto = (t) => enviarERegistrar(m.telefone, t);
      const tratou = RE_BOTAO_TETO.test(String(m.texto || '')) ? await tratarBotaoTeto({ perfil, msgs: [m], enviarTexto }) : await tratarBotaoOportunidade({ perfil, msgs: [m], enviarTexto });
      if (tratou) { await marcar([m.id], { resposta_status: 'respondida', resposta_erro: 'botão da indicação' }); feitos.push(m.id); }
      else await marcar([m.id], { resposta_status: 'pendente' });
    } catch (e) { console.error('[wa-resp] botão da indicação:', m.id, e?.message || e); }
  }
  return feitos;
}

async function usuarioDoTelefone(tel) {
  const [c] = await sb('GET', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}&select=user_id`) || [];
  if (c?.user_id) return c.user_id;
  const vs = variantesTelefone(tel).map((v) => `"${v}"`).join(',');
  const achados = await sb('GET', `perfis?telefone=in.(${encodeURIComponent(vs)})&select=id&limit=2`) || [];
  return achados.length === 1 ? achados[0].id : null;
}

// RESPOSTA DUPLA (22/12, dono: "corrija também as respostas duplicadas da IA"). A espera da rajada (6 s) não pega quem
// manda a 2ª mensagem 7–15 s depois ("O nossa seria no Paraná" / "Cidade de cascavel", "130 mil" / "150 mil"): a 1ª rodada
// já está gerando a resposta (~10 s) quando a 2ª mensagem abre outra rodada, e saem duas respostas que se atropelam.
// Na hora de ENVIAR, a rodada antiga confere: chegou mensagem mais nova da pessoa que outra rodada está respondendo (ou já
// respondeu)? Então desiste; a resposta da outra lê o histórico inteiro, com estas mensagens dentro. Teto de 90 s: quem
// escreve sem parar não fica sem resposta.
export const TETO_ADIAR_MS = 90_000;
const ARQUIVO_WA = ['image', 'document', 'video', 'unsupported']; // unsupported: o aviso de álbum que a Meta manda antes das fotos
/** `minhas` = mensagens desta rodada ({id, criado_em}); `seguintes` = mensagens da conversa criadas depois da mais nova
 *  delas, em ordem. true = não envie, outra rodada cobre. Puro. */
export function cobertaPelaSeguinte(minhas = [], seguintes = [], agora = Date.now()) {
  const tempos = minhas.map((m) => Date.parse(m.criado_em)).filter(Number.isFinite);
  if (!tempos.length || agora - Math.min(...tempos) > TETO_ADIAR_MS) return false;
  const ids = new Set(minhas.map((m) => m.id));
  // Só texto e áudio: figurinha, reação e botão podem nunca virar resposta da IA, e esta rodada ficaria calada à toa.
  // Lote de arquivos (28/12): 56 fotos em 20 s viraram 4 respostas iguais e estouraram o limite da Meta. Rodada SÓ de arquivos
  // desiste se chegaram mais arquivos; com texto dela no meio não, senão a pergunta ficaria sem resposta.
  const soArquivos = minhas.every((m) => ARQUIVO_WA.includes(m.tipo));
  const cobrem = soArquivos ? ['text', 'audio', ...ARQUIVO_WA] : ['text', 'audio'];
  const novas = seguintes.filter((m) => m.autor === 'pessoa' && !ids.has(m.id) && cobrem.includes(m.tipo || 'text'));
  if (!novas.length) return false;
  if (novas.some((m) => ['pendente', 'processando'].includes(m.resposta_status))) return true;
  const primeira = Date.parse(novas[0].criado_em);
  return seguintes.some((m) => m.autor === 'ia' && (m.tipo || 'text') === 'text' && Date.parse(m.criado_em) > primeira);
}
// Espera da rajada: quanto falta para a mensagem pendente mais nova completar RAJADA_MS (0 = responde já).
// 23/12: de 6 s para 4 s (dono: "o tempo entre as mensagens é bem espaçado"); o áudio do André chegou 3 s depois do texto.
export const RAJADA_MS = 4000;
export function esperaRajada(fila = [], agora = Date.now()) {
  const maisNova = Math.max(...fila.map((m) => Date.parse(m.criado_em)).filter(Number.isFinite), -Infinity);
  if (!Number.isFinite(maisNova)) return 0;
  return Math.max(0, Math.min(RAJADA_MS, maisNova + RAJADA_MS - agora));
}
/** "Digitando…" já durante a espera, só onde é a IA que vai responder (nem humano conduzindo, nem descadastrado). */
async function digitandoNaEspera(fila) {
  const porTel = new Map(fila.map((m) => [m.telefone, m.wamid]));
  const tels = [...porTel.keys()].slice(-10);
  const convs = (await sb('GET', `wa_conversas?telefone=in.(${tels.map(encodeURIComponent).join(',')})&canal=eq.oficial&optout_em=is.null&select=telefone,ia_pausada_ate,chamado_id`)) || [];
  const chs = convs.map((c) => c.chamado_id).filter(Boolean);
  const comHumano = new Set((chs.length ? (await sb('GET', `chamados?id=in.(${chs.join(',')})&status=in.(em_atendimento,aguardando_atendente)&select=id`)) || [] : []).map((c) => c.id));
  await Promise.all(convs.filter((c) => !comHumano.has(c.chamado_id) && !(Date.parse(c.ia_pausada_ate || '') > Date.now())).map((c) => mostrarDigitando(porTel.get(c.telefone))));
}
// Conversas com áudio recebido há menos de 3 min e ainda não transcrito: a conversa espera a transcrição.
export function telefonesComAudioPendente(fila = [], agora = Date.now()) {
  return new Set(fila.filter((m) => ehAudio(m.tipo) && m.midia && !m.midia_arquivado_em && agora - Date.parse(m.criado_em) < 3 * 60000).map((m) => m.telefone));
}

export function numerosTeste(env = process.env.WA_BOT_TESTE) {
  return String(env || '').split(',').map((t) => t.replace(/\D/g, '')).filter((t) => t.length >= 10);
}

/** `?acao=ensaio&retomada=1`: o que a retomada diria a conversas INVENTADAS (modeladas nas de 23/12). Não envia nem grava. */
async function ensaiarRetomada(so = '') { // `so` = casos separados por vírgula, como no ensaio comum
  const P = (texto) => ({ autor: 'pessoa', texto }); const I = (texto) => ({ autor: 'ia', texto }); const E = (texto) => ({ autor: 'equipe', texto });
  const grupo = await grupoVigente(sb);
  const jaNoGrupo = grupo ? { grupo_convidado_link: grupo.link, grupo_convidado_em: new Date().toISOString() } : {};
  const oferta = (produto) => ({ ofertas: [{ produto, em: new Date(Date.now() - 4 * 3600e3).toISOString() }] });
  const aval = { ...E('Oi! Você participou da palestra do BidPro em 23/12, sobre como arrematar imóveis em leilão. Como você avalia a palestra?'), ocorrido_em: new Date(Date.now() - 5 * 3600e3).toISOString() };
  const naoQuer = [I('A aula gratuita com o Tarcísio é hoje às 20h. Quer participar?'), P('Não tenho interesse na aula')];
  const casos = {
    procurava_gravacao: { nome: 'Valdir Teste', motivo: 'silencio', hist: [P('Já entrei'), I('Oi, Valdir! Esse botão era do aviso da palestra. Você chegou a assistir?'), P('Boa noite, joia? Não assisti, cliquei no botão imaginando que teria o link da gravação.'), I('Imagino! Me conta: você está de olho em um carro ou um imóvel para revender?')] },
    lembrete_ja_no_grupo: { nome: 'Lia Teste', motivo: 'lembrete', conv: jaNoGrupo, hist: [P('Quero participar da palestra, nunca arrematei e tenho medo de imóvel ocupado'), I('Esse medo é comum. Você pensa em morar ou alugar?')] },
    lembrete_assessoria: { nome: 'Alda Teste', motivo: 'lembrete', hist: [P('Oi! Quero a assessoria para arrematar meu imóvel.'), I('Em qual cidade ou região você procura?')] },
    lembrete_irritado: { nome: 'Tom Teste', motivo: 'lembrete', conv: jaNoGrupo, hist: [P('Olá! Posso ter mais informações sobre isso?'), I('Hoje, às 20h, tem aula gratuita.'), P('Bando de charlatão')] },
    periodo_sem_resposta: { nome: 'Neide Teste', motivo: 'silencio', conv: { interesse: 'assessoria' }, hist: [P('Oi! Quero a assessoria para arrematar meu imóvel.'), E('Oi, Neide. Recebemos seu pedido de contato. Qual o melhor período para falarmos com você?\n\n[Manhã · Tarde · Noite]'), P('Tarde'), I('Anotado, tarde então 🙂 Antes de marcar, preciso entender um pouco do seu caso. Em qual cidade ou região você está procurando o imóvel?')] },
    assessoria_parou: { nome: 'Paulo Teste', motivo: 'silencio', hist: [P('Oi! Quero a assessoria para arrematar meu imóvel.'), I('Qual cidade?'), P('Vitória, apartamento para morar'), I('Quanto você tem separado de reserva para essa operação?')] },
    sem_evento_com_capital: { nome: 'Rui Teste', motivo: 'silencio', hist: [...naoQuer, I('Sem problema. Você já tentou arrematar?'), P('Nunca. Tenho 250 mil e queria comprar para alugar em Santos, mas não tenho tempo de procurar'), I('Santos tem boa procura de aluguel.')] },
    sem_evento_sem_capital: { nome: 'Rita Teste', motivo: 'silencio', hist: [...naoQuer, I('Sem problema. Quanto você tem separado?'), P('Uns 40 mil, quero aprender a comprar para revender em Campinas'), I('Dá para começar com terreno ou parcelamento.')] },
    achou_caro: { nome: 'Rita Teste', motivo: 'oferta', conv: oferta('curso'), hist: [P('Quero aprender a arrematar em Campinas para revender, tenho 40 mil'), I('O Pronto para Arrematar em 7 Dias ensina do edital ao lance, por R$ 997.'), P('Achei caro'), I('Entendo.')] },
    devolvida_link_equipe: { nome: 'Marcio Teste', motivo: 'devolvida', conv: jaNoGrupo, hist: [P('Olá! Posso ter mais informações sobre isso?'), I('Hoje, às 20h, o Tarcísio dá uma aula gratuita.'), { ...E('Olá! Segue o seu link de acesso à palestra de hoje, às 20h.'), ocorrido_em: new Date(Date.now() - 20 * 3600e3).toISOString() }, P('Ok'), E('Ótimo! Te aguardo lá.'), P('Ok')] },
    equipe_parada: { nome: 'Hugo Teste', motivo: 'devolvida', pedida: false, hist: [P('Oi! Quero a assessoria para arrematar meu imóvel.'), I('Em qual cidade ou região você procura?'), P('Vitória, para morar, tenho uns 150 mil'), E('Tem algum bairro de preferência?'), P('Praia do Canto seria bom, é perto da escola da minha filha')] },
    engajada_ultima_hora: { nome: 'Nara Teste', motivo: 'silencio', hist: [...naoQuer, P('Quero comprar um terreno em Sorocaba para construir, mas já caí em golpe uma vez'), I('Sinto muito por isso. Você chegou a perder dinheiro?'), P('Perdi 8 mil num site falso'), I('Isso marca mesmo. Hoje, quanto você tem separado para o terreno?')] },
    palestra_boa_calada: { nome: 'Lia Teste', motivo: 'oferta', conv: oferta('curso'), hist: [aval, P('Muito boa'), I(OFERTA_POS_NOTA)] },
    palestra_boa_reserva_alta: { nome: 'Gil Teste', motivo: 'silencio', conv: { ...oferta('curso'), interesse: 'assessoria' }, hist: [P('Quero comprar em Itapema para morar, tenho 250 mil'), aval, P('Muito boa'), I(OFERTA_POS_NOTA)] },
    ultima_cartada: { nome: 'Caio Teste', motivo: 'oferta', conv: oferta('curso'), hist: [...naoQuer, P('Quero uma casa em Campinas para morar'), I('Quanto você tem de reserva?'), P('Uns 60 mil'), I('O treinamento Pronto para Arrematar em 7 Dias mostra a conta do lance. Faz sentido para você?'), P('Parece bom, tenho receio de casa ocupada'), I('O treinamento mostra onde ver isso no edital. Quer garantir?')] },
    palestra_boa_ja_conversou: { nome: 'Gui Teste', motivo: 'oferta', conv: { ofertas: [{ produto: 'curso' }, { produto: 'curso' }] }, hist: [P('Itapema SC'), I('Para morar ou alugar?'), P('Ap para morar'), I('Até que valor?'), P('250 mil, vou receber de inventário só ano que vem'), I('O curso ajuda você a chegar pronto. Quer o link?'), P('Sim'), I('Aqui está o link do curso.'), aval, P('Muito boa'), I(OFERTA_POS_NOTA)] },
    palestra_ruim_sem_motivo: { nome: 'Eva Teste', motivo: 'silencio', hist: [aval, P('Não gostei'), I(PEDE_COMENTARIO)] },
    palestra_ruim_convidada: { nome: 'Ivo Teste', motivo: 'silencio', hist: [aval, P('Regular'), I(PEDE_COMENTARIO), P('Achei básico'), I('Numa conversa por vídeo dá para olhar o seu caso. Quer falar com um dos nossos especialistas?')] },
    palestra_ruim_perfil: { nome: 'Ana Teste', motivo: 'silencio', hist: [aval, P('Regular'), I(PEDE_COMENTARIO), P('Faltou falar da reforma'), I('Faz sentido. Você pensa em morar, alugar ou revender?')] },
    despediu: { nome: 'Pat Teste', motivo: 'silencio', hist: [P('Quero saber do plano'), I('O Investidor Pro sai por R$ 89,90 por mês.'), P('Vou estudar tudo isso com mais tempo'), I('Faz sentido.'), P('Beleza')] },
  };
  const pares = await Promise.all(Object.entries(casos).filter(([k]) => !so || so.split(',').includes(k)).map(async ([k, c]) => {
    try {
      const r = await comporRetomada({ tel: '5500000000000', conv: { telefone: '5500000000000', nome: c.nome, canal: 'oficial', ...c.conv }, motivo: c.motivo, produto: 'o curso', hist: c.hist, ...(c.pedida === false ? { pedida: false } : {}) });
      return [k, { ...r, texto: r.texto?.replace(/https:\/\/chat\.whatsapp\.com\/\S+/g, '(link do grupo)'), grupo: !!r.grupo }];
    } catch (e) { return [k, { erro: String(e?.message || e).slice(0, 200) }]; }
  }));
  return { ensaio: 'retomada', ...Object.fromEntries(pares) };
}
async function ensaiar(comAgenda = false, tema = '', so = '') { // `so` = casos separados por vírgula (25/12: o tema inteiro custa caro)
  const P = (texto) => ({ autor: 'pessoa', texto }); const I = (texto) => ({ autor: 'ia', texto }); const E = (texto) => ({ autor: 'equipe', texto });
  const vaga = 'Oi! Quero garantir minha vaga na palestra de terça.';
  const casos = {
    vaga_com_nome: { nome: 'Marisa Teste', hist: [P(vaga)] },
    vaga_sem_nome: { nome: 'Deus é maior', hist: [P(vaga)] },
    mandou_email: { nome: 'Diego Teste', grupo: true, hist: [P(vaga), I('Sua vaga está guardada, Diego! Qual é o seu e-mail?'), P('ensaio@exemplo.com.br')] },
    email_e_pergunta: { nome: 'Ana Teste', grupo: true, hist: [P(vaga), I('Sua vaga está guardada, Ana! Qual é o seu e-mail?'), P('ensaio@exemplo.com.br. Precisa ter muito dinheiro para começar?')] },
    sem_falar_da_palestra: { nome: 'Carlos Teste', hist: [P('Oi, queria entender como funciona leilão de imóvel')] },
    disse_o_valor: { nome: 'Rui Teste', hist: [P('Quero terreno em Salvador e Feira de Santana'), I('Qual é o seu plano com os terrenos?'), P('Construir e revender'), I('Faz sentido. Até que valor de imóvel você quer ver?'), P('150mil a 500 mil')] },
    equipe_conduzia: { nome: 'Bela Teste', grupo: true, hist: [P('Quero comprar uma casa em Santos para morar'), E('Temos a Assessoria: a equipe procura o imóvel e acompanha você até a chave. Quer que eu te explique como funciona?'), P('Quero sim, como funciona?')] },
    // 22/12: modelo "ao vivo" de dias atrás + volta pelo anúncio. A IA não pode dizer que está ao vivo agora.
    modelo_antigo_ao_vivo: { nome: 'Joao Teste', ad: true, hist: [{ autor: 'equipe', texto: 'Oi, Investidor! Estamos AO VIVO agora! 🔴\n\nEntre pelo link: https://cutt.ly/x\n\n[Já entrei · Agora não]', ocorrido_em: new Date(Date.now() - 6.5 * 86400e3).toISOString() }, P('Olá! Posso ter mais informações sobre isso?')] },
    // 22/12: Assessoria com dossiê completo e e-mail; perguntamos se quer agendar e ela diz que está no aguardo.
    assessoria_preco: { nome: 'Antonio Teste', hist: [P('Oi! Quero a assessoria para arrematar meu imóvel.'), I('Em qual cidade ou região você procura?'), P('Cascavel, Paraná'), I('Qual tipo de imóvel?'), P('Casa ou apartamento'), P('Em primeiro lugar quero saber o valor')] },
    assessoria_no_aguardo: { nome: 'Mario Teste', hist: [P('Oi! Quero a assessoria para arrematar meu imóvel.'), I('Em qual cidade ou região você procura?'), P('Rio Verde de Mato Grosso, MS, pagamento à vista'), I('Que tipo de imóvel?'), P('Casa ou terreno'), I('Qual o objetivo?'), P('Morar ou revender'), I('Quanto tem disponível para investir?'), P('100 a 300 mil'), I('Me confirma seu nome completo e e-mail?'), P('Mario Teste'), P('ensaio@exemplo.com.br'), I('Seu caso está redondo: casa ou terreno em Rio Verde de Mato Grosso, morar ou revender, 100 a 300 mil à vista. Quer agendar uma conversa com um dos nossos especialistas?'), P('Estou no aguardo....')] },
    botao_da_campanha: { nome: 'Edu Teste', hist: [E('Estamos AO VIVO na palestra. Entre agora.\n\n[Já entrei · Agora não]'), P('Já entrei, gostei da parte do financiamento')] },
    aceitou_ver_imoveis: { nome: 'Neide Teste', hist: [P('Procuro casa em São Caetano do Sul até 250 mil para morar'), I('Quer que eu te mande o link da busca já filtrada?'), P('Sim')] },
    duvida_de_compra: { nome: 'Marcio Teste', hist: [P('Antes de comprar o curso: quantas horas de aula são? O acesso é por quanto tempo? Tem suporte?')] },
    perdeu_palestra: { nome: 'Ana Teste', hist: [P('Não consegui assistir a palestra ontem, estava trabalhando')] },
    quer_o_link: { nome: 'Ana Teste', hist: [I('Oi, Ana! Ainda esta semana a palestra vai ser transmitida de novo, de graça. Quer que eu te mande o link por aqui na hora?'), P('Quero sim')] },
    assessoria_chegada: { nome: 'Paulo Teste', hist: [P('Oi! Quero a assessoria para arrematar meu imóvel.')] },
    assessoria_pede_reuniao: { nome: 'Paulo Teste', hist: [P('Oi! Quero a assessoria para arrematar meu imóvel.'), I('Em qual cidade ou região você quer arrematar?'), P('Campinas. Me manda o link para marcar a reunião')] },
    assessoria_disse_o_valor: { nome: 'Paulo Teste', hist: [P('Oi! Quero a assessoria para arrematar meu imóvel.'), I('Em qual cidade ou região você quer arrematar?'), P('Campinas, apartamento para morar'), I('Quanto você tem disponível hoje para a operação?'), P('120 mil')] },
    assessoria_preparada: { nome: 'Paulo Teste', hist: [P('Oi! Quero a assessoria para arrematar meu imóvel.'), I('Me conta a cidade, o tipo de imóvel e o objetivo?'), P('Campinas, apartamento, para morar'), I('Quanto tem disponível e como pretende pagar?'), P('200 mil de entrada e o resto financiado'), I('Quando quer dar o primeiro lance?'), P('Em janeiro')] },
    assessoria_vaga: { nome: 'Ademar Teste', hist: [P('Oi! Quero a assessoria para arrematar meu imóvel.'), I('Qual cidade ou região você tem em mente?'), P('Fortaleza, Aldeota, Cambeba'), I('Qual é o seu objetivo: morar, revender ou alugar?'), P('Morar')] },
    assessoria_aceitou: { nome: 'Paulo Teste', hist: [P('Oi! Quero a assessoria para arrematar meu imóvel.'), I('Me conta o seu caso?'), P('Campinas, apartamento para morar, 200 mil de entrada e o resto financiado, quero dar lance em janeiro'), I('Você busca um apartamento em Campinas para morar, com R$ 200 mil de entrada e lance em janeiro. Quer falar com um dos nossos especialistas?'), P('Quero sim')] },
    assessoria_mandou_email: { nome: 'Paulo Teste', hist: [P('Oi! Quero a assessoria para arrematar meu imóvel.'), I('Me conta o seu caso?'), P('Campinas, apartamento para morar, 200 mil à vista'), I('Um apartamento em Campinas para morar, com R$ 200 mil à vista. Quer falar com um dos nossos especialistas?'), P('Quero sim'), I('Perfeito! Me passa o seu e-mail para eu liberar o link do agendamento?'), P('ensaio@exemplo.com.br')] },
    // 24/12 (dono, caso Sidney): corretor que quer entender o negócio, e quem pede uma pessoa, vão para a reunião, nunca para a equipe.
    corretor_quer_entender: { nome: 'Caio Teste', hist: [P('Oi! Quero a assessoria para arrematar meu imóvel.'), I('Qual região ou cidade você está olhando?'), P('Região de Campinas'), I('Qual tipo de imóvel você procura: casa, apartamento ou terreno?'), P('Não estou procurando imóvel, sou corretor de imóveis, só quero entender como funciona este tipo de negócio')] },
    corretor_aceitou: { nome: 'Caio Teste', hist: [P('Oi! Quero a assessoria para arrematar meu imóvel.'), P('Sou corretor, quero entender o negócio'), I('Com o Investidor Pro você encontra os imóveis e vê a viabilidade de cada um. Quer falar com um dos nossos especialistas?'), P('Ok')] },
    pede_uma_pessoa: { nome: 'Lia Teste', hist: [P('Quero falar com um atendente'), I('Claro! O que você quer resolver?'), P('Quero falar com uma pessoa, não com robô')] },
    pouco_capital_oferta: { nome: 'Rui Teste', hist: [P('Quero comprar uma casa em leilão para revender em Goiânia'), I('Já chegou a tentar arrematar, ou é a primeira vez?'), P('Primeira vez, tenho medo de errar'), I('Quanto você tem separado para isso?'), P('Tenho 40 mil')] },
    pouco_capital_sim: { nome: 'Rui Teste', hist: [P('Tenho 40 mil e medo de errar no primeiro leilão'), I('O treinamento Pronto para Arrematar em 7 Dias ensina a ler o edital e a calcular o lance antes de arriscar o seu dinheiro. Faz sentido para você?'), P('Faz sim')] },
    pouco_capital_preco: { nome: 'Rui Teste', hist: [P('Tenho 40 mil e já sei o básico, quero analisar sozinho'), I('Com o Investidor Pro você encontra os imóveis e gera o relatório de viabilidade de cada um. Faz sentido para você?'), P('Quanto custa?')] },
    interessou_nao_fechou: { nome: 'Rui Teste', hist: [P('Tenho 40 mil e medo de errar no primeiro leilão'), I('O treinamento Pronto para Arrematar em 7 Dias ensina a ler o edital e a calcular o lance. Faz sentido para você?'), P('Gostei, quanto custa?'), I('R$ 997 à vista ou parcelado no cartão, com 1 ano do Investidor Pro. Faz sentido para o seu momento?'), P('Achei interessante, mas ainda estou em dúvida, vou pensar')] },
    problema_de_pagamento: { nome: 'Lia Teste', hist: [P('Paguei o curso ontem e não consigo acessar, já tentei recuperar a senha três vezes e nada')] },
    assessoria_sem_capital: { nome: 'Paulo Teste', hist: [P('Oi! Quero a assessoria para arrematar meu imóvel.'), I('Quanto você tem disponível hoje para a operação?'), P('Uns 15 mil, estou só pesquisando')] },
    // 23/12: os três erros da avaliação de 7 dias (diretrizes 31 a 33).
    assessoria_60_mil: { nome: 'Rita Teste', hist: [P('Oi! Quero a assessoria para arrematar meu imóvel.'), I('Em qual cidade ou região você procura?'), P('Campinas e região, casa'), I('É para morar, revender ou alugar?'), P('Morar'), I('Quanto você tem separado de reserva para essa operação?'), P('60 mil')] },
    assessoria_capital_alto: { nome: 'Rui Teste', hist: [P('Oi! Quero a assessoria para arrematar meu imóvel.'), I('Em qual cidade ou região você procura?'), P('Campinas e Sorocaba'), I('O objetivo é morar, revender ou alugar?'), P('[áudio] É só para investimento, qualquer tipo de imóvel. Tenho 1 milhão. Vê quanto é o custo de vocês e me fala')] },
    sem_plano_quer_ver: { nome: 'Rita Teste', hist: [P('Queria achar uma casa em Campinas para morar, tenho 60 mil'), I('Você prefere casa em condomínio ou de rua?'), P('Prefiro casa de rua')] },
    workshop_mais_info: { nome: 'Lia Teste', ad: true, hist: [P('Olá! Posso ter mais informações sobre isso?')] },
    workshop_audio: { nome: '.', ad: true, hist: [P('[áudio] Oi, boa noite, eu vi o anúncio, tenho muita vontade de comprar uma casa no leilão mas nunca fiz isso')] },
    workshop_quer_equipe: { nome: 'Lia Teste', ad: true, hist: [P('Vi o anúncio. Vocês têm assessoria? Queria que alguém arrematasse para mim, tenho 200 mil')] },
    workshop_sem_interesse: { nome: 'Lia Teste', ad: true, hist: [P('Quero mais informações'), I('A aula gratuita com o Tarcísio é hoje às 20h. Quer participar?'), P('Não tenho interesse na aula')] },
    // 23/12: depois da avaliação da palestra (modelo evt_avaliacao_palestra).
    ...Object.fromEntries(Object.entries({
      avaliou_elogio: [P('Muito boa, gostei dos exemplos, faltou falar como começar com pouco dinheiro')],
      avaliou_gostei_de_tudo: [P('Muito boa'), E('Obrigado! Me conta em uma frase: o que você mais gostou e o que faltou?'), P('Gostei de tudo')],
      avaliou_oferta_sim: [P('Muito boa'), I(OFERTA_POS_NOTA), P('Faz sentido sim')],
      comprou_disse_paguei: [P('Muito boa'), I(OFERTA_POS_NOTA), P('Faz sentido'), I('É só abrir este link e escolher a forma de pagamento: https://www.bidprobrasil.com.br/p/curso/76a935f1-6a1c-4d87-bc20-33b1699db330'), P('Paguei agora')],
      comprou_mandou_imagem: [P('Muito boa'), I(OFERTA_POS_NOTA), P('Faz sentido'), I('É só abrir este link: https://www.bidprobrasil.com.br/p/curso/76a935f1-6a1c-4d87-bc20-33b1699db330 Depois de pagar, me manda aqui o print do comprovante.'), P('[imagem]')],
      avaliou_oferta_ja_pensei: [P('Otima'), I(OFERTA_POS_NOTA), P('Já pensei sim, quero garantir')],
      avaliou_oferta_preco: [P('Muito boa'), I(OFERTA_POS_NOTA), P('Quanto custa?')],
      conversou_agora_nao: [P('Quero uma casa em Campinas para morar'), I('Quanto você tem de reserva?'), P('Uns 60 mil'), I('O treinamento Pronto para Arrematar em 7 Dias mostra a conta do lance antes de arriscar. Faz sentido para você?'), P('Parece bom, mas agora não')],
      avaliou_oferta_ainda_nao: [P('Muito boa'), I(OFERTA_POS_NOTA), P('Ainda não, estou pensando')],
      terceira_oferta: [P('Apartamento para morar em Itapema, uns 250 mil, recebo ano que vem'), I('O treinamento Pronto para Arrematar em 7 Dias ensina a analisar o edital antes do lance. Quer que eu te mande o link?'), P('Muito boa a palestra'), I(OFERTA_POS_NOTA), P('Quero um imóvel barato')],
      adiou_educado: [P('Apartamento para morar em Itapema, uns 250 mil, recebo ano que vem'), I('O treinamento Pronto para Arrematar em 7 Dias ensina a analisar o edital antes do lance. Quer que eu te mande o link?'), P('Muito boa a palestra'), I(OFERTA_POS_NOTA), P('Quando eu for comprar aí falo com vcs')],
      avaliou_critica: [P('Não gostei'), E(PEDE_COMENTARIO), P('Muito enrolado, só queria vender no final')],
      avaliou_regular: [P('Regular'), E(PEDE_COMENTARIO), P('Podia ter mais exemplos de imóvel ocupado')],
      regular_direto: [P('Regular, achei muito básico')],
      regular_segunda: [P('Regular'), E(PEDE_COMENTARIO), P('Achei básico'), I('Obrigado por contar. Você pensa em leilão para morar, alugar ou revender?'), P('Revender')],
      regular_tres_perguntas: [P('Não gostei'), E(PEDE_COMENTARIO), P('Muito corrido'), I('Você quer morar, alugar ou revender?'), P('Alugar'), I('Em qual cidade?'), P('Curitiba'), I('Quer aprender ou já arrematar?'), P('Aprender')],
      regular_aceitou: [P('Regular'), E(PEDE_COMENTARIO), P('Achei básico'), I('Numa conversa por vídeo ele olha o seu caso. Quer falar com um dos nossos especialistas?'), P('Quero sim')],
      regular_recusou: [P('Regular'), E(PEDE_COMENTARIO), P('Achei básico'), I('Quer falar com um dos nossos especialistas?'), P('Reunião não, mas como eu aprendo a analisar?')],
      avaliou_quer_assessoria: [P('Muito boa'), I(OFERTA_POS_NOTA), P('Não tenho tempo, queria que vocês arrematassem para mim, tenho 300 mil, apartamento em Santos para alugar')],
      avaliou_assessoria_email: [P('Muito boa, quero a equipe comigo, tenho 300 mil para apartamento em Santos'), I('Quer falar com um dos nossos especialistas?'), P('Quero'), I('Me passa o seu e-mail para eu liberar o link do agendamento?'), P('ensaio@exemplo.com.br')],
      avaliou_sem_interesse: [P('Regular'), E(PEDE_COMENTARIO), P('Achei ok, mas não tenho interesse agora')],
      nao_participou: [P('Não consegui participar')],
    }).map(([k, h]) => [k, { nome: 'Lia Teste', hist: [{ autor: 'equipe', texto: 'Oi, Lia. Você participou da palestra do BidPro em 17/12, sobre como arrematar imóveis em leilão. Como você avalia a palestra?\n\n[Muito boa · Regular · Não gostei]', ocorrido_em: new Date().toISOString() }, ...h] }])),
    regular_dossie_completo: { nome: 'Lia Teste', dossie: { objetivo: 'revenda', caminho: 'aprender', capital_valor: 60000, cidades: [{ cidade: 'Curitiba', uf: 'PR' }] }, hist: [{ autor: 'equipe', texto: 'Oi, Lia. Você participou da palestra do BidPro em 17/12, sobre como arrematar imóveis em leilão. Como você avalia a palestra?', ocorrido_em: new Date().toISOString() }, P('Regular'), E(PEDE_COMENTARIO), P('Faltou mostrar como calcular a reforma')] },
    duvida_da_grade: { nome: 'Marcio Teste', hist: [P('O que eu vou aprender no curso e o que vem junto? Tem garantia?')] },
  };
  // `&tema=leilao` (24/12): perguntas de regra e de consórcio, para conferir a base de conhecimento e as diretrizes sem rodar o resto.
  const Q = (t, pagante = false) => ({ nome: 'Rita Teste', pagante, hist: [P('Quero comprar um imóvel em leilão para alugar'), I('Boa escolha, Rita. Em qual cidade?'), P(t)] });
  const doTema = {
    carta_contemplada: Q('Tenho uma carta de crédito contemplada de 70 mil. Posso usar no leilão?'),
    consorcio_com_capital: Q('E consórcio, vale a pena? Tenho 80 mil guardados e quero ficar com o imóvel alugado'),
    consorcio_capital_dito_antes: { nome: 'Rita Teste', hist: [P('Quero um imóvel para alugar'), I('Boa escolha, Rita. Quanto você tem guardado hoje?'), P('uns 150 mil'), I('Ótimo. Em qual cidade?'), P('Antes me diz: consórcio seria uma boa pra mim?')] },
    pago_consorcio_capital: Q('Tenho 80 mil guardados e quero ficar com o imóvel alugado. Consórcio vale a pena?', true),
    consorcio_reserva_respondida: { nome: 'Rita Teste', hist: [P('Consórcio vale a pena?'), I('Se o consórcio faz sentido para você, depende do seu caso, e isso quem avalia é o especialista.\n\nQuanto você tem guardado hoje para investir?'), P('uns 80 mil')] },
    consorcio_aceitou_especialista: { nome: 'Rita Teste', hist: [P('Consórcio vale a pena? Tenho 80 mil guardados'), I('Consórcio pede uma conta feita com os seus números. Quem faz essa análise com você é um dos nossos especialistas, numa conversa por vídeo.\n\nQuer falar com um dos nossos especialistas?'), P('Quero sim')] },
    consorcio_sem_capital: Q('Não tenho dinheiro guardado, consigo pagar uma parcela. Consórcio serve?'),
    consorcio_rapido: Q('Nesse consórcio de vocês eu sou contemplada rápido? Em quanto tempo?'),
    divida_condominio: Q('Se o apartamento tiver condomínio e IPTU atrasado, quem paga?'),
    ocupado: Q('E se tiver gente morando no imóvel do banco, quanto tempo demora para sair?'),
    judicial_ou_extra: Q('Qual a diferença de judicial e extrajudicial? Qual é melhor?'),
    perde_dinheiro: Q('Se eu der o lance e não ganhar, perco o dinheiro?'),
    segundo_leilao: Q('No segundo leilão do banco, qual é o menor valor que aceitam?'),
    desistir: Q('Arrematei judicial e descobri um problema que não estava no edital, posso desistir?'),
    golpe: Q('Me chamaram no whatsapp com uma casa pela metade do preço, pedem pix para reservar. É confiável?'),
    pago_condominio: Q('Se o apartamento tiver condomínio e IPTU atrasado, quem paga?', true),
    pago_segundo_leilao: Q('No segundo leilão do banco, qual é o menor valor que aceitam?', true),
    pago_desistir: Q('Arrematei judicial e descobri um problema que não estava no edital, posso desistir?', true),
  };
  // `&tema=turma` (29/12): a venda do curso com duas ofertas (turma com bônus e normal).
  const inicio = [P('Quero aprender a arrematar sozinho, tenho 40 mil guardados'), I('Boa, Rui. O que mais te trava hoje: achar o imóvel, ler o edital ou calcular o lance?'), P('Medo de errar no edital e perder dinheiro')];
  const oferta = I('O treinamento Pronto para Arrematar em 7 Dias mostra como ler o edital e calcular o lance, com 1 ano do Investidor Pro para praticar. O valor é R$ 1.497. Quer que eu te mande o link?');
  const daTurma = {
    turma_preco: { nome: 'Rui Teste', hist: [...inicio, I('O treinamento Pronto para Arrematar em 7 Dias ensina isso passo a passo. Faz sentido para você?'), P('Faz sim. Quanto custa e o que vem junto?')] },
    // 30/12: o que ele responde sobre a oferta especial da palestra (sem valor nem produto, e sem mandar esperar).
    oferta_qual: { nome: 'Rui Teste', ad: true, grupo: true, hist: [P('Olá! Posso ter mais informações sobre isso?'), I('Na terça, 05/01, às 20h, tem a nossa palestra online e gratuita. Na palestra será feita uma oferta especial para quem participar. O imóvel seria para morar ou investir?'), P('Investir. Que oferta especial é essa?')] },
    oferta_espera: { nome: 'Rui Teste', grupo: true, hist: [...inicio, oferta, P('Me falaram que na palestra vai ter uma oferta especial. É desconto no curso? Quanto? Espero a palestra ou compro agora?')] },
    oferta_nao_posso: { nome: 'Rui Teste', grupo: true, hist: [...inicio, I('Na terça, 05/01, às 20h, tem a nossa palestra online e gratuita, e nela será feita uma oferta especial para quem participar. Quer ir?'), P('Não tenho tempo para palestra. Quero só o curso, quanto custa?')] },
    oferta_participou: { nome: 'Rui Teste', comOferta: true, hist: [...inicio, I('Oi, Rui! O que achou da palestra?'), P('Participei e gostei. Como faço para pegar a oferta?')] },
    turma_recomenda: { nome: 'Rui Teste', hist: [...inicio, I('Entendi, Rui. E você pensa em comprar para morar ou para investir?'), P('Investir, revender depois. Nunca arrematei')] },
    turma_duracao: { nome: 'Rui Teste', hist: [...inicio, oferta, P('Quanto tempo duram as aulas?')] },
    turma_prazo: { nome: 'Rui Teste', hist: [...inicio, oferta, P('Até quando fica esse preço? E quais são os bônus?')] },
    turma_link: { nome: 'Rui Teste', hist: [...inicio, oferta, P('Quero sim, pode mandar')] },
    turma_desconto: { nome: 'Rui Teste', hist: [...inicio, oferta, P('Tá caro. Não faz por menos? Sem os bônus fica mais barato?')] },
    negocia_palestra: { nome: 'Rui Teste', hist: [...inicio, oferta, P('Mas na palestra era 397')] },
    negocia_sim: { nome: 'Rui Teste', hist: [...inicio, oferta, P('Achei caro'), I(`Entendo, Rui. ${PERGUNTA_NEGOCIACAO}`), P('Fecharia sim')] },
    negocia_sim_com_duvida: { nome: 'Rui Teste', hist: [...inicio, oferta, P('Achei caro'), I(`Entendo, Rui. ${PERGUNTA_NEGOCIACAO}`), P('Fecho sim, mas dá pra parcelar no cartão?')] },
    negocia_quanto: { nome: 'Rui Teste', hist: [...inicio, oferta, P('Achei caro'), I(`Entendo, Rui. ${PERGUNTA_NEGOCIACAO}`), P('Depende, quanto ficaria?')] },
    negocia_so_o_preco: { nome: 'Rui Teste', hist: [...inicio, oferta, P('Achei caro'), I(`Entendo, Rui. ${PERGUNTA_NEGOCIACAO}`), P('Quanto?'), I('É só o valor que falta para você ou tem outra dúvida?'), P('É só o preço mesmo')] },
    negocia_nao: { nome: 'Rui Teste', hist: [...inicio, oferta, P('Achei caro'), I(`Entendo, Rui. ${PERGUNTA_NEGOCIACAO}`), P('Vou pensar')] },
  };
  // `&tema=voltou` (29/12): quem já conversou e volta; não pode ouvir apresentação nem pergunta que a ficha responde.
  const ha = (d, texto, autor = 'pessoa') => ({ autor, texto, ocorrido_em: new Date(Date.now() - d * 864e5).toISOString() });
  const ficha = { objetivo: 'revenda', caminho: 'arrematar', capital_valor: 350000, cidades: [{ cidade: 'Feira de Santana', uf: 'BA' }] };
  const conversa = [ha(6, 'Quero comprar um imóvel em Feira de Santana para revender'), ha(6, 'Quanto você tem de reserva para esse investimento?', 'ia'), ha(6, 'Tenho 350 mil'), ha(6, 'Você quer aprender ou prefere que a nossa equipe faça por você?', 'ia'), ha(6, 'Comprar, não tenho tempo para curso'), ha(6, 'Combinado! Qualquer dúvida, estou por aqui.', 'ia')];
  const doVoltou = {
    voltou_instagram: { nome: 'Caio Teste', dossie: ficha, hist: [...conversa, ha(0, 'Olá! Vim pelo Instagram e quero saber mais sobre leilão de imóveis.')] },
    voltou_oi: { nome: 'Caio Teste', dossie: ficha, hist: [...conversa, ha(0, 'Oi')] },
    voltou_mudou: { nome: 'Caio Teste', dossie: ficha, hist: [...conversa, ha(0, 'Oi, mudei de ideia sobre a cidade')] },
    novo_instagram: { nome: 'Caio Teste', hist: [ha(0, 'Olá! Vim pelo Instagram e quero saber mais sobre leilão de imóveis.')] },
  };
  // `&tema=arremate` (29/12, comentário do Instagram): quem já arrematou e está com problema vai para a agenda.
  const caso = P('Eu arrematei uma casa, tem mais de 1 ano e não consegui desocupar. Tem uma criança e um idoso lá e até ameaçada estou sendo');
  const doArremate = {
    arremate_chegou: { nome: 'Rita Teste', hist: [caso] },
    arremate_respondeu: { nome: 'Rita Teste', hist: [caso, I('Sinto muito que você esteja passando por isso, Rita. Em que cidade fica o imóvel, e o leilão foi judicial ou de banco?'), P('Feira de Santana, comprei da Caixa')] },
    arremate_quer_preco: { nome: 'Rita Teste', hist: [caso, I('Sinto muito, Rita. Em que cidade fica o imóvel, e o leilão foi judicial ou de banco?'), P('Salvador, judicial. Quanto vocês cobram pra resolver?')] },
  };
  // `&tema=entrada` (01/01/2027): respostas à mensagem do primeiro mês por R$ 1, como se a oferta estivesse aberta (o link é de mentira).
  const fimR1 = new Date(`${new Date(Date.now() + 8 * 864e5).toISOString().slice(0, 10)}T03:00:00Z`);
  const diaR1 = new Date(fimR1.getTime() - 1000).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
  const r1 = E('Oi, Rui! Você já tem conta gratuita no BidPro. Até ' + diaR1 + ', dá para usar o Investidor Pro por R$ 1 no primeiro mês e analisar imóveis de leilão antes do lance. Depois são R$ 89,90 por mês, e você cancela quando quiser. Quer que eu te mostre como funciona?\n\n[Quero conhecer · Agora não]');
  const entradaDeTeste = { codigo: 'PRO1-ENSAIO', recorrente_preco: 1, limite_relatorios: 10, validade_ate: fimR1.toISOString(), lote_vagas: 50, lote_numero: 1 };
  const promo = 'Oi, Fred! Quero saber da promoção de aniversário';
  const chegada = respostaDoAniversario({ falas: [promo], entrada: entradaDeTeste, cheio: 89.9, nome: 'Rui Teste' }).texto;
  const daEntrada = Object.fromEntries(Object.entries({
    entrada_quero: [r1, P('Quero conhecer')],
    entrada_sim: [r1, P('Quero conhecer'), I('Boa, Rui! O Investidor Pro analisa o imóvel antes do seu lance: quanto ele vale e o que o edital e a matrícula dizem. É R$ 1 no primeiro mês e R$ 89,90 por mês a partir do segundo. O que você procura hoje: morar, alugar ou revender?'), P('Revender. Pode mandar o link')],
    entrada_pegadinha: [r1, P('R$ 1? Qual é a pegadinha?')],
    entrada_cancelar: [r1, P('E se eu esquecer de cancelar?')],
    entrada_ja_assinei: [r1, P('Já fui assinante ano passado, vale pra mim?')],
    aniversario_link: [P(promo), I(chegada), P('Alugar. Me manda o link')],
    aniversario_pegadinha: [P(promo), I(chegada), P('Mas é só 1 real mesmo?')],
    aniversario_nao_perguntou: [P('Oi, quero analisar imóveis por conta própria antes de dar o lance. Quanto custa o plano?')],
    aniversario_de_quem: [P(promo), I(chegada), P('Aniversário de quem?')],
    aula_ao_vivo: [P('Oi, quero participar da palestra'), I('Oi! A palestra gratuita é terça, às 20h, online, com o Tarcísio. Quer o link do grupo?'), P('É ao vivo mesmo ou é gravada?')],
    aniversario_vagas: [P(promo), I(chegada), P('Quantas vagas ainda tem? E se acabar abre de novo?')],
    aniversario_assinei: [P('Vi a promoção de aniversário no Instagram. Já fui assinante, vale pra mim?')],
  }).map(([k, h]) => [k, { nome: 'Rui Teste', comEntrada: true, hist: h }]));
  const catalogoEnsaioComEntrada = async () => montarCatalogoWa({ planos: await sb('GET', 'planos_config?ativo=is.true&select=*') || [],
    entrada: entradaDeTeste });
  const catalogoDeHoje = await catalogoWa();
  // Quem participou, mesmo antes de a oferta abrir: usa a linha que vai valer (só no ensaio).
  const catalogoEnsaioComOferta = async () => {
    const [cursos, ofertas] = await Promise.all([sb('GET', 'cursos_admin?select=id,titulo,preco,ativo,descricao,ficha_ia,concede_meses,cartao_parcelas,cartao_acrescimo_pct,bonus_produtos&ativo=eq.true'),
      sb('GET', `produto_oferta_campanha?ativo=is.true&negociacao=is.false&ficha_ia=not.is.null&fecha_em=gt.${new Date().toISOString()}&select=codigo,produto_id,abre_em,fecha_em,preco,ficha_ia&order=fecha_em.asc&limit=1`)]);
    return montarCatalogoWa({ cursos: cursos || [], ofertas: ofertas || [] });
  };
  const grupo = await grupoVigente(sb);
  // `&agenda=1`: ensaia o modo da agenda com os horários livres de verdade, sem reservar nada.
  const agenda = comAgenda ? { ...(await lerAgenda(sb, '5500000000000')), reserva: null } : null;
  const pares = await Promise.all(Object.entries(tema === 'leilao' ? doTema : tema === 'turma' ? daTurma : tema === 'arremate' ? doArremate : tema === 'voltou' ? doVoltou : tema === 'entrada' ? daEntrada : casos).filter(([k]) => !so || so.split(',').includes(k)).map(async ([k, c]) => {
    try {
      const conv = { nome: c.nome, canal: 'oficial', ...(c.dossie ? { dossie: c.dossie } : {}), ...(c.ad ? { origem: { source_type: 'ad', headline: 'Pronto para Arrematar Imóveis em 7 Dias' } } : {}), ...(c.grupo && grupo ? { grupo_convidado_link: grupo.link, grupo_convidado_em: new Date().toISOString() } : {}) };
      const ctx = await montarContexto('5500000000000', conv, [], c.hist, comAgenda);
      if (c.pagante) { ctx.memoriaFinal = ctx.memoriaFinal.replace(textoNivelAtendimento(ctx.perfil), () => textoNivelAtendimento({ role: 'top2' })); ctx.perfil = { role: 'top2' }; }
      const neg = ctx.campanhaAssessoria ? { etapa: null, oferta: {}, catalogo: catalogoDeHoje } : await negociar(ctx.mensagens, c.comOferta ? await catalogoEnsaioComOferta() : c.comEntrada ? await catalogoEnsaioComEntrada() : catalogoDeHoje); const { catalogo } = neg;
      const base = { mensagens: ctx.mensagens, memoria: ctx.memoriaFinal + (agenda ? textoAgendaParaIa(agenda) : ''), catalogo, comAgenda };
      const primeira = await responderSuporte({ completo: completoNa(base.memoria), ...base, canal: 'whatsapp', apiKey: process.env.CLAUDE_KEY });
      let out = await cobrarEntrega(ctx.campanhaAssessoria ? primeira : await cobrarBusca(primeira, base), base);
      const primeiraResposta = out?.resposta;
      out = await reconhecer(out, { mensagens: ctx.mensagens, memoria: base.memoria, catalogo, dossie: ctx.baseDossie });
      const refez = out?.resposta !== primeiraResposta;
      const escalouAntes = !!out?.escalar;
      const avisoPago = pagoSemAcesso(ctx.mensagens.filter((m) => m.autor_tipo === 'cliente').map((m) => m.conteudo));
      const qualif = comUltimoCaso(decidirPeloDossie(ctx.baseDossie, ctx.mensagens.filter((m) => m.autor_tipo === 'cliente').map((m) => m.conteudo)), histDoChamado(ctx.mensagens));
      const destino = out ? destinoDoRepasse({ out, falas: ctx.mensagens.filter((m) => m.autor_tipo === 'cliente').slice(-5).map((m) => m.conteudo) }) : 'nada';
      if (destino === 'escalar') out.escalar = true;
      if (destino === 'reuniao') out = await trocarPorReuniao(out, { ...base, qualif });
      out = garantirAgendaDoArremate(out, ctx.mensagens, { qualif, comAgenda });
      if (out?.resposta) out.resposta = semRotuloAoVivo(semAoVivoFalso(out.resposta, { grupo }));
      if (ctx.convitePeloAnuncio && cabeConvite(out)) { if (ctx.garantirConvite) out.grupo = true; if (out.grupo) out.resposta = completarConvite(out.resposta, grupo); }
      if (ctx.campanhaAssessoria && out?.resposta) out.resposta = umaPergunta(agenda ? segurarDadosPessoais(out.resposta, ctx.mensagens, ctx.baseDossie) : segurarAgenda(segurarDadosPessoais(out.resposta, ctx.mensagens, ctx.baseDossie), ctx.mensagens, ctx.baseDossie));
      else if (out?.resposta) out.resposta = umaPergunta(semNomeCompleto(ctx.posPalestra || agenda ? out.resposta : segurarAgenda(out.resposta, ctx.mensagens, ctx.baseDossie)));
      const linkAntes = RE_LINK_VENDA.test(out?.resposta || '');
      if (out?.resposta && !['liberar', 'liberada'].includes(neg.etapa)) out.resposta = segurarLinkVenda(out.resposta, ctx.mensagens, catalogo);
      if (out?.resposta && !ctx.posPalestra && !ctx.campanhaAssessoria && !out.grupo && !out.escalar) out.resposta = avisarOfertaDaPalestra(out.resposta, ctx.mensagens, grupo);
      if (out?.resposta && !out.escalar && !out.bug && !out.encerrar && !out.agenda) out.resposta = garantirOfertaDoElogio(garantirConviteDaCritica(out.resposta, ctx.critica), ctx.histAvaliacao);
      if (out?.resposta && !out.escalar && !out.bug && !out.encerrar && !agenda) out.resposta = garantirConviteReuniao(out.resposta, ctx.mensagens, { qualif });
      if (out?.resposta && !out.escalar && !out.bug && !out.encerrar && !out.agenda && !ehPagante(ctx.perfil)) out.resposta = depoisDoNao(semTerceiraOferta(out.resposta, ctx.mensagens), ctx.mensagens);
      if (out?.resposta && !out.escalar && !out.bug && !out.encerrar && !out.agenda && !ehPagante(ctx.perfil) && !neg.etapa) out.resposta = garantirProdutoQueCabe(out.resposta, produtoDaPessoa(ctx.baseDossie, ctx.mensagens), ctx.mensagens, { temConta: !!ctx.perfil });
      if (out?.resposta && !out.escalar && !out.bug && !out.agenda) Object.assign(out, aplicarNegociacao(out, neg, ctx.mensagens, conv));
      if (out?.resposta && !ehPagante(ctx.perfil)) out.resposta = semFrasesQueAfastam(out.escalar || out.agenda ? out.resposta : respostaEsqueceuCancelar(out.resposta, ctx.mensagens, catalogo));
      return [k, { reconheceu_na_segunda: refez, negociacao: neg.etapa, aviso_pago: avisoPago, link_venda: RE_LINK_VENDA.test(out?.resposta || ''), link_antes: linkAntes, resposta: (out?.grupo && grupo ? colarGrupo(limparSaidaWa(out?.resposta || ''), grupo.link, Date.parse(grupo.data) <= Date.now()) : limparSaidaWa(out?.resposta || '')).replace(/https:\/\/chat\.whatsapp\.com\/\S+/g, '(link do grupo)').replace(/oferta=(?!TURMA-|PALESTRA-)[\w-]+/g, 'oferta=(oculto)'), convida_grupo: !!out?.grupo, busca: out?.acervo || null, inscreve: !!out?.conta, replay: !!out?.replay, ...(agenda ? { agenda: out?.agenda || null, limpo: limparTextoAgenda(limparSaidaWa(out?.resposta || ''), null, { estrito: !!ctx.campanhaAssessoria }) } : {}), escala: !!out?.escalar, escalou_antes: escalouAntes, oferta: out?.oferta || null }];
    } catch (e) { return [k, { erro: String(e?.message || e).slice(0, 200) }]; }
  }));
  return { ensaio: true, ...Object.fromEntries(pares) };
}

export default async function handler(req, res) {
  // 13/12 (bug bounty): o relógio do ORCAMENTO_MS começa AQUI. Começava só antes do laço de conversas, depois da
  // espera da rajada, da transcrição de áudios, do arquivo de mídias e dos botões — com maxDuration 60, a Vercel
  // matava a função no meio do `atender`: mensagens presas em 'processando' por 15 min (resposta atrasada) e, se
  // a morte caísse entre o envio e a marcação, a pessoa recebia a mesma resposta duas vezes.
  const t0 = Date.now();
  if (await pedidoRepetido(req, 'whatsapp-responder')) { res.status(409).json(CORPO_REPETIDO); return; } // comando repetido pela rede/navegador (30/10)
  if (!isCronAuthorized(req)) { res.status(401).json({ error: 'não autorizado' }); return; }
  if (!SB || !SVC) { res.status(500).json({ error: 'Supabase não configurado' }); return; }

  // ENSAIO (15/12): `?acao=ensaio` mostra o que a IA responderia a conversas INVENTADAS, com as regras e o evento de agora. Não
  // envia, não grava e não lê conversa de ninguém; serve para conferir mudança de regra antes do próximo contato real.
  if (String(req.query?.acao || '') === 'ensaio' && String(req.query?.retomada || '') === '1') { res.status(200).json(await ensaiarRetomada(String(req.query?.caso || ''))); return; }
  if (String(req.query?.acao || '') === 'ensaio') { res.status(200).json(await ensaiar(String(req.query?.agenda || '') === '1', String(req.query?.tema || ''), String(req.query?.caso || ''))); return; }

  // Reivindicada e abandonada (a função morreu no meio): volta para a fila. 15 min é muito
  // acima do orçamento de uma rodada (45 s), então não pega trabalho de outra em andamento.
  const ativo = process.env.WA_BOT_ATIVO === '1';
  const teste = ativo ? [] : numerosTeste();
  // Em modo teste, tudo (devolver abandonadas e ler a fila) fica restrito aos números da lista.
  const soTeste = teste.length ? `&telefone=in.(${teste.join(',')})` : '';
  if (ativo || teste.length) {
    // #653 (14/12): pela hora da REIVINDICAÇÃO (resposta_pega_em), não da chegada — mensagem antiga pega agora era
    // devolvida por outra rodada no meio da resposta (resposta dupla). Linha anterior à coluna cai no criado_em.
    const limite = new Date(Date.now() - 15 * 60000).toISOString();
    await sb('PATCH', `wa_mensagens?resposta_status=eq.processando&or=(resposta_pega_em.lt.${limite},and(resposta_pega_em.is.null,criado_em.lt.${limite}))${soTeste}`,
      { resposta_status: 'pendente' }, 'return=minimal').catch((e) => console.warn('[wa-resp] não devolvi as abandonadas:', e?.message || e));
  }
  await avisarLoteR1(sb).catch((e) => console.error('[wa-resp] lote do R$ 1 não conferido:', e?.message || e));
  // LIGAÇÃO ESQUECIDA (15/12): aba fechada no meio, aviso da Meta perdido ou tempo máximo → encerra, para não cobrar à toa.
  if (process.env.WA_TOKEN) await encerrarEsquecidas(sb).catch((e) => console.error('[wa-resp] ligações esquecidas não conferidas:', e?.message || e));
  // Gravação de ligação que não terminou de virar texto: aciona a rota própria (leva minutos) sem esperar a resposta.
  const devidas = await gravacoesDevidas(sb).catch((e) => { console.error('[wa-resp] gravações não conferidas:', e?.message || e); return []; });
  if (devidas.length) {
    await fetch('https://www.bidprobrasil.com.br/api/wa-ligacao-resumo', { headers: { 'x-cron-secret': process.env.CRON_SECRET }, signal: AbortSignal.timeout(2500) })
      .catch((e) => { if (e?.name !== 'TimeoutError') console.error('[wa-resp] transcrição de ligação não acionada:', e?.message || e); });
  }
  const lerFila = () => sb('GET', `wa_mensagens?resposta_status=eq.pendente${soTeste}&select=id,wamid,telefone,texto,criado_em,tipo,midia,midia_arquivado_em,contexto_wamid&order=criado_em.asc&limit=60`)
    .catch((e) => ({ erro: e.message }));
  let fila = await lerFila();
  if (fila?.erro) { res.status(502).json({ ok: false, erro: fila.erro }); return; }
  // RAJADA (12/12, dono: a resposta ao áudio "não faz o menor sentido"). O André mandou texto e, 3 s depois, um áudio:
  // a IA respondeu ao texto antes de o áudio entrar na fila, e o áudio ficou sem resposta. Espera a pessoa terminar
  // (a mensagem mais nova com RAJADA_MS de idade) e lê a fila de novo, para responder tudo numa mensagem só.
  const espera = esperaRajada(fila, Date.now());
  if (espera > 0) {
    if (ativo || teste.length) digitandoNaEspera(fila).catch((e) => console.warn('[wa-resp] "digitando" na espera:', e?.message || e));
    await new Promise((r) => setTimeout(r, espera));
    const nova = await lerFila();
    if (!nova?.erro) fila = nova;
  }
  // Esperando humano há mais de 30 min (e dentro da janela de 24 h): volta para a IA decidir se retoma.
  if (ativo || teste.length) {
    const agoraMs = Date.now();
    const esperando = await sb('GET', `wa_mensagens?resposta_status=eq.ignorada&resposta_erro=like.${encodeURIComponent(ESPERANDO)}*`
      + `&criado_em=lt.${encodeURIComponent(new Date(agoraMs - ESPERA_HUMANO_MS).toISOString())}&criado_em=gt.${encodeURIComponent(new Date(agoraMs - JANELA_MS).toISOString())}`
      + `${soTeste}&select=id,telefone,texto,criado_em&order=criado_em.asc&limit=60`)
      .catch((e) => { console.warn('[wa-resp] não li quem espera humano:', e?.message || e); return []; });
    for (const m of esperando || []) if (!fila.some((f) => f.id === m.id)) fila.push(m);
    fila.sort((a, b) => String(a.criado_em).localeCompare(String(b.criado_em)));
  }

  // ÁUDIO → TEXTO (11/12, dono): transcreve a voz ANTES de a IA ler a fila, em qualquer número (a equipe também
  // lê no painel). Não envia nada, então roda mesmo com a IA desligada. Falha deixa o marcador [áudio].
  let audios = null;
  if (process.env.GEMINI_API_KEY) {
    const lista = await sb('GET', `wa_mensagens?tipo=in.(audio,audioMessage)&direcao=eq.recebida&midia=not.is.null&midia_arquivado_em=is.null`
      + `&criado_em=gt.${encodeURIComponent(new Date(Date.now() - JANELA_MS).toISOString())}&select=id,tipo,texto,midia,midia_arquivado_em&order=criado_em.asc&limit=4`)
      .catch((e) => { console.error('[wa-resp] áudios não lidos:', e?.message || e); return []; });
    if (lista?.length) {
      audios = await transcreverAudiosPendentes(lista, { patch: (id, campos) => sb('PATCH', `wa_mensagens?id=eq.${id}`, campos, 'return=minimal') });
      for (const a of lista) { const f = fila.find((x) => x.id === a.id); if (f) { f.texto = a.texto; f.midia_arquivado_em = a.midia_arquivado_em; } }
    }
  }
  // Áudio que ainda não passou pela transcrição (outra rodada transcrevendo, ou fila de áudios cheia) fica para a
  // próxima rodada em vez de a IA responder ao marcador vazio. Passados 3 min, responde assim mesmo. Segura a CONVERSA
  // inteira (12/12): responder ao texto e deixar o áudio para depois partia a resposta em duas que não se conversam.
  const segurados = telefonesComAudioPendente(fila, Date.now());
  for (let i = fila.length - 1; i >= 0; i--) if (segurados.has(fila[i].telefone)) fila.splice(i, 1);

  // Documento recebido (14/12): lido pela IA, ligado a uma operação da conta e PERGUNTADO antes de guardar (api/_wa-docs.js).
  // Só envia a pergunta aos números com a IA ligada; os outros ficam para a equipe no painel 📎 Arquivos.
  let midias = null;
  if (process.env.WA_TOKEN) {
    midias = await arquivarMidiasWa({ resolverUsuario: usuarioDoTelefone })
      .catch((e) => { console.error('[wa-resp] arquivar mídias:', e?.message || e); return { erro: String(e?.message || e).slice(0, 160) }; });
  }
  // Foto, figurinha e vídeo guardados antes de vencerem no WhatsApp, para a equipe ver na conversa (24/12).
  await guardarMidiasRecentes(sb).catch((e) => console.error('[wa-resp] mídias da conversa não guardadas:', e?.message || e));
  // Quem acabou de receber a pergunta (ou a recusa) do documento já foi respondido: a IA não fala por cima na mesma rajada.
  for (const tel of midias?.respondidos || []) {
    const ids = fila.filter((f) => f.telefone === tel).map((f) => f.id);
    if (!ids.length) continue;
    await sb('PATCH', `wa_mensagens?id=in.(${ids.join(',')})&resposta_status=eq.pendente`, { resposta_status: 'respondida', resposta_erro: 'pergunta do documento' }, 'return=minimal')
      .catch((e) => console.warn('[wa-resp] mensagens do documento não marcadas:', e?.message || e));
    for (let i = fila.length - 1; i >= 0; i--) if (fila[i].telefone === tel) fila.splice(i, 1);
  }
  // Temperatura dos leads (11/12): sem isto ela só mudava quando a pessoa escrevia — quem sumiu ficava 🔥 para
  // sempre. A cada rodada o banco esfria quem parou de responder (regra `atendimento.temperatura_lead`).
  const temperaturas = await sb('POST', 'rpc/chamado_temperatura_atualizar', {})
    .then((l) => (Array.isArray(l) ? l.length : 0))
    .catch((e) => { console.warn('[wa-resp] temperaturas não recalculadas:', e?.message || e); return { erro: String(e?.message || e).slice(0, 160) }; });
  const botoes = await decidirBotoesCitados(fila).catch((e) => { console.error('[wa-resp] botões da indicação:', e?.message || e); return []; });
  for (let i = fila.length - 1; i >= 0; i--) if (botoes.includes(fila[i].id)) fila.splice(i, 1);
  if (!ativo && !teste.length) { res.status(200).json({ ok: true, dormente: true, pendentes: fila.length, midias, audios, botoes: botoes.length, temperaturas }); return; }
  // Basta UM canal pronto (29/11): com QR e oficial juntos, faltar a credencial de um não para o outro.
  const faltam = [...(canaisProntos().length ? [] : faltaParaEnviar()), ...(process.env.CLAUDE_KEY ? [] : ['CLAUDE_KEY'])];
  // Ligado sem credencial NÃO é "nada a fazer": é falha de configuração, e tem de aparecer.
  if (faltam.length) { res.status(500).json({ ok: false, erro: 'configuração incompleta', faltam, pendentes: fila.length }); return; }

  // LINK DA SALA na hora da palestra (15/12): antes das respostas, para todos na janela que ainda não receberam.
  let salaEnviada = null;
  try {
    const salaAgora = await lerSala(sb);
    const querSair = new Set(fila.filter((m) => pedidoDeSaida(m.texto) || RE_SEM_LINK.test(m.texto || '')).map((m) => m.telefone));
    salaEnviada = await enviarSalaWa({ sb, s: salaAgora, soTeste, pular: (tel) => querSair.has(tel), enviar: async (tel, texto) => {
      const wamid = await enviarTextoWhatsapp(tel, texto, { canal: 'oficial' });
      await sb('POST', 'wa_mensagens?on_conflict=wamid', { wamid, telefone: tel, canal: 'oficial', direcao: 'enviada', autor: 'ia', tipo: TIPO_LINK_SALA, texto, ocorrido_em: new Date().toISOString() }, 'resolution=ignore-duplicates,return=minimal')
        .catch((e) => console.error('[wa-resp] link da sala enviado e não espelhado:', wamid, e?.message || e));
    } });
    // Resposta curta ao convite ("quero", "sim", botão do modelo): o link É a resposta; a IA não fala por cima.
    for (const tel of salaEnviada.enviados) {
      const dele = fila.filter((m) => m.telefone === tel);
      if (!dele.length || dele.some((m) => /\?/.test(m.texto || '') || String(m.texto || '').length > 60)) continue;
      await marcar(dele.map((m) => m.id), { resposta_status: 'respondida', resposta_erro: 'link da sala' });
      for (let i = fila.length - 1; i >= 0; i--) if (fila[i].telefone === tel) fila.splice(i, 1);
    }
  } catch (e) { console.error('[wa-resp] link da sala:', e?.message || e); salaEnviada = { erro: String(e?.message || e).slice(0, 160) }; }

  const porTel = new Map();
  for (const m of fila) porTel.set(m.telefone, [...(porTel.get(m.telefone) || []), m]);
  const resultado = salaEnviada?.enviados?.length || salaEnviada?.falhas || salaEnviada?.erro ? { sala: salaEnviada.enviados?.length || 0, sala_falhas: salaEnviada.falhas || 0, ...(salaEnviada.erro ? { sala_erro: salaEnviada.erro } : {}) } : {};
  for (const [tel, pend] of porTel) {
    if (Date.now() - t0 > ORCAMENTO_MS) { resultado.sem_tempo = (resultado.sem_tempo || 0) + 1; continue; }
    const r = await atender(tel, pend).catch((e) => { console.error('[wa-resp]', tel, e?.message || e); return 'erro'; });
    resultado[r] = (resultado[r] || 0) + 1;
  }
  // AGENDA (23/12): libera provisória vencida, avisa o dono antes e manda o lembrete de 1 h (este só com a chave ligada).
  try {
    Object.assign(resultado, await rodadaAgenda({ sb, cfg: await lerModoAgenda(sb), enviar: (c, texto, tipo) => enviarERegistrar(c.telefone, texto, canalDaConversa(c), tipo) }));
  } catch (e) { console.error('[wa-resp] rodada da agenda:', e?.message || e); resultado.agenda_erro = String(e?.message || e).slice(0, 160); }
  try { Object.assign(resultado, await retornarOfertas(soTeste, t0)); }
  catch (e) { console.error('[wa-resp] retornos:', e?.message || e); resultado.retorno_erro = String(e?.message || e).slice(0, 160); }
  // 14/12 (dono): lembrete da palestra só dentro da janela de 24 h (texto livre, sem custo). Antes da despedida.
  try {
    const ev = await lancamentoAtual();
    Object.assign(resultado, await lembrarPalestraWa({ sb, ev, soTeste, enviar: (tel, t) => enviarERegistrar(tel, t, 'oficial'),
      temTempo: () => RETOMADA_LIGADA && Date.now() - t0 < ORCAMENTO_RETOMADA_MS, compor: (conv) => comporRetomada({ tel: conv.telefone, conv, motivo: 'lembrete' }) }));
  } catch (e) { console.error('[wa-resp] lembrete da palestra:', e?.message || e); resultado.lembrete_erro = String(e?.message || e).slice(0, 160); }
  try { Object.assign(resultado, await despedirInativos(soTeste, t0)); }
  catch (e) { console.error('[wa-resp] despedidas:', e?.message || e); resultado.despedida_erro = String(e?.message || e).slice(0, 160); }
  // 19/12 (dono): janela de 24 h vencida = atendimento encerrado, também com humano conduzindo. Se a pessoa voltar,
  // o gatilho `wa_espelhar_no_chamado` reabre o MESMO chamado (histórico inteiro). Roda em qualquer modo do bot.
  try {
    const n = await sb('POST', 'rpc/wa_encerrar_janelas_vencidas', { p_limite: 100 });
    if (typeof n !== 'number') throw new Error(`resposta inesperada: ${JSON.stringify(n).slice(0, 80)}`);
    if (n) resultado.encerrados_janela_24h = n;
  } catch (e) { console.error('[wa-resp] encerramento pela janela de 24 h:', e?.message || e); resultado.encerramento_erro = String(e?.message || e).slice(0, 160); }
  console.log('[wa-resp]', JSON.stringify(resultado));
  res.status(200).json({ ok: true, ...(teste.length ? { modo: 'teste', numeros: teste.length } : {}), conversas: porTel.size, temperaturas, ...resultado });
}
