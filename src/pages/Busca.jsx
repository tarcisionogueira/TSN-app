import React, { useState, useEffect, useRef, useCallback } from 'react';
import { TIPOS_RESIDENCIAL, TIPOS_LIQUIDOS, REVENDA_DESCONTO_MIN, LOCACAO_DESCONTO_MIN, ajustarFiltrosPorIntencao } from '../lib/intencao';
import { ALUGUEL_ALVO_PCT_MES, PREMISSAS_TEXTO, COMISSAO_LEILOEIRO_PCT, ITBI_REGISTRO_PCT, aluguelAlvoMensal } from '../lib/rentabilidade';
import { useNavigate, useNavigationType } from 'react-router-dom';
import {
  Search, Loader2, Filter, ChevronDown, ChevronUp,
  ExternalLink, RefreshCw, MapPin,
  ArrowRight, X, Plus,
} from 'lucide-react';
import { saveBuscaRecente, loadImoveis, saveImoveis, generateId } from '../utils/storage';
import { buscarCidadesEstado, buscarTodasCidades, RAIOS_KM } from '../data/cidades';
import { SITUACAO_SITE } from '../utils/situacaoSite';
import { PAGAMENTO_LABEL, PAGAMENTO_FILTRO_DB, pagamentoParaCanon, pagamentoBadge, soAceitaAVista } from '../data/pagamento';
import { supabase } from '../utils/supabase';
import { apiCall } from '../utils/apiCall';
import { parseDataLocal, modalidadeLabelDetalhado, dataResidualDeVenda } from '../utils/format';
import { lerSessao, gravarSessao, useRolagemDaLista } from '../utils/estadoLista';
import { lerLinkBusca } from '../lib/link-busca';
import { cidadeSaiu, podarBairros, gruposForaDaLista } from '../utils/bairrosFiltro';
import { useAuth } from '../contexts/AuthContext';
import { lerCotas, janelaLabel } from '../utils/cotaAnalise';
import { useIsMobile } from '../utils/useIsMobile';
import ScoreRisco from '../components/ScoreRisco';
import { scoreBidPro, scoreLabel } from '../utils/score';
import { fotoCandidatos } from '../utils/foto';
import { registrarEvento } from '../utils/tracker.js';
import { carregarLeaflet } from '../utils/leafletSeguro';
import SeletorAcervo from '../components/SeletorAcervo';
import { podeVerLeiloeiro } from '../utils/leiloeiroAcesso';

function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180) * Math.cos(lat2*Math.PI/180) * Math.sin(dLon/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

const ESTADOS = ['AC','AL','AM','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT','PA','PB','PE','PI','PR','RJ','RN','RO','RR','RS','SC','SE','SP','TO'];


const inp = { width:'100%', padding:'9px 10px', border:'1px solid #e2e8f0', borderRadius:8, fontSize:13, background:'white', color:'#111111', boxSizing:'border-box' };
const lbl = { fontSize:10, fontWeight:700, color:'#475569', display:'block', marginBottom:5, textTransform:'uppercase', letterSpacing:0.5 };

const ROLES_SITE   = ['explorador','top2','assessorado','clube','consultor','analista','advogado','admin'];
const ROLES_ANALISE = ['top2','assessorado','clube','analista','advogado','admin'];

function fmtData(d, modalidade) {
  if (dataResidualDeVenda(d, modalidade)) d = null; // data do leilão antigo (ver utils/format.js)
  if (!d) return modalidade === 'venda_direta' ? 'Venda Direta' : modalidade === 'venda_online' ? 'Venda Online' : 'A confirmar no edital';
  const dt = parseDataLocal(d); // fuso-safe: data-only não pode virar o dia anterior
  if (!dt) return d;
  return dt.toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit', year:'2-digit' });
}

// Contagem regressiva p/ o leilão (estilo Leilão Ninja): ajuda o cliente a se
// planejar num relance. Só p/ datas futuras; passado/sem data → null.
function contagemLeilao(d) {
  if (!d) return null;
  const dt = parseDataLocal(d); // fuso-safe: senão o countdown e o "já passou" saíam 1 dia deslocados
  if (!dt) return null;
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const alvo = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
  const dias = Math.round((alvo - hoje) / 86400000);
  if (dias < 0) return null;                 // já passou
  const data = dt.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
  const texto = dias === 0 ? `Encerra hoje · ${data}` : dias === 1 ? `Encerra amanhã · ${data}` : `Encerra em ${dias} dias · ${data}`;
  const cor = dias <= 3 ? { bg: '#fee2e2', fg: '#b91c1c' } : dias <= 10 ? { bg: '#fef3c7', fg: '#92400e' } : { bg: '#eff6ff', fg: '#084BA6' };
  return { dias, texto, ...cor };
}

const TIPO_LABEL = { casa:'Casa', apartamento:'Apartamento', terreno:'Terreno/Lote', comercial:'Comercial', rural:'Rural', galpao:'Galpão', sala:'Sala Comercial', vaga:'Vaga de Garagem', imovel:'Imóvel' };

// ── INTENÇÃO DA BUSCA (Revenda / Locação / Temporada) — filtra o acervo pelo OBJETIVO ──
// Sem plano documentado prévio: critérios são defaults sensatos e AJUSTÁVEIS.
//  • revenda   = imóveis líquidos com boa margem de flip (desconto ≥ 30% + tipos líquidos).
//  • locacao   = residencial (o que se aluga a longo prazo: apto/casa).
//  • temporada = residencial em cidade litorânea/turística (lista curada abaixo).
const INTENCAO_OPTS = [
  // O texto do piso é DERIVADO da constante. Escrito à mão, ele envelhece calado: até 28/08
  // esta linha prometia "≥ 30%" enquanto o filtro já exigia 40% — a tela mentindo sobre a
  // própria régua, que é a mesma família de defeito das duas cópias da regra.
  ['revenda',   '🔁 Revenda',   `Maior margem de flip (desconto ≥ ${REVENDA_DESCONTO_MIN}%)`],
  ['locacao',   '🏠 Locação',   `Residencial com desconto ≥ ${LOCACAO_DESCONTO_MIN}% — o mínimo para o aluguel de mercado pagar 1% ao mês sobre o investido. É triagem: o veredito é do relatório e da assessoria.`],
  ['temporada', '🏖️ Temporada', 'Residencial em destino turístico/sazonal (praia, serra, termas, histórica, parques)'],
];
// TOOLTIPS DOS FILTROS (pedido do dono, 28/08). A intenção já explicava o que fazia ao
// passar o mouse; os demais botões não explicavam nada — e "Hipotecado" ou "Venda Direta"
// não são autoexplicativos para quem está começando em leilão. Ficam como DADO, ao lado das
// opções, e não como string solta no meio do JSX, para não nascerem duplicados.
const TIPO_OPTS = [
  ['apartamento', 'Apartamento',          'Unidades em condomínio vertical — inclui cobertura, kitnet e flat.'],
  ['casa',        'Casa',                 'Casas e sobrados, em rua ou em condomínio fechado.'],
  ['terreno',     'Terreno',              'Lotes e glebas sem construção.'],
  ['comercial',   'Comercial/Industrial', 'Salas, lojas, galpões, barracões e prédios comerciais.'],
  ['rural',       'Rural/Fazenda',        'Áreas rurais: sítios, chácaras e fazendas.'],
  ['imovel',      'Tipo não informado',   'Lotes em que o leiloeiro não diz o tipo (comum em editais). Não entram nos outros filtros de tipo.'],
];
const MODALIDADE_OPTS = [
  ['extrajudicial', 'Extrajudicial', 'Leilão do próprio credor, fora do Judiciário (alienação fiduciária). Costuma ser mais rápido e com regras no edital do banco.'],
  ['judicial',      'Judicial',      'Leilão determinado dentro de um processo (execução, falência, inventário). O edital e os autos mandam.'],
  ['venda_direta',  'Venda Direta',  'Sem pregão: o banco vende direto e a proposta pode ser feita a qualquer momento, pelo valor anunciado.'],
  // 'venda_online' faltava aqui (24/09): 51% dos imóveis ativos (CAIXA) têm essa modalidade e
  // ninguém conseguia filtrar por ela — marcar "Venda Direta" devolvia só 45 lotes.
  ['venda_online',  'Venda Online',  'Venda pela internet do banco (CAIXA), com prazo para propostas e sem pregão presencial.'],
];
// PRAZO DO LEILÃO — pedido do dono (11/09): "planejar para leilão nesse mês, no próximo, ou
// no próximo trimestre". Janelas CUMULATIVAS a partir de hoje (não meses isolados) — quem
// filtra "próximo trimestre" quer ver tudo que acontece nos próximos ~3 meses, não só o que
// cai exatamente no 3º mês excluindo o que vem antes; um filtro que escondesse o leilão de
// amanhã de quem pediu "próximo trimestre" seria pior que não ter filtro.
// 'sem_data' é opção EXPLÍCITA, não omissão — mesmo princípio de classificarPatio()/
// modalidade de veículo: leiloeiro que ainda não marcou a praça não pode sumir da lista.
const PRAZO_OPTS = [
  // 7 e 15 dias (30/10, dono): janela CORRIDA a partir de hoje — "este mês" no dia 28 mostra só 3 dias.
  ['proximos_7', 'Próximos 7 dias', 'Leilões com praça marcada de hoje até daqui a 7 dias.'],
  ['proximos_15', 'Próximos 15 dias', 'Leilões com praça marcada de hoje até daqui a 15 dias.'],
  ['este_mes', 'Este mês', 'Leilões com praça marcada até o fim deste mês.'],
  ['proximo_mes', 'Próximo mês', 'Leilões com praça marcada até o fim do mês que vem.'],
  ['proximo_trimestre', 'Próximo trimestre', 'Leilões com praça marcada nos próximos 3 meses.'],
  ['sem_data', 'Sem data definida', 'O leiloeiro ainda não divulgou a data da praça — não some da lista por isso.'],
];
// RESULTADO DO LEILÃO — pedido do dono (20/09): aprender quais praças são mais disputadas e,
// sobretudo, achar os lotes SEM lance para propor compra direta ao leiloeiro. Apurado uma vez
// por dia (ver api/apurar-resultado-leilao-cron.js), lendo a página de CADA lote que encerrou —
// nenhuma fonte publica isso na listagem em massa, então a maioria do acervo fica em "ainda não
// apurado" até o leilão realmente encerrar E o cron do fim do dia revisitar a página.
// 'sem_lance' agrupa 'sem_lance' E 'indeterminado' (pedido do dono, 21/09: "coloque para
// parecer junto com sem lance") — a página não deu sinal de VENDA em nenhum dos dois casos, e
// é exatamente isso que interessa para achar candidato a proposta direta; a distinção fica só
// no CARD/tela do lote, que mostra "Indeterminado" honestamente até uma reapuração resolver
// (ver ImovelDetalhe.jsx — reabre e tenta de novo contra o leiloeiro ao abrir a tela). Já
// 'nao_apurado' aqui é só NULL — nunca tentado (leilão nem encerrou, ou o cron ainda não chegou).
const RESULTADO_OPTS = [
  // 'Com lance' SAIU (13/10, dono): lote arrematado não aceita proposta e já sai da vitrine na
  // varredura horária (desativar_leiloes_encerrados) — o filtro só listaria o que não se pode comprar.
  ['sem_lance', 'Sem lance', 'Confirmado na página do leiloeiro: o leilão encerrou sem nenhum lance. Oportunidade de propor compra direta.'],
  // 22/10: a busca só mostra o que ainda dá para disputar — vencido sem resultado não aparece em lugar nenhum.
  ['nao_apurado', 'Ainda não apurado', 'Leilão ainda aberto, sem resultado. O vencido só aparece em "Sem lance", depois de apurado.'],
];
// Dia de HOJE em Brasília (AAAA-MM-DD): `data_fim` é data local; o dia UTC viraria "amanhã" às 21h.
const hojeBrasilia = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
function calcularJanelaPrazo(opcao) {
  if (!opcao) return null;
  if (opcao === 'sem_data') return { tipo: 'sem_data' };
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const iso = (d) => d.toISOString().slice(0, 10);
  const dias = opcao === 'proximos_7' ? 7 : opcao === 'proximos_15' ? 15 : null;
  if (dias) return { tipo: 'janela', de: iso(hoje), ate: iso(new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + dias)) };
  const meses = opcao === 'este_mes' ? 1 : opcao === 'proximo_mes' ? 2 : opcao === 'proximo_trimestre' ? 4 : null;
  if (!meses) return null;
  const fim = new Date(hoje.getFullYear(), hoje.getMonth() + meses, 0); // dia 0 = último dia do mês anterior
  return { tipo: 'janela', de: iso(hoje), ate: iso(fim) };
}
const PAGAMENTO_OPTS = [
  ['aVista',     'À Vista',    '',                        'Pagamento integral no prazo do edital.'],
  ['financiado', 'Financiado', 'parcela extrajudicial',   'Aceita financiamento bancário — o parcelamento típico dos leilões da Caixa.'],
  ['hipotecado', 'Hipotecário parcelado judicial', 'art. 895 do CPC',        'Parcelamento no leilão judicial (art. 895 do CPC), com o imóvel hipotecado ao juízo até quitar.'],
];
// Rótulo curto por intenção, DERIVADO de INTENCAO_OPTS (sem o emoji) — usado para dizer ao
// cliente de onde vem um piso que ele não escolheu. Derivar em vez de redigitar evita a
// segunda cópia que um dia discorda da primeira.
const INTENCAO_LABEL = Object.fromEntries(
  INTENCAO_OPTS.map(([val, label]) => [val, label.replace(/^\S+\s*/, '')]),
);
// TIPOS_RESIDENCIAL / TIPOS_LIQUIDOS / REVENDA_DESCONTO_MIN e a tradução da intenção vêm
// de `src/lib/intencao.js` — a MESMA régua que o cron de alertas usa (ver o topo daquele
// arquivo). Antes de 28/08 havia duas cópias, e cópia é o que diverge.
// Cidades de temporada (cidade_norm — sem espaços/acentos). Curada a partir do acervo real
// (litoral + destinos turísticos). AJUSTÁVEL: acrescente/remova conforme a operação crescer.
const CIDADES_TEMPORADA = [
  // SP
  'guaruja','praiagrande','saovicente','bertioga','saosebastiao','ubatuba','caraguatatuba','ilhabela','itanhaem','mongagua','peruibe',
  // RJ
  'cabofrio','armacaodosbuzios','angradosreis','paraty','macae','arraialdocabo','marica','saopedrodaaldeia','niteroi',
  // SC
  'florianopolis','balneariocamboriu','itapema','bombinhas','garopaba','itajai','navegantes','portobelo','saofranciscodosul',
  // BA
  'portoseguro','ilheus','itacare','valenca','maragogi',
  // AL / PE
  'maceio','ipojuca','cabodesantoagostinho','tamandare',
  // ES
  'vilavelha','guarapari','marataizes','anchieta',
  // RS
  'torres','capaodacanoa','tramandai','imbe','xangrila',
  // PR
  'guaratuba','matinhos','pontaldoparana',
  // RN / CE
  'natal','extremoz','fortaleza','aquiraz','caucaia','beberibe',
  // TEMPORADA NÃO É SÓ PRAIA (espelha api/_temporada.js): termas, serra/inverno, históricas, parques.
  // TERMAS / ÁGUAS
  'caldasnovas','rioquente','pocosdecaldas','saolourenco','caxambu','cambuquira','aguasdelindoia','lindoia','serranegra','aguasdesaopedro','olimpia',
  // SERRA / INVERNO
  'gramado','canela','bentogoncalves','novapetropolis','saofranciscodepaula','cambaradosul','camposdojordao','camanducaia','itatiaia','teresopolis','novafriburgo','petropolis','domingosmartins','urubici','saojoaquim','bomjardimdaserra',
  // HISTÓRICAS / PATRIMÔNIO
  'ouropreto','mariana','tiradentes','saojoaodelrei','diamantina','congonhas','olinda','saoluis','alcantara','goias','pirenopolis','vassouras',
  // PARQUES / NATUREZA / AVENTURA
  'fozdoiguacu','bonito','brotas','socorro','altoparaisodegoias','capitolio','lencois','barreirinhas','jijocadejericoacoara',
];

/**
 * COLUNAS QUE A BUSCA REALMENTE USA (11/08). Antes era `select('*')`.
 *
 * `imoveis_leilao` tem 66 colunas e ~180 MB; o `.map()` logo abaixo consome 36 delas. As 30
 * que sobravam vinham junto em toda página de resultado — incluindo os jsonb pesados
 * (`anexos`, `proximidades`, fatos de documento), que são justamente os maiores campos da
 * tabela e não aparecem em lugar nenhum da lista. Cada busca de cada cliente pagava esse
 * transporte, e a conta cresce com o número de usuários, não com o acervo.
 *
 * Ao acrescentar campo novo na lista de resultados, INCLUA A COLUNA AQUI — senão ela chega
 * `undefined` e a tela mostra vazio sem erro nenhum, que é a falha mais difícil de enxergar.
 */
const COLUNAS_BUSCA = [
  'id','titulo','tipo','modalidade','estado','cidade','bairro','endereco',
  'valor_avaliacao','valor_minimo','valor_minimo_2','valor_minimo_ref','valor_mercado','analise_viavel','desconto_percentual',
  'area_m2','descricao','url_lote','link_edital','link_matricula','link_foto','leiloeiro',
  // Selos de documento: o LINK não autoriza (é a página do lote na maioria das fontes).
  // Quem sabe se existe ARQUIVO — no link, nos anexos ou no nosso Storage — é o banco.
  'tem_edital_doc','tem_matricula_doc',
  'data_leilao','data_leilao_2','data_fim','forma_pagamento','viavel','score_viabilidade','fracionado',
  'resultado_leilao','valor_lance_vencedor',
  'situacao_site', // 24/12: retirado/suspenso no site do leiloeiro — selo no card
  'fonte','fonte_id','numero_edital','numero_matricula','numero_processo',
  'latitude','longitude','score_financeiro','score_juridico','score_localizacao',
  'valor_piso_proposta', // 31/10: piso do vendedor (Superbid "Tomada de preço") — selo e filtro "Aceita proposta"
].join(',');
// Escapa campo SCRAPED antes de ir para innerHTML do popup Leaflet (bindPopup). Sem isto,
// um titulo de imovel malicioso ("<img onerror>") executava no app LOGADO — mesma origem,
// roubo do token do Supabase no localStorage. A forma classica da casa: scraped -> sink HTML.
const escHtml = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const fmtBRL = (v) => v ? 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits:2, maximumFractionDigits:2 }) : '—';

// Lote do Radar de Editais (DJEN) não tem foto por natureza: o que temos é a publicação do
// Diário de Justiça, não a página do leiloeiro. "Leiloeiro não divulgou foto" afirmava algo que
// não sabemos (31/10, dono com print de 4 cards DJEN em SP).
const semFotoTexto = (fonte) => fonte === 'EDITAL_DJEN' ? 'Edital do Diário de Justiça · fotos com o leiloeiro' : 'Leiloeiro não divulgou foto';

// Carrega imagem apenas quando o elemento entra na viewport
// src pode ser uma string OU um array de candidatos (em ordem de preferência).
// No onError de um candidato, avançamos para o próximo (igual ao detalhe do
// imóvel: hotlink DIRETO primeiro, proxy só como fallback). Só mostramos o
// placeholder "Sem foto" quando TODOS os candidatos falharem.
// `semFoto`: texto do placeholder quando não há candidato (padrão: o leiloeiro não publicou).
function LazyImage({ src, alt, style, semFoto = 'Leiloeiro não divulgou foto' }) {
  const ref = useRef(null);
  const [visible, setVisible] = useState(false);
  const cands = Array.isArray(src) ? src.filter(Boolean) : (src ? [src] : []);
  const [idx, setIdx] = useState(0);
  useEffect(() => { setIdx(0); }, [Array.isArray(src) ? src.join('|') : src]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setVisible(true); obs.disconnect(); }
    }, { rootMargin: '100px' });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  const atual = cands[idx] || null;
  return (
    <div ref={ref} style={{ ...style, background:'#f1f5f9', overflow:'hidden', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center' }}>
      {visible && atual
        ? <img referrerPolicy="no-referrer" src={atual} alt={alt} loading="lazy"
            style={{ width:'100%', height:'100%', objectFit:'cover', display:'block' }}
            onError={() => setIdx(i => i + 1)}
          />
        : <div style={{ display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:4, color:'#cbd5e1', width:'100%', height:'100%' }}>
            <svg width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M2.25 21h19.5M3.75 21V6.75A2.25 2.25 0 016 4.5h12A2.25 2.25 0 0120.25 6.75V21M9 21v-6h6v6"/></svg>
            {/* Sem candidato = o leiloeiro não publicou foto (26/10: RJ e LJUD mostram a imagem genérica
                "sem imagem", que descartamos); candidatos que falharam = foto existe e não carregou. */}
            {(!cands.length || idx >= cands.length) && (
              <span style={{ fontSize:9, color:'#94a3b8', fontWeight:600, textAlign:'center' }}>{cands.length ? 'Foto indisponível' : semFoto}</span>
            )}
          </div>
      }
    </div>
  );
}


const PLANO_LABELS = {
  explorador: 'Explorador', top2: 'Investidor Pro',
  assessorado: 'Assessorado', clube: 'Clube de Negócios',
};

const COR_TIPO = {
  apartamento: '#0D63DB', casa: '#059669', terreno: '#d97706',
  comercial: '#7c3aed', sala: '#7c3aed', galpao: '#dc2626',
  rural: '#065f46', vaga: '#64748b', imovel: '#111111',
};

function svgPin(cor) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="33" viewBox="0 0 24 36">
      <path d="M12 0C5.4 0 0 5.4 0 12c0 9 12 24 12 24s12-15 12-24C24 5.4 18.6 0 12 0z" fill="${cor}" stroke="white" stroke-width="1.5"/>
      <circle cx="12" cy="12" r="5" fill="white"/>
    </svg>`
  )}`;
}

// Normaliza cidade IGUAL ao cidade_norm do banco: minúscula, sem acento/cedilha e
// sem pontuação/espaços. Assim "Santana de Parnaíba" = "Santana de Parnaiba",
// "Embu-Guaçu" = "Embu Guacu" = "embuguacu", "Sant'Ana" = "Santana", etc.
const normCidade = (c) => (c || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');

// Candidatos de foto do card: regra única em utils/foto.js (compartilhada com o
// detalhe do imóvel e os "imóveis semelhantes", para as cópias não divergirem).

// ─── Filtros de imóveis — FONTE ÚNICA (regra absoluta) ────────────────────────
// REGRA: todo filtro da Busca deve ser aplicado em TODOS os caminhos de consulta,
// combinados (AND). Esta é a fonte única das consultas Supabase — usada pelo mapa
// (pins) e pela lista SEM raio. O caminho COM raio passa pela RPC buscar_por_raio_v2
// (SQL); ao ADICIONAR UM FILTRO NOVO, inclua-o AQUI **e** na RPC + api/busca-raio.js.
// A cidade é resolvida por quem chama (no modo raio ela é só o CENTRO, não filtra).
// O ESTADO (UF) tem a MESMA regra desde 14/09 (pedido do dono, "raio cruza estado"):
// no modo raio ele só serve pra geocodificar o centro (a cidade escolhida), nunca pra
// filtrar o resultado — um imóvel do lado da divisa, dentro do raio, não pode sumir só
// por estar numa UF vizinha. Fora do raio, UF continua um filtro normal.
function aplicarFiltrosImoveis(base, f, cidadesFiltro, raioAtivo) {
  let q = base.eq('ativo', true);
  // EDITAL_DJEN sem valor mínimo fora da busca pública (24/09) — lead do Radar de Editais sem
  // preço nem foto; volta sozinho quando o enriquecimento achar o valor. Mesma regra na RPC
  // buscar_por_raio_v2 (migração edital_djen_sem_valor_fora_da_busca.sql).
  q = q.or('fonte.neq.EDITAL_DJEN,valor_minimo.gt.0');
  if (f.estado && !raioAtivo) q = q.eq('estado', f.estado);
  // 01/11 (dono: "casas no filtro de apartamento"): o balde genérico 'imovel' entrava em TODO filtro de tipo — quem pedia
  // "Apartamento" recebia também os lotes sem tipo. Agora ele é um botão próprio ("Tipo não informado"), e o tipo vem do
  // título quando ele o nomeia (gatilho trg_tipo_aa_pelo_titulo). Mesma regra nas RPCs de raio.
  if (f.tipos?.length) q = q.in('tipo', f.tipos);
  if (f.modalidades?.length) q = q.in('modalidade', f.modalidades);
  if (f.valorMin) q = q.gte('valor_minimo_ref', Number(String(f.valorMin).replace(/\D/g, '')));
  if (f.valorMax) q = q.lte('valor_minimo_ref', Number(String(f.valorMax).replace(/\D/g, '')));
  if (f.descontoMin) q = q.gte('desconto_percentual', Number(f.descontoMin));
  // "Aceita proposta" (31/10, dono): lote com piso do vendedor abaixo do preço publicado. Não existe na
  // RPC do raio — no modo raio a tela avisa em vez de fingir que filtrou.
  if (f.aceitaProposta) q = q.not('valor_piso_proposta', 'is', null);
  const janelaPrazo = calcularJanelaPrazo(f.prazo);
  if (janelaPrazo?.tipo === 'sem_data') q = q.is('data_leilao', null);
  else if (janelaPrazo?.tipo === 'janela') q = q.gte('data_leilao', janelaPrazo.de).lte('data_leilao', janelaPrazo.ate);
  // Resultado do leilão (apurado pelo cron do fim do dia) — 'sem_lance' agrupa 'sem_lance' E
  // 'indeterminado' (21/09: nenhum dos dois tem sinal de venda); 'nao_apurado' é só NULL.
  if (f.resultadoLeilao === 'sem_lance') q = q.eq('resultado_leilao', 'sem_lance'); // só confirmado (24/09): indeterminado pode ter tido lance
  else if (f.resultadoLeilao === 'nao_apurado') q = q.is('resultado_leilao', null);
  else if (f.resultadoLeilao) q = q.eq('resultado_leilao', f.resultadoLeilao);
  // SÓ O QUE DÁ PARA DISPUTAR (22/10, dono): "na busca aberta e com os demais filtros devemos encontrar
  // leilões que possamos disputar"; o vencido sem lance aparece SÓ no filtro "Sem lance". `data_fim` é o
  // último prazo (2ª praça inclusa); sem data e venda direta (que nunca vence: data velha da CEF) continuam.
  // Mesma regra na RPC buscar_por_raio_v2 (migração 20261022_busca_so_disputaveis.sql).
  if (f.resultadoLeilao !== 'sem_lance') q = q.or(`data_fim.gte.${hojeBrasilia()},data_fim.is.null,modalidade.eq.venda_direta`);
  // Intenção da busca — filtra DE FATO pelo objetivo (combina em AND com os demais filtros).
  if (f.intencao === 'revenda')        q = q.in('tipo', TIPOS_LIQUIDOS).gte('desconto_percentual', REVENDA_DESCONTO_MIN);
  else if (f.intencao === 'locacao')   q = q.in('tipo', TIPOS_RESIDENCIAL).gte('desconto_percentual', LOCACAO_DESCONTO_MIN);
  else if (f.intencao === 'temporada') q = q.in('tipo', TIPOS_RESIDENCIAL).in('cidade_norm', CIDADES_TEMPORADA);
  if (cidadesFiltro?.length) q = q.in('cidade_norm', cidadesFiltro.map(normCidade));
  // Bairros: valores EXATOS do banco (vindos da própria listagem de bairros da
  // cidade), então o `.in` casa sem depender de normalização no servidor. Só filtra
  // fora do modo raio (no raio a área geográfica já delimita, e a lista de bairros é
  // por cidade selecionada). Ignorado quando nenhuma cidade está selecionada.
  if (f.bairros?.length && cidadesFiltro?.length) q = q.in('bairro', f.bairros);
  if (f.pagamento?.length > 0) {
    // Buckets por MODALIDADE (mutuamente exclusivos), do jeito que o usuário pensa:
    //  • hipotecado = leilão JUDICIAL (arrematação parcelável por art. 895 CPC — o
    //    edital pode restringir, mas o padrão legal é permitir; NÃO é "à vista").
    //    O scraper marca todo judicial como forma_pagamento='a_vista' (o parcelamento
    //    só consta no edital), então aqui a chave é a MODALIDADE, não forma_pagamento.
    //  • financiado = NÃO-judicial com forma_pagamento='financiado' (Caixa/venda direta).
    //  • a_vista    = NÃO-judicial pago à vista.
    // Mesma lógica da RPC buscar_por_raio_v2 — os dois caminhos precisam concordar.
    const canon = pagamentoParaCanon(f.pagamento); // ['a_vista'|'financiado'|'hipotecado']
    const ors = [];
    if (canon.includes('a_vista'))    ors.push('and(forma_pagamento.eq.a_vista,or(modalidade.neq.judicial,modalidade.is.null))');
    if (canon.includes('financiado')) ors.push('and(forma_pagamento.eq.financiado,or(modalidade.neq.judicial,modalidade.is.null))');
    if (canon.includes('hipotecado')) ors.push('or(modalidade.eq.judicial,forma_pagamento.eq.hipotecado)');
    if (ors.length) q = q.or(ors.join(','));
  }
  return q;
}

function MapaEmbutido({ filtros, resultados, nav, centroRaio, raioKm, raioAtivo, totalLista, visivel, height }) {
  const mapContainerRef = useRef(null);
  const leafletRef = useRef(null);
  const markersRef = useRef(null);
  const circlesRef = useRef(null);
  const resizeObsRef = useRef(null);
  const [imoveisMapa, setImoveisMapa] = React.useState([]);
  const [mapReady, setMapReady] = React.useState(false);
  const [carregando, setCarregando] = React.useState(true);

  const [semCoordenadas, setSemCoordenadas] = React.useState(false);
  const [truncado, setTruncado] = React.useState(false);
  const [erroPins, setErroPins] = React.useState('');

  useEffect(() => {
    async function carregar() {
      // Sem snapshot de filtros ainda (montagem antes da 1ª busca): não carrega
      // nada — evita puxar pins de todo o Brasil e crash por filtros nulos.
      if (!filtros) { setImoveisMapa([]); setCarregando(false); return; }
      // O MAPA ESCONDIDO CUSTAVA A ESPERA DA LISTA (14/08). O container do mapa usa
      // `display:none` na vista Lista, mas o componente segue MONTADO — então este efeito
      // rodava e baixava os pins de um mapa que o usuário não está vendo, competindo com a
      // requisição da lista pela banda do celular. Na vista Lista (padrão no mobile) isso é
      // 100% de desperdício. Carrega quando ficar visível; o que já foi carregado permanece.
      if (!visivel) { setCarregando(false); return; }
      setCarregando(true);
      setSemCoordenadas(false);
      setErroPins('');

      // Fonte única de filtros. No modo raio a cidade é só o CENTRO (a área vem do
      // haversine abaixo), então não filtra por cidade.
      const aplicarFiltros = (base) =>
        aplicarFiltrosImoveis(base, filtros, (!raioAtivo && filtros.cidades?.length) ? filtros.cidades : null, raioAtivo);

      // ═══ A CAIXA GEOGRÁFICA VAI NO SERVIDOR (14/08) ═══════════════════════════════════
      // Antes: `.limit(2000)` SEM recorte geográfico e SEM `order by`, e o raio era aplicado
      // só depois, por haversine, no navegador. Duas consequências, ambas medidas em Cotia
      // (raio de 30 km), que é o caso que o dono relatou como lento:
      //   • CUSTO: 1,5 MB de JSON descendo pelo 5G para desenhar um punhado de pins.
      //   • ERRO: os 2.000 são uma fatia ARBITRÁRIA de 29.941 lotes do Brasil inteiro. Dos
      //     794 lotes que estão de fato dentro do raio, só **28** caíam nessa fatia — o mapa
      //     mostrava 3,5% da área e parecia completo. O lento e o errado tinham a mesma causa.
      // Agora o recorte desce para o banco como faixa de lat/long (servida pelo índice
      // `idx_imoveis_coords`), e o haversine abaixo só apara os cantos do quadrado.
      const GRAU_LAT_KM = 111.32;
      const LIMITE_PINS = 2000;
      let q = supabase
        .from('imoveis_leilao_mascarado')
        .select('id, titulo, cidade, estado, tipo, modalidade, valor_minimo, valor_minimo_ref, desconto_percentual, forma_pagamento, latitude, longitude, link_foto, geocod_nivel, fonte, fonte_id, area_m2, link_edital, link_matricula, tem_edital_doc, tem_matricula_doc, score_juridico, score_financeiro, valor_mercado, analise_viavel')
        .not('latitude', 'is', null)
        .neq('latitude', 0);
      if (raioAtivo && centroRaio) {
        const dLat = raioKm / GRAU_LAT_KM;
        // O meridiano encurta com a latitude; `max(0.01)` evita divisão por ~0 perto do polo.
        const dLng = raioKm / (GRAU_LAT_KM * Math.max(0.01, Math.abs(Math.cos(centroRaio.lat * Math.PI / 180))));
        q = q.gte('latitude', centroRaio.lat - dLat).lte('latitude', centroRaio.lat + dLat)
             .gte('longitude', centroRaio.lng - dLng).lte('longitude', centroRaio.lng + dLng);
      }
      // `{ data, error }` do postgrest-js NÃO lança em não-2xx: o `const { data } = await …`
      // que estava aqui transformava falha de leitura em "nenhum imóvel no mapa" — mapa vazio
      // com cara de resposta (forma #2 do CLAUDE.md).
      const { data, error } = await aplicarFiltros(q).limit(LIMITE_PINS);
      if (error) {
        registrarEvento('api_erro', { alvo: 'mapa_pins', detalhe: String(error.message || 'erro').slice(0, 120) });
        setErroPins('Não foi possível carregar os pontos do mapa. A lista ao lado continua válida.');
        setCarregando(false);
        return;
      }
      const comCoords = (data || []).filter(im => {
        if (!raioAtivo || !centroRaio || im.latitude == null || im.longitude == null || im.latitude === 0 || im.longitude === 0) return true;
        return haversine(centroRaio.lat, centroRaio.lng, Number(im.latitude), Number(im.longitude)) <= raioKm;
      });

      // Detecta caso onde há resultados na lista mas nenhum tem coordenadas
      if (comCoords.length === 0 && totalLista > 0) setSemCoordenadas(true);
      // Corte silencioso é o que fazia o mapa parecer completo estando pela metade: se
      // batemos no teto, o usuário precisa saber que há mais pontos do que os desenhados.
      setTruncado((data || []).length >= LIMITE_PINS);

      setImoveisMapa(comCoords);
      setCarregando(false);
    }
    carregar();
  }, [filtros, centroRaio, raioAtivo, raioKm, totalLista, visivel]);

  // Inicializa mapa
  useEffect(() => {
    if (!mapContainerRef.current || leafletRef.current) return;
    const timersMapa = [];
    carregarLeaflet().then(async L => {
      // markercluster é PLUGIN: se falhar ao carregar/anexar, NÃO pode impedir o
      // mapa de ficar pronto (senão a centralização nunca roda → mapa no Brasil).
      try { await import('leaflet.markercluster'); } catch (e) { console.warn('[mapa] markercluster falhou', e); }
      delete L.Icon.Default.prototype._getIconUrl;
      // zoomControl no canto inferior direito: o topo-esquerdo é ocupado pelo
      // painel "Ver lista" (estilo Google) — evita os controles ficarem escondidos.
      leafletRef.current = L.map(mapContainerRef.current, { center: [-15.8, -47.9], zoom: 5, zoomControl: false });
      L.control.zoom({ position: 'bottomright' }).addTo(leafletRef.current);
      // Basemap com FALLBACK automático. O tile.openstreetmap.org já bloqueava
      // tráfego de app em produção; o CARTO no-token passou a limitar/bloquear do
      // mesmo jeito -> mapa em branco. Em vez de depender de um só provedor, se o
      // primário acumular erros de tile (bloqueio), troca sozinho para o próximo.
      // Esri PRIMÁRIO (token-free, confiável). O CARTO no-token passou a devolver
      // tile em branco com 200 (sem erro) → mapa vazio e o fallback nunca disparava.
      const BASEMAPS = [
        // Esri Light Gray Canvas: base clara/limpa (estilo Positron) + camada de
        // rótulos (ruas/cidades). Token-free e confiável, bem mais agradável que o
        // World_Street_Map (que tinha cara de mapa topográfico). Fallbacks abaixo.
        { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
          labels: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
          opts: { maxNativeZoom: 16, maxZoom: 19, attribution: 'Tiles © Esri' } },
        { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
          opts: { maxZoom: 19, attribution: 'Tiles © Esri' } },
        { url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
          opts: { subdomains: 'abcd', maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> © <a href="https://carto.com/attributions">CARTO</a>' } },
      ];
      let baseIdx = 0, tileErros = 0, refLayer = null;
      const mapaBase = leafletRef.current;
      // Mesma correção do MiniMapa do /imovel/:id (erro de cliente em 11/08): `tileerror`
      // chega da REDE, e a rede não sabe que a tela já foi desmontada. Sem este guarda, o
      // fallback de basemap roda DEPOIS do `remove()` e faz `addTo` num mapa morto — ou,
      // aqui, `addTo(null)`, porque a limpeza zera o `leafletRef`.
      const vivoMapa = () => leafletRef.current && leafletRef.current === mapaBase;
      const montarBase = () => {
        const b = BASEMAPS[baseIdx];
        const layer = L.tileLayer(b.url, { ...b.opts, zIndex: 1 });
        tileErros = 0;
        layer.on('tileerror', () => {
          if (!vivoMapa()) return;
          tileErros += 1;
          // Vários erros seguidos = provedor bloqueado → cai para o próximo basemap.
          if (tileErros >= 6 && baseIdx < BASEMAPS.length - 1) {
            baseIdx += 1;
            try { leafletRef.current.removeLayer(layer); } catch { /* */ }
            try { if (refLayer) { leafletRef.current.removeLayer(refLayer); refLayer = null; } } catch { /* */ }
            montarBase();
          }
        });
        if (!vivoMapa()) return;
        try {
          layer.addTo(leafletRef.current);
          // Camada de rótulos por cima da base (só o Light Gray tem). Pins ficam
          // acima disto (markerPane), então continuam visíveis.
          if (b.labels) {
            refLayer = L.tileLayer(b.labels, { maxNativeZoom: 16, maxZoom: 19, zIndex: 2 });
            refLayer.addTo(leafletRef.current);
          }
        } catch { /* mapa saiu do ar entre o erro de tile e a troca de basemap */ }
      };
      montarBase();
      // Cluster agrupa os marcadores (evita travar com milhares de pins). Se o
      // plugin não estiver disponível, cai para um layerGroup simples — assim o
      // mapa SEMPRE fica pronto e centraliza, mesmo sem clusterização.
      try {
        markersRef.current = (typeof L.markerClusterGroup === 'function')
          ? L.markerClusterGroup({ maxClusterRadius: 55, showCoverageOnHover: false, chunkedLoading: true, disableClusteringAtZoom: 16, spiderfyOnMaxZoom: true, zoomToBoundsOnClick: true })
          : L.layerGroup();
      } catch (e) { console.warn('[mapa] markerClusterGroup falhou, usando layerGroup', e); markersRef.current = L.layerGroup(); }
      markersRef.current.addTo(leafletRef.current);
      circlesRef.current = L.layerGroup().addTo(leafletRef.current);
      // Corrige tiles incompletos quando o container foi montado enquanto estava oculto
      timersMapa.push(setTimeout(() => { if (vivoMapa()) try { leafletRef.current.invalidateSize(); } catch { /* */ } }, 50));
      timersMapa.push(setTimeout(() => { if (vivoMapa()) try { leafletRef.current.invalidateSize(); } catch { /* */ } }, 300));
      // ResizeObserver: recalcula o mapa sempre que o container muda de tamanho
      // (resolve Mapa+Lista, troca de aba e resize de janela de forma robusta)
      if (typeof ResizeObserver !== 'undefined' && mapContainerRef.current) {
        resizeObsRef.current = new ResizeObserver(() => {
          if (vivoMapa()) try { leafletRef.current.invalidateSize(); } catch { /* */ }
        });
        resizeObsRef.current.observe(mapContainerRef.current);
      }
      setMapReady(true);
    });
    return () => {
      // Cancela de verdade: timer pendente segura a closure inteira (mapa, camadas,
      // marcadores) na memória até disparar.
      timersMapa.forEach(clearTimeout);
      if (resizeObsRef.current) { resizeObsRef.current.disconnect(); resizeObsRef.current = null; }
      // `stop()` ANTES de `remove()` (30/08). `remove()` desmonta o mapa, mas NÃO aborta uma
      // animação de pan/zoom já em curso — e é ela que estoura depois, num mapa que não existe
      // mais. Assinatura do erro de 30/08 em `/imovel/:id`: `panBy` → `_move` →
      // `Cannot read properties of undefined (reading 'classList')`, e a de 28/08 chegou
      // gravada na rota `/planos` porque o estouro acontece DEPOIS de a pessoa sair da página:
      // a rota registrada é o destino, não a origem. É a terceira ocorrência desta família
      // (11/08 foi `_leaflet_pos` por `tileerror` atrasado), e as duas anteriores fecharam
      // buracos de callback nosso — este é do próprio Leaflet, e `stop()` é a API para ele.
      if (leafletRef.current) { try { leafletRef.current.stop(); } catch { /* idem */ } leafletRef.current.remove(); leafletRef.current = null; }
      setMapReady(false);
    };
  }, []);

  // Atualiza pins — depende de mapReady para garantir que o mapa está pronto
  useEffect(() => {
    if (!mapReady || !leafletRef.current || !markersRef.current) return;
    carregarLeaflet().then(L => {
      markersRef.current.clearLayers();
      if (circlesRef.current) circlesRef.current.clearLayers();
      imoveisMapa.forEach(im => {
        try {
        if (!im.latitude || !im.longitude) return;
        const cor = COR_TIPO[im.tipo] || '#111111';
        const icon = L.icon({ iconUrl: svgPin(cor), iconSize: [22, 33], iconAnchor: [11, 33], popupAnchor: [0, -33] });
        const fmt = v => v ? `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—';
        const marker = L.marker([im.latitude, im.longitude], { icon });
        const desc = im.desconto_percentual > 0 ? Number(im.desconto_percentual).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : null;
        const pgto = im.forma_pagamento;
        const pgtoLabel = pgto === 'financiado' ? 'Financiado' : pgto === 'hipotecado' ? 'Hipotecário parcelado judicial' : pgto === 'a_vista' ? 'À Vista' : null;
        const pgtoColor = pgto === 'financiado' ? '#16a34a' : pgto === 'hipotecado' ? '#92400e' : '#475569';
        const pgtoBg = pgto === 'financiado' ? '#dcfce7' : pgto === 'hipotecado' ? '#fef3c7' : '#f1f5f9';

        // Precisão da geocodificação
        const nivel = im.geocod_nivel; // 'endereco' | 'rua' | 'bairro' | 'cidade' | null
        const isAproximado = nivel && nivel !== 'endereco';
        const nivelLabel = nivel === 'rua' ? '📍 Rua (±100m)' : nivel === 'bairro' ? '📍 Bairro (±500m)' : nivel === 'cidade' ? '🏙️ Cidade (±2km)' : null;
        const raioMetros = nivel === 'rua' ? 100 : nivel === 'bairro' ? 500 : nivel === 'cidade' ? 2000 : 0;

        const popupHTML = `
          <div style="font-family:Inter,sans-serif;min-width:190px;max-width:220px">
            ${(() => {
              // Mesma cascata dos cards (hotlink → padrão Caixa → proxy): o popup
              // usava só o proxy, que vários hosts de leiloeiro bloqueiam → foto em
              // branco. Aqui avança pelos candidatos no onerror e só some no fim.
              const cands = fotoCandidatos({ foto: im.link_foto, fonte: im.fonte, fonteId: im.fonte_id });
              if (!cands.length) return '';
              const resto = JSON.stringify(cands.slice(1)).replace(/'/g, '&#39;');
              return `<img referrerpolicy="no-referrer" src="${escHtml(cands[0])}" data-cands='${resto}' onerror="(function(el){try{var c=JSON.parse(el.getAttribute('data-cands')||'[]');if(c.length){el.setAttribute('data-cands',JSON.stringify(c.slice(1)));el.src=c[0];}else{el.style.display='none';}}catch(e){el.style.display='none';}})(this)" style="width:100%;height:100px;object-fit:cover;border-radius:6px;margin-bottom:8px;display:block"/>`;
            })()}
            <div style="font-weight:700;font-size:12px;color:#111;margin-bottom:3px;line-height:1.3">${escHtml(im.titulo || 'Imóvel')}</div>
            <div style="font-size:11px;color:#64748b;margin-bottom:6px">📍 ${escHtml(im.cidade)}, ${escHtml(im.estado)}</div>
            <div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:8px">
              ${desc ? `<span style="font-size:10px;font-weight:800;background:#dcfce7;color:#16a34a;padding:1px 6px;border-radius:20px">-${desc}%</span>` : ''}
              ${pgtoLabel ? `<span style="font-size:10px;font-weight:700;background:${pgtoBg};color:${pgtoColor};padding:1px 6px;border-radius:20px">${pgtoLabel}</span>` : ''}
              ${nivelLabel ? `<span style="font-size:10px;font-weight:600;background:#fef9c3;color:#92400e;padding:1px 6px;border-radius:20px">${nivelLabel}</span>` : ''}
              ${im.area_m2 > 0 && im.valor_minimo_ref ? `<span style="font-size:10px;font-weight:700;background:#f1f5f9;color:#475569;padding:1px 6px;border-radius:20px">R$ ${Number(im.valor_minimo_ref/im.area_m2).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/m²</span>` : ''}
              ${im.tem_edital_doc ? `<span style="font-size:10px;font-weight:700;background:#eff6ff;color:#084BA6;padding:1px 6px;border-radius:20px">📄 Edital</span>` : ''}
              ${im.tem_matricula_doc ? `<span style="font-size:10px;font-weight:700;background:#f0fdf4;color:#15803d;padding:1px 6px;border-radius:20px">📄 Matrícula</span>` : ''}
            </div>
            <div style="font-size:15px;font-weight:900;color:#0D63DB;margin-bottom:8px">${fmt(im.valor_minimo_ref)}</div>
            <button onclick="window.location.hash='/imovel/${im.id}'" style="width:100%;padding:7px;background:#0D63DB;color:white;border:none;border-radius:6px;cursor:pointer;font-weight:700;font-size:11px">Ver detalhes →</button>
          </div>`;

        marker.bindPopup(popupHTML, { maxWidth: 240 });
        markersRef.current.addLayer(marker);

        // Círculo de raio para localização aproximada
        if (isAproximado && raioMetros > 0) {
          const circle = L.circle([im.latitude, im.longitude], {
            radius: raioMetros,
            color: '#0D63DB',
            fillColor: '#0D63DB',
            fillOpacity: 0.08,
            weight: 1.5,
            dashArray: '4 4',
          });
          circle.bindPopup(popupHTML, { maxWidth: 240 });
          circlesRef.current.addLayer(circle);
        }
        } catch { /* um imóvel ruim não pode quebrar os demais pins */ }
      });
    });
  }, [imoveisMapa, mapReady]);

  // ── CENTRALIZAÇÃO (efeito DEDICADO e à prova de timing) ───────────────────
  // Separado da renderização dos pins: mesmo que um pin dê erro, o mapa centraliza.
  // Roda algumas vezes (retry) porque, em login novo, o container pode ter
  // dimensão "velha" quando o fitBounds roda (e aí o mapa ficava no Brasil inteiro).
  useEffect(() => {
    if (!mapReady || !leafletRef.current || !visivel) return;
    const pts = imoveisMapa
      .map(im => [Number(im.latitude), Number(im.longitude)])
      .filter(([la, ln]) => isFinite(la) && isFinite(ln) && la !== 0 && ln !== 0);

    const aplicar = () => {
      const map = leafletRef.current;
      if (!map) return;
      try { map.invalidateSize(); } catch {}
      // AUTOZOOM: enquadra os RESULTADOS (pins) PRIMEIRO — vale inclusive no modo raio.
      // Antes o raio centralizava cego no centro (ex.: Ubatuba) com zoom fixo, e o único
      // resultado (ex.: Caraguatatuba) ficava fora de quadro → parecia "sem autozoom". Só
      // caímos no centro do raio/cidade quando NÃO há nenhum pino com coordenada.
      if (pts.length > 0) {
        // Ignora OUTLIERS de coordenada (cidade certa, lat/lng errada) só no zoom.
        let fit = pts;
        if (pts.length >= 4) {
          const lats = pts.map(p => p[0]).slice().sort((a, b) => a - b);
          const lngs = pts.map(p => p[1]).slice().sort((a, b) => a - b);
          const mid = arr => arr[Math.floor(arr.length / 2)];
          const cLat = mid(lats), cLng = mid(lngs);
          const dists = pts.map(p => haversine(cLat, cLng, p[0], p[1]));
          const medDist = dists.slice().sort((a, b) => a - b)[Math.floor(dists.length / 2)];
          const thr = Math.max(40, medDist * 4);
          const inliers = pts.filter((p, i) => dists[i] <= thr);
          if (inliers.length >= Math.ceil(pts.length * 0.6)) fit = inliers;
        }
        // No modo raio, não aproxima MAIS que o zoom do raio (mantém o contexto da área);
        // fora do raio, um único resultado pode chegar a nível de rua (maxZoom 13).
        const maxZoom = raioAtivo ? (raioKm <= 20 ? 13 : raioKm <= 50 ? 12 : raioKm <= 100 ? 11 : 10) : 13;
        try { map.fitBounds(fit, { padding: [40, 40], maxZoom }); } catch { /* mapa ainda sem tamanho válido */ }
        return;
      }
      // Sem pinos: centraliza no raio/cidade (fallback).
      if (raioAtivo && centroRaio && isFinite(centroRaio.lat) && isFinite(centroRaio.lng)) {
        const z = raioKm <= 20 ? 12 : raioKm <= 50 ? 10 : raioKm <= 100 ? 9 : 8;
        try { map.setView([centroRaio.lat, centroRaio.lng], z); } catch {}
        return;
      }
      if (centroRaio && isFinite(centroRaio.lat) && isFinite(centroRaio.lng)) {
        try { map.setView([centroRaio.lat, centroRaio.lng], 11); } catch {}
      }
    };

    aplicar();
    const t1 = setTimeout(aplicar, 250);
    const t2 = setTimeout(aplicar, 700);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [imoveisMapa, mapReady, visivel, centroRaio, raioAtivo, raioKm]);

  // Quando o container fica visível novamente, corrige tamanho do mapa
  useEffect(() => {
    if (visivel && leafletRef.current) {
      // Duplo fire: 100ms para layout inicial, 400ms após possível transição CSS
      const t1 = setTimeout(() => { try { leafletRef.current?.invalidateSize(); } catch { /* */ } }, 100);
      const t2 = setTimeout(() => { try { leafletRef.current?.invalidateSize(); } catch { /* */ } }, 400);
      return () => { clearTimeout(t1); clearTimeout(t2); };
    }
  }, [visivel]);

  return (
    <div style={{ borderRadius: 14, overflow: 'hidden', border: '1px solid #e2e8f0', height: height || 'calc(100vh - 320px)', minHeight: 380, position: 'relative', isolation: 'isolate', zIndex: 0 }}>
      {carregando && (
        <div style={{ position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 1000, background: 'white', padding: '6px 16px', borderRadius: 20, boxShadow: '0 2px 8px rgba(0,0,0,0.12)', fontSize: 12, color: '#64748b' }}>
          Carregando imóveis…
        </div>
      )}
      {!carregando && imoveisMapa.length > 0 && (
        <div style={{ position: 'absolute', top: 12, right: 12, zIndex: 1000, background: 'white', padding: '5px 14px', borderRadius: 20, boxShadow: '0 2px 8px rgba(0,0,0,0.12)', fontSize: 12, fontWeight: 700, color: '#0D63DB' }}>
          {imoveisMapa.length} imóveis com localização
        </div>
      )}
      {/* Falha de leitura dos pins: dizer que falhou, não desenhar um mapa vazio com cara de
          "não há nada aqui" — a lista ao lado vem de outro caminho e continua válida. */}
      {!carregando && erroPins && (
        <div style={{ position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 1000, background: '#fef2f2', border: '1px solid #fecaca', padding: '8px 16px', borderRadius: 12, fontSize: 12, color: '#b91c1c', textAlign: 'center', maxWidth: 320 }}>
          {erroPins}
        </div>
      )}
      {!carregando && truncado && (
        <div style={{ position: 'absolute', top: 48, right: 12, zIndex: 1000, background: '#fffbeb', border: '1px solid #fde68a', padding: '5px 12px', borderRadius: 20, fontSize: 11.5, fontWeight: 600, color: '#b45309', maxWidth: 260 }}>
          Muitos pontos nesta área — o mapa desenha os primeiros. Reduza o raio ou refine os filtros para ver todos.
        </div>
      )}
      {!carregando && imoveisMapa.length === 0 && semCoordenadas && (
        <div style={{ position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 1000, background: 'white', padding: '10px 18px', borderRadius: 12, boxShadow: '0 2px 12px rgba(0,0,0,0.15)', fontSize: 12, color: '#64748b', textAlign: 'center', maxWidth: 320 }}>
          <div style={{ fontWeight: 700, color: '#334155', marginBottom: 3 }}>📍 {totalLista} imóvel(is) encontrado(s) sem localização</div>
          <div>Coordenadas ainda não cadastradas. A geocodificação automática ocorre entre 21h e 7h (BRT), os pins aparecem após o processamento noturno.</div>
        </div>
      )}
      {!carregando && imoveisMapa.length === 0 && !semCoordenadas && (
        <div style={{ position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 1000, background: 'white', padding: '8px 18px', borderRadius: 20, boxShadow: '0 2px 8px rgba(0,0,0,0.12)', fontSize: 12, color: '#94a3b8' }}>
          Nenhum imóvel com localização para os filtros selecionados
        </div>
      )}
      <div ref={mapContainerRef} style={{ width: '100%', height: '100%' }} />
    </div>
  );
}

export default function Busca() {
  const nav = useNavigate();
  const isMobile = useIsMobile();
  const { role, user, effectiveRole, effectiveUserId, impersonate, planoLegado, roleSimulado } = useAuth();
  const soLeitura = !!impersonate; // modo suporte: só visualiza (não salva/apaga filtro do cliente)
  // Lê filtros pré-ativados via URL (usados no deep-link do email de alerta)
  const loc = typeof window !== 'undefined' ? window.location.hash : '';
  const _urlParams = React.useMemo(() => {
    const hash = typeof window !== 'undefined' ? window.location.hash : '';
    const qIdx = hash.indexOf('?');
    if (qIdx === -1) return {};
    return Object.fromEntries(new URLSearchParams(hash.slice(qIdx + 1)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const plano = role || 'explorador';
  const canSite    = user && ROLES_SITE.includes(role);
  const canAnalise = user && ROLES_ANALISE.includes(role);
  // Selo de disponibilidade. O número vem do BANCO (`minhas_cotas`), nunca de tabela copiada:
  // esta tela mantinha a própria e anunciava 15 relatórios/mês ao Investidor Pro, quando o
  // servidor entrega 10. Sem cota carregada não há selo — melhor nenhum número que um errado.
  const [cotaMercado, setCotaMercado] = useState(null);

  useEffect(() => {
    if (!effectiveUserId) { setCotaMercado(null); return; }
    let vivo = true;
    lerCotas(supabase, effectiveUserId, { roleSimulado }).then((c) => { if (vivo) setCotaMercado(c?.mercado || null); });
    return () => { vivo = false; };
  }, [effectiveUserId, roleSimulado]);

  // Sem selo para admin (ilimitado) e para a equipe/quem não gera (limite 0) — nenhum dos dois
  // tem o que exibir, e "0 relatórios disponíveis" seria pior que o silêncio.
  const mostraSelo = !!cotaMercado && !cotaMercado.ilimitado && Number(cotaMercado.limite || 0) > 0;
  const limiteAnalises = mostraSelo ? Number(cotaMercado.limite) : null;
  const analisesBonus = mostraSelo ? Number(cotaMercado.bonus || 0) : 0;
  const analisesRestantes = mostraSelo ? Math.max(0, limiteAnalises - Number(cotaMercado.usado || 0)) : null;
  const janelaSelo = janelaLabel(cotaMercado);

  const FILTROS_INICIAL = { tipos:[], estado:'', cidades:[], bairros:[], raioKm:0, valorMin:'', valorMax:'', modalidades:[], pagamento:[], descontoMin:0, intencao:'', prazo:'', resultadoLeilao:'', aceitaProposta:false };
  // Se viemos de um deep-link de email, pré-popula os filtros e dispara busca
  // VOLTAR do imóvel (navegação POP) com filtros já na sessão: a URL ainda carrega os
  // parâmetros do link de e-mail por onde a pessoa ENTROU, e reaplicá-los apagava tudo o que
  // ela mudou depois (e voltava à página 1). Deep-link vale só na chegada (24/09).
  const tipoNavegacao = useNavigationType();
  const linkFromUrl = React.useMemo(() => {
    const link = lerLinkBusca(_urlParams);
    if (!link || (tipoNavegacao === 'POP' && lerSessao('busca_filtros', null))) return null;
    return link;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const filtrosFromUrl = linkFromUrl?.filtros || null;
  // Persiste filtros no sessionStorage para manter estado no F5
  const _filtrosInicio = React.useMemo(() => {
    if (filtrosFromUrl) return filtrosFromUrl;
    try { const s = sessionStorage.getItem('busca_filtros'); return s ? JSON.parse(s) : FILTROS_INICIAL; } catch { return FILTROS_INICIAL; }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [filtros, setFiltros] = useState(_filtrosInicio);
  const setFiltrosPersist = (fn) => setFiltros(prev => {
    const next = typeof fn === 'function' ? fn(prev) : fn;
    try { sessionStorage.setItem('busca_filtros', JSON.stringify(next)); } catch {}
    return next;
  });

  // Preset inicial na PRIMEIRA visita (sem deep-link e sem filtros na sessão):
  // PRIORIDADE para a cidade de RESIDÊNCIA do assinante; só se não houver endereço
  // cadastrado é que cai para o último alerta salvo. Efeito ÚNICO e sequencial —
  // evita a corrida entre "residência" e "último alerta" (que fazia o preset vir
  // da última busca em vez da cidade do usuário). Não sobrescreve se já interagiu.
  const presetTentado = useRef(false);
  useEffect(() => {
    if (presetTentado.current || filtrosFromUrl) { presetTentado.current = true; return; }
    let temSessao = false;
    try { temSessao = !!sessionStorage.getItem('busca_filtros'); } catch {}
    if (temSessao) { presetTentado.current = true; return; }
    if (!user?.id) return; // aguarda o usuário carregar
    presetTentado.current = true;
    (async () => {
      // 1) Residência (prioridade). Usa os campos estruturados quando existem e,
      // como FALLBACK, o campo livre `endereco` — que no cadastro é preenchido pelo
      // autocomplete no formato "Cidade - UF" (ex.: "Santana de Parnaíba - SP").
      // Sem esse fallback, quem se cadastra não tem endereco_cidade/uf preenchidos
      // e o filtro não vinha na cidade da pessoa.
      let uf = '', cidade = '';
      try {
        const { data } = await supabase.from('perfis').select('endereco_uf,endereco_cidade,endereco').eq('id', effectiveUserId || user.id).single();
        uf = (data?.endereco_uf || '').toUpperCase();
        cidade = data?.endereco_cidade || '';
        if (!uf && !cidade && data?.endereco) {
          const m = String(data.endereco).match(/^\s*(.+?)\s*[-–/]\s*([A-Za-z]{2})\s*$/);
          if (m) { cidade = m[1].trim(); uf = m[2].toUpperCase(); }
          else cidade = String(data.endereco).trim(); // só cidade, sem UF
        }
      } catch {}
      // Recupera a UF quando o cadastro guardou só a cidade (dados antigos, sem UF):
      // resolve pela base do IBGE. Sem isto, o filtro fica sem estado e a busca trava
      // com "Selecione um estado" (foi o que aconteceu com quem digitou só a cidade).
      if (cidade && !uf) {
        try {
          const todas = await buscarTodasCidades();
          const alvo = normCidade(cidade);
          const hit = (todas || []).find(c => normCidade(String(c).split(' - ')[0]) === alvo);
          const m = hit && String(hit).match(/-\s*([A-Za-z]{2})\s*$/);
          if (m) uf = m[1].toUpperCase();
        } catch {}
      }
      // 2) Fallback: último alerta salvo (só quando não há endereço de residência)
      let alerta = null;
      if (!uf && !cidade) {
        try {
          const { data } = await supabase.from('alertas_email').select('filtros').eq('user_id', effectiveUserId || user.id).single();
          if (data?.filtros?.estado) alerta = data.filtros;
        } catch {}
      }
      setFiltrosPersist(prev => {
        const jaTem = prev.estado || prev.cidades?.length || prev.tipos?.length || prev.modalidades?.length || prev.pagamento?.length || prev.valorMin || prev.valorMax;
        if (jaTem) return prev; // usuário já interagiu, não mexe
        if (uf || cidade) return { ...prev, estado: uf || prev.estado, cidades: cidade ? [cidade] : prev.cidades };
        if (alerta) return { ...FILTROS_INICIAL, ...alerta };
        return prev;
      });
    })();
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [filtrosSalvos, setFiltrosSalvos] = useState([]);
  const [nomeFiltro, setNomeFiltro] = useState('');
  const [showSalvarModal, setShowSalvarModal] = useState(false);
  const [buscaCidade, setBuscaCidade] = useState('');
  const [dropdownIndex, setDropdownIndex] = useState(-1);
  const [cidadesEstado, setCidadesEstado] = useState([]);
  const [cidadesCarregando, setCidadesCarregando] = useState(false);
  // Bairros das cidades selecionadas (derivados dos imóveis REAIS no banco — só
  // aparecem bairros que têm lote, o que aumenta a precisão da busca). Cada grupo
  // agrega as variações de grafia do MESMO bairro (ex.: "Centro"/"CENTRO") sob um
  // rótulo único; `valores` guarda as strings exatas do banco para o filtro casar.
  const [bairrosGrupos, setBairrosGrupos] = useState([]); // [{ label, chave, valores[], count }]
  const [bairrosCarregando, setBairrosCarregando] = useState(false);
  const [buscaBairro, setBuscaBairro] = useState('');
  // Estado/cidades a que os bairros selecionados pertencem — ver utils/bairrosFiltro.js.
  const origemBairros = useRef({ estado: _filtrosInicio.estado, cidades: _filtrosInicio.cidades || [] });
  // Quantitativo de imóveis ATIVOS por cidade (cidade_norm → total) do estado atual,
  // para o selo ao navegar. Não impede selecionar cidade sem imóveis (monitoramento).
  const [cidadeCounts, setCidadeCounts] = useState({});
  const [resultados, setResultados] = useState([]);
  const [loading, setLoading] = useState(false);
  // Posição na lista ao voltar do imóvel (24/09) — ver utils/estadoLista.js. DEPOIS do `loading`:
  // chamado antes, lia a variável antes de existir e a tela /buscar quebrava inteira (TDZ).
  useRolagemDaLista('busca', !loading && resultados.length > 0);
  const [erro, setErro] = useState('');
  const [buscaFeita, setBuscaFeita] = useState(false);
  const [showFiltros, setShowFiltros] = useState(true);
  const [selecionados, setSelecionados] = useState([]);
  const [sortBy, setSortBy] = useState(() => { try { return sessionStorage.getItem('busca_sort') || 'desconto_desc'; } catch { return 'desconto_desc'; } });
  // PÁGINA PERSISTIDA NA SESSÃO (15/08, achado do dono navegando pelo celular).
  //
  // Ele estava na página 3, abriu um imóvel, clicou em "Voltar à busca" e caiu na página 1 —
  // tendo de reavançar a cada ida e volta. O rastro em `eventos_atividade` mostra o ciclo três
  // vezes em quatro minutos: /buscar → imóvel → volta → "Próxima →" → imóvel → volta →
  // "Próxima →". Cada retorno custava um clique só para desfazer o estrago.
  //
  // A causa não era o botão: `nav(-1)` está correto e o histórico volta para /buscar. É que a
  // Busca remonta do zero, e `filtros`, `sortBy` e `raio` JÁ sobreviviam por sessionStorage —
  // **só a página não**. Uma lacuna numa família que já existia, e por isso passava
  // despercebida: a tela voltava com os filtros certos, o que dava a impressão de que tinha
  // restaurado tudo.
  //
  // `paginaRestaurar` é consumido UMA vez, pela primeira busca automática depois da remontagem.
  // Depois disso qualquer mudança de filtro volta a zerar para a página 1, que é o certo — um
  // recorte novo não tem "página 3".
  const [pagina, setPagina] = useState(1);
  const paginaRestaurar = useRef((() => {
    try { const n = Number(sessionStorage.getItem('busca_pagina')); return Number.isFinite(n) && n > 1 ? n : null; } catch { return null; }
  })());
  useEffect(() => { try { sessionStorage.setItem('busca_pagina', String(pagina)); } catch {} }, [pagina]);
  const [totalResultados, setTotalResultados] = useState(0);
  // 21/09: quantos imóveis batem nos MESMOS filtros do raio mas ainda não têm coordenada
  // (a RPC de raio exige lat/lng, então eles somem da lista sem aviso — ver api/busca-raio.js).
  const [semGeocodeRaio, setSemGeocodeRaio] = useState(0);
  const POR_PAGINA = 20;

  // Radius search state
  // RAIO PERSISTIDO NA SESSÃO (07/08). `filtros` já sobrevivia ao F5 pelo sessionStorage, mas o
  // raio não — então recarregar a página devolvia todos os filtros de campo e silenciosamente
  // descartava o recorte geográfico, mostrando lotes de fora da área. Terceira situação em que o
  // raio se perdia, junto de "salvar filtro" e "reabrir filtro salvo".
  const _raioInicio = React.useMemo(() => {
    // Link de e-mail traz o próprio raio (ou nenhum): o da sessão anterior não se mistura.
    if (linkFromUrl) return linkFromUrl.raioKm ? { km: linkFromUrl.raioKm } : null;
    try { const s = sessionStorage.getItem('busca_raio'); return s ? JSON.parse(s) : null; } catch { return null; }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [raioKmAtivo, setRaioKmAtivo] = useState(Number(_raioInicio?.km) > 0 ? Number(_raioInicio.km) : 50);
  const [raioAtivo, setRaioAtivo] = useState(!!((_raioInicio?.centro || linkFromUrl) && Number(_raioInicio?.km) > 0)); // no link, `buscar` acha o centro pela cidade
  const [centroRaio, setCentroRaio] = useState(_raioInicio?.centro || null);
  // Espelha o raio na sessão sempre que ele muda — mesma garantia que `filtros` já tinha.
  React.useEffect(() => {
    try {
      if (raioAtivo && centroRaio) sessionStorage.setItem('busca_raio', JSON.stringify({ km: raioKmAtivo, centro: centroRaio }));
      else sessionStorage.removeItem('busca_raio');
    } catch { /* sessão indisponível não pode quebrar a busca */ }
  }, [raioAtivo, centroRaio, raioKmAtivo]);
  const [distancias, setDistancias] = useState({});
  // Padrão de apresentação POR DISPOSITIVO: no celular a LISTA abre por padrão (mapa em
  // tela pequena não é confortável); no desktop, o mapa estilo Google. A escolha do
  // usuário no alternador fica salva (localStorage) e vira o padrão dele no próximo acesso.
  const [vista, setVista] = useState(() => {
    try { const s = localStorage.getItem('busca_vista'); if (s === 'lista' || s === 'mapa') return s; } catch { /* ignore */ }
    return (typeof window !== 'undefined' && window.innerWidth < 768) ? 'lista' : 'mapa';
  });
  const escolherVista = (v) => { setVista(v); try { localStorage.setItem('busca_vista', v); } catch { /* ignore */ } };
  const [listaSobreMapa, setListaSobreMapa] = useState(true); // painel lista recolhível na vista Mapa (estilo Google)

  // Snapshot dos filtros/raio no momento do último clique em Buscar
  // MapaEmbutido usa este snapshot para garantir consistência com a lista
  const [filtrosBusca, setFiltrosBusca] = useState(null);
  const [centroBusca, setCentroBusca] = useState(null);
  const [raioAtivoBusca, setRaioAtivoBusca] = useState(false);
  const [raioKmBusca, setRaioKmBusca] = useState(50);

  // Busca cidades do estado selecionado via IBGE
  useEffect(() => {
    if (!filtros.estado) { setCidadesEstado([]); return; }
    let cancelled = false;
    setCidadesCarregando(true);
    buscarCidadesEstado(filtros.estado).then(lista => {
      if (!cancelled) { setCidadesEstado(lista); setCidadesCarregando(false); }
    });
    // Quantitativo por cidade (uma chamada por estado) — só selo de visualização.
    setCidadeCounts({});
    supabase.rpc('contar_imoveis_por_cidade', { uf: filtros.estado }).then(({ data }) => {
      if (cancelled || !Array.isArray(data)) return;
      const m = {}; for (const r of data) if (r?.cidade_norm) m[r.cidade_norm] = Number(r.total) || 0;
      setCidadeCounts(m);
    });
    return () => { cancelled = true; };
  }, [filtros.estado]);

  // Bairros das cidades selecionadas — puxa os bairros REAIS dos imóveis ativos
  // dessas cidades (só listamos bairro que tem lote). Agrupa por bairro normalizado
  // para não repetir variações de grafia. Sem cidade selecionada → sem bairros
  // (evita listar milhares de bairros do estado inteiro).
  const cidadesKey = (filtros.cidades || []).join('|');
  useEffect(() => {
    const cidades = filtros.cidades || [];
    // Bairro só é descartado quando uma cidade SAIU da seleção, e com a lista já resolvida: até
    // 28/12 a poda rodava com a lista vazia da remontagem e apagava tudo ao voltar do imóvel.
    const atual = { estado: filtros.estado, cidades };
    const resolver = (grupos) => {
      setBairrosGrupos(grupos);
      if (cidadeSaiu(origemBairros.current, atual)) {
        setFiltrosPersist(p => {
          const limpos = podarBairros(p.bairros, grupos);
          return limpos === p.bairros ? p : { ...p, bairros: limpos };
        });
      }
      origemBairros.current = atual;
    };
    if (!filtros.estado || cidades.length === 0) { resolver([]); setBairrosCarregando(false); return; }
    let cancelled = false;
    setBairrosCarregando(true);
    (async () => {
      try {
        // Inclui bairros SEM imóvel ativo agora (lotes desativados/históricos) para
        // que o investidor possa selecioná-los e SALVAR o filtro, recebendo as
        // oportunidades por e-mail quando surgirem. `count` conta só os ativos.
        const { data, error } = await supabase.from('imoveis_leilao_mascarado')
          .select('bairro, ativo')
          .eq('estado', filtros.estado)
          .in('cidade_norm', cidades.map(normCidade))
          .not('bairro', 'is', null)
          .order('atualizado_em', { ascending: false })
          .limit(6000);
        if (cancelled) return;
        if (error) throw error;
        const mapa = new Map(); // chave normalizada → { label, chave, valores:Set, count }
        for (const row of (data || [])) {
          const raw = (row.bairro || '').trim();
          if (!raw) continue;
          const chave = normCidade(raw);
          if (!chave) continue;
          if (!mapa.has(chave)) mapa.set(chave, { label: raw, chave, valores: new Set(), count: 0 });
          const g = mapa.get(chave); g.valores.add(raw); if (row.ativo) g.count += 1;
        }
        const grupos = [...mapa.values()]
          .map(g => ({ label: g.label, chave: g.chave, valores: [...g.valores], count: g.count }))
          // Mais imóveis primeiro (onde há oferta); os zerados (monitoráveis) vão ao
          // fim; empate por nome.
          .sort((a, b) => (b.count - a.count) || a.label.localeCompare(b.label, 'pt-BR'));
        resolver(grupos);
      } catch (e) { console.warn('[busca] bairros não carregados:', e?.message || e); if (!cancelled) resolver([]); }
      finally { if (!cancelled) setBairrosCarregando(false); }
    })();
    return () => { cancelled = true; };
  }, [filtros.estado, cidadesKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ao trocar para mapa com cidade selecionada, geocodifica para auto-zoom
  useEffect(() => {
    if (vista === 'mapa' && filtrosBusca?.cidades?.[0] && !centroBusca) {
      geocodificarCidade(filtrosBusca.cidades[0], filtrosBusca.estado)
        .then(c => setCentroBusca(c));
    }
  }, [vista]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const uid = effectiveUserId || user?.id;
    if (!uid) return;
    supabase.from('filtros_salvos').select('*').eq('user_id', uid).order('criado_em', { ascending: false })
      .then(({ data }) => setFiltrosSalvos(data || []));
  }, [effectiveUserId, user?.id]);

  // (preset por residência/último alerta unificado no efeito sequencial acima)

  // Deep-link do email: ao carregar com filtros na URL, dispara busca automática
  const deepLinkDisparado = useRef(false);
  useEffect(() => {
    if (!filtrosFromUrl || deepLinkDisparado.current) return;
    deepLinkDisparado.current = true;
    // Guarda na sessão: voltar à busca pelo menu também mantém o recorte do link.
    gravarSessao('busca_filtros', filtrosFromUrl);
    if (linkFromUrl.raioKm) { paginaRestaurar.current = null; return; } // com raio, quem busca é o efeito reativo
    // Link de e-mail é um recorte NOVO: começa na página 1 e descarta a página guardada.
    paginaRestaurar.current = null;
    const timer = setTimeout(() => {
      buscarPagina(1, filtrosFromUrl, sortBy, null, false, raioKmAtivo, null);
      setFiltrosBusca(filtrosFromUrl);
      setBuscaFeita(true);
    }, 300);
    return () => clearTimeout(timer);
  }, [filtrosFromUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  // Busca reativa com debounce de 600ms quando filtros mudam e estado está preenchido.
  // Inclui raioAtivo/raioKmAtivo: ligar o raio ou mexer no raio re-dispara a busca
  // (antes só `filtros` disparava → o filtro de raio parecia "não funcionar").
  const buscarDebounceRef = useRef(null);
  useEffect(() => {
    if (!filtros.estado) return;
    // Raio ligado sem cidade não tem centro — evita busca inválida (a UI já avisa).
    if (raioAtivo && !filtros.cidades.length) return;
    clearTimeout(buscarDebounceRef.current);
    buscarDebounceRef.current = setTimeout(() => {
      buscar();
    }, 600);
    return () => clearTimeout(buscarDebounceRef.current);
  }, [filtros, raioAtivo, raioKmAtivo]); // eslint-disable-line react-hooks/exhaustive-deps

  const up = (name, val) => setFiltrosPersist(p => ({ ...p, [name]: val }));

  // O QUE O SERVIDOR VAI DE FATO APLICAR (28/08). Sai de `ajustarFiltrosPorIntencao`, a MESMA
  // função que os dois caminhos de consulta usam — não de uma regra reescrita aqui. Se o piso
  // da revenda mudar um dia, a tela acompanha sozinha, em vez de virar a cópia desatualizada.
  const descontoEfetivo = ajustarFiltrosPorIntencao(
    filtros.intencao, filtros.tipos || [], Number(filtros.descontoMin) || 0,
  ).descontoMin;
  // Quanto do desconto vem da INTENÇÃO e não da escolha explícita do cliente.
  const pisoIntencao = ajustarFiltrosPorIntencao(filtros.intencao, filtros.tipos || [], 0).descontoMin;
  const togglePagamento = (v) => up('pagamento', filtros.pagamento.includes(v) ? filtros.pagamento.filter(x=>x!==v) : [...filtros.pagamento, v]);
  const toggleSelecionado = (id) => setSelecionados(p => p.includes(id) ? p.filter(x=>x!==id) : [...p, id]);
  const isSelecionado = (id) => selecionados.includes(id);

  // Mapeamento centralizado em src/data/pagamento.js
  const PAGAMENTO_DB = PAGAMENTO_FILTRO_DB;

  const limparFiltros = () => {
    setFiltrosPersist(FILTROS_INICIAL);
    try { sessionStorage.removeItem('busca_filtros'); sessionStorage.removeItem('busca_sort'); sessionStorage.removeItem('busca_pagina'); } catch {}
    paginaRestaurar.current = null;
    setBuscaCidade('');
    setSelecionados([]);
    setPagina(1);
    setRaioAtivo(false);
    setCentroRaio(null);
    setDistancias({});
    setResultados([]);
    setTotalResultados(0);
    setBuscaFeita(false);
    setErro('');
    setFiltrosBusca(null);
    setCentroBusca(null);
    setRaioAtivoBusca(false);
  };

  // Achado do QA de 21/09: sem guarda de corrida, uma troca RÁPIDA de cidade podia deixar a
  // resolução mais LENTA (fallback Nominatim, passo 3) sobrescrever `centroRaio` por cima de
  // uma resolução mais recente e mais rápida (passo 1) — raio centralizava silenciosamente na
  // cidade ERRADA. Mesmo padrão de `buscaSeqRef` já usado em `buscarPagina` neste arquivo.
  const geoSeqRef = React.useRef(0);
  // Centro da cidade para raio/auto-zoom. PRIMÁRIO: centroide das coordenadas dos
  // próprios imóveis no banco (instantâneo, sem dependência externa, e é onde os
  // imóveis realmente estão). FALLBACK: Nominatim com timeout (cidades sem imóveis
  // geocodificados). Antes dependia só do Nominatim no navegador, que bloqueia/
  // pendura chamadas web — travava a busca por raio e o auto-zoom.
  const geocodificarCidade = async (cidade, estado) => {
    const seq = ++geoSeqRef.current;
    const atual = () => seq === geoSeqRef.current;
    if (!cidade) { if (atual()) setCentroRaio(null); return null; }
    // 1) Centroide dos imóveis da cidade (fonte da verdade)
    try {
      let q = supabase.from('imoveis_leilao_mascarado')
        .select('latitude, longitude')
        .eq('ativo', true).eq('cidade_norm', normCidade(cidade))
        .not('latitude', 'is', null).neq('latitude', 0).limit(500);
      if (estado) q = q.eq('estado', estado);
      const { data } = await q;
      const pts = (data || []).filter(p => p.latitude != null && p.longitude != null && Number(p.latitude) !== 0 && Number(p.longitude) !== 0);
      if (pts.length) {
        const lat = pts.reduce((s, p) => s + Number(p.latitude), 0) / pts.length;
        const lng = pts.reduce((s, p) => s + Number(p.longitude), 0) / pts.length;
        if (isFinite(lat) && isFinite(lng)) {
          const centro = { lat, lng, label: cidade };
          if (atual()) setCentroRaio(centro);
          return centro;
        }
      }
    } catch {}
    // 2) Centróide oficial IBGE (servidor, sem rede externa) — SEMPRE resolve para
    // qualquer cidade real. É o fallback confiável para o auto-zoom quando os
    // imóveis ainda não têm coordenada (antes o mapa ficava no Brasil inteiro).
    if (estado) {
      try {
        const res = await apiCall(`/api/centroide-cidade?cidade=${encodeURIComponent(cidade)}&uf=${encodeURIComponent(estado)}`);
        const d = await res.json();
        if (d && d.ok && isFinite(d.lat) && isFinite(d.lng)) {
          const centro = { lat: Number(d.lat), lng: Number(d.lng), label: cidade };
          if (atual()) setCentroRaio(centro);
          return centro;
        }
      } catch {}
    }
    // 3) Último recurso: Nominatim (com timeout para nunca pendurar a busca)
    try {
      const query = estado ? `${cidade}, ${estado}, Brasil` : `${cidade}, Brasil`;
      const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=1&countrycodes=br`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      const data = await res.json();
      if (data && data.length > 0) {
        const centro = { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon), label: cidade };
        if (atual()) setCentroRaio(centro);
        return centro;
      }
    } catch {}
    if (atual()) setCentroRaio(null);
    return null;
  };

  // Busca coordenadas de todas as cidades do estado via Overpass API (cached 30 dias)
  const getCidadesEstadoComCoords = async (uf) => {
    const CACHE_KEY = `bidpro_overpass_v1_${uf}`;
    const CACHE_TTL = 30 * 24 * 60 * 60 * 1000;
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (cached && Date.now() - cached.ts < CACHE_TTL) return cached.data;
    } catch {}

    const query = `[out:json][timeout:30];rel["ISO3166-2"="BR-${uf}"];map_to_area->.s;node["place"~"city|town|village"](area.s);out center;`;
    try {
      const res = await fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: query,
      });
      const json = await res.json();
      const cidades = (json.elements || [])
        .filter(e => e.tags?.name)
        .map(e => ({ nome: e.tags.name, lat: e.lat, lng: e.lon }));
      try { localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), data: cidades })); } catch {}
      return cidades;
    } catch { return []; }
  };

  const toggleRaio = () => {
    const next = !raioAtivo;
    setRaioAtivo(next);
    if (next) {
      if (filtros.cidades.length > 1) up('cidades', [filtros.cidades[0]]);
      // No modo raio a geografia vem do centro+raio; o filtro de bairros (por cidade)
      // não se aplica e a RPC de raio não o considera → limpa para não ficar stale.
      if ((filtros.bairros || []).length) up('bairros', []);
      const cidade = filtros.cidades[0] || filtros.cidades[0];
      if (cidade) geocodificarCidade(cidade, filtros.estado);
    } else {
      setCentroRaio(null); setDistancias({});
    }
  };

  // Aplica um filtro salvo por INTEIRO — os de campo E o raio. Se o salvo não tem raio, o raio
  // atual é LIMPO: senão um filtro sem recorte herdaria o raio de uma busca anterior e o
  // resultado não seria o que foi salvo. Regra do dono: todos os filtros valem ao mesmo tempo.
  const aplicarFiltroSalvo = (salvo) => {
    const raio = salvo?.__raio || null;
    const { __raio, ...campos } = salvo || {};   // eslint-disable-line no-unused-vars
    // Os bairros vieram junto com as cidades do filtro salvo: não são sobra da cidade anterior.
    origemBairros.current = { estado: campos.estado, cidades: campos.cidades || [] };
    setFiltrosPersist(campos);
    if (raio?.centro && Number(raio.km) > 0) {
      setCentroRaio(raio.centro); setRaioKmAtivo(Number(raio.km)); setRaioAtivo(true);
    } else {
      setCentroRaio(null); setRaioAtivo(false); setDistancias({});
    }
  };

  async function salvarFiltroAtual() {
    if (!nomeFiltro.trim() || !user?.id) return;
    // O RAIO faz parte do filtro (07/08). Ele vive em estado SEPARADO (raioAtivo/raioKmAtivo/
    // centroRaio) e por isso nunca era salvo: o filtro salvo nascia sem o recorte geográfico.
    // Duas consequências, e a segunda é a séria:
    //  (a) reabrir o filtro clicando nele não trazia o raio de volta;
    //  (b) os E-MAILS DE NOTIFICAÇÃO leem `filtros_salvos` (api/enviar-alertas-cron.js) — sem o
    //      raio ali, o alerta jamais respeitou o recorte que o cliente definiu, e ele recebia
    //      lote fora da área que pediu.
    const filtrosComRaio = { ...filtros, __raio: (raioAtivo && centroRaio) ? { km: raioKmAtivo, centro: centroRaio } : null };
    const { data, error } = await supabase.from('filtros_salvos').insert({
      user_id: user.id, nome: nomeFiltro.trim(), filtros: filtrosComRaio, // padrao-ok: filtro salvo é preferência de QUEM navega; sob suporte salva o do admin, não polui o cliente
    }).select().single();
    if (error) { alert('Erro ao salvar filtro. Tente novamente.'); return; }
    if (data) setFiltrosSalvos(p => [data, ...p]);
    setNomeFiltro(''); setShowSalvarModal(false);
  }

  async function deletarFiltro(id) {
    await supabase.from('filtros_salvos').delete().eq('id', id);
    setFiltrosSalvos(p => p.filter(f => f.id !== id));
  }

  // CORRIDA ENTRE BUSCAS (31/08). `buscarPagina` é disparada por filtro, página e ordenação, e
  // não tinha guarda NENHUMA — o mapa (`vivoMapa`) e a cota (`vivo`) já tinham a sua. Duas
  // buscas em sequência rápida (trocar filtro, paginar, reordenar) resolvem fora de ordem: a
  // resposta da PRIMEIRA chega depois e sobrescreve `resultados`, `totalResultados` e
  // `distancias` da segunda. O cliente fica vendo o resultado de um filtro que já mudou, com a
  // tela dizendo o filtro novo — nada pisca, nada dá erro, e o número exibido é plausível.
  //
  // Bilhete por chamada: só a busca MAIS RECENTE escreve na tela. As antigas resolvem e são
  // descartadas.
  const buscaSeqRef = React.useRef(0);

  const buscarPagina = async (paginaAlvo, filtrosAtivos, sortAtivo, centro = centroRaio, raioAtivoBusca = raioAtivo, raioKmBusca = raioKmAtivo, cidadesRaio = null) => {
    const seq = ++buscaSeqRef.current;
    const atual = () => seq === buscaSeqRef.current;
    setErro(''); setLoading(true); setBuscaFeita(true); setResultados([]); setSemGeocodeRaio(0);

    const buildQuery = (base) => {
      // Fonte única de filtros (mesma do mapa). No modo raio, cidadesRaio é o conjunto
      // de cidades da área; senão, as cidades escolhidas.
      let q = aplicarFiltrosImoveis(
        base, filtrosAtivos,
        cidadesRaio || (filtrosAtivos.cidades?.length > 0 ? filtrosAtivos.cidades : null)
      );
      // "Encerra em breve": só leilões com prazo FUTURO (esconde vencidos e sem data).
      // USA `data_fim`, não `data_leilao` — este filtro chama-se "encerra" e `data_leilao`
      // guarda o INÍCIO. Um lote aberto de 03/08 a 03/11 sumia daqui já no dia 04/08, ainda
      // com três meses de prazo (achado do dono em 02/08, lote gl_28450). `data_fim` é
      // mantido no banco como o ÚLTIMO prazo relevante: encerramento, 2ª praça, ou a única
      // data que houver.
      if (sortAtivo === 'data_asc') {
        const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
        q = q.gte('data_fim', hoje.toISOString().slice(0, 10));
      }
      return q;
    };

    const [coluna, dir] = sortAtivo === 'desconto_desc' ? ['desconto_percentual', false]
      : sortAtivo === 'desconto_asc' ? ['desconto_percentual', true]
      : sortAtivo === 'valor_asc'    ? ['valor_minimo_ref', true]
      : sortAtivo === 'data_asc'     ? ['data_fim', true]   // ordena pelo PRAZO, não pelo início
      : ['valor_minimo_ref', false];

    try {
      // ── Modo raio: PostGIS server-side (sem trazer 5000 registros pro browser) ──
      if (raioAtivoBusca && centro) {
        // Intenção da busca no modo RAIO: traduz p/ os params que a RPC já entende (tipo/desconto).
        // Obs.: 'temporada' não restringe por cidade aqui (o raio já delimita a geografia) — aplica residencial.
        const ajInt = ajustarFiltrosPorIntencao(filtrosAtivos.intencao, filtrosAtivos.tipos || [], filtrosAtivos.descontoMin ? Number(filtrosAtivos.descontoMin) : 0);
        const body = {
          lat: centro.lat, lng: centro.lng, raioKm: raioKmBusca,
          pagina: paginaAlvo, porPagina: POR_PAGINA,
          // 17/09 (achado do dono): faltava — o modo raio nunca recebia a ordenação
          // escolhida no dropdown ("Menor valor primeiro" etc.), então sempre saía por
          // distância independente do que a tela mostrava selecionado.
          sortAtivo,
          filtros: {
            // Todos os filtros aplicados no servidor (RPC v2): múltiplos tipos,
            // modalidades e formas de pagamento — Financiado + Hipotecado juntos.
            // SEM `estado` de propósito (14/09): raio cruza UF — api/busca-raio.js não
            // filtra mais por estado, `filtrosAtivos.estado` aqui só escolheu o CENTRO.
            tipos: ajInt.tipos,
            modalidades: filtrosAtivos.modalidades || [],
            pagamento: pagamentoParaCanon(filtrosAtivos.pagamento || []),
            valorMin: filtrosAtivos.valorMin ? Number(String(filtrosAtivos.valorMin).replace(/\D/g, '')) : 0,
            valorMax: filtrosAtivos.valorMax ? Number(String(filtrosAtivos.valorMax).replace(/\D/g, '')) : 9999999999,
            descontoMin: ajInt.descontoMin,
            prazo: filtrosAtivos.prazo || '',
            // 28/09: faltava — "Sem lance" no modo raio não filtrava nada (print do dono).
            resultadoLeilao: filtrosAtivos.resultadoLeilao || '',
            // Habilita o aviso de "imóveis sem geocode" no back — sem isso não dá pra saber
            // se um imóvel sem coordenada seria desta busca (ver comentário em busca-raio.js).
            cidadeNormCentro: normCidade(filtrosAtivos.cidades?.[0] || ''),
          },
        };
        // apiCall leva o token: o servidor mascara o leiloeiro para quem não tem plano pago (#264).
        const resp = await apiCall('/api/busca-raio', { method: 'POST', body: JSON.stringify(body) });
        if (!resp.ok) {
          const err = await resp.json().catch(() => ({}));
          // GUARD FALTANTE (03/09, achado do bloco 2): sem `atual()`, uma resposta de erro de
          // uma busca ANTIGA (filtro já trocado, outra busca em andamento) sobrescrevia `erro`
          // e derrubava o loading da busca ATUAL — o mesmo idioma que já existe mais abaixo
          // (linhas 1295, 1360, 1393) faltava exatamente aqui, no caminho do raio.
          if (!atual()) return;
          setErro(err.error || 'Erro na busca por raio. Tente novamente.');
          setLoading(false);
          return;
        }
        const apiData = await resp.json();
        const dados = apiData.resultados || [];
        const offset = (paginaAlvo - 1) * POR_PAGINA;
        // Estima total: quando página cheia → há ao menos mais uma; quando parcial → sabemos o exato
        const totalEst = apiData.total ?? (offset + dados.length + (dados.length === POR_PAGINA ? 1 : 0));
        if (!atual()) return;   // busca antiga: não publica contagem por cima da atual
        setTotalResultados(totalEst);
        setSemGeocodeRaio(Number(apiData.semGeocode) || 0);

        const novasDistancias = {};
        const mapeados = dados.map(im => {
          if (im.distancia_km != null) novasDistancias[im.id] = Math.round(im.distancia_km);
          return {
            id: im.id,
            titulo: im.titulo,
            tipo: im.tipo,
            modalidade: im.modalidade,
            estado: im.estado,
            cidade: im.cidade,
            bairro: im.bairro,
            endereco: im.endereco,
            valorAvaliacao: im.valor_avaliacao,
            valorMinimo: im.valor_minimo_ref ?? im.valor_minimo,
            valorMercado: im.valor_mercado,
            analiseViavel: im.analise_viavel,
            descontoPercentual: im.desconto_percentual,
            areaM2: im.area_m2,
            descricao: im.descricao,
            urlLote: im.url_lote || im.link_edital,
            linkEdital: im.link_edital,
            temEditalDoc: im.tem_edital_doc,
            temMatriculaDoc: im.tem_matricula_doc,
            linkMatricula: im.link_matricula,
            foto: im.link_foto,
            leiloeiro: im.leiloeiro,
            dataLeilao: im.data_leilao,
            dataFim: im.data_fim,   // PRAZO real (encerramento/2ª praça) — é o que a contagem usa
            // Praças (05/11, dono: "aparecer os valores de todas as praças"): 1ª = valor_minimo, 2ª = valor_minimo_2.
            valorMinimo1: im.valor_minimo ?? null, valorMinimo2: im.valor_minimo_2 ?? null, dataLeilao2: im.data_leilao_2 ?? null,
            pagamento: im.forma_pagamento ? [im.forma_pagamento] : [],
            viavel: im.viavel,
            scoreViabilidade: im.score_viabilidade,
            fracionado: im.fracionado,
            fonte: im.fonte,
            fonteId: im.fonte_id,
            valorPisoProposta: im.valor_piso_proposta,
            numeroEdital: im.numero_edital,
            numeroMatricula: im.numero_matricula,
            numeroProcesso: im.numero_processo,
            latitude: im.latitude,
            longitude: im.longitude,
            scoreFinanceiro: im.score_financeiro ?? null,
            scoreJuridico: im.score_juridico ?? null,
            scoreLocalizacao: im.score_localizacao ?? null,
            resultadoLeilao: im.resultado_leilao ?? null,
            situacaoSite: im.situacao_site ?? null,
          };
        });
        // A RPC do raio não devolve `valor_minimo_2` (mudar o retorno dela exige recriar a função): busca o valor da
        // 2ª praça só dos lotes da página que têm 2ª praça. Falha aqui não derruba a busca — o card só não mostra a 2ª.
        // Mesma razão para `situacao_site` (24/12): a RPC não a devolve, e sem ela o card do raio não avisaria.
        if (mapeados.length) {
          const { data: sit, error: eSit } = await supabase.from('imoveis_leilao_mascarado').select('id,situacao_site')
            .in('id', mapeados.map(m => m.id)).not('situacao_site', 'is', null);
          if (eSit) console.warn('[busca] situação no site não veio:', eSit.message);
          else { const porSit = new Map((sit || []).map(r => [r.id, r.situacao_site])); for (const m of mapeados) if (porSit.has(m.id)) m.situacaoSite = porSit.get(m.id); }
        }
        const com2 = mapeados.filter(m => m.dataLeilao2 && m.valorMinimo2 == null).map(m => m.id);
        if (com2.length) {
          const { data: v2, error: e2 } = await supabase.from('imoveis_leilao_mascarado').select('id,valor_minimo_2').in('id', com2);
          if (e2) console.warn('[busca] 2ª praça do raio não veio:', e2.message);
          else { const porId = new Map((v2 || []).map(r => [r.id, r.valor_minimo_2])); for (const m of mapeados) if (porId.has(m.id)) m.valorMinimo2 = porId.get(m.id); }
        }
        if (!atual()) return;   // busca antiga: outra já assumiu a tela
        setDistancias(novasDistancias);
        setResultados(mapeados);
        setLoading(false);

        // Achado do QA de 21/09: este `return` saía ANTES do histórico/alerta de e-mail
        // abaixo (só rodavam no modo normal) — quem só busca por raio nunca entrava em
        // `busca_historico` (invisível em telemetria) e nunca tinha `alertas_email`
        // atualizado com o recorte geográfico que de fato usou.
        if (!soLeitura) try {
          const sid = sessionStorage.getItem('tsn_session_id') || (() => { const s = Math.random().toString(36).slice(2); sessionStorage.setItem('tsn_session_id', s); return s; })();
          supabase.from('busca_historico').insert({
            user_id: user?.id || null, session_id: sid, filtros: { ...filtrosAtivos, raioKm: raioKmBusca, raioLat: centro?.lat, raioLng: centro?.lng }, // padrao-ok: telemetria de QUEM navega, e o bloco já é pulado sob suporte (!soLeitura)
            resultados_count: totalEst, cidade: filtrosAtivos.cidades?.join(', ') || null,
            estado: filtrosAtivos.estado || null, tipo_imovel: filtrosAtivos.tipos?.join(',') || null,
            valor_min: filtrosAtivos.valorMin ? Number(filtrosAtivos.valorMin) : null,
            valor_max: filtrosAtivos.valorMax ? Number(filtrosAtivos.valorMax) : null,
            desconto_min: filtrosAtivos.descontoMin ? Number(filtrosAtivos.descontoMin) : null,
            pagamento_tipos: filtrosAtivos.pagamento?.length > 0 ? filtrosAtivos.pagamento : null,
            sort_usado: sortAtivo,
          }).then(() => {}).catch(() => {});
        } catch (_) {}

        if (!soLeitura && user?.id && centro) {
          try {
            supabase.from('alertas_email').upsert({
              user_id: user.id, filtros: { ...filtrosAtivos, raioKm: raioKmBusca, raioLat: centro.lat, raioLng: centro.lng }, // padrao-ok: bloco pulado sob suporte (!soLeitura); alerta é de quem navega
              descricao: [filtrosAtivos.cidades?.join(', ') || filtrosAtivos.estado, filtrosAtivos.tipos?.join(', ')].filter(Boolean).join(' · ') || `Raio de ${raioKmBusca}km`,
              ativo: true,
            }, { onConflict: 'user_id' }).then(() => {}).catch(() => {});
          } catch (_) {}
        }
        return;
      }

      // ── Modo normal: paginação server-side via Supabase ──
      let dbData, dbError, totalBusca = 0;
      {
        const offset = (paginaAlvo - 1) * POR_PAGINA;
        const [{ count, error: countError }, { data, error }] = await Promise.all([
          // count 'estimated' (planner): exato p/ conjuntos pequenos, estimativa barata p/
          // grandes — evita um COUNT(*) cheio do catálogo a cada busca (escala com 10k users).
          buildQuery(supabase.from('imoveis_leilao_mascarado').select('id', { count: 'estimated', head: true })),
          buildQuery(supabase.from('imoveis_leilao_mascarado').select(COLUNAS_BUSCA))
            .order(coluna, { ascending: dir, nullsFirst: false })
            // Achado do QA de 21/09: `coluna` (desconto/valor/data) não é única — com o
            // scraper inserindo/atualizando o catálogo o tempo todo, dois imóveis podem
            // empatar nela, e sem desempate a ORDEM entre eles pode mudar de uma página pra
            // outra (o mesmo lote reaparece, ou um lote nunca aparece). `id` é estável e
            // nunca muda — desempata sem afetar a ordenação que o cliente escolheu.
            .order('id', { ascending: true })
            .range(offset, offset + POR_PAGINA - 1),
        ]);
        dbData = data;
        dbError = error;
        // Achado do QA de 21/09: só o erro da consulta de DADOS era checado — se só a de
        // CONTAGEM falhasse (RLS, timeout no head:true), `count` saía null/undefined e
        // `totalBusca` virava 0 mesmo com `dbData` cheio de resultados reais. O empty-state
        // ("Nenhum resultado", gated por totalResultados===0) e a grade de cards (gated por
        // resultadosFiltrados.length>0) usam sinais DIFERENTES — sem este fallback eles podiam
        // discordar e mostrar os dois ao mesmo tempo pro cliente.
        if (countError) {
          registrarEvento('api_erro', { alvo: 'busca_contagem', detalhe: String(countError.message || countError.code || 'erro').slice(0, 120) });
          totalBusca = data ? (offset + data.length + (data.length === POR_PAGINA ? 1 : 0)) : 0;
        } else {
          totalBusca = count || 0; // valor REAL desta busca (o estado totalResultados é assíncrono → stale no log)
        }
        if (!atual()) return;   // busca antiga: não publica contagem por cima da atual
        setTotalResultados(totalBusca);
      }

      // ERRO DA CONSULTA NÃO É "NÃO ACHEI NADA" (31/08) — forma #2 do CLAUDE.md.
      // `dbError` era capturado e só servia para `mapeados` sair `[]`: qualquer 400, recusa de
      // RLS ou timeout virava a tela "Nenhum resultado" para um cliente PAGANTE, sem mensagem,
      // sem log e sem nada a investigar depois. O `{data, error}` do postgrest-js não lança, e é
      // exatamente essa a armadilha — "não consegui ler" saindo com a cara de "não existe".
      //
      // O conserto certo já estava NESTE arquivo, no caminho do mapa (`erroPins`, ~linha 343):
      // avisa na tela e deixa rastro em `api_erro`. Faltava replicar na LISTA, que é o que o
      // cliente realmente lê. A tela já estava pronta para isso — o bloco "Nenhum resultado"
      // tem `&& !erro`, então basta o erro existir para o vazio falso sumir.
      //
      // `throw` (em vez de tratar aqui) de propósito: o `catch` do fim já faz `setErro` e
      // `console.error`, e o `setLoading(false)` vive FORA dele — um `return` aqui deixaria a
      // busca girando para sempre.
      if (dbError) {
        registrarEvento('api_erro', { alvo: 'busca_lista', detalhe: String(dbError.message || dbError.code || 'erro').slice(0, 120) });
        throw new Error(`consulta da lista falhou: ${dbError.message || dbError.code || 'erro desconhecido'}`);
      }

      let mapeados = (!dbError && dbData) ? dbData.map(im => ({
        id: im.id,
        titulo: im.titulo,
        tipo: im.tipo,
        modalidade: im.modalidade,
        estado: im.estado,
        cidade: im.cidade,
        bairro: im.bairro,
        endereco: im.endereco,
        valorAvaliacao: im.valor_avaliacao,
        valorMinimo: im.valor_minimo_ref ?? im.valor_minimo,
        valorMercado: im.valor_mercado,
        analiseViavel: im.analise_viavel,
        descontoPercentual: im.desconto_percentual,
        areaM2: im.area_m2,
        descricao: im.descricao,
        urlLote: im.url_lote || im.link_edital,
        linkEdital: im.link_edital,
        temEditalDoc: im.tem_edital_doc,
        temMatriculaDoc: im.tem_matricula_doc,
        linkMatricula: im.link_matricula,
        foto: im.link_foto,
        leiloeiro: im.leiloeiro,
        dataLeilao: im.data_leilao,
        dataFim: im.data_fim,   // PRAZO real (encerramento/2ª praça) — é o que a contagem usa
        // Praças (05/11, dono: "aparecer os valores de todas as praças"): 1ª = valor_minimo, 2ª = valor_minimo_2.
        valorMinimo1: im.valor_minimo ?? null, valorMinimo2: im.valor_minimo_2 ?? null, dataLeilao2: im.data_leilao_2 ?? null,
        pagamento: im.forma_pagamento ? [im.forma_pagamento] : [],
        viavel: im.viavel,
        scoreViabilidade: im.score_viabilidade,
        fracionado: im.fracionado,
        fonte: im.fonte,
        fonteId: im.fonte_id,
        valorPisoProposta: im.valor_piso_proposta,
        numeroEdital: im.numero_edital,
        numeroMatricula: im.numero_matricula,
        numeroProcesso: im.numero_processo,
        latitude: im.latitude,
        longitude: im.longitude,
        scoreFinanceiro: im.score_financeiro ?? null,
        scoreJuridico: im.score_juridico ?? null,
        scoreLocalizacao: im.score_localizacao ?? null,
        resultadoLeilao: im.resultado_leilao ?? null,
        situacaoSite: im.situacao_site ?? null,
      })) : [];

      if (!atual()) return;   // idem para a lista
      setDistancias({});
      setResultados(mapeados);

      // Silent tracking — fire and forget. Não registra em modo suporte (o admin
      // navegando como o cliente não deve poluir históricos/alertas).
      if (!soLeitura) try {
        const sid = sessionStorage.getItem('tsn_session_id') || (() => { const s = Math.random().toString(36).slice(2); sessionStorage.setItem('tsn_session_id', s); return s; })();
        supabase.from('busca_historico').insert({
          user_id: user?.id || null, session_id: sid, filtros: filtrosAtivos, // padrao-ok: telemetria de QUEM navega, e o bloco já é pulado sob suporte (!soLeitura)
          resultados_count: totalBusca, cidade: filtrosAtivos.cidades?.join(', ') || null,
          estado: filtrosAtivos.estado || null, tipo_imovel: filtrosAtivos.tipos?.join(',') || null,
          valor_min: filtrosAtivos.valorMin ? Number(filtrosAtivos.valorMin) : null,
          valor_max: filtrosAtivos.valorMax ? Number(filtrosAtivos.valorMax) : null,
          desconto_min: filtrosAtivos.descontoMin ? Number(filtrosAtivos.descontoMin) : null,
          pagamento_tipos: filtrosAtivos.pagamento?.length > 0 ? filtrosAtivos.pagamento : null,
          sort_usado: sortAtivo,
        }).then(() => {}).catch(() => {});
      } catch (_) {}

      if (!soLeitura && user?.id && (filtrosAtivos.estado || filtrosAtivos.cidades?.length > 0)) {
        try {
          supabase.from('alertas_email').upsert({
            user_id: user.id, filtros: filtrosAtivos, // padrao-ok: bloco pulado sob suporte (!soLeitura); alerta é de quem navega
            descricao: [filtrosAtivos.cidades?.join(', ') || filtrosAtivos.estado, filtrosAtivos.tipos?.join(', ')].filter(Boolean).join(' · ') || 'Preferência geral',
            ativo: true,
          }, { onConflict: 'user_id' }).then(() => {}).catch(() => {});
        } catch (_) {}
      }
    } catch (e) {
      // Erro de uma busca ANTIGA não pode aparecer sobre a atual (nem apagar o loading dela).
      if (atual()) { setErro('Erro na busca. Tente novamente.'); console.error(e); }
    }
    if (atual()) setLoading(false);
  };

  const buscar = async () => {
    if (!filtros.estado) { setErro('Selecione um estado para buscar.'); return; }
    if (raioAtivo && !filtros.cidades.length) {
      setErro('Selecione uma cidade para usar a busca por raio.');
      return;
    }
    setErro('');
    // Volta do imóvel: retoma a página em que a pessoa estava, uma única vez.
    const alvo = paginaRestaurar.current || 1;
    paginaRestaurar.current = null;
    setPagina(alvo);
    saveBuscaRecente({ ...filtros, cidade: filtros.cidades.join(', ') });

    let centro = centroRaio;
    let cidadesNaArea = null;

    // Resolve o CENTRO da cidade (await) para o auto-zoom do mapa — tanto no modo
    // raio quanto no modo normal. Antes, no modo normal isso era fire-and-forget e
    // logo em seguida setCentroBusca(centro=null) atropelava o resultado (corrida)
    // → o mapa não focava na cidade. Agora esperamos o centro e setamos uma vez só.
    if (filtros.cidades[0] && (raioAtivo || !centroRaio)) {
      if (raioAtivo) setLoading(true);
      centro = await geocodificarCidade(filtros.cidades[0], filtros.estado);
      // PostGIS handles radius filtering server-side — Overpass not needed
    }

    // Salva snapshot dos filtros ativos no momento da busca
    const filtrosSnapshot = { ...filtros };
    setFiltrosBusca(filtrosSnapshot);
    setCentroBusca(centro);
    setRaioAtivoBusca(raioAtivo);
    setRaioKmBusca(raioKmAtivo);

    buscarPagina(alvo, filtros, sortBy, centro, raioAtivo, raioKmAtivo, cidadesNaArea);
  };

  const marcarArrematado = (im) => {
    const imoveis = loadImoveis();
    const existente = imoveis.find(i => i.id === im.id);
    if (!existente) {
      const novo = {
        id: im.id || generateId(),
        nome: im.titulo || im.nome || '',
        tipo: im.tipo || 'apartamento',
        endereco: im.endereco || '',
        cidade: im.cidade || '',
        estado: im.estado || '',
        valorArrematacao: im.valorMinimo || 0,
        valorAvaliacao: im.valorAvaliacao || 0,
        valorMercado: im.valorAvaliacao || 0,
        areaM2: im.areaM2 || 0,
        leiloeiro: im.leiloeiro || '',
        dataLeilao: im.dataLeilao || '',
        origem: im.modalidade || 'extrajudicial',
        status: 'arrematado',
        objetivoCompra: 'investimento',
        updatedAt: new Date().toISOString(),
        lancamentosFinanceiros: [],
        taxaLeiloeiroPercentual: COMISSAO_LEILOEIRO_PCT,
        honorariosPercentual: 10,
        // Era 3% aqui e 5% no relatório: o mesmo imóvel nascia com um custo e era analisado
        // com outro. A régua única vive em src/lib/rentabilidade.js.
        itbiPercentual: ITBI_REGISTRO_PCT,
        somenteAVista: soAceitaAVista(im.pagamento),   // `hipotecado` é PARCELÁVEL (art. 895) — ver data/pagamento.js
        prazoMeses: 360, cetAnual: 12, sinalPercentual: 5, prazoVendaMeses: 12, // padrao-ok: portfólio do arrematado nasce com o formulário padrão, origem vazia = premissa
      };
      saveImoveis([...imoveis, novo]);
    } else {
      saveImoveis(imoveis.map(i => i.id===im.id ? { ...i, status:'arrematado' } : i));
    }
    nav('/painel');
  };

  // Resultados já chegam filtrados/ordenados/paginados do servidor
  const resultadosFiltrados = resultados;
  const resultadosPagina = resultados;
  const totalPaginas = Math.max(1, Math.ceil(totalResultados / POR_PAGINA));

  // valorMinimo NULL com avaliação > 0 fazia (1 - null/N)*100 = 100 → badge verde "-100%" falso.
  // `null`, NÃO 0, quando não há como medir (17/08). O `: 0` dizia "desconto zero" para lote
  // cujo desconto é DESCONHECIDO, e esse 0 era repassado a `scoreBidPro` logo abaixo — onde
  // `Number(null)` já não distinguia ausência de medição. Ou seja: era este `: 0` que anulava,
  // na listagem, o guard de ausência da camada Margem. Absence in, absence out.
  const desconto = (im) => im.descontoPercentual ? Number(im.descontoPercentual) : (im.valorAvaliacao>0 && im.valorMinimo>0 ? (1-im.valorMinimo/im.valorAvaliacao)*100 : null);
  const fmtDesc = (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div style={{ position:'relative' }}>
    {/* Selo fixo de relatórios disponíveis. Números e janela ("este mês" × "no total") vêm de
        minhas_cotas — a amostra do explorador NÃO renova, e dizer "do mês" a ele fazia a pessoa
        esperar uma renovação que nunca chega. */}
    {analisesRestantes !== null && (() => {
      const totalDisp = analisesRestantes + (analisesBonus || 0);
      const plural = (n) => (n === 1 ? 'relatório disponível' : 'relatórios disponíveis');
      return (
        <div style={{ position:'fixed', bottom: 80, left: '50%', transform:'translateX(-50%)', zIndex:1000, background: totalDisp > 0 || cotaMercado?.amostra ? '#0D63DB' : '#dc2626', color:'white', borderRadius:999, padding:'8px 20px', fontSize:13, fontWeight:700, boxShadow:'0 4px 20px rgba(0,0,0,0.25)', display:'flex', alignItems:'center', gap:8, whiteSpace:'nowrap' }}>
          {totalDisp > 0
            ? (cotaMercado?.amostra && !limiteAnalises
              ? `📊 ${totalDisp} ${plural(totalDisp)}`
              : analisesBonus > 0
                ? `📊 ${totalDisp} ${plural(totalDisp)} ${janelaSelo} (${analisesRestantes} do plano + ${analisesBonus} bônus)`
                : `📊 ${analisesRestantes} de ${limiteAnalises} ${plural(limiteAnalises)}${cotaMercado?.amostra ? '' : ' este mês'}`)
            : (cotaMercado?.amostra
                ? 'Quer o relatório do imóvel? Conheça o Investidor Pro'
                : '🔒 Relatórios do mês esgotados, faça upgrade')}
        </div>
      );
    })()}
    <div style={{ maxWidth:1480, margin:'0 auto', padding: isMobile ? '16px 12px' : '20px', display:'flex', flexDirection:'column', gap:16 }}>

      {/* FILTROS (dropdown no topo, libera a largura toda para lista/mapa) */}
      <div style={{ display:'flex', flexDirection:'column', gap:10 }}>

        <SeletorAcervo ativo="imoveis" logado={!!user} role={effectiveRole || role} />

        {/* Filtros */}
        <div style={{ background:'white', borderRadius:14, border:'1px solid #e2e8f0', overflow:'hidden' }}>
          <button onClick={()=>setShowFiltros(!showFiltros)}
            style={{ width:'100%', padding:'13px 16px', background:'#111111', color:'white', border:'none', cursor:'pointer', display:'flex', justifyContent:'space-between', alignItems:'center', fontWeight:700, fontSize:13 }}>
            <span style={{ display:'flex', alignItems:'center', gap:7 }}><Filter size={14}/> Filtros</span>
            {showFiltros ? <ChevronUp size={13}/> : <ChevronDown size={13}/>}
          </button>
          {showFiltros && (
            <div style={{ padding:14, display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(200px, 1fr))', gap:16, alignItems:'start' }}>
              <div>
                <label style={lbl}>Intenção da busca</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {INTENCAO_OPTS.map(([val, label, desc]) => {
                    const ativo = filtros.intencao === val;
                    return (
                      <button key={val} title={desc}
                        onClick={() => setFiltrosPersist(p => ({ ...p, intencao: ativo ? '' : val }))}
                        style={{ padding: '4px 10px', borderRadius: 20, border: `1px solid ${ativo ? '#0D63DB' : '#e2e8f0'}`, background: ativo ? '#0D63DB' : '#f8fafc', color: ativo ? 'white' : '#475569', fontSize: 12, fontWeight: ativo ? 700 : 400, cursor: 'pointer' }}>
                        {label}
                      </button>
                    );
                  })}
                </div>
                {filtros.intencao && (
                  <div style={{ fontSize: 10.5, color: '#64748b', marginTop: 5, lineHeight: 1.4 }}>
                    {INTENCAO_OPTS.find(o => o[0] === filtros.intencao)?.[2]}
                  </div>
                )}
              </div>
              <div>
                <label style={lbl}>Tipo de Imóvel</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {TIPO_OPTS.map(([val, label, desc]) => {
                    const ativo = filtros.tipos?.includes(val);
                    return (
                      <button key={val} title={desc} onClick={() => {
                        const arr = filtros.tipos || [];
                        setFiltrosPersist(p => ({ ...p, tipos: ativo ? arr.filter(v => v !== val) : [...arr, val] }));
                      }}
                        style={{ padding: '4px 10px', borderRadius: 20, border: `1px solid ${ativo ? '#0D63DB' : '#e2e8f0'}`, background: ativo ? '#0D63DB' : '#f8fafc', color: ativo ? 'white' : '#475569', fontSize: 12, fontWeight: ativo ? 700 : 400, cursor: 'pointer' }}>
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label style={lbl}>Modalidade</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {MODALIDADE_OPTS.map(([val, label, desc]) => {
                    const ativo = filtros.modalidades?.includes(val);
                    return (
                      <button key={val} title={desc} onClick={() => {
                        const arr = filtros.modalidades || [];
                        setFiltrosPersist(p => ({ ...p, modalidades: ativo ? arr.filter(v => v !== val) : [...arr, val] }));
                      }}
                        style={{ padding: '4px 10px', borderRadius: 20, border: `1px solid ${ativo ? '#0D63DB' : '#e2e8f0'}`, background: ativo ? '#0D63DB' : '#f8fafc', color: ativo ? 'white' : '#475569', fontSize: 12, fontWeight: ativo ? 700 : 400, cursor: 'pointer' }}>
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label style={lbl}>Proposta</label>
                <button title="Lotes em que o vendedor informou à plataforma um piso abaixo do preço publicado. Ele analisa cada proposta: não há garantia de aceite."
                  onClick={() => up('aceitaProposta', !filtros.aceitaProposta)}
                  style={{ padding: '4px 10px', borderRadius: 20, border: `1px solid ${filtros.aceitaProposta ? '#0D63DB' : '#e2e8f0'}`, background: filtros.aceitaProposta ? '#0D63DB' : '#f8fafc', color: filtros.aceitaProposta ? 'white' : '#475569', fontSize: 12, fontWeight: filtros.aceitaProposta ? 700 : 400, cursor: 'pointer' }}>
                  Aceita proposta (piso informado)
                </button>
                {filtros.aceitaProposta && raioAtivo && (
                  <div style={{ fontSize: 11, color: '#92400e', marginTop: 4 }}>Na busca por raio este filtro ainda não se aplica — busque por estado/cidade.</div>
                )}
              </div>
              <div>
                <label style={lbl}>Prazo do leilão</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {PRAZO_OPTS.map(([val, label, desc]) => {
                    const ativo = filtros.prazo === val;
                    return (
                      <button key={val} title={desc} onClick={() => up('prazo', ativo ? '' : val)}
                        style={{ padding: '4px 10px', borderRadius: 20, border: `1px solid ${ativo ? '#0D63DB' : '#e2e8f0'}`, background: ativo ? '#0D63DB' : '#f8fafc', color: ativo ? 'white' : '#475569', fontSize: 12, fontWeight: ativo ? 700 : 400, cursor: 'pointer' }}>
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label style={lbl}>Resultado do leilão</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {RESULTADO_OPTS.map(([val, label, desc]) => {
                    const ativo = filtros.resultadoLeilao === val;
                    return (
                      <button key={val} title={desc} onClick={() => up('resultadoLeilao', ativo ? '' : val)}
                        style={{ padding: '4px 10px', borderRadius: 20, border: `1px solid ${ativo ? '#0D63DB' : '#e2e8f0'}`, background: ativo ? '#0D63DB' : '#f8fafc', color: ativo ? 'white' : '#475569', fontSize: 12, fontWeight: ativo ? 700 : 400, cursor: 'pointer' }}>
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label style={lbl}>Estado (UF) <span style={{ color:'#ef4444' }}>*</span></label>
                <select value={filtros.estado} onChange={e=>{ up('estado',e.target.value); up('cidades',[]); up('bairros',[]); setBuscaCidade(''); setBuscaBairro(''); setErro(''); }} style={{ ...inp, borderColor: !filtros.estado ? '#fca5a5' : '#e2e8f0' }}>
                  <option value="">Todos</option>
                  {ESTADOS.map(e=><option key={e} value={e}>{e}</option>)}
                </select>
              </div>
              <div>
                <label style={lbl}>Cidade(s), opcional, múltipla seleção</label>
                <div style={{ fontSize:10, color:'#94a3b8', marginBottom:6 }}>Deixe vazio para buscar em todo o estado</div>
                {/* Cidades selecionadas */}
                {filtros.cidades.length > 0 && (
                  <div style={{ display:'flex', flexWrap:'wrap', gap:4, marginBottom:6 }}>
                    {filtros.cidades.map(c=>(
                      <span key={c} style={{ display:'flex', alignItems:'center', gap:3, background:'#dbeafe', color:'#084BA6', fontSize:11, fontWeight:700, padding:'3px 8px', borderRadius:20 }}>
                        {c}
                        <button onClick={()=>up('cidades', filtros.cidades.filter(x=>x!==c))}
                          style={{ background:'none', border:'none', cursor:'pointer', color:'#084BA6', padding:0, display:'flex' }}>
                          <X size={10}/>
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                {(() => {
                  const buscaNorm = normCidade(buscaCidade);
                  const cidadesFiltradas = filtros.estado
                    ? cidadesEstado.filter(c => normCidade(c).includes(buscaNorm) && !filtros.cidades.includes(c))
                    : [];
                  const handleKeyDown = (e) => {
                    if (!cidadesFiltradas.length) return;
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setDropdownIndex(i => Math.min(i + 1, cidadesFiltradas.length - 1));
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setDropdownIndex(i => Math.max(i - 1, -1));
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      const cidade = cidadesFiltradas[dropdownIndex >= 0 ? dropdownIndex : 0];
                      if (cidade) {
                        const novas = raioAtivo ? [cidade] : [...filtros.cidades, cidade];
                        up('cidades', novas); setBuscaCidade(''); setDropdownIndex(-1);
                        if (raioAtivo) geocodificarCidade(cidade, filtros.estado);
                      }
                    } else if (e.key === 'Escape') {
                      setBuscaCidade(''); setDropdownIndex(-1);
                    }
                  };
                  return (
                    <>
                      <input
                        value={buscaCidade}
                        onChange={e=>{ setBuscaCidade(e.target.value); setDropdownIndex(-1); }}
                        onKeyDown={handleKeyDown}
                        placeholder={!filtros.estado ? 'Selecione um estado primeiro' : cidadesCarregando ? 'Carregando cidades...' : raioAtivo ? 'Trocar a cidade central do raio...' : 'Buscar cidade (opcional)...'}
                        disabled={!filtros.estado || cidadesCarregando}
                        style={{ ...inp, marginBottom:4 }}
                        autoComplete="off"
                      />
                      {raioAtivo && (
                        <div style={{ fontSize:10, color:'#64748b', marginBottom:4, lineHeight:1.4 }}>
                          No modo <strong>raio</strong> a busca usa <strong>uma cidade só</strong> (o centro). Escolher outra troca o centro. Para filtrar <strong>várias cidades</strong>, desligue o raio.
                        </div>
                      )}
                      {filtros.estado && buscaCidade.length >= 1 && (
                        <div style={{ maxHeight:160, overflowY:'auto', border:'1px solid #e2e8f0', borderRadius:8, background:'white' }}>
                          {cidadesFiltradas.map((c, idx) => (
                            <button key={c}
                              onClick={()=>{ up('cidades', raioAtivo ? [c] : [...filtros.cidades, c]); setBuscaCidade(''); setDropdownIndex(-1); if (raioAtivo) geocodificarCidade(c, filtros.estado); }}
                              style={{ width:'100%', padding:'7px 12px', border:'none', background: idx === dropdownIndex ? '#eff6ff' : 'none', textAlign:'left', cursor:'pointer', fontSize:12, color: idx === dropdownIndex ? '#084BA6' : '#334155', borderBottom:'1px solid #f1f5f9', fontWeight: idx === dropdownIndex ? 700 : 400, display:'flex', justifyContent:'space-between', alignItems:'center', gap:8 }}
                              onMouseEnter={e=>{ setDropdownIndex(idx); e.currentTarget.style.background='#eff6ff'; }}
                              onMouseLeave={e=>{ if (dropdownIndex !== idx) e.currentTarget.style.background='none'; }}>
                              <span>{c}</span>
                              {(() => { const n = cidadeCounts[normCidade(c)]; return (
                                /* Mesma natureza do contador de bairro (28/08): é o total ATIVO
                                   da cidade, não o resultado da sua busca. Rotulado aqui pelo
                                   mesmo motivo — número que promete mais do que a lista entrega
                                   parece defeito, e foi assim que apareceu. */
                                <span style={{ fontSize:10, fontWeight:700, color: n ? '#16a34a' : '#94a3b8', background: n ? '#f0fdf4' : '#f1f5f9', borderRadius:12, padding:'1px 7px', flexShrink:0 }}
                                  title={n
                                    ? `${n} imóvel(is) ativo(s) nesta cidade. É o total da cidade — os outros filtros ainda se aplicam à lista.`
                                    : 'Sem imóvel ativo agora. Selecione para monitorar e receber por e-mail quando surgir.'}>
                                  {n ? `${n} imóveis` : 'monitorar'}
                                </span>
                              ); })()}
                            </button>
                          ))}
                          {cidadesFiltradas.length === 0 && (
                            <div style={{ padding:'8px 12px', fontSize:11, color:'#94a3b8' }}>{cidadesCarregando ? 'Carregando...' : 'Nenhuma cidade encontrada'}</div>
                          )}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
              {/* Bairros da(s) cidade(s) selecionada(s) — só fora do modo raio (no raio
                   a geografia já é delimitada pelo centro + raio). Aumenta a precisão
                   da busca para o investidor que foca em regiões específicas. */}
              {(() => {
                // O bloco de bairros aparece/some conforme raio/cidade. Se ele for
                // REMOVIDO do grid, os demais filtros se reempacotam e "pulam de lugar".
                // Renderizamos SEMPRE um item de grid (placeholder vazio quando oculto)
                // para o layout ficar estável ao ligar o raio ou trocar de cidade.
                const mostrarBairros = !raioAtivo && filtros.cidades.length > 0;
                if (!mostrarBairros) return <div aria-hidden style={{ minWidth: 0 }} />;
                const selecionados = filtros.bairros || [];
                // Grupos exibidos = bairros do banco (com/sem lote) + os custom digitados
                // p/ monitorar (que não constam no banco). Mesmo shape {label,chave,valores,count}.
                const custosGrupos = gruposForaDaLista(selecionados, bairrosGrupos, normCidade);
                const gruposExibidos = [...bairrosGrupos, ...custosGrupos];
                const isGrupoSel = (g) => g.valores.some(v => selecionados.includes(v));
                const toggleGrupo = (g) => {
                  const sel = isGrupoSel(g);
                  const base = selecionados.filter(v => !g.valores.includes(v));
                  up('bairros', sel ? base : [...base, ...g.valores]);
                };
                const buscaNorm = normCidade(buscaBairro);
                const filtrados = buscaBairro
                  ? gruposExibidos.filter(g => g.chave.includes(buscaNorm))
                  : gruposExibidos;
                const gruposSel = gruposExibidos.filter(isGrupoSel);
                // Texto digitado que não bate em nenhum bairro conhecido → oferece MONITORAR.
                const podeAdicionar = buscaBairro.trim().length >= 2
                  && !gruposExibidos.some(g => g.chave === buscaNorm);
                const adicionarCustom = () => {
                  const raw = buscaBairro.trim();
                  const chave = normCidade(raw);
                  if (!raw || !chave) return;
                  const existente = gruposExibidos.find(g => g.chave === chave);
                  if (existente) { if (!isGrupoSel(existente)) toggleGrupo(existente); setBuscaBairro(''); return; }
                  up('bairros', [...selecionados, raw]);
                  setBuscaBairro('');
                };
                return (
                  <div>
                    <label style={lbl}>Bairro(s), opcional</label>
                    <div style={{ fontSize:10, color:'#94a3b8', marginBottom:6 }}>
                      {bairrosCarregando
                        ? 'Carregando bairros…'
                        : 'Digite para buscar ou monitorar um bairro/praça, mesmo sem imóvel agora (avisamos por e-mail quando surgir). O número é o total ATIVO do bairro e não considera os demais filtros — a lista abaixo pode trazer menos.'}
                    </div>
                    {gruposSel.length > 0 && (
                      <div style={{ display:'flex', flexWrap:'wrap', gap:4, marginBottom:6 }}>
                        {gruposSel.map(g => (
                          <span key={(g.custom ? "c:" : "") + g.chave} style={{ display:'flex', alignItems:'center', gap:3, background:'#dcfce7', color:'#15803d', fontSize:11, fontWeight:700, padding:'3px 8px', borderRadius:20 }}>
                            {g.label}{g.count === 0 && !bairrosCarregando ? ' · monitorar' : ''}
                            <button onClick={() => toggleGrupo(g)}
                              style={{ background:'none', border:'none', cursor:'pointer', color:'#15803d', padding:0, display:'flex' }}>
                              <X size={10}/>
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <input
                      value={buscaBairro}
                      onChange={e => setBuscaBairro(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter' && podeAdicionar) { e.preventDefault(); adicionarCustom(); } }}
                      placeholder="Buscar ou digitar um bairro para monitorar…"
                      style={{ ...inp, marginBottom:6 }}
                      autoComplete="off"
                    />
                    {podeAdicionar && (
                      <button onClick={adicionarCustom}
                        style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:6, width:'100%', padding:'8px', marginBottom:6, borderRadius:8, border:'1px dashed #16a34a', background:'#f0fdf4', color:'#15803d', fontSize:12, fontWeight:700, cursor:'pointer' }}>
                        <Plus size={13}/> Monitorar “{buscaBairro.trim()}”
                      </button>
                    )}
                    <div style={{ display:'flex', flexWrap:'wrap', gap:4, maxHeight:132, overflowY:'auto' }}>
                      {filtrados.map(g => {
                        const ativo = isGrupoSel(g);
                        return (
                          <button key={(g.custom ? "c:" : "") + g.chave} onClick={() => toggleGrupo(g)}
                            style={{ padding:'4px 10px', borderRadius:20, border:`1px solid ${ativo ? '#16a34a' : '#e2e8f0'}`, background: ativo ? '#16a34a' : '#f8fafc', color: ativo ? 'white' : '#475569', fontSize:12, fontWeight: ativo ? 700 : 400, cursor:'pointer' }}>
                            {g.label}{' '}
                            {/* O NÚMERO CONTA GEOGRAFIA, A LISTA APLICA TUDO (28/08). Este
                                badge sai de uma consulta por estado+cidade+bairro e ignora
                                tipo, modalidade, intenção, valor e desconto; a lista aplica
                                todos. Enquanto nenhum filtro está ligado os dois coincidem —
                                por isso a divergência aparecia só às vezes, e parecia bug.
                                Dizer o que ele conta custa um `title` e resolve; recontar a
                                cada mudança de filtro custaria uma consulta por interação na
                                tela mais usada do site. */}
                            <span style={{ opacity:0.75, fontWeight:700 }}
                              title={g.count > 0
                                ? `${g.count} imóvel(is) ativo(s) neste bairro. É o total do bairro — os outros filtros (tipo, intenção, valor, desconto) ainda se aplicam à lista.`
                                : 'Sem imóvel ativo agora. Selecione para monitorar e receber por e-mail quando surgir.'}>
                              {g.count > 0 ? `· ${g.count}` : '· monitorar'}
                            </span>
                          </button>
                        );
                      })}
                      {!bairrosCarregando && filtrados.length === 0 && !podeAdicionar && (
                        <div style={{ padding:'6px 2px', fontSize:11, color:'#94a3b8' }}>
                          {bairrosGrupos.length === 0 ? 'Sem bairros cadastrados nesta cidade — digite acima para monitorar.' : 'Nenhum bairro encontrado — digite para monitorar.'}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
              {/* Radius search, toggle sempre visível */}
              <div style={{ borderTop:'1px solid #f1f5f9', paddingTop:12 }}>
                <label style={{ ...lbl, display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:8 }}>
                  <span style={{ display:'flex', alignItems:'center', gap:5 }}><MapPin size={11}/> Buscar por raio</span>
                  <button
                    onClick={toggleRaio}
                    title="Procura em volta da cidade selecionada, cruzando divisas de município. Lote sem localização cadastrada fica de fora."
                    style={{ background: raioAtivo ? '#0D63DB' : '#e2e8f0', border:'none', borderRadius:20, width:36, height:20, cursor:'pointer', position:'relative', transition:'background 0.2s', flexShrink:0 }}>
                    <span style={{ position:'absolute', top:2, left: raioAtivo ? 18 : 2, width:16, height:16, borderRadius:'50%', background:'white', transition:'left 0.2s', display:'block' }}/>
                  </button>
                </label>
                {raioAtivo && (
                  <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
                    {filtros.cidades.length > 0 ? (
                      <div style={{ fontSize:10, color:'#16a34a', background:'#f0fdf4', border:'1px solid #bbf7d0', borderRadius:6, padding:'6px 8px', display:'flex', alignItems:'center', gap:4 }}>
                        <MapPin size={10}/> Centro: <strong>{filtros.cidades[0]}{filtros.estado ? `, ${filtros.estado}` : ''}</strong>
                      </div>
                    ) : (
                      <div style={{ fontSize:10, color:'#92400e', background:'#fef3c7', border:'1px solid #fde68a', borderRadius:6, padding:'6px 8px' }}>
                        Selecione uma cidade acima para usar o raio.
                      </div>
                    )}
                    <div>
                      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:5 }}>
                        <span style={{ fontSize:10, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:0.5 }}>Raio</span>
                        <span style={{ fontSize:12, fontWeight:800, color:'#0D63DB' }}>{raioKmAtivo} km</span>
                      </div>
                      <input
                        type="range"
                        min={10} max={200} step={1}
                        value={raioKmAtivo}
                        onChange={e => setRaioKmAtivo(Number(e.target.value))}
                        style={{ width:'100%', accentColor:'#0D63DB', cursor:'pointer' }}
                      />
                      <div style={{ display:'flex', justifyContent:'space-between', fontSize:9, color:'#94a3b8', marginTop:2 }}>
                        <span>10 km</span>
                        <span>50</span>
                        <span>100</span>
                        <span>200 km</span>
                      </div>
                    </div>
                    <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
                      {[10, 25, 50, 100, 200].map(r => (
                        <button key={r} onClick={() => setRaioKmAtivo(r)}
                          style={{ padding:'4px 10px', border:`1px solid ${raioKmAtivo===r?'#0D63DB':'#e2e8f0'}`, borderRadius:20, fontSize:10, fontWeight:700, cursor:'pointer', background: raioKmAtivo===r?'#eff6ff':'white', color: raioKmAtivo===r?'#084BA6':'#64748b', transition:'all 0.1s' }}>
                          {r} km
                        </button>
                      ))}
                    </div>
                    <div style={{ fontSize:9, color:'#94a3b8', lineHeight:1.4 }}>
                      Imóveis sem localização cadastrada serão excluídos dos resultados.
                    </div>
                  </div>
                )}
              </div>
              <div>
                <label style={lbl}>Valor de Lance (R$)</label>
                <div style={{ fontSize:11, color:'#475569', fontWeight:600, marginBottom:8, display:'flex', justifyContent:'space-between' }}>
                  <span>{filtros.valorMin ? 'R$ ' + Number(filtros.valorMin).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : 'R$ 0,00'}</span>
                  <span>{filtros.valorMax ? 'R$ ' + Number(filtros.valorMax).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : 'Sem limite'}</span>
                </div>
                <div style={{ position:'relative', height:20, marginBottom:4 }}>
                  <input type="range" min={0} max={5000000} step={50000}
                    value={Number(filtros.valorMin) || 0}
                    onChange={e => { const v = Number(e.target.value); if (v <= (Number(filtros.valorMax) || 5000000)) up('valorMin', v || ''); }}
                    style={{ position:'absolute', width:'100%', height:4, appearance:'none', background:'transparent', pointerEvents:'auto', accentColor:'#0D63DB', zIndex:2 }}
                  />
                  <input type="range" min={0} max={5000000} step={50000}
                    value={Number(filtros.valorMax) || 5000000}
                    onChange={e => { const v = Number(e.target.value); if (v >= (Number(filtros.valorMin) || 0)) up('valorMax', v >= 5000000 ? '' : v); }}
                    style={{ position:'absolute', width:'100%', height:4, appearance:'none', background:'transparent', pointerEvents:'auto', accentColor:'#0D63DB', zIndex:2 }}
                  />
                  {/* Trilha visual */}
                  {(() => {
                    const min = Number(filtros.valorMin) || 0;
                    const max = Number(filtros.valorMax) || 5000000;
                    const pct = (v) => (v / 5000000) * 100;
                    return (
                      <div style={{ position:'absolute', top:'50%', transform:'translateY(-50%)', width:'100%', height:4, background:'#e2e8f0', borderRadius:4 }}>
                        <div style={{ position:'absolute', left:`${pct(min)}%`, right:`${100-pct(max)}%`, height:'100%', background:'#0D63DB', borderRadius:4 }}/>
                      </div>
                    );
                  })()}
                </div>
                <div style={{ display:'flex', justifyContent:'space-between', fontSize:9, color:'#94a3b8' }}>
                  <span>R$ 0</span><span>R$ 1M</span><span>R$ 2,5M</span><span>R$ 5M+</span>
                </div>
              </div>
              <div>
                <label style={lbl}>Desconto mínimo (avaliação × lance)</label>
                {/* PISO IMPOSTO PELA INTENÇÃO (28/08). "Revenda" aplica desconto >= 30% no
                    servidor (`ajustarFiltrosPorIntencao`), e a tela mostrava "Qualquer
                    desconto / Todos" selecionado enquanto o filtro real era 30%+. O dono viu
                    um bairro com "· 1" no chip e a lista devolvendo 0: o lote tinha 23%.
                    Tela que afirma uma coisa e servidor que faz outra é a familia de defeito
                    que este projeto cataloga — aqui ela some porque o piso passa a ser DITO. */}
                <div style={{ fontSize:11, color: pisoIntencao > (Number(filtros.descontoMin)||0) ? '#b45309' : '#475569', fontWeight:700, marginBottom:8 }}>
                  {descontoEfetivo ? `A partir de ${descontoEfetivo}%` : 'Qualquer desconto'}
                  {pisoIntencao > (Number(filtros.descontoMin)||0) && (
                    <span style={{ fontWeight:600 }}> — mínimo da intenção “{INTENCAO_LABEL[filtros.intencao] || filtros.intencao}”</span>
                  )}
                </div>
                <input type="range" min={0} max={90} step={5}
                  value={Number(filtros.descontoMin) || 0}
                  onChange={e => up('descontoMin', Number(e.target.value) || 0)}
                  style={{ width:'100%', height:4, accentColor:'#10b981' }}
                />
                <div style={{ display:'flex', gap:6, flexWrap:'wrap', marginTop:10 }}>
                  {[0,20,30,40,50].map(p => {
                    // O chip aceso é o do desconto EFETIVO, não o do valor guardado: com
                    // "revenda" ligada, "Todos" aceso seria mentira. E os abaixo do piso
                    // ficam esmaecidos com o motivo no title — clicá-los não muda o
                    // resultado, e um botão que não faz nada sem explicar é pior que um
                    // botão desabilitado.
                    const abaixoDoPiso = p < pisoIntencao;
                    const ativo = descontoEfetivo === p;
                    return (
                      <button key={p} onClick={() => up('descontoMin', p)}
                        title={abaixoDoPiso
                          ? `A intenção “${INTENCAO_LABEL[filtros.intencao] || filtros.intencao}” já exige ${pisoIntencao}%+`
                          : (p === 0 ? 'Sem piso de desconto — traz também lote com pouca ou nenhuma diferença para a avaliação.'
                                     : `Só lotes cujo lance está pelo menos ${p}% abaixo da avaliação do leilão. Lote sem avaliação cadastrada fica de fora.`)}
                        style={{ padding:'4px 10px', borderRadius:20, border:`1px solid ${ativo ? '#10b981' : '#e2e8f0'}`, background: ativo ? '#ecfdf5' : 'white', color: ativo ? '#059669' : '#64748b', fontSize:11, fontWeight:700, cursor:'pointer', opacity: abaixoDoPiso && !ativo ? 0.45 : 1 }}>
                        {p===0 ? 'Todos' : `${p}%+`}
                      </button>
                    );
                  })}
                </div>
                {filtros.descontoMin > 0 && (
                  <div style={{ fontSize:9, color:'#94a3b8', marginTop:6, lineHeight:1.4 }}>
                    Imóveis sem avaliação cadastrada (sem desconto calculado) são omitidos.
                  </div>
                )}
              </div>
              <div>
                <label style={lbl}>Forma de Pagamento</label>
                {/* Multi-seleção: pode marcar mais de uma (união no filtro). Financiado
                    = parcela extrajudicial (CEF); Hipotecado = parcela judicial (art. 895 CPC).
                    Quem compra parcelado usa os dois, devem poder ser combinados. */}
                {PAGAMENTO_OPTS.map(([v,l,sub,desc])=>(
                  <label key={v} title={desc} style={{ display:'flex', alignItems:'center', gap:7, cursor:'pointer', fontSize:12, color:'#334155', marginBottom:5 }}>
                    <input type="checkbox" checked={filtros.pagamento.includes(v)} onChange={()=>togglePagamento(v)} style={{ width:14, height:14 }}/>
                    <span>{l}{sub && <span style={{ color:'#94a3b8', fontSize:10 }}> · {sub}</span>}</span>
                  </label>
                ))}
                {filtros.pagamento.length > 0 && (
                  <div style={{ fontSize:10, color:'#64748b', background:'#f8fafc', border:'1px solid #e2e8f0', borderRadius:6, padding:'6px 8px', marginTop:6, lineHeight:1.5 }}>
                    ℹ️ Exibe apenas imóveis com pagamento confirmado no edital. Imóveis sem informação são omitidos para evitar dado incorreto.
                  </div>
                )}
              </div>
              {erro && <div style={{ padding:'8px 10px', background:'#fee2e2', borderRadius:8, fontSize:11, color:'#dc2626', fontWeight:600 }}>{erro}</div>}
              {!filtros.estado && (
                <div style={{ fontSize:11, color:'#92400e', background:'#fef3c7', border:'1px solid #fde68a', borderRadius:7, padding:'7px 10px', fontWeight:600 }}>
                  Selecione um estado para habilitar a busca
                </div>
              )}
              {loading && (
                <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:6, padding:'8px', color:'#0D63DB', fontSize:12, fontWeight:700 }}>
                  <Loader2 size={14} style={{animation:'spin 1s linear infinite'}}/> Buscando...
                </div>
              )}
              <button onClick={limparFiltros} title="Zera todos os filtros e recomeça a busca do zero."
                style={{ width:'100%', padding:'9px', background:'none', color:'#64748b', border:'1px solid #e2e8f0', borderRadius:8, fontWeight:700, fontSize:12, cursor:'pointer' }}>
                ✕ Limpar filtros
              </button>
            </div>
          )}
        </div>

      </div>

      {/* CONTEÚDO PRINCIPAL — sem overflow:hidden/maxHeight: os mapas já têm altura
          própria (calc(100vh - …)), e o clip aqui impedia o header sticky de pinar
          no modo mapa (o alternador Lista/Mapa sumia ao rolar). */}
      <div style={{ display:'flex', flexDirection:'column', gap:14 }}>

        {/* Filtros Salvos */}
        {user?.id && (
          <div style={{ background: 'white', borderRadius: 12, padding: '10px 14px', marginBottom: 0, border: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.5, flexShrink: 0 }}>Filtros salvos:</span>
            {filtrosSalvos.map(filtro => (
              <span key={filtro.id} style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '4px 10px', borderRadius: 20, background: '#eff6ff', border: '1px solid #bfdbfe', color: '#084BA6', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                <span onClick={() => aplicarFiltroSalvo(filtro.filtros)}>{filtro.nome}</span>
                {!soLeitura && <button onClick={() => deletarFiltro(filtro.id)} style={{ background: 'none', border: 'none', color: '#93c5fd', cursor: 'pointer', padding: 0, fontSize: 13, lineHeight: 1, display: 'flex', alignItems: 'center' }}>×</button>}
              </span>
            ))}
            {soLeitura && filtrosSalvos.length === 0 && <span style={{ fontSize: 12, color: '#94a3b8' }}>o assinante não tem filtros salvos</span>}
            {!soLeitura && !showSalvarModal && (
              <button onClick={() => setShowSalvarModal(true)} title="Guarda esta combinação de filtros com um nome — dá para reaplicar num clique e é ela que alimenta o alerta por e-mail." style={{ padding: '5px 12px', borderRadius: 8, border: '1px solid #e2e8f0', background: 'white', color: '#475569', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                + Salvar filtros atuais
              </button>
            )}
            {!soLeitura && showSalvarModal && (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input value={nomeFiltro} onChange={e => setNomeFiltro(e.target.value)}
                  placeholder="Nome do filtro..." autoFocus
                  onKeyDown={e => e.key === 'Enter' && salvarFiltroAtual()}
                  style={{ padding: '4px 8px', border: '1px solid #bfdbfe', borderRadius: 6, fontSize: 12, outline: 'none', width: 140 }} />
                <button onClick={salvarFiltroAtual} style={{ padding: '4px 10px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>Salvar</button>
                <button onClick={() => { setShowSalvarModal(false); setNomeFiltro(''); }} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: 14 }}>×</button>
              </div>
            )}
          </div>
        )}

        {/* Header de resultados — sticky p/ o alternador Lista/Mapa não sumir ao rolar */}
        <div style={{ background:'white', borderRadius:14, border:'1px solid #e2e8f0', padding:'14px 18px', marginBottom:12, position:'sticky', top:8, zIndex:30 }}>
          {/* Linha 1: título + visualização */}
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', flexWrap:'wrap', gap:10, marginBottom: buscaFeita && !loading ? 10 : 0 }}>
            <div>
              <h1 style={{ margin:0, fontSize:18, fontWeight:900, color:'#111111' }}>Busca de Imóveis em Leilão</h1>
              <p style={{ margin:'4px 0 0', fontSize:12, color:'#64748b' }}>
                {loading ? 'Buscando leilões...'
                  : buscaFeita ? `${totalResultados} imóvel(is) encontrado(s) · página ${pagina} de ${totalPaginas}`
                  : 'Configure os filtros e clique em Buscar Leilões'}
              </p>
              {/* 21/09: no modo raio, imóvel sem coordenada não entra no cálculo de distância
                  e sumia da lista sem nenhum aviso (só o mapa avisava). Mesmo espírito do
                  aviso do mapa (`semCoordenadas`), aplicado à lista. */}
              {!loading && raioAtivoBusca && semGeocodeRaio > 0 && (
                <p style={{ margin:'4px 0 0', fontSize:11.5, color:'#b45309', fontWeight:600 }}>
                  📍 +{semGeocodeRaio} imóvel(is) em {filtrosBusca?.cidades?.[0] || 'a cidade central'} correspondem aos filtros mas ainda não têm coordenada — não entram nesta lista por raio.
                </p>
              )}
            </div>
            {/* Alternador Lista / Mapa */}
            <div style={{ display:'flex', background:'#f1f5f9', borderRadius:10, padding:3, gap:2 }}>
              <button onClick={() => escolherVista('lista')} title="Ver os resultados em lista, com foto, lance e desconto."
                style={{ padding:'6px 16px', borderRadius:8, border:'none', fontWeight:700, fontSize:12, cursor:'pointer', background: vista==='lista' ? 'white' : 'transparent', color: vista==='lista' ? '#111111' : '#64748b', boxShadow: vista==='lista' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none' }}>
                ☰ Lista
              </button>
              <button onClick={() => escolherVista('mapa')} title="Ver os resultados no mapa. Lote sem coordenada cadastrada não aparece."
                style={{ padding:'6px 16px', borderRadius:8, border:'none', fontWeight:700, fontSize:12, cursor:'pointer', background: vista==='mapa' ? 'white' : 'transparent', color: vista==='mapa' ? '#111111' : '#64748b', boxShadow: vista==='mapa' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none' }}>
                🗺️ Mapa
              </button>
            </div>
          </div>
          {/* Linha 2: controles (só quando há resultados) */}
          {buscaFeita && !loading && (
            <div style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap', paddingTop:10, borderTop:'1px solid #f1f5f9' }}>
              <select title="Ordem dos resultados na página." value={sortBy} onChange={e=>{ setSortBy(e.target.value); try { sessionStorage.setItem('busca_sort', e.target.value); } catch {} setPagina(1); buscarPagina(1, filtros, e.target.value, centroRaio, raioAtivo, raioKmAtivo); }}
                style={{ padding:'7px 10px', border:'1px solid #e2e8f0', borderRadius:8, fontSize:12, fontWeight:600, color:'#334155', background:'white', cursor:'pointer' }}>
                <option value="desconto_desc">Maior desconto primeiro</option>
                <option value="desconto_asc">Menor desconto primeiro</option>
                <option value="valor_asc">Menor valor primeiro</option>
                <option value="valor_desc">Maior valor primeiro</option>
                <option value="data_asc">Encerra em breve</option>
              </select>
              <button onClick={() => buscarPagina(pagina, filtros, sortBy, centroRaio, raioAtivo, raioKmAtivo)}
                title="Refaz a busca com os mesmos filtros — o acervo muda ao longo do dia."
                style={{ padding:'7px 12px', background:'#f1f5f9', border:'1px solid #e2e8f0', borderRadius:8, fontSize:12, fontWeight:700, color:'#475569', cursor:'pointer', display:'flex', alignItems:'center', gap:5 }}>
                <RefreshCw size={12}/> Atualizar
              </button>
              {loading && <Loader2 size={18} color="#0D63DB" style={{animation:'spin 1s linear infinite'}}/>}
            </div>
          )}
        </div>

        {/* Info inicial */}
        {!buscaFeita && (
          <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
            {!canAnalise && (
              <div style={{ background:'#fef3c7', border:'1px solid #fde68a', borderRadius:12, padding:'12px 16px', display:'flex', gap:10, alignItems:'center' }}>
                <span style={{ fontSize:16 }}>🔒</span>
                <div style={{ fontSize:13, color:'#92400e', flex:1 }}>
                  {!user
                    ? <><strong>Faça login</strong> e assine para ver quem é o leiloeiro de cada imóvel e gerar análises completas.</>
                    : <>
                        <strong>Plano {PLANO_LABELS[role] || 'atual'}:</strong> Você vê os imóveis e a flag de viabilidade 🟢/🔴.
                        {' '}Para gerar análise completa, faça upgrade para o <strong>Plano Investidor</strong> ou superior.
                      </>
                  }
                </div>
                {user && (
                  <button onClick={()=>nav('/planos')} style={{ padding:'7px 14px', background:'#f59e0b', color:'white', border:'none', borderRadius:8, fontWeight:700, fontSize:12, cursor:'pointer', whiteSpace:'nowrap' }}>
                    Ver planos
                  </button>
                )}
                {!user && (
                  <button onClick={()=>nav('/login')} style={{ padding:'7px 14px', background:'#f59e0b', color:'white', border:'none', borderRadius:8, fontWeight:700, fontSize:12, cursor:'pointer', whiteSpace:'nowrap' }}>
                    Entrar
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Loading skeleton */}
        {loading && (
          <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
            {[1,2,3,4,5].map(i=>(
              <div key={i} style={{ height:80, background:'white', borderRadius:12, border:'1px solid #e2e8f0', animation:'pulse 1.5s ease-in-out infinite' }}/>
            ))}
          </div>
        )}

        {/* Vista Mapa embutido, usa snapshot dos filtros no momento da busca */}
        {buscaFeita && filtrosBusca && (
          <div style={{ display: (vista === 'mapa' || vista === 'ambos') ? 'block' : 'none' }}>
            {vista === 'ambos' ? (
              <div style={{ display:'flex', gap:14, height:'calc(100vh - 320px)', minHeight:380 }}>
                <div style={{ flex:'0 0 55%', minWidth:0 }}>
                  <MapaEmbutido filtros={filtrosBusca} resultados={resultadosFiltrados} nav={nav} centroRaio={centroBusca} raioKm={raioKmBusca} raioAtivo={raioAtivoBusca} totalLista={totalResultados} visivel={vista === 'ambos'} height="100%" />
                </div>
                <div style={{ flex:'1 1 45%', minWidth:0, overflowY:'auto', display:'flex', flexDirection:'column', gap:8 }}>
                  {resultadosFiltrados.slice(0, 30).map((im) => {
                    const desc = desconto(im);
                    const imgSrc = fotoCandidatos(im);
                    return (
                      <div key={im.id} onClick={() => nav('/imovel/'+im.id, { state: { imovel: im, deBusca: true } })}
                        style={{ background:'white', borderRadius:10, border:'1px solid #e2e8f0', overflow:'hidden', display:'flex', cursor:'pointer', gap:0, flexShrink:0 }}
                        onMouseEnter={e=>e.currentTarget.style.boxShadow='0 2px 8px rgba(0,0,0,0.1)'}
                        onMouseLeave={e=>e.currentTarget.style.boxShadow='none'}>
                        <LazyImage src={imgSrc} alt={im.titulo} style={{ width:72, height:72, flexShrink:0 }} semFoto={semFotoTexto(im.fonte)} />
                        <div style={{ padding:'8px 10px', flex:1, minWidth:0 }}>
                          <div style={{ fontSize:11, fontWeight:700, color:'#111', marginBottom:2, lineHeight:1.3, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{im.titulo || 'Imóvel'}</div>
                          <div style={{ fontSize:10, color:'#64748b', marginBottom:4 }}>📍 {im.cidade}, {im.estado}</div>
                          <div style={{ display:'flex', gap:4, alignItems:'center', flexWrap:'wrap' }}>
                            <span style={{ fontSize:12, fontWeight:900, color:'#0D63DB' }}>{fmtBRL(im.valorMinimo)}</span>
                            {desc > 0 && <span style={{ fontSize:10, fontWeight:800, background:'#dcfce7', color:'#16a34a', padding:'0 5px', borderRadius:20 }}>-{fmtDesc(desc)}%</span>}
                            {im.areaM2 > 0 && im.valorMinimo && <span style={{ fontSize:9, fontWeight:700, background:'#f1f5f9', color:'#475569', padding:'0 5px', borderRadius:20 }}>R$ {Number(im.valorMinimo/im.areaM2).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/m²</span>}
                          </div>
                          {(im.dataFim || im.dataLeilao) && <div style={{ fontSize:9, color:'#94a3b8', marginTop:2 }}>📅 {fmtData(im.dataFim || im.dataLeilao)}</div>}
                        </div>
                      </div>
                    );
                  })}
                  {resultadosFiltrados.length > 30 && (
                    <div style={{ textAlign:'center', fontSize:11, color:'#94a3b8', padding:'8px 0' }}>
                      + {resultadosFiltrados.length - 30} imóveis, use Lista para ver todos
                    </div>
                  )}
                </div>
              </div>
            ) : (
              /* Vista Mapa estilo Google: mapa grande + lista lateral recolhível sobreposta */
              <div style={{ position:'relative', height:'calc(100vh - 210px)', minHeight:460 }}>
                <MapaEmbutido filtros={filtrosBusca} resultados={resultadosFiltrados} nav={nav} centroRaio={centroBusca} raioKm={raioKmBusca} raioAtivo={raioAtivoBusca} totalLista={totalResultados} visivel={vista === 'mapa'} height="100%" />
                {!isMobile && listaSobreMapa && (
                  <div style={{ position:'absolute', top:12, left:12, bottom:12, width:340, background:'white', borderRadius:14, boxShadow:'0 6px 24px rgba(0,0,0,0.18)', zIndex:1000, display:'flex', flexDirection:'column', overflow:'hidden' }}>
                    <div style={{ padding:'10px 14px', borderBottom:'1px solid #f1f5f9', display:'flex', alignItems:'center', justifyContent:'space-between' }}>
                      <span style={{ fontSize:13, fontWeight:800, color:'#111' }}>{totalResultados} imóvel(is)</span>
                      <button onClick={()=>setListaSobreMapa(false)} title="Recolher lista"
                        style={{ background:'#f1f5f9', border:'none', borderRadius:8, padding:'4px 10px', fontSize:12, fontWeight:700, color:'#64748b', cursor:'pointer' }}>‹ Recolher</button>
                    </div>
                    <div style={{ flex:1, overflowY:'auto', padding:'10px', display:'flex', flexDirection:'column', gap:8 }}>
                      {resultadosFiltrados.slice(0, 60).map((im) => {
                        const desc = desconto(im);
                        const imgSrc = fotoCandidatos(im);
                        return (
                          <div key={im.id} onClick={() => nav('/imovel/'+im.id, { state: { imovel: im, deBusca: true } })}
                            style={{ background:'white', borderRadius:10, border:'1px solid #e2e8f0', overflow:'hidden', display:'flex', cursor:'pointer', flexShrink:0 }}
                            onMouseEnter={e=>e.currentTarget.style.background='#f8fafc'} onMouseLeave={e=>e.currentTarget.style.background='white'}>
                            <LazyImage src={imgSrc} alt={im.titulo} style={{ width:64, height:64, flexShrink:0 }} semFoto={semFotoTexto(im.fonte)} />
                            <div style={{ padding:'7px 10px', flex:1, minWidth:0 }}>
                              <div style={{ fontSize:12, fontWeight:700, color:'#111', lineHeight:1.3, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{im.titulo || 'Imóvel'}</div>
                              <div style={{ fontSize:10, color:'#64748b', margin:'2px 0 4px' }}>📍 {im.cidade}, {im.estado}</div>
                              <div style={{ display:'flex', gap:5, alignItems:'center', flexWrap:'wrap' }}>
                                <span style={{ fontSize:13, fontWeight:900, color:'#0D63DB' }}>{fmtBRL(im.valorMinimo)}</span>
                                {desc > 0 && <span style={{ fontSize:10, fontWeight:800, background:'#dcfce7', color:'#16a34a', padding:'0 5px', borderRadius:20 }}>-{fmtDesc(desc)}%</span>}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                {!isMobile && !listaSobreMapa && (
                  <button onClick={()=>setListaSobreMapa(true)}
                    style={{ position:'absolute', top:12, left:12, zIndex:1000, background:'white', border:'none', borderRadius:10, boxShadow:'0 4px 16px rgba(0,0,0,0.18)', padding:'9px 14px', fontSize:13, fontWeight:700, color:'#111', cursor:'pointer' }}>
                    ☰ Ver lista ({totalResultados})
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {(vista === 'mapa' || vista === 'ambos') && !buscaFeita && (
          <div style={{ borderRadius:14, border:'1px solid #e2e8f0', height:'calc(100vh - 320px)', minHeight:380, display:'flex', alignItems:'center', justifyContent:'center', flexDirection:'column', gap:10, background:'#f8fafc', color:'#94a3b8' }}>
            <span style={{ fontSize:32 }}>🗺️</span>
            <span style={{ fontSize:14, fontWeight:600 }}>Configure os filtros e selecione um estado para ver os imóveis no mapa</span>
          </div>
        )}

        {/* Resultados em cards */}
        {vista === 'lista' && !loading && resultadosFiltrados.length>0 && (
          <div style={{ display:'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : 'repeat(4, minmax(0, 1fr))', gap:12 }}>
            {resultadosPagina.map((im)=>{
              const desc = desconto(im);
              const modalColor = im.modalidade==='judicial'||im.modalidade==='primeiro_leilao' ? { bg:'#fef3c7', color:'#92400e' } : { bg:'#dbeafe', color:'#084BA6' };
              const imgSrc = fotoCandidatos(im);
              const sb = scoreBidPro({ desconto: desc, modalidade: im.modalidade, tipo: im.tipo, scoreLocalizacao: im.scoreLocalizacao, scoreJuridico: im.scoreJuridico, scoreFinanceiro: im.scoreFinanceiro, valorMercado: im.valorMercado, valorMinimo: im.valorMinimo, analiseViavel: im.analiseViavel });
              const sbTitle = sb ? `Score BidPro ${sb.nota.toFixed(1)}/10 · ${scoreLabel(sb.base)}\n` + sb.camadas.map(c => `• ${c.label}: ${c.nota.toFixed(1)} (peso ${c.peso})`).join('\n') : '';

              return (
                <div key={im.id}
                  style={{ background:'white', borderRadius:14, border:'1px solid #e2e8f0', overflow:'hidden', display:'flex', flexDirection:'column', cursor:'pointer', transition:'box-shadow 0.15s' }}
                  onClick={e => { if (e.target.closest('a,button,input')) return; nav('/imovel/'+im.id, { state: { imovel: im, deBusca: true } }); }}
                  onMouseEnter={e=>e.currentTarget.style.boxShadow='0 4px 16px rgba(0,0,0,0.1)'}
                  onMouseLeave={e=>e.currentTarget.style.boxShadow='none'}>

                  {/* Foto */}
                  <div style={{ width:'100%', height: isMobile ? 180 : 150, background:'#f1f5f9', position:'relative', overflow:'hidden' }}>
                    {imgSrc.length
                      ? <LazyImage src={imgSrc} alt={im.titulo} style={{ width:'100%', height:'100%' }} semFoto={semFotoTexto(im.fonte)}/>
                      : <div style={{ width:'100%', height:'100%', display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:4, color:'#cbd5e1' }}>
                          <svg width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M2.25 21h19.5M3.75 21V6.75A2.25 2.25 0 016 4.5h12A2.25 2.25 0 0120.25 6.75V21M9 21v-6h6v6"/></svg>
                          <span style={{ fontSize:9, color:'#94a3b8', fontWeight:600, textAlign:'center' }}>{semFotoTexto(im.fonte)}</span>
                        </div>
                    }
                    {desc>0 && (
                      <div style={{ position:'absolute', top:8, right:8, background: desc>=40?'#16a34a':desc>=20?'#d97706':'#dc2626', color:'white', fontWeight:900, fontSize:13, padding:'3px 8px', borderRadius:8 }}>
                        -{fmtDesc(desc)}%
                      </div>
                    )}
                    {/* Score BidPro (0 a 10): potencial num relance, estilo IPL */}
                    {sb && (
                      <div title={sbTitle}
                        style={{ position:'absolute', top:8, left:8, background:sb.cor, color:'white', fontWeight:900, fontSize:13, minWidth:34, textAlign:'center', padding:'3px 7px', borderRadius:8, boxShadow:'0 1px 4px rgba(0,0,0,0.2)' }}>
                        {sb.nota.toFixed(1)}
                      </div>
                    )}
                    {/* Selo do leiloeiro: sinaliza quem conduz o leilão direto na foto.
                        Caixa vira rótulo curto; nomes de leiloeiro (ex.: judiciais do
                        LJUD) aparecem por extenso. Descarta valores com cara de código
                        (ex.: script capturado por engano na coleta). */}
                    {(() => {
                      // Sem plano pago (21/10, dono): o selo vira o cadeado — quem é o leiloeiro é do plano.
                      if (!podeVerLeiloeiro(role)) {
                        // 25/10 (dono: "coloque igual para os imóveis"): mesmo cadeado CLICÁVEL da busca de veículos —
                        // leva direto à assinatura do Investidor Pro, medido em lp_cta.
                        return (
                          <button type="button" title="Investidor Pro: veja quem é o leiloeiro, o edital e a matrícula"
                            onClick={e => { e.stopPropagation(); e.preventDefault(); registrarEvento('lp_cta', { alvo: 'imoveis_desbloquear' }); nav('/checkout?plano=top2'); }}
                            style={{ position:'absolute', bottom:8, left:8, background:'rgba(15,23,42,0.82)', color:'white', fontSize:9, fontWeight:800, padding:'3px 8px', borderRadius:8, border:'none', cursor:'pointer', display:'flex', alignItems:'center', gap:4, whiteSpace:'nowrap' }}>
                            <span aria-hidden="true" style={{ fontSize:8 }}>🔒</span>Leiloeiro — desbloquear
                          </button>
                        );
                      }
                      const isCaixa = im.fonte === 'CEF' || im.fonte === 'caixa';
                      let nome = isCaixa ? 'Caixa' : String(im.leiloeiro || '').trim();
                      if (/[{};=]|_0x|function\s*\(|=>/.test(nome)) nome = isCaixa ? 'Caixa' : '';
                      if (!nome) return null;
                      const label = nome.length > 24 ? nome.slice(0, 23).trimEnd() + '…' : nome;
                      return (
                        <div title={`Leiloeiro: ${nome}`}
                          style={{ position:'absolute', bottom:8, left:8, maxWidth:'calc(100% - 16px)', background: isCaixa ? '#c2410c' : 'rgba(15,23,42,0.82)', color:'white', fontSize:9, fontWeight:800, padding:'2px 8px', borderRadius:8, display:'flex', alignItems:'center', gap:4, overflow:'hidden', whiteSpace:'nowrap', textOverflow:'ellipsis' }}>
                          <span aria-hidden="true" style={{ fontSize:8 }}>🔨</span>{label}
                        </div>
                      );
                    })()}
                  </div>

                  {/* Conteúdo */}
                  <div style={{ flex:1, padding:'10px 12px', display:'flex', flexDirection:'column', gap:5 }}>
                    <div style={{ display:'flex', gap:4, flexWrap:'wrap' }}>
                      {im.tipo && <span style={{ fontSize:9, fontWeight:700, background:'#f1f5f9', color:'#475569', padding:'1px 6px', borderRadius:8 }}>{TIPO_LABEL[im.tipo]||im.tipo}</span>}
                      <span style={{ fontSize:9, fontWeight:700, padding:'1px 6px', borderRadius:8, background:modalColor.bg, color:modalColor.color }}>
                        {im.modalidade ? modalidadeLabelDetalhado(im.modalidade, im.descricao) : 'Leilão'}
                      </span>
                      {im.fracionado && <span style={{ fontSize:9, fontWeight:800, background:'#fef3c7', color:'#92400e', padding:'1px 6px', borderRadius:8 }}>⚠ Fração</span>}
                      {SITUACAO_SITE[im.situacaoSite] && <span title={SITUACAO_SITE[im.situacaoSite].aviso} style={{ fontSize:9, fontWeight:800, background:'#fee2e2', color:'#991b1b', padding:'1px 6px', borderRadius:8 }}>{SITUACAO_SITE[im.situacaoSite].texto}</span>}
                    </div>

                    <div style={{ fontWeight:700, color:'#111111', fontSize: isMobile ? 14 : 12, lineHeight:1.3, overflow:'hidden', display:'-webkit-box', WebkitLineClamp:2, WebkitBoxOrient:'vertical' }}>
                      {im.titulo || 'Imóvel'}
                    </div>

                    <div style={{ fontSize:10, color:'#64748b', display:'flex', alignItems:'center', gap:3, overflow:'hidden', whiteSpace:'nowrap', textOverflow:'ellipsis' }}>
                      <MapPin size={9} style={{ flexShrink:0 }}/>{[im.bairro, im.cidade, im.estado].filter(Boolean).join(', ')||'—'}
                      {distancias[im.id] != null && (
                        <span style={{ flexShrink:0, fontSize:9, fontWeight:700, background:'#eff6ff', color:'#084BA6', borderRadius:8, padding:'1px 6px' }}>
                          {distancias[im.id]} km
                        </span>
                      )}
                    </div>

                    {im.descricao && (
                      <div style={{ fontSize:10, color:'#64748b', lineHeight:1.4, overflow:'hidden', display:'-webkit-box', WebkitLineClamp:2, WebkitBoxOrient:'vertical' }}>
                        {im.descricao}
                      </div>
                    )}

                    <div style={{ marginTop:2 }}>
                      <div style={{ fontSize:9, color:'#94a3b8', fontWeight:600, textTransform:'uppercase', letterSpacing:0.4 }}>Lance Mín.</div>
                      <div style={{ fontWeight:900, color:'#111111', fontSize: isMobile ? 18 : 15 }}>{fmtBRL(im.valorMinimo)}</div>
                      {im.valorAvaliacao>0 && (
                        <div style={{ fontSize:10, color:'#64748b' }}>Aval. {fmtBRL(im.valorAvaliacao)}</div>
                      )}
                      {/* TODAS AS PRAÇAS (05/11, dono): com 2ª praça, o card mostra as duas com a data de cada uma. */}
                      {im.valorMinimo2 > 0 && im.valorMinimo1 > 0 && im.valorMinimo2 !== im.valorMinimo1 && (
                        <div style={{ marginTop:3, display:'grid', gap:1, fontSize:10.5, lineHeight:1.35 }}>
                          <div style={{ color:'#334155' }}><b>1ª praça</b> {fmtBRL(im.valorMinimo1)}{im.dataLeilao ? ` · ${fmtData(im.dataLeilao, im.modalidade)}` : ''}</div>
                          {/* 2ª praça MAIOR que a 1ª existe (Lei 9.514: a 2ª é a dívida + despesas, que pode passar do valor do imóvel —
                              53 lotes da SITELEILOES em 06/11). Aí ela não é a oportunidade: sem verde. */}
                          <div style={{ color: im.valorMinimo2 < im.valorMinimo1 ? '#15803d' : '#334155', fontWeight: im.valorMinimo2 < im.valorMinimo1 ? 700 : 400 }}>2ª praça {fmtBRL(im.valorMinimo2)}{im.dataLeilao2 ? ` · ${fmtData(String(im.dataLeilao2).slice(0, 10), im.modalidade)}` : ''}
                            {im.valorAvaliacao > 0 && im.valorMinimo2 < im.valorAvaliacao ? ` (−${Math.round(100 * (1 - im.valorMinimo2 / im.valorAvaliacao))}%)` : ''}</div>
                        </div>
                      )}
                      {im.valorPisoProposta > 0 && im.valorPisoProposta < im.valorMinimo && (
                        <div title="Piso que o vendedor informou à plataforma (o site do leiloeiro não mostra). Ele analisa cada proposta — sem garantia de aceite; a proposta é vinculativa."
                          style={{ display:'inline-block', fontSize:10, fontWeight:800, color:'#1e3a8a', background:'#eff6ff', border:'1px solid #bfdbfe', borderRadius:6, padding:'1px 6px', marginTop:3 }}>
                          Aceita proposta · piso {fmtBRL(im.valorPisoProposta)} (−{Math.round(100 * (1 - im.valorPisoProposta / im.valorMinimo))}%)
                        </div>
                      )}
                      {/* Quem buscou para ALUGAR vê aqui a régua de 1% a.m. — ALVO, não previsão.
                          A premissa vai junto no `title`, senão o número vira número mágico. */}
                      {filtros.intencao === 'locacao' && aluguelAlvoMensal(im.valorMinimo) && (
                        <div title={`Para render ${ALUGUEL_ALVO_PCT_MES}% ao mês sobre o investido (${PREMISSAS_TEXTO}), este lote precisaria alugar por esse valor. Não é previsão de aluguel — o praticado na região sai no relatório.`}
                          style={{ fontSize:10, color:'#0D63DB', fontWeight:800, marginTop:2 }}>
                          Alvo {ALUGUEL_ALVO_PCT_MES}% a.m.: {fmtBRL(aluguelAlvoMensal(im.valorMinimo))}/mês
                        </div>
                      )}
                    </div>

                    {/* Indicadores de decisão: R$/m², disponibilidade de docs e score */}
                    {(() => {
                      const m2 = im.areaM2 > 0 && im.valorMinimo ? im.valorMinimo / im.areaM2 : null;
                      // Selo = DOCUMENTO existente, não link existente. `linkEdital` é a página
                      // do lote na maioria das fontes; quem sabe se há edital-ARQUIVO (link,
                      // anexo do leiloeiro ou nosso Storage) é a coluna mantida no banco.
                      const temEdital = !!im.temEditalDoc;
                      const temMatricula = !!im.temMatriculaDoc;
                      // COMPREI (PGFN, 13/12): o anúncio traz o NÚMERO da matrícula, nunca o documento
                      // (0 de 540 ativos). Sem aviso, o cliente clicava em Gerar e tomava recusa.
                      const compreiSemMat = im.fonte === 'COMPREI' && !temMatricula;
                      if (!m2 && !temEdital && !temMatricula && !compreiSemMat) return null;
                      return (
                        <div style={{ display:'flex', gap:4, flexWrap:'wrap', alignItems:'center' }}>
                          {m2 && <span style={{ fontSize:9, background:'#f1f5f9', color:'#475569', padding:'1px 6px', borderRadius:8, fontWeight:700 }}>R$ {Number(m2).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/m²</span>}
                          {temEdital && <span title="Edital disponível" style={{ fontSize:9, background:'#eff6ff', color:'#084BA6', padding:'1px 6px', borderRadius:8, fontWeight:700 }}>📄 Edital</span>}
                          {temMatricula && <span title="Matrícula disponível" style={{ fontSize:9, background:'#f0fdf4', color:'#15803d', padding:'1px 6px', borderRadius:8, fontWeight:700 }}>📄 Matrícula</span>}
                          {compreiSemMat && <span title="Venda direta da PGFN (Comprei): o anúncio informa só o número da matrícula. O documento é pedido ao corretor credenciado ou emitido no cartório; o relatório mercadológico só sai com ele." style={{ fontSize:9, background:'#fff7ed', color:'#c2410c', padding:'1px 6px', borderRadius:8, fontWeight:700 }}>PGFN · matrícula sob pedido</span>}
                        </div>
                      );
                    })()}

                    <div style={{ display:'flex', gap:4, flexWrap:'wrap', alignItems:'center' }}>
                      {(im.pagamento||[]).filter(Boolean).map(p => {
                        const badge = pagamentoBadge(p);
                        if (!badge) return null;
                        return (
                          <span key={p} title={`Forma de pagamento: ${badge.label}`} style={{ fontSize:9, background: badge.bg, color: badge.color, padding:'1px 6px', borderRadius:8, fontWeight:600 }}>
                            {badge.label}
                          </span>
                        );
                      })}
                      {/* Nenhuma informação de pagamento disponível */}
                      {(im.pagamento||[]).every(p => !p || !pagamentoBadge(p)) && (
                        <span style={{ fontSize:9, color:'#94a3b8', fontStyle:'italic' }}>Consultar edital</span>
                      )}
                      {im.areaM2>0 && <span style={{ fontSize:9, color:'#8b5cf6', fontWeight:700 }}>{Number(im.areaM2).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} m²</span>}
                      {(() => {
                        // A contagem diz "Encerra em N dias" — então tem que contar até o ENCERRAMENTO.
                        // Com data_leilao (o início) ela dizia "Encerra hoje" num lote aberto por 3 meses.
                        const c = contagemLeilao(im.dataFim || im.dataLeilao);
                        return c
                          ? <span title="Data do leilão" style={{ fontSize:9, fontWeight:800, background:c.bg, color:c.fg, padding:'1px 6px', borderRadius:8 }}>🗓 {c.texto}</span>
                          : <span style={{ fontSize:9, color:'#94a3b8' }}>🗓 {fmtData(im.dataFim || im.dataLeilao, im.modalidade)}</span>;
                      })()}
                      {/* 14/10 (dono): lote com praça vencida só fica na vitrine se encerrou SEM LANCE
                          confirmado — e o card tem de dizer isso, senão parece leilão em aberto. */}
                      {im.resultadoLeilao === 'sem_lance' && (
                        <span title="Apurado na página do leiloeiro: o leilão encerrou sem nenhum lance. Dá para propor compra direta." style={{ fontSize:9, fontWeight:800, background:'#f3e8ff', color:'#6d28d9', padding:'1px 6px', borderRadius:8 }}>Sem lance · aceita proposta</span>
                      )}
                    </div>

                    {(im.scoreFinanceiro !== null || im.scoreJuridico !== null) && (
                      <ScoreRisco scoreFinanceiro={im.scoreFinanceiro} scoreJuridico={im.scoreJuridico} size="sm" />
                    )}
                  </div>

                  {/* Botões */}
                  <div style={{ display:'flex', gap:6, padding:'8px 12px', borderTop:'1px solid #f1f5f9', background:'#fafafa' }}>
                    {/* 02/09 — decisão do dono: o card leva SÓ para a página do imóvel. O botão
                        "Analisar" pulava direto para o /caso (sem o cliente ter visto o lote) e
                        dava erro; o fluxo é: Ver → página do imóvel → pedir a análise de lá. */}
                    <button onClick={e=>{ e.stopPropagation(); nav('/imovel/'+im.id, { state: { imovel: im, deBusca: true } }); }}
                      style={{ flex:1, padding:'8px 4px', background:'#0D63DB', color:'white', border:'none', borderRadius:8, fontSize:11, fontWeight:700, cursor:'pointer' }}>
                      Ver o imóvel →
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Paginação */}
        {vista === 'lista' && !loading && totalPaginas > 1 && (
          <div style={{ background:'white', borderRadius:12, border:'1px solid #e2e8f0', padding:'12px 18px', display:'flex', justifyContent:'center', alignItems:'center', gap:8 }}>
            <button onClick={()=>{ const p=Math.max(1,pagina-1); setPagina(p); buscarPagina(p, filtros, sortBy, centroRaio, raioAtivo, raioKmAtivo); }} disabled={pagina===1}
              style={{ padding:'6px 14px', border:'1px solid #e2e8f0', borderRadius:7, fontWeight:700, fontSize:12, cursor:pagina===1?'not-allowed':'pointer', background:pagina===1?'#f8fafc':'white', color:pagina===1?'#cbd5e1':'#334155' }}>
              ← Anterior
            </button>
            {Array.from({length:totalPaginas},(_,i)=>i+1).filter(n=>n===1||n===totalPaginas||Math.abs(n-pagina)<=2).reduce((acc,n,idx,arr)=>{
              if(idx>0&&n-arr[idx-1]>1) acc.push('…');
              acc.push(n); return acc;
            },[]).map((n,i)=>
              n==='…' ? <span key={'e'+i} style={{color:'#94a3b8',fontSize:12}}>…</span>
              : <button key={n} onClick={()=>{ setPagina(n); buscarPagina(n, filtros, sortBy, centroRaio, raioAtivo, raioKmAtivo); }}
                  style={{ padding:'6px 11px', border:`1px solid ${n===pagina?'#0D63DB':'#e2e8f0'}`, borderRadius:7, fontWeight:700, fontSize:12, cursor:'pointer', background:n===pagina?'#0D63DB':'white', color:n===pagina?'white':'#334155' }}>
                  {n}
                </button>
            )}
            <button onClick={()=>{ const p=Math.min(totalPaginas,pagina+1); setPagina(p); buscarPagina(p, filtros, sortBy, centroRaio, raioAtivo, raioKmAtivo); }} disabled={pagina===totalPaginas}
              style={{ padding:'6px 14px', border:'1px solid #e2e8f0', borderRadius:7, fontWeight:700, fontSize:12, cursor:pagina===totalPaginas?'not-allowed':'pointer', background:pagina===totalPaginas?'#f8fafc':'white', color:pagina===totalPaginas?'#cbd5e1':'#334155' }}>
              Próxima →
            </button>
          </div>
        )}

        {/* Sem resultados */}
        {buscaFeita && !loading && totalResultados===0 && !erro && (
          <div style={{ textAlign:'center', padding:'60px 20px', background:'white', borderRadius:14, border:'1px solid #e2e8f0' }}>
            <Search size={40} color="#94a3b8" style={{ margin:'0 auto 16px' }}/>
            <h3 style={{ color:'#334155', fontWeight:800, margin:'0 0 8px' }}>Nenhum resultado</h3>
            <p style={{ color:'#94a3b8', fontSize:13, lineHeight:1.6 }}>
              Tente remover filtros ou ampliar a busca para todo o estado.
              {role === 'admin' && <><br/><strong style={{ color:'#d97706' }}>Admin:</strong> Se o banco estiver vazio, acesse <em>Admin → Scrapers → Buscar imóveis Caixa</em> para importar os dados.</>}
            </p>
          </div>
        )}
      </div>

      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
        @keyframes pulse { 0%,100% { opacity:1; } 50% { opacity:0.5; } }
      `}</style>
    </div>
    </div>
  );
}
