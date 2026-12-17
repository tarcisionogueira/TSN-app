// Fila de envio da equipe (16/12): recusa definitiva não fica tentando; opt-out e janela fechada nunca enviam.
import assert from 'node:assert/strict';
import { entregarFilaEquipe, entregarMensagemEquipe } from '../../api/_wa-envio-equipe.js';

function fakeSb({ conv, ja = null }) {
  const patches = [];
  const sb = async (method, path, body) => {
    if (path.startsWith('rpc/wa_envio_equipe_pegar')) return [{ id: 7, chamado_id: 'c1', mensagem_id: 'm1', pedir_ligacao: true, tentativas: 1 }];
    if (path.startsWith('chamados_mensagens')) return [{ id: 'm1', conteudo: 'Olá!', autor_tipo: 'atendente' }];
    if (path.startsWith('wa_conversas')) return conv ? [conv] : [];
    if (path.startsWith('wa_mensagens')) return ja ? [ja] : [];
    if (method === 'PATCH' && path.startsWith('wa_envio_equipe')) { patches.push(body); return [{ id: 7 }]; }
    throw new Error(`inesperado: ${method} ${path}`);
  };
  return { sb, patches };
}

const velho = new Date(Date.now() - 30 * 3600e3).toISOString();
{ const { sb, patches } = fakeSb({ conv: { telefone: '5500', canal: 'oficial', ultima_msg_deles_em: velho, chamado_id: 'c1' } });
  process.env.WA_TOKEN ||= 'x'; process.env.WA_PHONE_NUMBER_ID ||= 'x';
  const r = await entregarFilaEquipe({}, sb);
  assert.equal(r[0].status, 'falhou');
  assert.match(patches[0].erro, /^fora_janela/, 'janela fechada é recusa definitiva, nunca envio');
}
{ const { sb } = fakeSb({ conv: { telefone: '5500', canal: 'oficial', ultima_msg_deles_em: new Date().toISOString(), optout_em: new Date().toISOString() } });
  const r = await entregarMensagemEquipe({ chamadoId: 'c1', mensagemId: 'm1' }, sb);
  assert.equal(r.codigo, 'optout');
}
{ const { sb } = fakeSb({ conv: null });
  const r = await entregarMensagemEquipe({ chamadoId: 'c1', mensagemId: 'm1' }, sb);
  assert.equal(r.codigo, 'sem_conversa');
}
console.log('ok — fila de envio da equipe: janela fechada, opt-out e sem conversa não enviam e não ficam tentando');
