/**
 * ROTEADOR DE E-MAIL COM ANEXO (02/12, arena do dono: "o e-mail com documento deve ir sozinho para o lugar certo").
 *
 * Função PURA: não lê banco nem rede. Quem chama (webhook/cron/backfill) monta a `prova` com o que JÁ consultou e
 * recebe a decisão. Assim a mesma regra roda no Edge, no cron Node e no ensaio em seco sobre dado real, e o teste
 * (scripts/testes/roteador-anexos.mjs) prova cada ramo sem tocar em nada.
 *
 * REGRA DE OURO: o destino só é aceito com PROVA QUE NÓS EMITIMOS — nunca pelo texto livre do e-mail.
 *   1. `jaNoLote`     → o ramo do leiloeiro (documentos+<token>@ ou assunto do pedido) já gravou no lote. Nada a fazer.
 *   2. `tokenCaso`    → o destinatário traz um token de caso nosso (juridico+/casodoc+) que existe no banco.
 *   3. `fio`          → é resposta a um e-mail que NÓS mandamos (email_caixa.resposta_de → caso_emails_enviados), e o
 *                       assunto da resposta ainda cita o imóvel do nosso envio. Medido em 02/12: o fio do "Apoio
 *                       jurídico" levou 9 respostas do escritório ao lote certo — e UMA ("LINHA DE FINANCE…") veio no
 *                       mesmo fio com outro assunto. Fio sem o imóvel no assunto vai para TRIAGEM com o candidato.
 *   Sem prova → TRIAGEM (visível, nunca some). Remetente na lista de ruído → RUIDO (visível e reversível).
 * Selo do domínio (DKIM/SPF) reprovado derruba qualquer prova para TRIAGEM: endereço forjado não grava nada.
 */

const WEBMAIL = /@(gmail|googlemail|hotmail|outlook|live|yahoo|ymail|uol|bol|terra|icloud|me|aol|ig|globo)\.(com|com\.br|br)$/i;

export const normalizarAssunto = (t) => String(t || '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/^(\s*(re|res|enc|fw|fwd|rv|tr)\s*:\s*)+/i, '')
  .replace(/\s+/g, ' ').trim();

// O imóvel que o NOSSO assunto cita: o que vem depois do travessão ("Apoio jurídico — APTO EM PORTO ALEGRE").
export function imovelDoAssunto(assuntoNosso) {
  const a = normalizarAssunto(assuntoNosso);
  const i = a.search(/\s[—–-]\s/);
  return (i >= 0 ? a.slice(i + 3) : a).trim();
}

export function seloReprovado(aut) {
  if (!aut || typeof aut !== 'object') return false; // sem selo lido não é prova de fraude; quem decide é a prova
  return aut.dkim === 'fail' && aut.spf === 'fail';
}

/**
 * @param {object} email  { de_email, assunto, autenticacao, interno:boolean }
 * @param {object} prova  { jaNoLote?, tokenCaso?: {caso_id}, fio?: {assunto, imovel_id, caso_id}, ruido?: boolean }
 * @returns {{status:'ja_roteado'|'destinado'|'triagem'|'ruido', destino?:{tipo:'lote'|'caso', id:string}, regra:string, motivo:string, candidato?:object}}
 */
export function rotearEmailComAnexo(email = {}, prova = {}) {
  if (prova.jaNoLote) return { status: 'ja_roteado', regra: 'leiloeiro', motivo: 'anexos já gravados no lote pelo ramo do pedido de documento' };
  if (prova.ruido) return { status: 'ruido', regra: 'lista_ruido', motivo: 'remetente/categoria na lista de ruído (reversível)' };
  if (email.interno) return { status: 'triagem', regra: 'interno', motivo: 'remetente interno encaminhando anexo: a equipe diz para onde vai' };
  if (seloReprovado(email.autenticacao)) return { status: 'triagem', regra: 'selo', motivo: 'DKIM e SPF reprovados: remetente não comprovado' };

  if (prova.tokenCaso?.caso_id) {
    return { status: 'destinado', destino: { tipo: 'caso', id: prova.tokenCaso.caso_id }, regra: 'token_caso', motivo: 'token de caso emitido por nós' };
  }

  const fio = prova.fio;
  if (fio && (fio.caso_id || fio.imovel_id)) {
    const destino = fio.caso_id ? { tipo: 'caso', id: fio.caso_id } : { tipo: 'lote', id: fio.imovel_id };
    const imovel = imovelDoAssunto(fio.assunto);
    const resposta = normalizarAssunto(email.assunto);
    if (imovel.length >= 8 && resposta.includes(imovel.slice(0, 40))) {
      return { status: 'destinado', destino, regra: 'fio', motivo: 'resposta a e-mail nosso, assunto cita o mesmo imóvel' };
    }
    return { status: 'triagem', regra: 'fio_assunto_diferente', candidato: destino, motivo: 'veio no fio de um envio nosso, mas o assunto mudou — confirmar' };
  }

  const webmail = WEBMAIL.test(String(email.de_email || ''));
  return { status: 'triagem', regra: 'sem_prova', motivo: webmail ? 'webmail sem fio nosso: não casa por domínio' : 'nenhuma prova nossa (token ou fio)' };
}

// Anexo que NÃO é documento: logotipo/assinatura colado no e-mail. Medido em 02/12: a resposta automática da Zuk
// gravou 4 PNG de 13–16 KB com nome de hash como "documento do lote". Imagem pequena não é foto de matrícula.
export function anexoEhEnfeite({ nome, content_type, tamanho_bytes }) {
  const img = /^image\//i.test(content_type || '') || /\.(png|jpe?g|gif|webp)$/i.test(nome || '');
  if (!img) return false;
  if (/^image\d*\.(png|jpe?g|gif)$/i.test(nome || '')) return true; // image001.png do Outlook
  return Number.isFinite(tamanho_bytes) && tamanho_bytes < 60 * 1024;
}
