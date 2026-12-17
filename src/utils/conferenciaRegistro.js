/**
 * CONFERÊNCIA DO REGISTRO (17/12, dono): antes de protocolar no cartório, cruzar o que o cartório PEDE com o que
 * JÁ temos, para (1) não pedir ao cliente o que já está no sistema, (2) não mandar ao cartório o que ele não usa e
 * (3) não deixar passar o que volta como exigência. Regra pura, sem IA e sem custo — roda a cada render.
 *
 * O caso que originou (arremate judicial em Feira de Santana): o checklist dava VERDE no título com só o AUTO de
 * arrematação (o cartório registra a CARTA — CPC art. 901 §2º), pré-marcava 4 comprovantes de pagamento (um JPEG,
 * que a ONR recusa) e o comprovante de residência, e pedia "certidão de casamento OU nascimento" com CNH de duas
 * pessoas anexadas — o que já diz que é casal e que a certidão é a de CASAMENTO.
 */

export const ITENS_REGISTRO = [
  { k: 'titulo', grupo: 'imovel', rotulo: 'Título de aquisição', desc: 'Carta de arrematação (judicial), escritura ou contrato do banco', tipos: ['carta_arrematacao', 'auto_arrematacao', 'escritura', 'contrato_banco'], obrig: true, envia: true },
  { k: 'itbi', grupo: 'imovel', rotulo: 'Guia do ITBI paga', desc: 'Guia e comprovante de pagamento', tipos: ['itbi'], obrig: true, envia: true },
  { k: 'matricula', grupo: 'imovel', rotulo: 'Matrícula', desc: 'Para conferência; o cartório do registro é o mesmo da matrícula', tipos: ['matricula'], obrig: false, envia: false, porqueNao: 'o cartório já tem a matrícula; serve só para conferência' },
  { k: 'pagamento', grupo: 'imovel', rotulo: 'Comprovante de pagamento da arrematação', desc: 'Quitação ou guias pagas', tipos: ['comprovante_pagamento', 'boleto_aquisicao', 'comprovante_parcela'], obrig: false, envia: false, porqueNao: 'o cartório não pede; a carta já atesta o pagamento' },
  { k: 'identidade', grupo: 'pessoal', rotulo: 'Documento com foto e CPF', desc: 'RG ou CNH (e CPF, se não constar)', tipos: ['pessoal_rg_cnh', 'pessoal_cpf'], obrig: true, envia: true },
  { k: 'estado_civil', grupo: 'pessoal', rotulo: 'Certidão de casamento ou nascimento', desc: 'Estado civil do adquirente', tipos: ['pessoal_certidao'], obrig: true, envia: true },
  { k: 'residencia', grupo: 'pessoal', rotulo: 'Comprovante de residência', desc: '', tipos: ['pessoal_comprovante_residencia'], obrig: false, envia: false, porqueNao: 'o cartório não pede para registrar' },
  { k: 'procuracao', grupo: 'pessoal', rotulo: 'Procuração', desc: 'Se o adquirente for representado', tipos: ['pessoal_procuracao'], obrig: false, envia: true },
];

const TITULO_REGISTRAVEL = ['carta_arrematacao', 'escritura', 'contrato_banco'];
const ehPdf = (n) => /\.(pdf|p7s)$/i.test(String(n || ''));

// Documento classificado como "outro" cujo NOME sugere um item da lista: só dica, nunca conta como presente
// (o nome engana; quem confirma é a equipe, reclassificando na aba Documentos).
const DICAS_NOME = [
  { k: 'titulo', re: /carta.{0,6}arremat|auto.{0,10}(arremat|positivo)/i },
  { k: 'itbi', re: /\bitbi\b|imposto.{0,15}transmiss/i },
  { k: 'estado_civil', re: /certid.{0,25}(casament|nasciment)|casamento|pacto.{0,12}antenupcial/i },
  { k: 'procuracao', re: /procura[cç][aã]o/i },
];

/**
 * @param {{ docs: Array<{id,tipo,nome}>, pessoais: Array<{id,tipo,nome}> }} p
 * @returns {{ linhas, faltam, avisos, pedirCliente, observacao, selecaoPadrao }}
 */
// Documento que veio da pasta do CASO (e-mail do jurídico) entra no lote como `documento_caso`, com o tipo que a IA
// leu no começo da descrição ("carta_arrematacao · ..."). Sem isto, a carta recebida por e-mail em 26/11 (Feira de
// Santana) ficava invisível para a conferência e o registro pedia de novo um documento que já tínhamos.
const TIPOS_DO_CASO = ['carta_arrematacao', 'auto_arrematacao', 'itbi', 'matricula', 'comprovante_pagamento', 'escritura', 'contrato_banco'];
function tipoReal(d) {
  if (d?.tipo !== 'documento_caso') return d;
  const t = String(d.descricao || '').split(' · ')[0].trim();
  return TIPOS_DO_CASO.includes(t) ? { ...d, tipo: t } : d;
}

export function conferirRegistro({ docs: docsBrutos = [], pessoais = [] } = {}) {
  const docs = docsBrutos.map(tipoReal);
  const avisos = [];
  const identidades = pessoais.filter((d) => d.tipo === 'pessoal_rg_cnh');
  const casal = identidades.length >= 2;

  const linhas = ITENS_REGISTRO.map((it) => {
    const fonte = it.grupo === 'imovel' ? docs : pessoais;
    const achados = fonte.filter((d) => it.tipos.includes(d.tipo));
    const linha = { ...it, achados, ok: achados.length > 0, motivo: '', dicas: [] };

    if (it.k === 'titulo' && achados.length && !achados.some((d) => TITULO_REGISTRAVEL.includes(d.tipo))) {
      linha.ok = false;
      linha.motivo = 'Só há o AUTO de arrematação. O cartório registra a CARTA de arrematação, expedida pela vara (no parcelado, depois da quitação ou com hipoteca). Peça a carta ao juízo e anexe como "Carta de arrematação".';
    }
    if (it.k === 'estado_civil') {
      linha.rotulo = casal ? 'Certidão de casamento' : it.rotulo;
      if (casal) linha.desc = `Há documento de ${identidades.length} pessoas: vale a de CASAMENTO, e o pacto antenupcial se o regime não for comunhão parcial`;
    }
    if (!linha.ok) {
      const outros = fonte.filter((d) => (d.tipo === 'outro' || d.tipo === 'pessoal_outro'));
      const re = DICAS_NOME.find((x) => x.k === it.k)?.re;
      if (re) linha.dicas = outros.filter((d) => re.test(d.nome || '') || re.test(d.descricao || ''));
    }
    return linha;
  });

  // Seleção padrão: só o que o cartório usa, em PDF, sem repetir arquivo de mesmo nome.
  const selecaoPadrao = {};
  const notas = {};
  const vistos = new Set();
  for (const l of linhas) {
    for (const d of l.achados) {
      const chave = String(d.nome || '').trim().toLowerCase();
      let vai = l.envia;
      if (vai && l.k === 'titulo' && d.tipo === 'auto_arrematacao' && l.achados.some((x) => TITULO_REGISTRAVEL.includes(x.tipo))) { vai = false; notas[d.id] = 'a carta já basta'; }
      if (vai && !ehPdf(d.nome) && !ehPdf(d.storage_path)) { vai = false; notas[d.id] = 'não é PDF: a ONR recusa (converta antes)'; }
      if (vai && chave && vistos.has(chave)) { vai = false; notas[d.id] = 'repetido'; }
      if (!l.envia) notas[d.id] = l.porqueNao;
      if (vai) vistos.add(chave);
      selecaoPadrao[d.id] = vai;
    }
  }

  const faltam = linhas.filter((l) => l.obrig && !l.ok);
  for (const l of faltam) avisos.push({ nivel: 'falta', texto: l.motivo || `Falta: ${l.rotulo}.` });
  for (const l of linhas) if (l.dicas.length) avisos.push({ nivel: 'dica', texto: `${l.rotulo}: talvez esteja em "${l.dicas.map((d) => d.nome).join('", "')}", classificado como Outro. Confira e reclassifique.` });
  const naoVao = Object.entries(selecaoPadrao).filter(([, v]) => !v).length;
  if (naoVao) avisos.push({ nivel: 'info', texto: `${naoVao} documento(s) ficaram desmarcados porque o cartório não usa, estão repetidos ou não são PDF. Dá para marcar à mão.` });

  const pedirCliente = faltam.filter((l) => l.grupo === 'pessoal').map((l) => [l.tipos[0], l.rotulo]);
  const observacao = casal && pedirCliente.some(([t]) => t === 'pessoal_certidao')
    ? 'A certidão é a de casamento; se o regime não for comunhão parcial de bens, mande também a escritura do pacto antenupcial.'
    : '';

  return { linhas, faltam, avisos, pedirCliente, observacao, selecaoPadrao, notas };
}
