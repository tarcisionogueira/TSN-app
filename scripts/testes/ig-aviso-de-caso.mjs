// Aviso no celular do dono: sai só para quem questiona um caso, cabe na notificação e nunca some calado.
import { deveAvisar, montarAviso, avisarAnaliseDeCaso, TELA } from '../../api/_ig-aviso.js';

let ok = 0, falhas = 0;
const checa = (nome, c) => { if (c) { ok++; console.log(`  ✓ ${nome}`); } else { falhas++; console.error(`  ✗ ${nome}`); } };
const linha = { classe: 'analise_de_caso', acao: 'rascunho', origem: 'comentario', mid_origem: 'c_1', texto_sugerido: 'Não, terreno não tem liquidez imediata. '.repeat(6) };
const item = { username: 'sonia', texto: 'Esse terreno tem liquidez imediata nesse valor? '.repeat(8) };
const sb = async () => [{ id: 'adm' }];

checa('caso questionado avisa', deveAvisar(linha));
checa('"quero" e elogio não avisam', !deveAvisar({ ...linha, classe: 'quer_link' }) && !deveAvisar({ ...linha, classe: 'elogio' }));
checa('janela perdida não avisa', !deveAvisar({ ...linha, acao: 'perdido' }));
const a = montarAviso({ linha, item });
checa('cabe nos 180 caracteres da notificação', a.body.length <= 180);
checa('traz quem, o comentário e a sugestão', a.title.includes('@sonia') && a.body.includes('liquidez') && a.body.includes('Sugestão:'));
checa('abre a caixa do Instagram', a.url === TELA);
checa('sem sugestão, diz que não há', montarAviso({ linha: { ...linha, texto_sugerido: null }, item }).body.includes('Sem sugestão'));

const alertas = [];
const alerta = async (x) => { alertas.push(x); return { registrado: true }; };
checa('chegou no celular: não duplica na central', await avisarAnaliseDeCaso({ linha, item, sb }, { push: async () => ({ enviados: 1 }), alerta }) === 'celular' && !alertas.length);
checa('nenhum aparelho: vai para a central', await avisarAnaliseDeCaso({ linha, item, sb }, { push: async () => ({ enviados: 0 }), alerta }) === 'central' && alertas.length === 1);
const quebra = async () => { throw new Error('fora'); };
checa('push quebrado: vai para a central', await avisarAnaliseDeCaso({ linha, item, sb }, { push: quebra, alerta }) === 'central');
checa('tudo fora: não derruba o cron', await avisarAnaliseDeCaso({ linha, item, sb: quebra }, { push: quebra, alerta: quebra }) === 'nenhum');
checa('outra classe não faz nada', await avisarAnaliseDeCaso({ linha: { ...linha, classe: 'outro' }, item, sb }, { push: quebra, alerta: quebra }) === null);

console.log(`\n${falhas ? '✗' : '✓'} ${ok}/${ok + falhas}`);
process.exit(falhas ? 1 : 0);
