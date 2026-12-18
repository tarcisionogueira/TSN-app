/**
 * DOSSIÊ DE ARREMATAÇÃO (08/12, PPA7D) — regras puras, sem rede: usadas pela página "Meu Dossiê" e
 * pelo cartão "Tarefa da aula". Especificação: documento "Dossiê de Arrematação — PPA7D".
 *
 * Parte 1 = perfil de investidor (colunas de `perfis`). Partes 2–6 = `dossie_arrematacao.partes`.
 * A calculadora reproduz a conta do exemplo de Hortolândia do documento (conferida em
 * scripts/testes/dossie.mjs): total investido R$ 197.901,45 · lucro líquido R$ 61.921,27 · margem 31,3%.
 */
import { linhasAnaliseTecnica, maiorReforma, NAO_INFORMADO } from '../lib/analise-tecnica.js';

// Parte técnica (17/12, Aula 4): o que o aluno leva da análise técnica do lote, com os mesmos textos do relatório.
// `teto` vem da conta do próprio Dossiê (tetoReformaDossie), com a margem mínima que o aluno escolheu.
export function linhasTecnicasDossie(analise, teto = null) {
  if (!analise) return [];
  const m = new Map(linhasAnaliseTecnica(analise));
  const l = (k) => [k, m.get(k)];
  return [l('Idade'), l('Ano de construção'), l('Metragem construída'), l('Padrão'), l('Data das fotos'), l('Nível de intervenção'),
    ['Teto de reforma', teto === null ? `${NAO_INFORMADO}. Preencha o valor de mercado e o lance` : teto > 0 ? `até ${brl(teto)}; acima disso a obra não faz sentido` : 'não cabe reforma: a conta já fica abaixo da sua margem mínima mesmo sem obra'],
    l('Prazo da obra'), l('Precisa de profissional')];
}

export const PARTES = [
  { n: 1, titulo: 'Perfil de operação', aulas: [1], rotuloAula: 'Aula 1' },
  { n: 2, titulo: 'Critérios de busca e garimpo', aulas: [2], rotuloAula: 'Aula 2' },
  { n: 3, titulo: 'Análise do imóvel', aulas: [3, 4, 5], rotuloAula: 'Aulas 3 a 5' },
  { n: 4, titulo: 'Planejamento financeiro e lance máximo', aulas: [6], rotuloAula: 'Aula 6' },
  { n: 5, titulo: 'Dia do leilão', aulas: [7], rotuloAula: 'Aula 7' },
  { n: 6, titulo: 'Depois do leilão', aulas: [7], rotuloAula: 'Aula 7' },
];

/** Parte do Dossiê que a aula N preenche (Aula 7 → Parte 5; a 6 é a continuação). */
export function parteDaAula(n) {
  const p = PARTES.find((x) => x.aulas.includes(Number(n)));
  return p ? p.n : null;
}

/** Parte liberada = a primeira aula dela já existe no curso. */
export function parteLiberada(n, totalAulas) {
  const p = PARTES.find((x) => x.n === n);
  return !!p && Number(totalAulas) >= p.aulas[0];
}

// Mesmo vocabulário de `imoveis_leilao.tipo`: a IA filtra o acervo direto por estes valores.
export const TIPOS_IMOVEL = [
  ['apartamento', 'Apartamento'], ['casa', 'Casa'], ['terreno', 'Terreno'],
  ['comercial', 'Comercial ou galpão'], ['rural', 'Rural'],
];
export const FORMAS_PAGAMENTO = [
  ['a_vista', 'À vista'], ['financiado', 'Financiado'], ['parcelado_judicial', 'Parcelado judicial'],
];
// Mesmos valores de `perfis.perfil_investidor` (a IA já lê estes).
export const SAIDAS = [
  ['revenda', 'Revenda'], ['locacao', 'Locação'], ['uso_proprio', 'Uso próprio'], ['incorporacao', 'Incorporação'],
];
export const MARGEM_SUGERIDA = 30;
// Mesmas opções da triagem (TriagemPerfil.jsx): a IA do e-mail de oportunidades lê estes valores.
export const PRAZO_LANCE = [
  ['30d', 'Nos próximos 30 dias'], ['3m', 'Em até 3 meses'], ['6m', 'Em até 6 meses'],
  ['estudando', 'Ainda estou estudando'], ['ja_opero', 'Já dou lances com frequência'],
];
export const PREOCUPACOES = [
  ['dividas_documentacao', 'Dívidas e documentação'], ['ocupado', 'Imóvel ocupado'],
  ['perder_dinheiro', 'Perder dinheiro'], ['calcular_lucro', 'Calcular se vale a pena'],
  ['tempo', 'Falta de tempo'], ['nenhuma', 'Nenhuma — já opero com segurança'],
];
/** Colunas de `perfis` que a Parte 1 lê e grava (margem e capacidade mensal entram na Parte 4). */
export const CAMPOS_PERFIL = ['capital_disponivel', 'cidades_interesse', 'tipos_imovel', 'perfil_investidor',
  'formas_pagamento', 'primeiro_lance_prazo', 'preocupacoes', 'capacidade_mensal', 'margem_minima'];

const temNum = (v) => v !== null && v !== undefined && v !== '' && Number(v) > 0;
const temLista = (v) => Array.isArray(v) && v.length > 0;

/** Perfil (Parte 1): % preenchido e o que falta, na ordem da aula. Só o que a IA usa para escolher imóveis. */
export function progressoPerfil(p) {
  const itens = [
    ['o capital disponível', temNum(p?.capital_disponivel)],
    ['onde quer comprar', temLista(p?.cidades_interesse)],
    ['o tipo de imóvel', temLista(p?.tipos_imovel)],
    ['a saída pretendida', !!p?.perfil_investidor],
    ['a forma de pagamento', temLista(p?.formas_pagamento)],
    ['quando pretende dar o lance', !!p?.primeiro_lance_prazo],
    ['o que mais te preocupa', temLista(p?.preocupacoes)],
  ];
  const ok = itens.filter(([, v]) => v).length;
  return { pct: Math.round((ok / itens.length) * 100), falta: itens.filter(([, v]) => !v).map(([k]) => k) };
}

export const CHECKLIST_LEILAO = [
  'Cadastro aprovado no site do leiloeiro, com documentos enviados',
  'Edital relido: data, horário, praça (1º ou 2º leilão), forma de pagamento e prazo',
  'Dinheiro da entrada, da comissão e do ITBI disponível no prazo do edital',
  'Lance máximo anotado e combinado com sócio ou família',
  'Lance inicial e incremento de lance definidos',
  'Internet e computador testados; site do leiloeiro aberto com antecedência',
  'Depois do leilão: resultado anotado',
];

export const ETAPAS_POS = [
  ['pagamento', 'Pagamento e documentos', 'Guias pagas, carta ou auto de arrematação, ITBI'],
  ['registro', 'Registro', 'Arrematação registrada na matrícula'],
  ['posse', 'Posse', 'Imóvel desocupado ou imissão na posse'],
  ['preparacao', 'Preparação', 'Reforma concluída'],
  ['saida', 'Saída', 'Vendido, alugado ou em uso'],
];

/** % de uma parte 2–6, pelo que o aluno decide nela (o que o sistema preenche não conta). */
export function progressoParte(n, partes, imovelId) {
  const d = partes?.[`p${n}`] || {};
  let itens = [];
  if (n === 2) itens = [temLista(d.candidatos), !!imovelId];
  if (n === 3) itens = [temNum(d.valor_mercado), !!d.liquidez, !!d.ocupacao];
  if (n === 4) itens = [temNum(d.venda), temNum(d.lance)];
  if (n === 5) itens = [...CHECKLIST_LEILAO.map((_, i) => !!d.checklist?.[i]), !!d.resultado];
  if (n === 6) itens = ETAPAS_POS.map(([k]) => !!d.feitas?.[k]);
  if (!itens.length) return 0;
  return Math.round((itens.filter(Boolean).length / itens.length) * 100);
}

export function statusDe(pct) {
  if (!pct) return 'nao_iniciada';
  return pct >= 100 ? 'concluida' : 'em_andamento';
}

// ── Calculadora (Parte 4) ──────────────────────────────────────────────────────────────────────────
const n0 = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

// Mesma premissa do relatório mercadológico (calcularMetricasCenario em utils/calculos.js): para vender mais rápido,
// a venda é o valor de mercado menos 10%; quem compra para morar não vende, então não tem desconto. Vale só quando o
// aluno não digitou a venda na Parte 4: o que ele digita lá já é o preço que pretende pedir.
export const DESCONTO_VENDA_PCT = 10;
export function vendaPretendida(mercado, saida) {
  if (!(n0(mercado) > 0)) return null;
  return saida === 'uso_proprio' ? n0(mercado) : Math.round(n0(mercado) * (1 - DESCONTO_VENDA_PCT / 100));
}

/** A conta da aula para UM lance. Percentuais em %, valores em R$. */
export function calcularOperacao(c, lance = c.lance) {
  const L = n0(lance);
  const comissao = (L * n0(c.comissao_pct)) / 100;
  const itbi = (L * n0(c.itbi_pct)) / 100;
  const meses = n0(c.meses);
  const condominio = n0(c.condominio_mensal) * meses;
  const total = L + comissao + itbi + n0(c.registro) + n0(c.dividas) + n0(c.advogado)
    + n0(c.desocupacao) + n0(c.reforma) + condominio + n0(c.custo_financiamento);
  const venda = n0(c.venda);
  const corretagem = (venda * n0(c.corretagem_pct)) / 100;
  const lucroBruto = venda - corretagem - total;
  const imposto = lucroBruto > 0 ? (lucroBruto * n0(c.imposto_pct)) / 100 : 0;
  const lucro = lucroBruto - imposto;
  const margem = total > 0 ? (lucro / total) * 100 : 0;
  // Saída de caixa imediata: lance (ou entrada) + o que se paga junto com ele.
  const custosNaHora = comissao + itbi + n0(c.registro) + n0(c.advogado);
  const entrada = (L * n0(c.entrada_pct || 25)) / 100;
  const parcelas = Math.max(1, n0(c.parcelas || 30));
  return {
    lance: L, comissao, itbi, condominio, total, venda, corretagem, lucroBruto, imposto, lucro, margem,
    lucroMes: meses > 0 ? lucro / meses : null,
    aVista: L + custosNaHora,
    parcelado: { entrada: entrada + custosNaHora, parcela: (L - entrada) / parcelas, parcelas },
  };
}

/** Maior lance com margem >= mínima (busca binária: a margem cai conforme o lance sobe). */
export function lanceMaximo(c, margemMin) {
  const alvo = n0(margemMin);
  if (!(n0(c.venda) > 0)) return null;
  let lo = 0; let hi = n0(c.venda);
  if (calcularOperacao(c, lo + 1).margem < alvo) return null; // nem um lance simbólico fecha a conta
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (calcularOperacao(c, mid).margem >= alvo) lo = mid; else hi = mid;
  }
  return Math.floor(lo / 100) * 100; // arredonda para baixo, em centenas: o limite não pode passar
}

/** Até quanto investir em reforma sem a margem cair abaixo da mínima do aluno. null = falta venda ou lance; 0 = não cabe. */
export function tetoReformaDossie(c, margemMin) {
  if (!(n0(c.venda) > 0) || !(n0(c.lance) > 0)) return null;
  return maiorReforma((r) => calcularOperacao({ ...c, reforma: r }).margem >= n0(margemMin), n0(c.venda)) || 0;
}

export const brl = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? '—'
  : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 2 }));
