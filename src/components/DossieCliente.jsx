// DOSSIÊ DO CLIENTE (11/12, dono): no Atendimento, um botão abre tudo o que se sabe da pessoa antes da abordagem —
// perfil do investidor, o que a IA do WhatsApp levantou, as inscrições nas LPs (com as respostas do formulário/pesquisa),
// a atividade no app e, no topo, O QUE FALTA SABER (é a lista do que perguntar). Tudo vem de uma RPC só,
// `dossie_do_chamado` (só equipe; fora dela devolve null).
//
// Leitura no celular (11/12, dono): o painel ficava ATRÁS do cabeçalho do app (sticky, z 1100; o painel era z 1000) —
// título, nome e o × sumiam embaixo dele. Agora cobre a tela inteira por cima do cabeçalho, com barra própria fixa no
// topo (nome + fechar), respeita o entalhe, fecha no Esc e trava a rolagem do fundo. Cada informação vira rótulo em
// cima e valor embaixo, em cartões por assunto, e telefone/e-mail são tocáveis.
import { nomePlano } from '../utils/nomePlano';
import { useEffect, useState } from 'react';
import { X, Loader2, Phone, Mail, MessageCircle } from 'lucide-react';
import { supabase } from '../utils/supabase';

const ROTULOS = {
  objetivo: 'Objetivo', faixa_capital: 'Faixa de capital', capital_disponivel: 'Capital disponível',
  capacidade_mensal: 'Capacidade mensal', experiencia: 'Experiência', cidades_interesse: 'Cidades de interesse',
  consorcio: 'Consórcio', veiculos: 'Veículos', caminho: 'Caminho',
  bairros: 'Bairros de interesse', bairros_tanto_faz: 'Bairro: tanto faz', perfil_ia: 'Perfil levantado', interesse: 'Interesse', anuncio: 'Veio do anúncio', primeira_msg: 'Primeira mensagem',
  pediu_humano_em: 'Pediu atendente em', motivo_humano: 'Motivo', optout_em: 'Pediu para não receber mensagens', grupo_convidado_em: 'Convidado para o grupo do lançamento', grupo_convidado_link: 'Grupo do convite',
  lotes_vistos_30d: 'Lotes vistos (30 dias)', relatorios: 'Relatórios gerados', ultimo_relatorio: 'Último relatório',
  emails_abertos_30d: 'E-mails abertos (30 dias)', casos: 'Casos de assessoria',
  city: 'Cidade', state: 'UF',
};
const brl = (n) => Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const ehData = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v);
const dataHora = (v) => new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

const AZUL = '#0D63DB';
const SEM_RESUMO = { falhou: 'O resumo não saiu.', sem_fala: 'Sem fala compreensível.', enviando: 'Transcrição em andamento.', pendente: 'Transcrição em andamento.', processando: 'Transcrição em andamento.' };
const TEMP = { quente: ['#fee2e2', '#b91c1c', '🔥'], morno: ['#fef3c7', '#b45309', '🌤️'], frio: ['#e0f2fe', '#0369a1', '❄️'] };

function valorTexto(chave, v) {
  if (v === null || v === undefined || v === '') return null;
  if (ehData(v)) return dataHora(v);
  if (chave === 'capital_disponivel' || chave === 'capacidade_mensal') return brl(v);
  if (chave === 'cidades_interesse' && Array.isArray(v)) return v.map((c) => [c.cidade, c.uf].filter(Boolean).join('/')).join(', ') || null;
  if (chave === 'perfil_ia' && typeof v === 'string') {
    return v.split(';').map((s) => s.trim()).filter((s) => s && !/=\?$/.test(s)).map((s) => s.replace('=', ': ')).join(' · ') || null;
  }
  if (typeof v === 'object') return Object.entries(v).filter(([, x]) => x !== '' && x != null).map(([k, x]) => `${ROTULOS[k] || k}: ${k === 'bairros' && Array.isArray(x) ? x.map((b) => `${b.bairro} (${b.cidade}/${b.uf})`).join(', ') : typeof x === 'object' ? JSON.stringify(x) : x}`).join(' · ') || null;
  return String(v).replace(/_/g, ' ');
}

const estiloCartao = { marginTop: 12, background: 'white', border: '1px solid #e2e8f0', borderRadius: 12, padding: '12px 14px' };
const estiloTituloCartao = { fontSize: 11.5, fontWeight: 800, color: AZUL, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 8 };

function Linha({ rotulo, children, primeira }) {
  return (
    <div style={{ padding: '7px 0', borderTop: primeira ? 'none' : '1px solid #f1f5f9', minWidth: 0 }}>
      <div style={{ fontSize: 11.5, color: '#64748b', fontWeight: 600 }}>{rotulo}</div>
      <div style={{ fontSize: 14.5, color: '#0f172a', lineHeight: 1.45, overflowWrap: 'anywhere', marginTop: 1 }}>{children}</div>
    </div>
  );
}

function Bloco({ titulo, dados, pular = [] }) {
  const linhas = Object.entries(dados || {})
    .filter(([k]) => !pular.includes(k))
    .map(([k, v]) => [k, valorTexto(k, v)])
    .filter(([, t]) => t);
  if (!linhas.length) return null;
  return (
    <section style={estiloCartao}>
      <div style={estiloTituloCartao}>{titulo}</div>
      {linhas.map(([k, t], i) => <Linha key={k} primeira={i === 0} rotulo={ROTULOS[k] || k.replace(/_/g, ' ')}>{t}</Linha>)}
    </section>
  );
}

const chip = (bg, cor) => ({ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 999, background: bg, color: cor });
const botaoContato = { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 12px', minHeight: 36, borderRadius: 10, border: '1px solid #cbd5e1', background: 'white', color: '#0f172a', fontSize: 13, fontWeight: 600, textDecoration: 'none', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

export default function DossieCliente({ chamadoId, onClose }) {
  const [d, setD] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    let vivo = true;
    setCarregando(true); setErro(''); setD(null);
    supabase.rpc('dossie_do_chamado', { p_chamado: chamadoId }).then(({ data, error }) => {
      if (!vivo) return;
      setCarregando(false);
      if (error) { console.error('[dossie] rpc:', error.message); setErro(`Não consegui ler o dossiê (${error.message}).`); return; }
      if (!data) { setErro('Dossiê indisponível: só a equipe de atendimento pode ver, ou o chamado não existe mais.'); return; }
      setD(data);
    });
    return () => { vivo = false; };
  }, [chamadoId]);

  // Esc fecha; o fundo não rola junto com o painel (no celular, rolar o fundo dava a impressão de painel quebrado).
  useEffect(() => {
    const tecla = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', tecla);
    const antes = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', tecla); document.body.style.overflow = antes; };
  }, [onClose]);

  const id = d?.identidade || {};
  const tel = id.telefone && !String(id.telefone).includes('@') ? String(id.telefone).replace(/\D/g, '') : '';
  const temp = TEMP[String(id.temperatura || '').toLowerCase()];

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', zIndex: 1150, display: 'flex', justifyContent: 'flex-end' }}>
      {/* O "← Voltar" flutuante do app (z 1200) ficaria por cima do fim do dossiê. */}
      <style>{'.botao-voltar-flutuante{display:none!important}'}</style>
      <div onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Dossiê do cliente"
        style={{ width: 'min(460px, 100%)', height: '100%', background: '#f8fafc', display: 'flex', flexDirection: 'column', boxShadow: '-8px 0 24px rgba(0,0,0,0.15)' }}>

        {/* Barra fixa: sempre se sabe de quem é o dossiê e por onde sair. */}
        <header style={{ flexShrink: 0, background: 'white', borderBottom: '1px solid #e2e8f0', paddingTop: 'env(safe-area-inset-top)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 8px 10px 16px' }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: AZUL, textTransform: 'uppercase', letterSpacing: 0.5 }}>Dossiê do cliente</div>
              <div style={{ fontSize: 17, fontWeight: 800, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {d ? (id.nome || 'Sem nome') : carregando ? 'Carregando…' : '—'}
              </div>
            </div>
            <button type="button" onClick={onClose} aria-label="Fechar dossiê"
              style={{ width: 44, height: 44, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', border: 'none', borderRadius: 10, background: '#f1f5f9', cursor: 'pointer', color: '#334155' }}>
              <X size={22} />
            </button>
          </div>
        </header>

        <div style={{ flex: 1, overflowY: 'auto', overscrollBehavior: 'contain', padding: '4px 14px calc(20px + env(safe-area-inset-bottom))' }}>
          {carregando && <div style={{ marginTop: 20, color: '#64748b', fontSize: 14 }}><Loader2 size={14} className="spin" /> Carregando…</div>}
          {erro && <div style={{ ...estiloCartao, color: '#b91c1c', fontSize: 14, borderColor: '#fecaca', background: '#fef2f2' }}>{erro}</div>}

          {d && (
            <>
              {/* Quem é: selos, contato tocável e há quanto tempo está com a gente. */}
              <section style={estiloCartao}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {id.plano && <span style={chip('#dbeafe', '#1d4ed8')}>Plano: {nomePlano(id.plano)}</span>}
                  {id.temperatura && <span style={chip(temp?.[0] || '#f1f5f9', temp?.[1] || '#334155')}>{temp?.[2]} {id.temperatura}</span>}
                  {id.cidade && <span style={chip('#f1f5f9', '#334155')}>📍 {id.cidade}</span>}
                </div>
                {(tel || id.email) && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                    {tel && <a href={`https://wa.me/${tel}`} target="_blank" rel="noopener noreferrer" style={{ ...botaoContato, borderColor: '#86efac', color: '#047857' }}><MessageCircle size={15} /> WhatsApp</a>}
                    {tel && <a href={`tel:+${tel}`} style={botaoContato}><Phone size={15} /> +{tel}</a>}
                    {id.email && <a href={`mailto:${id.email}`} style={botaoContato}><Mail size={15} /> {id.email}</a>}
                  </div>
                )}
                {(id.conta_desde || id.ultimo_acesso || id.origem_cadastro) && (
                  <div style={{ fontSize: 12.5, color: '#64748b', marginTop: 10, lineHeight: 1.5 }}>
                    {[id.conta_desde && `Conta desde ${new Date(id.conta_desde).toLocaleDateString('pt-BR')}`,
                      id.ultimo_acesso && `último acesso ${new Date(id.ultimo_acesso).toLocaleDateString('pt-BR')}`,
                      id.origem_cadastro && `origem: ${id.origem_cadastro}`].filter(Boolean).join(' · ')}
                  </div>
                )}
              </section>

              {/* 14/12 (dono): inscrito no lançamento — sim/não + data do lançamento. Vem de dossie_do_chamado
                  (inscrição pela página OU vaga guardada pelo WhatsApp com o grupo deste lançamento). */}
              {d.lancamento && (
                <section style={estiloCartao}>
                  <div style={estiloTituloCartao}>Inscrito no lançamento</div>
                  {d.lancamento.erro ? (
                    <div style={{ fontSize: 14, color: '#b91c1c' }}>Não consegui verificar ({d.lancamento.erro}).</div>
                  ) : (
                    <>
                      <Linha primeira rotulo="Data do lançamento">
                        {new Date(d.lancamento.data).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                        {d.lancamento.titulo && <div style={{ fontSize: 12.5, color: '#64748b', marginTop: 2 }}>{d.lancamento.titulo}</div>}
                      </Linha>
                      <Linha rotulo="Inscrito">
                        <span style={chip(d.lancamento.inscrito ? '#dcfce7' : '#fee2e2', d.lancamento.inscrito ? '#047857' : '#b91c1c')}>
                          {d.lancamento.inscrito ? 'Sim' : 'Não'}
                        </span>
                        {d.lancamento.inscrito && (
                          <div style={{ fontSize: 12.5, color: '#64748b', marginTop: 4 }}>
                            {[d.lancamento.inscrito_em && `em ${dataHora(d.lancamento.inscrito_em)}`, d.lancamento.via && `pela ${d.lancamento.via}`.replace('pela WhatsApp', 'pelo WhatsApp')].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </Linha>
                    </>
                  )}
                </section>
              )}

              {d.falta?.length > 0 && (
                <section style={{ ...estiloCartao, background: '#fff7ed', borderColor: '#fed7aa' }}>
                  <div style={{ ...estiloTituloCartao, color: '#c2410c' }}>Falta saber — pergunte na abordagem</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {d.falta.map((f) => <span key={f} style={{ ...chip('white', '#7c2d12'), border: '1px solid #fed7aa', fontWeight: 600, fontSize: 13 }}>{f}</span>)}
                  </div>
                </section>
              )}

              <Bloco titulo="Perfil do investidor" dados={d.investidor} pular={['resumo_ia']} />
              <Bloco titulo="Conversa no WhatsApp (IA)" dados={d.whatsapp} />

              {/* 15/12 (dono): o que foi falado nas ligações pelo WhatsApp. Só a equipe vê; o áudio já foi apagado. */}
              {d.ligacoes?.length > 0 && (
                <section style={estiloCartao}>
                  <div style={estiloTituloCartao}>Ligações pelo WhatsApp</div>
                  {d.ligacoes.map((l, k) => (
                    <Linha key={k} primeira={k === 0} rotulo={`${dataHora(l.em)} · ${Math.floor(l.duracao_s / 60)} min ${l.duracao_s % 60} s${l.por ? ` · ${l.por}` : ''}`}>
                      {l.resumo?.resumo || SEM_RESUMO[l.gravacao] || 'Sem gravação.'}
                      {l.resumo?.objecoes?.length > 0 && <div style={{ fontSize: 13.5, marginTop: 4 }}><strong>Objeções:</strong> {l.resumo.objecoes.join(' · ')}</div>}
                      {l.resumo?.proximo_passo && <div style={{ fontSize: 13.5, marginTop: 4 }}><strong>Combinado:</strong> {l.resumo.proximo_passo}</div>}
                      {l.transcricao && (
                        <details style={{ marginTop: 6 }}>
                          <summary style={{ cursor: 'pointer', color: AZUL, fontWeight: 700, fontSize: 13 }}>Ver a transcrição</summary>
                          <div style={{ whiteSpace: 'pre-wrap', fontSize: 13, marginTop: 6, color: '#334155' }}>{l.transcricao}</div>
                        </details>
                      )}
                    </Linha>
                  ))}
                </section>
              )}

              {d.inscricoes?.length > 0 && (
                <section style={estiloCartao}>
                  <div style={estiloTituloCartao}>Inscrições nas páginas (LP)</div>
                  {d.inscricoes.map((i, k) => {
                    const resp = valorTexto('respostas', i.respostas);
                    const utm = valorTexto('utm', i.utm);
                    return (
                      <Linha key={k} primeira={k === 0} rotulo={dataHora(i.em)}>
                        <strong>{i.campanha}</strong>
                        {resp && <div style={{ fontSize: 13.5, marginTop: 2 }}>Respostas: {resp}</div>}
                        {utm && <div style={{ color: '#64748b', fontSize: 12.5, marginTop: 2 }}>Origem: {utm}</div>}
                      </Linha>
                    );
                  })}
                </section>
              )}

              <Bloco titulo="Atividade no app" dados={d.atividade} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
