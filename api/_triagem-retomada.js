/**
 * TRIAGEM DE RETOMADA — veículo que está (ou pode estar) com o executado: dá para arrematar? (06/12, pedido do dono)
 *
 * "quais critérios poderia um carro com o executado ser viável arrematar? se identificarmos isso e a IA triar esses
 *  carros, podemos incluir um filtro específico para esses carros e trazê-los também e descrever a situação no relatório."
 *
 * Divisão de trabalho (de propósito):
 *  · a IA só EXTRAI fatos do texto do lote e dos documentos (edital, auto de penhora, laudo), e para cada fato cita o
 *    trecho que o prova;
 *  · `validarFatos` confere que o trecho citado EXISTE no texto enviado — fato sem prova vira "não sei", nunca "sim"
 *    (a forma nº 10 do CLAUDE.md: um número plausível que mede outra coisa);
 *  · `notaDaRetomada` aplica uma régua FIXA e auditável. Mudar o critério = mudar este arquivo + o teste
 *    (scripts/testes/triagem-retomada.mjs), não o prompt.
 *
 * Funções puras, sem rede: o cron (api/triagem-retomada-cron.js) faz o I/O.
 */

export const MESES_VISTORIA_RECENTE = 18;
export const DESCONTO_MIN_NOTA_A = 0.40;      // lance mínimo ≤ 60% da FIPE: sobra para guincho, oficial e meses de espera
const MAX_CHARS_DOC = 12000;                  // documento curto (auto de penhora, laudo) vai inteiro
const MAX_CHARS_TOTAL = 20000;

const DOC_UTIL = /(penhora|avalia|laudo|mandado|certid|auto\b|edital|termo de dep|dep[óo]sito)/i;
const DOC_INUTIL = /(curr[íi]culo|cartilha|manual|regulamento do site|termos de uso|pol[íi]tica)/i;

/** Anexos na ordem de leitura: o que é do BEM (penhora, laudo) antes do edital do evento; inúteis fora. */
export function anexosParaLer(anexos) {
  const lista = Array.isArray(anexos) ? anexos.filter((a) => a && typeof a.url === 'string' && /^https?:\/\//.test(a.url)) : [];
  const rotulo = (a) => `${a.nome || ''} ${a.tipo || ''} ${a.url}`;
  const peso = (a) => {
    const r = rotulo(a);
    if (/penhora|avalia|laudo|mandado|termo de dep/i.test(r)) return 0;
    if (/edital/i.test(r)) return 1;
    return 2;
  };
  return lista
    .filter((a) => !DOC_INUTIL.test(rotulo(a)))
    .filter((a) => DOC_UTIL.test(rotulo(a)) || /\.pdf(\?|$)/i.test(a.url))
    .sort((a, b) => peso(a) - peso(b))
    .slice(0, 3);
}

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ');

/** Âncoras do lote dentro de um edital de vários lotes, da mais forte para a mais fraca. */
export function ancorasDoVeiculo(v) {
  const out = [];
  const placa = String(v.placa || '').replace(/[^A-Za-z0-9]/g, '');
  if (placa.length >= 7) out.push(placa);
  if (v.chassi && String(v.chassi).length >= 8) out.push(String(v.chassi));
  if (v.renavam && String(v.renavam).length >= 9) out.push(String(v.renavam));
  const m = String(v.titulo || '').match(/([A-Z]{3})[\s-]?(\d[A-Z0-9]\d{2})/i);
  if (m) out.push(m[1] + m[2]);
  return [...new Set(out)];
}

/** Recorte do documento que fala DESTE lote. Documento curto vai inteiro; longo, a janela em volta da âncora. */
export function trechoDoDocumento(texto, v) {
  const t = String(texto || '').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (t.length <= MAX_CHARS_DOC) return { texto: t, como: 'inteiro' };
  const tn = norm(t);
  for (const a of ancorasDoVeiculo(v)) {
    // placa no texto pode vir "ABC-1D23" ou "ABC 1D23": procura sem separador também
    const alvo = norm(a);
    let i = tn.indexOf(alvo);
    if (i < 0 && alvo.length === 7) {
      const re = new RegExp(`${alvo.slice(0, 3)}[\\s.-]?${alvo.slice(3)}`);
      const m = tn.match(re);
      if (m) i = m.index;
    }
    if (i >= 0) {
      const ini = Math.max(0, i - 3500), fim = Math.min(t.length, i + 5500);
      return { texto: `${t.slice(0, 1500)} […] ${t.slice(ini, fim)}`, como: `ancora:${a}` };
    }
  }
  return null;   // edital longo sem o lote achado: não manda texto de OUTRO lote para a IA
}

export const SYSTEM_TRIAGEM = `Você é um analista de leilões judiciais de veículos no Brasil. Leia o texto do lote e dos documentos e EXTRAIA fatos sobre a POSSE do veículo. Não opine sobre preço.
Regras:
- Use SOMENTE o que está escrito. Se o texto não diz, responda "incerto"/null/false.
- Para cada fato afirmado, copie em "prova_*" um trecho LITERAL e curto (até 160 caracteres) do texto que o comprova. Sem trecho literal, não afirme.
- Responda APENAS um objeto JSON, sem comentários, sem markdown.`;

export function montarPedidoTriagem(v, blocos) {
  const cab = [
    `Veículo: ${[v.marca, v.modelo, v.ano_modelo || v.ano_fabricacao].filter(Boolean).join(' ') || v.titulo || ''}`,
    v.placa ? `Placa: ${v.placa}` : '', v.cidade ? `Cidade do leilão: ${v.cidade}/${v.estado || ''}` : '',
  ].filter(Boolean).join('\n');
  let total = 0;
  const partes = [];
  for (const b of blocos) {
    const resto = MAX_CHARS_TOTAL - total;
    if (resto < 500) break;
    const txt = b.texto.slice(0, resto);
    total += txt.length;
    partes.push(`### ${b.rotulo}\n${txt}`);
  }
  const user = `${cab}

${partes.join('\n\n')}

Devolva este JSON:
{
  "localizado": "sim" | "nao" | "incerto",            // o bem foi encontrado/visto e há onde buscá-lo?
  "prova_localizado": string | null,
  "endereco_do_bem": string | null,                  // onde o veículo está (rua/cidade), se informado
  "depositario": "executado" | "terceiro" | "credor" | "leiloeiro" | "deposito_publico" | "nao_informado",
  "prova_depositario": string | null,
  "data_vistoria_ou_avaliacao": "AAAA-MM" | null,      // a mais recente em que alguém VIU o bem (penhora, avaliação, constatação)
  "prova_vistoria": string | null,
  "entrega_forcada_prevista": boolean,               // o texto prevê mandado de entrega/remoção/apreensão se o depositário não entregar?
  "prova_entrega": string | null,
  "alienacao_fiduciaria": boolean,                   // há alienação fiduciária/financiamento sobre o veículo?
  "prova_alienacao": string | null,
  "restricao_furto_roubo": boolean,
  "prova_furto": string | null,
  "parado_ha_anos": boolean,                         // o texto diz que o veículo está sem circular/parado há anos?
  "prova_parado": string | null,
  "situacao": string                                 // 2 a 3 frases, em português simples, para o comprador: onde o carro está, com quem, o que o edital prevê para a entrega
}`;
  return { system: SYSTEM_TRIAGEM, user };
}

/** Extrai o JSON da resposta (aceita cercas ```json). null se não houver JSON válido. */
export function lerJsonResposta(texto) {
  const s = String(texto || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const i = s.indexOf('{'), f = s.lastIndexOf('}');
  if (i < 0 || f <= i) return null;
  try { return JSON.parse(s.slice(i, f + 1)); } catch { return null; }   // padrao-ok: JSON inválido É a resposta (null)
}

const DEPOSITARIOS = new Set(['executado', 'terceiro', 'credor', 'leiloeiro', 'deposito_publico', 'nao_informado']);

/** Confere cada fato contra o texto enviado. Prova que não está no texto = o fato não foi provado. */
export function validarFatos(bruto, textoFonte) {
  const fonte = norm(textoFonte);
  const provado = (p) => {
    const q = norm(p).replace(/[“”"«»]/g, '').replace(/\.{3}|…/g, ' ').trim();
    if (q.length < 8) return false;
    if (fonte.includes(q)) return true;
    // a IA às vezes junta dois pedaços; aceita se o primeiro e o último terço existem
    const a = q.slice(0, Math.floor(q.length / 3)), z = q.slice(-Math.floor(q.length / 3));
    return a.length >= 8 && fonte.includes(a) && fonte.includes(z);
  };
  const b = bruto && typeof bruto === 'object' ? bruto : {};
  const semProva = [];
  const fato = (campo, valor, prova, padrao) => {
    if (valor === padrao || valor == null) return padrao;
    if (provado(prova)) return valor;
    semProva.push(campo);
    return padrao;
  };
  const loc = ['sim', 'nao', 'incerto'].includes(b.localizado) ? b.localizado : 'incerto';
  const dep = DEPOSITARIOS.has(b.depositario) ? b.depositario : 'nao_informado';
  const data = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(b.data_vistoria_ou_avaliacao || '')) ? b.data_vistoria_ou_avaliacao : null;
  const fatos = {
    localizado: fato('localizado', loc, b.prova_localizado, 'incerto'),
    endereco_do_bem: typeof b.endereco_do_bem === 'string' && b.endereco_do_bem.trim().length >= 5 ? b.endereco_do_bem.trim().slice(0, 200) : null,
    depositario: fato('depositario', dep, b.prova_depositario, 'nao_informado'),
    data_vistoria_ou_avaliacao: fato('data_vistoria_ou_avaliacao', data, b.prova_vistoria, null),
    entrega_forcada_prevista: fato('entrega_forcada_prevista', b.entrega_forcada_prevista === true || null, b.prova_entrega, false) === true,
    alienacao_fiduciaria: fato('alienacao_fiduciaria', b.alienacao_fiduciaria === true || null, b.prova_alienacao, false) === true,
    restricao_furto_roubo: fato('restricao_furto_roubo', b.restricao_furto_roubo === true || null, b.prova_furto, false) === true,
    parado_ha_anos: fato('parado_ha_anos', b.parado_ha_anos === true || null, b.prova_parado, false) === true,
  };
  // endereço só vale se aparece no texto (cidade ou rua)
  if (fatos.endereco_do_bem && !fonte.includes(norm(fatos.endereco_do_bem).slice(0, 12))) { semProva.push('endereco_do_bem'); fatos.endereco_do_bem = null; }
  const provas = {};
  for (const k of ['prova_localizado', 'prova_depositario', 'prova_vistoria', 'prova_entrega', 'prova_alienacao', 'prova_furto', 'prova_parado']) {
    if (typeof b[k] === 'string' && provado(b[k])) provas[k] = b[k].slice(0, 200);
  }
  const situacao = typeof b.situacao === 'string' ? b.situacao.trim().slice(0, 600) : '';
  return { fatos: { ...fatos, provas, sem_prova: semProva }, situacao };
}

function mesesDesde(aaaamm, agora) {
  const [a, m] = String(aaaamm).split('-').map(Number);
  const d = new Date(agora);
  return (d.getUTCFullYear() - a) * 12 + (d.getUTCMonth() + 1 - m);
}

/**
 * A régua (dono, 06/12). C = não vale a pena / não dá para afirmar que dá; B = viável com ressalvas; A = bom candidato.
 * `emPatio` sinaliza o achado inverso: o documento diz que o bem está com leiloeiro/depósito público (devia aparecer).
 */
export function notaDaRetomada(fatos, v, agora = Date.now()) {
  const motivos = [];
  const fipe = Number(v.valor_fipe) || 0, lance = Number(v.valor_minimo) || 0;
  const desconto = fipe > 0 && lance > 0 ? 1 - lance / fipe : null;
  const emPatio = fatos.depositario === 'leiloeiro' || fatos.depositario === 'deposito_publico';

  if (fatos.restricao_furto_roubo) motivos.push('restrição de furto/roubo');
  if (fatos.alienacao_fiduciaria) motivos.push('alienação fiduciária (arremata-se direitos; o credor tem preferência)');
  if (fatos.localizado === 'nao') motivos.push('bem não localizado');
  if (motivos.length) return { nota: 'C', motivos, emPatio, desconto };

  if (fatos.localizado !== 'sim' && !emPatio) motivos.push('localização do bem não comprovada no texto');
  if (!fatos.endereco_do_bem && !emPatio) motivos.push('sem endereço de onde o bem está');
  const vistoMeses = fatos.data_vistoria_ou_avaliacao ? mesesDesde(fatos.data_vistoria_ou_avaliacao, agora) : null;
  const vistoRecente = vistoMeses != null && vistoMeses <= MESES_VISTORIA_RECENTE;
  if (fatos.parado_ha_anos && !vistoRecente) motivos.push('parado há anos, sem vistoria recente');
  if (motivos.length) return { nota: 'C', motivos, emPatio, desconto };

  const aFavor = [];
  if (vistoRecente) aFavor.push(`visto há ${vistoMeses} mês(es)`); else motivos.push('sem vistoria/avaliação recente');
  if (fatos.entrega_forcada_prevista) aFavor.push('edital prevê entrega forçada');
  if (fatos.depositario !== 'executado' && fatos.depositario !== 'nao_informado') aFavor.push(`depositário: ${fatos.depositario.replace('_', ' ')}`);
  if (!fatos.entrega_forcada_prevista && (fatos.depositario === 'executado' || fatos.depositario === 'nao_informado')) motivos.push('com o executado e sem previsão de entrega forçada');
  if (desconto != null && desconto >= DESCONTO_MIN_NOTA_A) aFavor.push(`${Math.round(desconto * 100)}% abaixo da FIPE`);
  else motivos.push(desconto == null ? 'sem FIPE para medir a margem' : `desconto de ${Math.round(desconto * 100)}% não paga a retomada`);

  const nota = vistoRecente && (fatos.entrega_forcada_prevista || !['executado', 'nao_informado'].includes(fatos.depositario))
    && desconto != null && desconto >= DESCONTO_MIN_NOTA_A ? 'A' : 'B';
  return { nota, motivos: nota === 'A' ? aFavor : [...aFavor.map((x) => `+ ${x}`), ...motivos], emPatio, desconto };
}
