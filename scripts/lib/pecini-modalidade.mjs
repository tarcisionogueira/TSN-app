/**
 * Modalidade do lote na plataforma DefaultClean (Pecini, Sublime, PW) — lida SÓ do corpo do lote.
 *
 * POR QUE EXISTE (29/11, #410). A regra antiga testava `/(?<!extra)judicial/` na PÁGINA INTEIRA, e toda página
 * dessa plataforma tem o filtro do menu "Tipo de leilão Judicial Extrajudicial Particular Venda direta" e o rodapé
 * "Site homologado pelo Tribunal de Justiça de São Paulo". Resultado medido: 687 de 687 lotes ativos (PECINI 40,
 * PW 628, SUBLIME 19) gravados como `judicial` — inclusive venda de credor fiduciário ("Credora Fiduciária:
 * MONTANTE…", "Vendedora: CASHME…"), que é extrajudicial e tem regra de arrematação diferente.
 *
 * O corpo do lote vai de "Cód do leilão" até "Documentos"/"Fale com o especialista". Dentro dele:
 *   - judicial: número de processo CNJ, vara, exequente/executado, juízo, penhora;
 *   - extrajudicial: credor/credora fiduciária, vendedor(a), Lei 9.514, consolidação da propriedade, comitente;
 *   - venda direta: só quando o corpo diz e não há nenhum dos dois sinais acima.
 * Sem sinal nenhum: 'extrajudicial' (o padrão que o coletor já usava) — e NUNCA por causa do menu.
 */
// Número CNJ só conta ROTULADO como o processo do leilão ("Número do Processo: 1011256-69.2014.8.26.0506", Sublime).
// Solto, é aviso de risco: "constam ações judiciais envolvendo o imóvel: 1002745-17.2026.8.13.0056" (Pecini 10767, CashMe).
const RE_CNJ = /processo\s*(?:n[ºo°.]?\s*)?:?\s*\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}/i;
const RE_JUDICIAL = /\b(?:vara\b|exequente|executad[oa]s?\b|ju[íi]zo\b|ju[íi]z(?:a)?\s+(?:de\s+direito|federal)|penhora|hasta\s+p[úu]blica|cumprimento\s+de\s+senten[çc]a)/i;
const RE_EXTRA = /\b(?:credor[a]?\s+fiduci[áa]ri[oa]|fiduci[áa]ri[oa]|aliena[çc][ãa]o\s+fiduci[áa]ria|vendedor[a]?\s*:|lei\s*(?:n[ºo°.]?\s*)?9\.?514|consolida[çc][ãa]o\s+da\s+propriedade|comitente\s*:|leil[ãa]o\s+extrajudicial)/i;

export function corpoDoLote(txt) {
  const s = String(txt || '');
  // Âncora no CÓDIGO do lote ("Cód do leilão: 2026.12.0013/014"), com o número: o formulário de busca do menu tem um
  // campo "Código do leilão" sem número, e começar ali trazia o filtro "Tipo de leilão Judicial…" para dentro do corpo.
  // O código pode ter letras antes do número ("CEF0058/0226/366", PW/Caixa).
  const ini = s.search(/C[óo]d(?:igo)?\.?\s+do\s+leil[ãa]o\s*:?\s*[A-Z]{0,6}\d/i);
  // Sem o código do lote não há corpo confiável: devolver a página inteira traria o menu de volta.
  if (ini < 0) return '';
  // Teto de 6.000 caracteres: a página da PW lista os OUTROS lotes do leilão antes de "Documentos" (80 mil chars
  // medidos) — e o texto de um vizinho judicial não pode decidir a modalidade deste.
  const resto = s.slice(ini, ini + 6000);
  const fim = resto.search(/\bDocumentos\b|Fale com o especialista|Site homologado/i);
  return fim > 0 ? resto.slice(0, fim) : resto;
}

export function modalidadeDoCorpo(txt) {
  const corpo = corpoDoLote(txt);
  // Ordem (29/11): sinal FORTE de cada lado primeiro; o número de processo sozinho só decide no fim. Os lotes da
  // CashMe (leilão 2026.12.0013, "Vendedora: CASHME…") citam "ações judiciais envolvendo o imóvel: 1002745-17.2026…"
  // — o processo é um risco do imóvel, não a natureza do leilão.
  if (RE_JUDICIAL.test(corpo)) return 'judicial';
  if (RE_EXTRA.test(corpo)) return 'extrajudicial';
  if (RE_CNJ.test(corpo)) return 'judicial';
  if (/venda\s+direta/i.test(corpo)) return 'venda_direta';
  return 'extrajudicial';
}
