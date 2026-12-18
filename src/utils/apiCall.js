import { supabase, emSimulacao } from './supabase';
import { registrarEvento } from './tracker.js';
import { renovarSessao } from '../lib/sessao-expirada';

// COMANDO UMA VEZ SÓ (30/10, dono: "deve registrar apenas 1x o comando"). Duas defesas aqui:
//  1) Pedido IDÊNTICO em voo (mesmo método, rota e corpo) não sai de novo: quem pedir enquanto o
//     primeiro não voltou recebe a MESMA resposta (clonada). Pega o segundo clique dado depois da
//     trava de clique duplo (src/utils/cliqueUnico.js) e chamadas repetidas pelo próprio código.
//  2) Todo comando leva `x-pedido-id` sorteado por chamada: se a rede/navegador reenviar o mesmo
//     pedido (caso do e-mail de 30/10 — um clique, dois pedidos, 16 s depois), as rotas que
//     enviam/cobram/gastam reconhecem o número e não refazem (api/_pedido-unico.js).
//     A renovação de sessão (401) chama apiCall de novo → número novo, de propósito: o 1º pedido
//     foi recusado na porta, não executou nada.
const emVoo = new Map();
const novoPedidoId = () => (globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}-${Math.random().toString(36).slice(2, 14)}`);

/**
 * Wrapper para fetch das APIs internas.
 * Injeta automaticamente o token de autenticação do usuário logado.
 */
export function apiCall(path, options = {}, _jaRenovou = false) {
  const metodo = String(options.method || 'GET').toUpperCase();
  const mutacao = metodo !== 'GET' && metodo !== 'HEAD';
  // Só dá para comparar corpo de texto (JSON); FormData/Blob seguem sem a trava 1.
  const chave = mutacao && !_jaRenovou && (options.body == null || typeof options.body === 'string')
    ? `${metodo} ${path} ${options.body || ''}` : null;
  if (chave && emVoo.has(chave)) {
    try { registrarEvento('comando_repetido', { alvo: String(path).split('?')[0].slice(0, 120), detalhe: 'pedido idêntico em voo — não reenviado' }); } catch { /* ignora */ }
    return emVoo.get(chave).then(r => r.clone());
  }
  const p = apiCallUmaVez(path, options, _jaRenovou);
  if (!chave) return p;
  emVoo.set(chave, p);
  const solta = () => { emVoo.delete(chave); };
  p.then(solta, solta);
  return p.then(r => r.clone());
}

async function apiCallUmaVez(path, options = {}, _jaRenovou = false) {
  // SIMULAÇÃO TAMBÉM É SÓ LEITURA NAS ROTAS /api (30/10, arena do painel). A trava de supabase.js
  // cobre o banco, mas aqui o pedido sai com o token REAL do admin: um "Gerar relatório" simulando
  // o Explorador gastava IA/Bright Data de verdade e gravava na conta do admin. GET passa (leitura);
  // o resto é barrado antes da rede, com o motivo dito na tela.
  const metodo = String(options.method || 'GET').toUpperCase();
  if (metodo !== 'GET' && metodo !== 'HEAD' && emSimulacao()) {
    console.warn('[simulação] chamada BLOQUEADA (modo só-visualização):', metodo, String(path).split('?')[0]);
    return new Response(JSON.stringify({ error: 'Modo simulação: esta ação fica bloqueada (só visualização). Saia da simulação para executar de verdade.', simulacao: true }),
      { status: 403, headers: { 'Content-Type': 'application/json' } });
  }
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;

  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (metodo !== 'GET' && metodo !== 'HEAD' && !headers['x-pedido-id']) headers['x-pedido-id'] = novoPedidoId();

  const rota = String(path).split('?')[0].slice(0, 120);
  let res;
  try {
    res = await fetch(path, { ...options, headers });
  } catch (e) {
    // Falha de REDE (offline/timeout/DNS) lançava antes de qualquer registro → o catch do
    // chamador engolia e o Cliente 360 nunca via. Registra e RE-LANÇA (contrato inalterado).
    try { registrarEvento('api_falha_rede', { alvo: rota, detalhe: String(e?.message || e).slice(0, 120) }); } catch { /* ignora */ }
    // 18/08: a mensagem que sobe daqui é EXIBIDA ao cliente — `Checkout.jsx` tem 7 telas de
    // erro que imprimem `e.message` direto. Quem tentou assinar o Top2 quatro vezes entre
    // 06 e 17/08 leu, na tela de pagamento, o texto do NAVEGADOR: "Failed to fetch". Sem
    // idioma, sem causa, sem próximo passo — e seguiu Explorador.
    // A causa era dele (extensão que substitui `window.fetch`; mesmo fenômeno já
    // diagnosticado em 08/08 e descrito em `reportarErro.js`), mas a mensagem é NOSSA:
    // não conseguimos consertar a extensão, e conseguimos dizer o que fazer.
    // O erro original vai em `cause` — nada se perde para quem depurar.
    //
    // SÓ falha de rede de verdade. `fetch` também rejeita quando a requisição é ABORTADA:
    // `AbortSignal.timeout` é usado em /api/proximidades-imovel (35 s) e em
    // /api/gerar-contrato-ia (180 s). Ali o servidor está lento, não inalcançável — mandar
    // o cliente "desativar o bloqueador" seria trocar uma mensagem inútil por uma ERRADA,
    // que é pior. Rede caída chega como TypeError; abort/timeout, como DOMException.
    const ehRede = e instanceof TypeError && e?.name !== 'AbortError' && e?.name !== 'TimeoutError';
    if (!ehRede) throw e;
    throw Object.assign(
      new Error('Não conseguimos falar com o servidor. Verifique sua conexão e, se você usa bloqueador de anúncios ou extensões de privacidade, desative para este site e tente de novo.'),
      { cause: e, falhaDeRede: true },
    );
  }
  // 401 = O SERVIDOR NÃO RECONHECEU A SESSÃO — e isso vinha chegando ao cliente como "nada
  // aconteceu" (09/09). O token do Supabase tem validade curta: numa aba aberta há horas,
  // `getSession()` devolve o que está guardado e o servidor recusa. O clique em "Gerar
  // relatório" virava um 401, o corpo dizia só "Não autorizado", e nenhuma linha era criada no
  // banco — do lado de cá, um botão que não faz nada; do lado de lá, nenhum rastro de que
  // alguém tentou. Aqui a sessão é RENOVADA uma vez e a chamada repetida; só se ainda assim
  // falhar é que desistimos, e aí com uma frase que diz o que fazer em vez de um jargão.
  // Uma tentativa só, de propósito: 401 em cadeia com re-tentativa em cadeia é laço infinito.
  let motivoRenovacao = '';
  if (res.status === 401 && !_jaRenovou) {
    let renovou = false;
    // Mesmo renovador das telas (src/lib/sessao-expirada.js): nunca lança e sempre devolve o
    // motivo — sem ele, "não renovou" fica indistinguível de "não havia o que renovar".
    const r = await renovarSessao(supabase);
    renovou = r.ok; motivoRenovacao = r.motivo || '';
    if (renovou) return apiCall(path, options, true);
  }
  if (res.status === 401) {
    // O EVENTO PRECISA SOBREVIVER À MORTE DA SESSÃO. `api_erro` de quem não está autenticado é
    // descartado pelo /api/track fora das rotas públicas — ou seja, a única falha que a gente
    // mais precisa ver é justamente a que o coletor se recusa a gravar. `sessao_expirada` é
    // aceito sem exigir rota pública, por isso existe como tipo próprio.
    try { registrarEvento('sessao_expirada', { alvo: rota, detalhe: `HTTP 401 tinhaToken=${token ? 1 : 0} retentado=${_jaRenovou ? 1 : 0}${motivoRenovacao ? ` renovacao=${motivoRenovacao}` : ''}` }); } catch { /* ignora */ }
    let doServidor = '';
    try { const b = await res.clone().json(); doServidor = String(b?.error || ''); } catch { /* corpo não-JSON */ }
    const generico = !doServidor || /^n[ãa]o autorizado$/i.test(doServidor) || /^acesso negado$/i.test(doServidor);
    return new Response(JSON.stringify({
      error: generico
        ? 'Sua sessão expirou. Entre na sua conta de novo e repita a ação — nada foi cobrado.'
        : doServidor,
      sessaoExpirada: true,
    }), { status: 401, headers: { 'Content-Type': 'application/json' } });
  }
  // Diagnóstico (Cliente 360): registra falhas de API sem alterar o retorno.
  if (!res.ok) {
    // 17/12: com o MOTIVO do servidor (só o campo `error`/`motivo`, nunca o corpo inteiro). O 400 do checkout de um comprador
    // ficou só como "HTTP 400" e não deu para saber se era validade, CEP ou WhatsApp. As mensagens de erro do servidor não
    // carregam dado de cartão (camposCartao em api/asaas.js) — mesmo assim corta em 120.
    let motivo = '';
    try { const b = await res.clone().json(); motivo = String(b?.error || '') + (b?.motivo ? ` · ${b.motivo}` : ''); } catch { /* corpo não-JSON */ }
    try { registrarEvento('api_erro', { alvo: rota, detalhe: `HTTP ${res.status}${motivo ? ` ${motivo}` : ''}`.slice(0, 140) }); } catch { /* ignora */ }
  } else if (/gerar-analise|gerar-documental|gerar-laudo|indice-mercado|indice-consulta/.test(rota)) {
    // RESULTADO das ações-chave: um 200 pode vir "vazio" (mercadoVazio) ou com erro no corpo — o
    // dono quer o clique E o DESFECHO. Espia o corpo por CLONE (não consome o retorno do chamador),
    // só nessas rotas (baixa frequência) para não pesar. Best-effort.
    try {
      const b = await res.clone().json();
      if (b && (b.error || b.mercadoVazio || b.motivo === 'sem_amostras' || b.mapeado === false)) {
        registrarEvento('api_vazio', { alvo: rota, detalhe: String(b.error || (b.mercadoVazio ? 'relatório sem estimativa' : b.mapeado === false ? 'região não mapeada' : b.motivo)).slice(0, 120) });
      }
    } catch { /* peek best-effort */ }
  }
  return res;
}
