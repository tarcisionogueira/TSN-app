// Dados e contas do RELATÓRIO DE EXEMPLO (página pública /exemplo). Tudo fictício. Os totais são CALCULADOS aqui, para
// a página nunca mostrar soma que não fecha — conferido em scripts/testes/relatorio-exemplo.mjs.
export const EXEMPLO = {
  titulo: 'Apartamento de 68 m², 2 quartos e 1 vaga',
  resumo: 'Leilão judicial · 2ª praça · desocupado, segundo o edital',
  areaM2: 68,
  avaliacao: 400000,
  lanceMinimo: 240000,
  retornoMinimo: 0.15,
  taxas: { comissao: 0.05, itbi: 0.03, registro: 0.015, corretagem: 0.06, impostoGanho: 0.15 },
  fixos: [['Reforma', 25000], ['Condomínio em atraso', 8400], ['Condomínio e IPTU até a venda (6 meses)', 4680]],
  anuncios: [
    { onde: 'Mesma rua, 2 quartos', m2: 70, preco: 416500 },
    { onde: 'Mesmo bairro, 2 quartos', m2: 65, preco: 397800 },
    { onde: 'Mesmo bairro, com vaga', m2: 68, preco: 420240 },
    { onde: 'Mesmo bairro, reformado', m2: 72, preco: 460800 },
    { onde: 'A 600 metros, 2 quartos', m2: 66, preco: 413160 },
  ],
  documental: [
    { ok: true, titulo: 'Dono do imóvel', texto: 'A matrícula está no nome do devedor do processo.' },
    { ok: true, titulo: 'Penhora', texto: 'A única penhora é a da própria dívida que levou o imóvel a leilão. A baixa é pedida depois da arrematação.' },
    { ok: true, titulo: 'Aviso ao devedor', texto: 'O processo mostra que o devedor foi avisado da data do leilão.' },
    { ok: false, titulo: 'Condomínio em atraso', texto: 'O edital passa R$ 8.400 ao arrematante. O valor já está na conta acima.' },
    { ok: false, titulo: 'Ocupação', texto: 'O edital diz que está desocupado, mas a informação tem quatro meses. Vale confirmar no local.' },
  ],
  antesDoLance: [
    'Confirmar com o condomínio o valor atualizado da dívida.',
    'Passar no endereço para ver se o imóvel continua vazio.',
    'Tirar uma matrícula atualizada, porque a do edital tem quatro meses.',
    'Definir o lance máximo e não passar dele na hora da disputa.',
  ],
};

export function contaExemplo(e = EXEMPLO) {
  const t = e.taxas;
  const porM2 = e.anuncios.map((a) => a.preco / a.m2).sort((a, b) => a - b);
  const valorM2 = porM2[Math.floor(porM2.length / 2)]; // número ímpar de anúncios
  const valorMercado = Math.round((valorM2 * e.areaM2) / 1000) * 1000;
  const fixos = e.fixos.reduce((s, [, v]) => s + v, 0);
  const vendaLiquida = valorMercado * (1 - t.corretagem);
  const custos = [
    ['Comissão do leiloeiro (5%)', e.lanceMinimo * t.comissao],
    ['ITBI (3%)', e.lanceMinimo * t.itbi],
    ['Escritura e registro (1,5%)', e.lanceMinimo * t.registro],
    ...e.fixos,
  ];
  const proporcional = 1 + t.comissao + t.itbi + t.registro;
  const investido = e.lanceMinimo * proporcional + fixos;
  const imposto = Math.max(0, vendaLiquida - investido) * t.impostoGanho;
  const lucro = vendaLiquida - investido - imposto;
  // Lance em que o retorno, já com o imposto, é exatamente o mínimo aceito.
  const liq = 1 - t.impostoGanho;
  const investidoMax = (liq * vendaLiquida) / (liq + e.retornoMinimo);
  const lanceMaximo = Math.floor((investidoMax - fixos) / proporcional / 1000) * 1000;
  return { comparaveis: e.anuncios, valorM2, valorMercado, custos, investido, vendaLiquida, imposto, lucro, retorno: (lucro / investido) * 100, lanceMaximo };
}
