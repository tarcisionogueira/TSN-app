// PDF do "Meu Dossiê" (08/12, PPA7D): mesmo cabeçalho e mecânica dos relatórios do BidPro
// (cabecalhoBidPro + imprimirHtml). Só imprime o que o aluno preencheu; campo vazio vira "—".
import { imprimirHtml } from './pdfImprimir';
import { cabecalhoBidPro, ESTILOS_CABECALHO } from './pdfCabecalho';
import { PARTES, TIPOS_IMOVEL, FORMAS_PAGAMENTO, SAIDAS, CHECKLIST_LEILAO, ETAPAS_POS, brl } from '../utils/dossie';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const rot = (lista, v) => (Array.isArray(v) ? v : [v]).filter(Boolean).map((x) => (lista.find(([k]) => k === x) || [x, x])[1]).join(', ') || '—';
const linhas = (pares) => `<table class="t">${pares.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v === null || v === undefined || v === '' ? '—' : esc(v)}</td></tr>`).join('')}</table>`;
const TXT = {
  liquidez: { ate_3: 'Até 3 meses', '3_6': '3 a 6 meses', '6_12': '6 a 12 meses', mais_12: 'Mais de 12 meses' },
  sim_nao: { sim: 'Sim', nao: 'Não' },
  resultado: { arrematou: 'Arrematou', parou: 'Passou do limite e parou', deserto: 'Leilão deserto', nao_participou: 'Não participou' },
};

export function exportarDossiePdf({ perfil, partes, imovel, conta, resultado, lanceMax, margemMin, nome }) {
  const p2 = partes.p2 || {}; const p3 = partes.p3 || {}; const p5 = partes.p5 || {}; const p6 = partes.p6 || {};
  const cidades = (perfil.cidades_interesse || []).map((c) => `${c.cidade}/${c.uf}${c.bairros ? ` (${c.bairros})` : ''}`).join('; ');
  const sec = (n, corpo) => `<h2>Parte ${n} — ${esc(PARTES[n - 1].titulo)}</h2>${corpo}`;

  const corpo = [
    sec(1, linhas([
      ['Capital disponível', brl(perfil.capital_disponivel)], ['Capacidade de pagamento mensal', brl(perfil.capacidade_mensal)],
      ['Onde quer comprar', cidades], ['Tipo de imóvel', rot(TIPOS_IMOVEL, perfil.tipos_imovel)],
      ['Faixa de valor', `${brl(perfil.valor_compra_min)} a ${brl(perfil.valor_compra_max)}`], ['Saída pretendida', rot(SAIDAS, perfil.perfil_investidor)],
      ['Forma de pagamento', rot(FORMAS_PAGAMENTO, perfil.formas_pagamento)], ['Margem mínima', perfil.margem_minima ? `${perfil.margem_minima}%` : ''],
    ])),
    sec(2, linhas([
      ['Modalidades', rot([['judicial', 'Leilão judicial'], ['extrajudicial', 'Leilão extrajudicial'], ['venda_direta', 'Venda direta']], p2.modalidades)],
      ['Desconto mínimo', p2.desconto_min ? `${p2.desconto_min}%` : ''],
    ]) + `<table class="g"><tr><th>Candidato</th><th>Lance mínimo</th><th>Situação</th></tr>${(p2.candidatos || []).map((c) => `<tr><td>${esc(c.titulo)}</td><td>${brl(c.lance)}</td><td>${imovel?.id === c.id ? '<b>Escolhido</b>' : esc(c.motivo || '—')}</td></tr>`).join('')}</table>`),
    sec(3, linhas([
      ['Imóvel', imovel ? [imovel.titulo, imovel.endereco, imovel.cidade].filter(Boolean).join(' — ') : ''],
      ['Valor de mercado', brl(p3.valor_mercado)], ['Aluguel estimado', brl(p3.aluguel)], ['Liquidez', TXT.liquidez[p3.liquidez]],
      ['Comparáveis', p3.comparaveis], ['Estado aparente', p3.estado], ['Reforma estimada', brl(p3.reforma)], ['Ocupação', p3.ocupacao],
      ['Matrícula conferida', TXT.sim_nao[p3.matricula_conferida]], ['Edital lido', TXT.sim_nao[p3.edital_lido]],
      ['Dívidas com o arrematante', brl(p3.dividas)], ['Risco do processo', p3.risco], ['Observações jurídicas', p3.obs_juridica],
    ])),
    sec(4, linhas([
      ['Venda', brl(conta.venda)], ['Lance', brl(conta.lance)], ['Comissão', brl(resultado.comissao)], ['ITBI', brl(resultado.itbi)],
      ['Registro', brl(conta.registro)], ['Dívidas', brl(conta.dividas)], ['Advogado', brl(conta.advogado)], ['Desocupação', brl(conta.desocupacao)],
      ['Reforma', brl(conta.reforma)], ['Condomínio e IPTU até vender', brl(resultado.condominio)], ['Financiamento', brl(conta.custo_financiamento)],
      ['Total investido', brl(resultado.total)], ['Corretagem', brl(resultado.corretagem)], ['Imposto sobre o lucro', brl(resultado.imposto)],
      ['Lucro líquido', brl(resultado.lucro)], ['Margem líquida', `${resultado.margem.toFixed(1)}% (mínima ${margemMin}%)`],
      ['Lance máximo', brl(lanceMax)], ['Giro', resultado.lucroMes !== null ? `${brl(resultado.lucroMes)} por mês` : ''],
      ['À vista, logo de saída', brl(resultado.aVista)],
      ['Parcelado', `${brl(resultado.parcelado.entrada)} de saída + ${resultado.parcelado.parcelas} × ${brl(resultado.parcelado.parcela)}`],
    ])),
    sec(5, `<p class="lim">Lance máximo ${brl(lanceMax)}. Passou daqui, eu paro.</p>` + linhas([['Praça', p5.praca]])
      + `<ul class="ck">${CHECKLIST_LEILAO.map((t, i) => `<li>${p5.checklist?.[i] ? '☑' : '☐'} ${esc(t)}</li>`).join('')}</ul>`
      + linhas([['Resultado', TXT.resultado[p5.resultado]], ['Último lance', brl(p5.ultimo_lance)], ['O que aprendeu', p5.aprendizado]])),
    sec(6, `<table class="g"><tr><th>Etapa</th><th>O que fazer</th><th>Prazo</th><th>Previsto</th><th>Real</th></tr>${ETAPAS_POS.map(([k, t]) => {
      const e = p6.etapas?.[k] || {};
      return `<tr><td>${esc(t)}</td><td>${esc(e.descricao || '—')}</td><td>${esc(e.prazo || '—')}</td><td>${brl(e.custo_previsto)}</td><td>${brl(e.custo_real)}</td></tr>`;
    }).join('')}</table>` + linhas([['Venda real', brl(p6.venda_real)]])),
  ].join('');

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Dossiê de Arrematação</title><style>
    ${ESTILOS_CABECALHO}
    body{font-family:Inter,Arial,sans-serif;color:#0f172a;margin:24px;font-size:11px}
    h2{font-size:13px;margin:18px 0 6px;color:#0D2A54;border-bottom:1px solid #e2e8f0;padding-bottom:4px;page-break-after:avoid}
    table{width:100%;border-collapse:collapse;margin-bottom:6px;page-break-inside:avoid}
    .t th{text-align:left;width:38%;color:#475569;font-weight:600;padding:3px 6px;vertical-align:top}
    .t td{padding:3px 6px;white-space:pre-wrap}
    .g th,.g td{border:1px solid #e2e8f0;padding:4px 6px;text-align:left}
    .g th{background:#f8fafc}
    .lim{font-size:13px;font-weight:800;background:#0f172a;color:#fff;padding:8px 10px;border-radius:6px}
    .ck{list-style:none;padding:0;margin:6px 0} .ck li{padding:2px 0}
  </style></head><body>
  ${cabecalhoBidPro({ titulo: 'DOSSIÊ DE ARREMATAÇÃO', subtitulo: 'Pronto para Arrematar em 7 Dias', solicitante: { nome }, geradoEm: new Date().toISOString() })}
  ${corpo}
  </body></html>`;
  imprimirHtml(html, 'Dossie de Arrematacao');
}
