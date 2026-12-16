/**
 * LINK INDIVIDUAL DA SALA (16/12, dono: "já temos o nome e telefone; colocar para informar apenas o nome e cruzar com as
 * conversas"). Cada pessoa recebe /palestra/<codigo>; api/sala.js anota a abertura e leva à sala com utm_content=<codigo>.
 * A sala devolve os UTMs no relatório de participantes: dá para saber quem é quem mesmo que ela peça só o nome.
 */
import { randomBytes } from 'node:crypto';

const SITE = 'https://www.bidprobrasil.com.br';
export const RE_CODIGO = /^[0-9a-f]{10}$/;

/** A sala com o código da pessoa, sem perder os parâmetros que ela já tem. Puro. */
export function salaComCodigo(sala, codigo) {
  const u = new URL(sala);
  for (const [k, v] of [['utm_source', 'whatsapp'], ['utm_medium', 'link_individual'], ['utm_campaign', 'palestra'], ['utm_content', codigo]]) u.searchParams.set(k, v);
  return u.toString();
}

/** O link da pessoa; se não der para criar, o link geral da sala: identificar é secundário, entrar é o que importa. */
export async function linkIndividual({ sb, telefone, marca, sala }) {
  try {
    const r = await sb('POST', 'wa_sala_links?on_conflict=telefone,marca&select=codigo', { codigo: randomBytes(5).toString('hex'), telefone, marca, sala }, 'resolution=ignore-duplicates,return=representation');
    const codigo = r?.[0]?.codigo
      || (await sb('GET', `wa_sala_links?telefone=eq.${encodeURIComponent(telefone)}&marca=eq.${encodeURIComponent(marca)}&select=codigo`))?.[0]?.codigo;
    if (codigo) return `${SITE}/palestra/${codigo}`;
    console.error('[sala-link] código não criado; vai o link geral:', String(telefone).slice(-4));
  } catch (e) { console.error('[sala-link] vai o link geral:', String(telefone).slice(-4), e?.message || e); }
  return sala;
}
