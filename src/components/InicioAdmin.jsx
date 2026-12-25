// INÍCIO DO ADMIN (23/12, arena de 30 especialistas, plano aprovado pelo dono): uma tela, quatro blocos e uma linha de
// sistema. Regras que mantêm a tela enxuta:
//  · no máximo 11 números (25/12: os custos do sistema e da campanha entraram no lugar do gasto em anúncios);
//  · todo número abre a lista que o compõe (rastreabilidade);
//  · leitura que falhou aparece como "não consegui ler", nunca como zero;
//  · nada projetado aqui: só o que aconteceu. Análise mora na área de cada módulo.
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../utils/supabase';
import { registrarEvento } from '../utils/tracker.js';

const MOSTRAR_NA_FILA = 5;
const n0 = (v) => Number(v).toLocaleString('pt-BR');
const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dia = (v) => new Date(v).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const diaHora = (v) => new Date(v).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
// Data pura ("2026-12-01") não passa por fuso: viraria o dia anterior em Brasília.
const mesAno = (c) => `${c.slice(5, 7)}/${c.slice(0, 4)}`;
const parado = (desde) => {
  const h = (Date.now() - Date.parse(desde)) / 3600000;
  if (!Number.isFinite(h)) return '';
  if (h < 1) return 'há menos de 1 h';
  return h < 48 ? `há ${Math.floor(h)} h` : `há ${Math.floor(h / 24)} dias`;
};
// Para onde cada pendência leva: sempre o próprio caso, nunca uma tela genérica.
const DESTINO = {
  travado: (i) => ({ rot: 'Abrir cliente', url: `/cliente-360?id=${i.user_id}` }),
  assessoria: (i) => ({ rot: 'Abrir cliente', url: `/cliente-360?id=${i.user_id}` }),
  atraso: (i) => ({ rot: 'Abrir cliente', url: `/cliente-360?id=${i.user_id}` }),
  chamado: (i) => ({ rot: 'Responder', url: `/atendimento?chamado=${i.ref}` }),
  chargeback: () => ({ rot: 'Defender', ir: { tab: 'Financeiro', sub: 'chargebacks' } }),
  conferencia: () => ({ rot: 'Conferir', ir: { tab: 'Financeiro', sub: 'conferencia' } }),
};

const cartao = { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 18 };
const titulo = { fontSize: 15, fontWeight: 800, color: '#111', margin: 0 };
const link = { background: 'none', border: 'none', padding: 0, color: '#0D63DB', fontSize: 13, fontWeight: 700, cursor: 'pointer' };
const suave = { fontSize: 13, color: '#64748b' };

export default function InicioAdmin({ pend, pendErro, irPara }) {
  const navigate = useNavigate();
  const [d, setD] = useState(null);
  const [erro, setErro] = useState('');
  const [verTudo, setVerTudo] = useState(false);
  const [lista, setLista] = useState(null);   // { qual, titulo, carregando, erro, total, linhas }

  const carregar = useCallback(async () => {
    setErro('');
    const { data, error } = await supabase.rpc('admin_inicio');
    if (error || !data) { setErro(error?.message || 'resposta vazia'); return; }
    setD(data);
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  const abrirLista = async (qual, rotulo) => {
    if (lista?.qual === qual) { setLista(null); return; }
    setLista({ qual, titulo: rotulo, carregando: true });
    try { registrarEvento('click', { alvo: `inicio_lista:${qual}` }); } catch { /* telemetria nunca derruba a navegação */ }
    const { data, error } = await supabase.rpc('admin_inicio_lista', { p_qual: qual });
    setLista((l) => (l?.qual !== qual ? l : error || !data ? { qual, titulo: rotulo, erro: error?.message || 'resposta vazia' } : { qual, titulo: rotulo, ...data }));
  };
  const abrir = (i) => {
    const alvo = DESTINO[i.tipo]?.(i);
    if (!alvo) return;
    try { registrarEvento('click', { alvo: `inicio_fila:${i.tipo}` }); } catch { /* telemetria nunca derruba a navegação */ }
    if (alvo.ir) irPara(alvo.ir); else navigate(alvo.url);
  };

  const fila = pend?.fila || [];
  const naoLidos = pend?.nao_lidos || [];
  const N = d?.numeros || {};
  const lido = (k) => N[k]?.medido && N[k].valor != null;
  const txt = (k) => (lido(k) ? (N[k].unidade === 'R$' ? brl(N[k].valor) : n0(N[k].valor)) : null);
  const parteDoCusto = (k) => {
    const total = lido('custo_sistema') && lido('custo_campanha') ? Number(N.custo_sistema.valor) + Number(N.custo_campanha.valor) : 0;
    return total > 0 ? `${(100 * N[k].valor / total).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% do custo total` : '';
  };
  const homio = (k) => (lido(k) && lido(`${k}_homio`) ? `${n0(N[k].valor - N[`${k}_homio`].valor)} próprias · ${n0(N[`${k}_homio`].valor)} da Homio` : null);

  // Um número: rótulo, valor e uma linha de contexto. Com `qual`, abre a lista que o compõe; com `aba`, leva ao módulo.
  // Função, não componente: declarado aqui dentro, um componente remontaria (e perderia o foco) a cada render.
  const numero = ({ k, rotulo, sub, qual, aba }) => {
    const valor = txt(k);
    const aberto = qual && lista?.qual === qual;
    return (
      <button key={k} type="button" title={N[k]?.definicao || undefined} aria-expanded={qual ? !!aberto : undefined}
        onClick={() => (qual ? abrirLista(qual, rotulo) : irPara(aba))}
        style={{ display: 'flex', flexDirection: 'column', textAlign: 'left', background: aberto ? '#eff6ff' : '#f8fafc', border: `1px solid ${aberto ? '#0D63DB' : '#e2e8f0'}`, borderRadius: 10, padding: '12px 14px', cursor: 'pointer', minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#475569' }}>{rotulo}</span>
        <span style={{ display: 'block', fontSize: !valor ? 15 : valor.length > 9 ? 20 : 24, lineHeight: '29px', fontWeight: 800, color: valor ? '#111' : '#b45309', margin: '4px 0 2px', overflowWrap: 'anywhere' }}>{valor || 'Não consegui ler'}</span>
        <span style={{ display: 'block', fontSize: 12.5, color: '#64748b' }}>{valor ? sub : (N[k]?.motivo || '')}</span>
      </button>
    );
  };
  const grade = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, marginTop: 12 };

  const painelLista = (quais) => {
    if (!lista || !quais.includes(lista.qual)) return null;
    return (
      <div style={{ marginTop: 12, borderTop: '1px solid #e2e8f0', paddingTop: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 6 }}>
          <strong style={{ fontSize: 13.5, color: '#111' }}>{lista.titulo}{lista.total != null ? ` (${n0(lista.total)})` : ''}</strong>
          <button type="button" style={link} onClick={() => setLista(null)}>Fechar</button>
        </div>
        {N[lista.qual]?.definicao && <div style={{ ...suave, marginBottom: 8 }}>{N[lista.qual].definicao}</div>}
        {lista.carregando && <div style={suave}>Carregando…</div>}
        {lista.erro && <div style={{ fontSize: 13, color: '#b45309' }}>Não consegui ler a lista: {lista.erro}</div>}
        {lista.linhas && !lista.linhas.length && <div style={suave}>Nenhum registro neste mês.</div>}
        {!!lista.linhas?.length && (
          <div style={{ maxHeight: 320, overflowY: 'auto', paddingRight: 14 }}>
            {lista.linhas.map((l, i) => (
              <div key={`${l.user_id || l.chave || ''}-${i}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '8px 0', borderBottom: '1px solid #f1f5f9', fontSize: 13 }}>
                <span style={{ minWidth: 0 }}>
                  {l.user_id
                    ? <button type="button" style={{ ...link, textAlign: 'left' }} onClick={() => navigate(`/cliente-360?id=${l.user_id}`)}>{l.titulo}</button>
                    : <strong style={{ color: '#111' }}>{l.titulo || l.rotulo}</strong>}
                  {(l.sub || l.definicao) && <span style={{ display: 'block', color: '#64748b', overflowWrap: 'anywhere' }}>{l.sub || l.definicao}</span>}
                </span>
                <span style={{ textAlign: 'right', whiteSpace: 'nowrap', color: '#334155' }}>
                  {l.chave
                    ? (l.medido && l.valor != null ? (l.unidade === 'R$' ? brl(l.valor) : n0(l.valor)) : 'não medido')
                    : <>{l.valor != null && <strong>{brl(l.valor)}</strong>}{l.em && <span style={{ display: 'block', color: '#64748b' }}>{dia(l.em)}</span>}</>}
                </span>
              </div>
            ))}
            {lista.total > lista.linhas.length && <div style={{ ...suave, paddingTop: 8 }}>Mostrando os {n0(lista.linhas.length)} mais recentes de {n0(lista.total)}.</div>}
          </div>
        )}
      </div>
    );
  };

  const sis = d?.sistema;
  const sisVelho = sis?.verificado_em ? Date.now() - Date.parse(sis.verificado_em) > 20 * 3600000 : true;
  const falhas = sis?.falhas || [];
  const sistema = !sis?.verificado_em ? ['#b45309', 'Sistema: não consegui ler a última verificação']
    : sisVelho ? ['#b45309', `Sistema: não verificado desde ${diaHora(sis.verificado_em)}`]
      : falhas.length ? ['#b91c1c', `Sistema com falha: ${falhas.map((f) => `${f.nome} (desde ${dia(f.desde)})`).join(' · ')}`]
        : ['#166534', `Sistema funcionando${sis.avisos ? `, com ${sis.avisos} ponto(s) para revisar` : ''} · verificado em ${diaHora(sis.verificado_em)}`];

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <section style={cartao} aria-labelledby="inicio-fila">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'baseline' }}>
          <h2 id="inicio-fila" style={titulo}>Precisa de você{fila.length ? ` (${fila.length})` : ''}</h2>
          {pend?.lido_em && <span style={{ fontSize: 12.5, color: '#64748b' }}>Conferido às {new Date(pend.lido_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>}
        </div>
        {pendErro && <div style={{ fontSize: 13, color: '#b45309', marginTop: 8 }}>Não consegui ler as pendências agora. Recarregue em instantes.</div>}
        {!pend && !pendErro && <div style={{ ...suave, marginTop: 8 }}>Carregando…</div>}
        {pend && !fila.length && !naoLidos.length && !pendErro && <div style={{ fontSize: 13.5, color: '#166534', fontWeight: 700, marginTop: 8 }}>Tudo em dia.</div>}
        {(verTudo ? fila : fila.slice(0, MOSTRAR_NA_FILA)).map((i) => (
          <div key={`${i.tipo}-${i.ref || i.user_id}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '12px 0', borderTop: '1px solid #f1f5f9', marginTop: 8 }}>
            <div style={{ flex: '1 1 260px', minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 800, color: '#111' }}>
                {i.nome}{i.pagante && <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 700, color: '#1d4ed8', background: '#dbeafe', borderRadius: 6, padding: '2px 7px' }}>pagante</span>}
              </div>
              <div style={{ fontSize: 13, color: '#475569', overflowWrap: 'anywhere' }}>{i.motivo}</div>
            </div>
            <span style={{ fontSize: 13, color: '#b45309', fontWeight: 700 }}>{parado(i.desde)}</span>
            <button type="button" onClick={() => abrir(i)} style={{ minHeight: 40, padding: '8px 14px', borderRadius: 8, border: 'none', background: '#0D63DB', color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>{DESTINO[i.tipo]?.(i).rot || 'Abrir'}</button>
          </div>
        ))}
        {fila.length > MOSTRAR_NA_FILA && <button type="button" style={{ ...link, marginTop: 8 }} onClick={() => setVerTudo((v) => !v)}>{verTudo ? 'Mostrar menos' : `Ver todas (${fila.length})`}</button>}
        {!!naoLidos.length && <div style={{ fontSize: 13, color: '#b45309', marginTop: 8 }}>Não consegui ler: {naoLidos.join(', ')}.</div>}
      </section>

      {erro && (
        <section style={cartao}>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#b45309' }}>Não consegui ler os números agora.</div>
          <div style={{ ...suave, margin: '4px 0 8px' }}>{erro}</div>
          <button type="button" style={link} onClick={carregar}>Tentar de novo</button>
        </section>
      )}
      {!d && !erro && <section style={{ ...cartao, ...suave }}>Carregando os números…</section>}

      {d && (
        <>
          <section style={cartao} aria-labelledby="inicio-dinheiro">
            <h2 id="inicio-dinheiro" style={titulo}>Dinheiro do mês</h2>
            <div style={grade}>
              {numero({ k: 'vendas_valor', rotulo: 'Vendas pagas', qual: 'vendas_valor',
                sub: d.vendas_mes_anterior == null ? 'Mês anterior: não consegui ler' : `${brl(d.vendas_mes_anterior)} até este dia no mês anterior` })}
              {numero({ k: 'vendas_novas_qtd', rotulo: 'Vendas novas', qual: 'vendas_novas_qtd', sub: lido('vendas_novas_valor') ? brl(N.vendas_novas_valor.valor) : '' })}
              {numero({ k: 'recorrente_valor', rotulo: 'Mensalidades recebidas', qual: 'recorrente_valor', sub: 'O que se repete todo mês' })}
              {numero({ k: 'custo_sistema', rotulo: 'Custo do sistema', qual: 'custo_sistema', sub: parteDoCusto('custo_sistema') })}
              {numero({ k: 'custo_campanha', rotulo: 'Custo da campanha', qual: 'custo_campanha',
                sub: [parteDoCusto('custo_campanha'), d.anuncios_ate && `anúncios até ${d.anuncios_ate.slice(8, 10)}/${d.anuncios_ate.slice(5, 7)}`].filter(Boolean).join(' · ') })}
            </div>
            {lido('honorarios_valor') && N.honorarios_valor.valor > 0 && <div style={{ ...suave, marginTop: 10 }}>Honorários recebidos no mês, fora do total: <strong style={{ color: '#111' }}>{txt('honorarios_valor')}</strong></div>}
            {N.honorarios_valor && !lido('honorarios_valor') && <div style={{ fontSize: 13, color: '#b45309', marginTop: 10 }}>Não consegui ler os honorários do mês.</div>}
            {painelLista(['vendas_valor', 'vendas_novas_qtd', 'recorrente_valor', 'custo_sistema', 'custo_campanha'])}
          </section>

          <section style={cartao} aria-labelledby="inicio-pessoas">
            <h2 id="inicio-pessoas" style={titulo}>Pessoas</h2>
            <div style={grade}>
              {numero({ k: 'ativadas', rotulo: 'Contas ativadas', qual: 'ativadas', sub: homio('ativadas') || '' })}
              {numero({ k: 'ativas_30d', rotulo: 'Ativas em 30 dias', qual: 'ativas_30d', sub: homio('ativas_30d') || '' })}
              {numero({ k: 'perfis_mapeados', rotulo: 'Perfis mapeados', qual: 'perfis_mapeados', sub: homio('perfis_mapeados') || '' })}
            </div>
            {lido('contas') && <div style={{ ...suave, marginTop: 10 }}>De {txt('contas')} contas criadas. Perfil mapeado: a pessoa informou objetivo, capital e estado ou cidade.</div>}
            {painelLista(['ativadas', 'ativas_30d', 'perfis_mapeados'])}
          </section>

          <section style={cartao} aria-labelledby="inicio-territorio">
            <h2 id="inicio-territorio" style={titulo}>Território</h2>
            <div style={grade}>
              {numero({ k: 'ufs_com_pessoas', rotulo: 'Estados com clientes', aba: { tab: 'Demografia' }, sub: 'De 27' })}
              {numero({ k: 'lotes_ativos', rotulo: 'Lotes ativos', aba: { tab: 'Scrapers' }, sub: lido('cidades_com_lote') ? `Em ${txt('cidades_com_lote')} cidades` : '' })}
              {numero({ k: 'cidades_com_preco', rotulo: 'Cidades com preço por m²', aba: { tab: 'Demografia' }, sub: 'Índice próprio' })}
            </div>
            <div style={{ marginTop: 14 }}>
              <div style={{ fontSize: 13.5, fontWeight: 800, color: '#111' }}>Onde agir</div>
              <div style={{ ...suave, marginBottom: 4 }}>Cidades que os clientes procuram e ainda estão sem preço por m².</div>
              {d.onde_agir == null ? <div style={{ fontSize: 13, color: '#b45309' }}>Não consegui ler: {d.onde_agir_erro}</div>
                : !d.onde_agir.length ? <div style={suave}>Nenhuma cidade com 3 ou mais pessoas procurando.</div>
                  : d.onde_agir.map((c) => (
                    <div key={`${c.cidade}-${c.uf}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '7px 0', borderTop: '1px solid #f1f5f9', fontSize: 13 }}>
                      <strong style={{ color: '#111' }}>{c.cidade}/{c.uf}</strong>
                      <span style={{ color: '#475569' }}>{c.pessoas} pessoas · {n0(c.lotes)} lote(s)</span>
                    </div>
                  ))}
            </div>
          </section>

          <section style={{ ...cartao, padding: '14px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: sistema[0], flex: '1 1 260px' }}>{sistema[1]}</span>
              <button type="button" style={link} onClick={() => irPara({ tab: 'Alertas' })}>Ver detalhes</button>
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'baseline', marginTop: 10, paddingTop: 10, borderTop: '1px solid #f1f5f9' }}>
              <span style={suave}>Fotografias mensais:</span>
              {!(d.fotos || []).length && <span style={suave}>a primeira sai hoje às 23h50.</span>}
              {(d.fotos || []).map((f) => (
                <button type="button" key={f.competencia} style={link} onClick={() => abrirLista(`foto:${f.competencia}`, `Fotografia de ${mesAno(f.competencia)}, medida em ${diaHora(f.medido_em)}`)}>
                  {mesAno(f.competencia)}{f.codigo ? '' : ' (em andamento)'}{f.nao_medidos ? ` · ${f.nao_medidos} não medido(s)` : ''}
                </button>
              ))}
            </div>
            {painelLista((d.fotos || []).map((f) => `foto:${f.competencia}`))}
          </section>
        </>
      )}
    </div>
  );
}
