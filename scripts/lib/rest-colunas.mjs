/**
 * Colunas citadas em consulta PostgREST montada À MÃO: `perfis?id=eq.${x}&select=nome,email`.
 *
 * POR QUE EXISTE (23/12). O verificador de schema só lia `.from('x').select('...')`. As rotas de `api/` quase sempre
 * montam a URL na mão, e ali `perfis.email` (coluna que nunca existiu) passou em três rotas: o agendamento com analista
 * quebrava, o aviso de assessoria concluída nunca saía e a exportação LGPD ia sem o titular.
 *
 * Conservador de propósito, como o resto da trava: o que vem de variável, embed (`caso(nome)`) ou json path não é lido.
 */
const OPERADOR = /^(?:not\.)?(?:eq|neq|gt|gte|lt|lte|like|ilike|is|in|cs|cd|ov|fts|plfts|match|imatch)\b/;
const RESERVADO = new Set(['select', 'order', 'limit', 'offset', 'or', 'and', 'on_conflict', 'columns']);
const NOME = /^[a-z_][a-z0-9_]*$/;
const VAR = '\u00a7';

/** Troca `${...}` por um marcador, de dentro para fora (aceita interpolação aninhada). */
function semInterpolacao(linha) {
  let antes;
  let s = linha;
  do { antes = s; s = s.replace(/\$\{[^{}]*\}/g, VAR); } while (s !== antes);
  return s;
}

/** Separa por vírgula só no nível de fora dos parênteses. */
function itens(lista) {
  const out = []; let nivel = 0; let atual = '';
  for (const c of lista) {
    if (c === '(') nivel++;
    if (c === ')') nivel--;
    if (c === ',' && nivel === 0) { out.push(atual); atual = ''; } else atual += c;
  }
  return nivel === 0 ? [...out, atual] : [];
}

/** `apelido:coluna::tipo->json` → `coluna`; null quando é embed, `*`, agregação ou variável. */
function coluna(item) {
  if (item.includes('(')) return null;
  const nome = item.trim().replace(/::.*$/, '').replace(/->.*$/, '').replace(/^[^:]*:/, '');
  return NOME.test(nome) && nome !== 'count' ? nome : null;
}

/** @returns {{tabela:string, coluna:string, linha:number}[]} */
export function colunasRest(fonte) {
  const refs = [];
  const linhas = fonte.split('\n');
  const marcada = (t) => /\/\/\s*(schema|padrao)-ok:\s*\S/.test(t || '');
  linhas.forEach((bruta, i) => {
    if (!bruta.includes('?') || /^\s*(\/\/|\*|\/\*)/.test(bruta)) return;
    if (marcada(bruta) || marcada(linhas[i - 1])) return;
    const s = semInterpolacao(bruta);
    for (const m of s.matchAll(/(?:^|[`'"/])([a-z_][a-z0-9_]*)\?([^`'"\s]+)/g)) {
      const vistas = new Set();
      for (const par of m[2].split('&')) {
        const corte = par.indexOf('=');
        if (corte < 1) continue;
        const chave = par.slice(0, corte); const valor = par.slice(corte + 1);
        let cols = [];
        if (chave === 'select') cols = itens(valor).map(coluna);
        else if (chave === 'order') cols = valor.split(',').map((x) => coluna(x.split('.')[0]));
        else if (!RESERVADO.has(chave) && NOME.test(chave) && OPERADOR.test(valor)) cols = [chave];
        for (const c of cols) if (c) vistas.add(c);
      }
      for (const c of vistas) refs.push({ tabela: m[1], coluna: c, linha: i + 1 });
    }
  });
  return refs;
}
