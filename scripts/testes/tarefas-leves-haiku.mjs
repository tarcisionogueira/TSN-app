// Tarefas leves no Haiku 5.5 (25/12): quem usa o modelo novo desliga o raciocínio (senão a resposta vem vazia ou cortada), a conta
// de custo aplica a faixa cara, e as conferências de documento e KYC continuam no modelo de antes.
import { readFileSync } from 'node:fs';
import { MODELO_LEVE, SEM_RACIOCINIO, reservaBarata } from '../../api/_claude.js';
import { custoMicro } from '../../api/_uso.js';
import { ferramentaBusca, parametrosDoModelo } from '../../api/_busca-modelo.js';

let falhas = 0;
const checa = (nome, ok, extra = '') => { console.log(`${ok ? '✓' : '✗'} ${nome}${ok ? '' : ` ${extra}`}`); if (!ok) falhas++; };
const ler = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

checa('modelo leve é o Haiku 5.5, sem raciocínio', MODELO_LEVE === 'claude-haiku-5-5' && SEM_RACIOCINIO.thinking.type === 'disabled');
for (const f of ['admin-chat', 'caso-andamento-cnj', 'caso-documentos-cron', 'financiamento-ia', 'gerar-contrato', 'radar-editais-cron', '_curadoria']) {
  const src = ler(`api/${f}.js`);
  const chamadas = (src.match(/model: (MODELO_LEVE|MODELO_RESUMO|CURADORIA_MODELO)\b/g) || []).length;
  const desligadas = (src.match(/model: \w+, \.\.\.SEM_RACIOCINIO/g) || []).length;
  checa(`${f}: toda chamada desliga o raciocínio (${desligadas}/${chamadas})`, chamadas > 0 && chamadas === desligadas);
}
checa('contrato por IA desliga o raciocínio só no modelo leve', /model: MODEL, \.\.\.\(MODEL === MODELO_LEVE \? SEM_RACIOCINIO : \{\}\)/.test(ler('api/gerar-contrato-ia.js')));
checa('iaTexto com Claude primeiro também usa o modelo leve', /anthropicFetch\(reservaBarata\(options\)/.test(ler('api/_claude.js')));
const c = JSON.parse(reservaBarata({ body: JSON.stringify({ model: 'claude-haiku-4-5-20251001', max_tokens: 1000, messages: [{ role: 'user', content: 'x' }] }) }).body);
checa('conversão dá folga de tamanho', c.model === MODELO_LEVE && c.max_tokens === 1400 && c.thinking.type === 'disabled', JSON.stringify(c));

for (const f of ['validar-selfie', 'verificar-identidade-kyc', '_kyc-match', 'validar-anexos-arremate']) checa(`${f} segue no modelo de antes`, /claude-haiku-4-5/.test(ler(`api/${f}.js`)));

checa('custo na faixa comum', custoMicro('claude-haiku-5-5', 100000, 1000) === 10500, custoMicro('claude-haiku-5-5', 100000, 1000));
checa('custo acima de 100 mil tokens é 5x', custoMicro('claude-haiku-5-5', 200000, 1000) === 102500, custoMicro('claude-haiku-5-5', 200000, 1000));
checa('Haiku 4.5 não tem faixa cara', custoMicro('claude-haiku-4-5', 150000, 1000) === 155000);

checa('busca: Haiku 5.5 usa a ferramenta básica', ferramentaBusca('claude-haiku-5-5', 6).type === 'web_search_20250305');
checa('busca: raciocínio desligado só no 5.5', parametrosDoModelo('claude-haiku-5-5').thinking?.type === 'disabled' && !Object.keys(parametrosDoModelo('claude-sonnet-4-6')).length && !Object.keys(parametrosDoModelo('claude-haiku-4-5')).length);
for (const f of ['api/_busca-com-prova.js', 'api/gerar-analise.js']) checa(`${f} aplica os parâmetros do modelo`, /model: degrau\.model, \.\.\.parametrosDoModelo\(degrau\.model\)/.test(ler(f)));

console.log(falhas ? `\n${falhas} falha(s)` : '\ntudo certo');
process.exit(falhas ? 1 : 0);
