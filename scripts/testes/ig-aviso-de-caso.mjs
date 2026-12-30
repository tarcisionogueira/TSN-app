// Aviso no celular do dono: sai para quem questiona um caso ou espera resposta, cabe na notificação e nunca some calado.
import { tipoDeAviso, pedeResposta, montarAviso, avisarComentario, TELA } from '../../api/_ig-aviso.js';

let ok = 0, falhas = 0;
const checa = (nome, c) => { if (c) { ok++; console.log(`  ✓ ${nome}`); } else { falhas++; console.error(`  ✗ ${nome}`); } };
const linha = { classe: 'analise_de_caso', acao: 'rascunho', origem: 'comentario', mid_origem: 'c_1', texto_sugerido: 'Não, terreno não tem liquidez imediata. '.repeat(6) };
const item = { username: 'sonia', texto: 'Esse terreno tem liquidez imediata nesse valor? '.repeat(8) };
const sb = async () => [{ id: 'adm' }];

const tipo = (texto, extra = {}) => tipoDeAviso({ ...linha, classe: 'outro', ...extra }, { texto });
checa('caso questionado avisa', tipoDeAviso(linha, item) === 'caso');
checa('janela perdida, DM e spam não avisam', !tipo('Quero', { acao: 'perdido' }) && !tipo('Quero', { origem: 'dm' }) && !tipo('Quero', { classe: 'spam', acao: 'ignorar' }));
checa('elogio não avisa', !tipo('Ótima dica 👏', { classe: 'elogio' }));
checa('classe de interesse avisa', tipo('Links', { classe: 'quer_link' }) === 'interesse');
for (const t of ['Sim', 'SIM!!!!!!🫵', 'Simmmmm', 'Quero', 'Gostaria de ter mais informações', 'Onde ???? Gostaria de um em Goiânia', 'Sim conpraria  sim financiado',
  'Fica em q cidade', 'me ajuda compra um cassa de leilao', 'Compro só se for em João Pessoa', '@tarcisionogueiraleiloes como funciona']) checa(`avisa: ${t}`, pedeResposta(t));
for (const t of ['😂😂', 'Verdade .', 'Leilão', 'Assim fica difícil', 'Não quero', 'Eu kkkkk', '@outra_pessoa onde?', '@tarcisionogueiraleiloes Entendi, obrigada.',
  'Dá pra criar valor com compra bem feita']) checa(`não avisa: ${t}`, !pedeResposta(t));
const interesse = montarAviso({ linha: { ...linha, classe: 'outro', texto_sugerido: '🔥' }, item: { username: 'rita', texto: 'Sim' } });
checa('interesse: diz que espera resposta e não sugere só emoji', interesse.title.includes('espera sua resposta') && !interesse.body.includes('🔥'));
const a = montarAviso({ linha, item });
checa('cabe nos 180 caracteres da notificação', a.body.length <= 180);
checa('traz quem, o comentário e a sugestão', a.title.includes('@sonia') && a.body.includes('liquidez') && a.body.includes('Sugestão:'));
checa('abre a caixa do Instagram', a.url === TELA);
checa('sem sugestão, diz que não há', montarAviso({ linha: { ...linha, texto_sugerido: null }, item }).body.includes('Sem sugestão'));

const alertas = [];
const alerta = async (x) => { alertas.push(x); return { registrado: true }; };
checa('chegou no celular: não duplica na central', await avisarComentario({ linha, item, sb }, { push: async () => ({ enviados: 1 }), alerta }) === 'celular' && !alertas.length);
checa('nenhum aparelho: vai para a central', await avisarComentario({ linha, item, sb }, { push: async () => ({ enviados: 0 }), alerta }) === 'central' && alertas.length === 1);
const quebra = async () => { throw new Error('fora'); };
checa('push quebrado: vai para a central', await avisarComentario({ linha, item, sb }, { push: quebra, alerta }) === 'central');
checa('tudo fora: não derruba o cron', await avisarComentario({ linha, item, sb: quebra }, { push: quebra, alerta: quebra }) === 'nenhum');
checa('outra classe não faz nada', await avisarComentario({ linha: { ...linha, classe: 'elogio' }, item, sb }, { push: quebra, alerta: quebra }) === null);

console.log(`\n${falhas ? '✗' : '✓'} ${ok}/${ok + falhas}`);
process.exit(falhas ? 1 : 0);
