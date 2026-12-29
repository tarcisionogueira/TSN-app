// LEITOR DA REVISTA BIDPRO (22/12): uma página por vez, em tela cheia, com setas, teclado e gesto no celular.
// Cada página é um JSON em ebook_capitulos.conteudo_texto, entregue só a quem tem acesso (obter_capitulos_ebook). O
// mesmo <PaginaRevista> desenha a tela e o PDF. Guarda onde a pessoa parou em `leitura_progresso`, como os livros.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { X, ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { imprimirHtml } from './pdfImprimir';

const C = { noite: '#0b1a30', azul: '#0D63DB', ouro: '#c9992e', tinta: '#1e293b', suave: '#64748b', linha: '#e2e8f0', papel: '#fffdf8' };
const FOTO = '/revista/tarcisio.jpg';
const num = (v) => (Number.isFinite(Number(v)) && v != null ? Number(v).toLocaleString('pt-BR') : '—');
const reais = (v) => (Number.isFinite(Number(v)) && v != null ? `R$ ${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}` : '—');
const data = (d) => (/^\d{4}-\d{2}-\d{2}/.test(d || '') ? d.slice(0, 10).split('-').reverse().join('/') : '');
const NOMES = { caminhao: 'Caminhão', van_utilitario: 'Van/utilitário', onibus: 'Ônibus', maquina: 'Máquina', VOLKSWAGEN: 'Volkswagen' };
const maiuscula = (t) => { if (NOMES[t]) return NOMES[t]; const s = /^[A-Z]{3,}$/.test(t || '') ? t.toLowerCase() : String(t || '').replace(/_/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1); };

export function lerPaginas(capitulos) {
  return (capitulos || []).map((c) => {
    try { return { titulo: c.titulo, ...JSON.parse(c.conteudo_texto) }; }
    catch { return { tipo: 'materia', titulo: c.titulo, paragrafos: [c.conteudo_texto] }; }
  });
}

const H = ({ children, cor = C.noite }) => <h2 style={{ margin: '0 0 10px', fontSize: 27, lineHeight: 1.15, fontWeight: 900, color: cor, letterSpacing: -0.4 }}>{children}</h2>;
const Chapeu = ({ children, cor = C.ouro }) => <div style={{ fontSize: 11.5, fontWeight: 900, letterSpacing: 1.6, textTransform: 'uppercase', color: cor, marginBottom: 8 }}>{children}</div>;
const P = ({ children, style }) => <p style={{ margin: '0 0 12px', fontSize: 15.5, lineHeight: 1.62, color: C.tinta, ...style }}>{children}</p>;
const Destaque = ({ children }) => <div style={{ borderLeft: `4px solid ${C.ouro}`, background: '#fbf4e2', padding: '12px 14px', margin: '14px 0', fontSize: 15.5, lineHeight: 1.5, fontWeight: 700, color: C.noite }}>{children}</div>;

const Fonte = ({ children }) => <div style={{ fontSize: 11, color: C.suave, lineHeight: 1.4 }}>{children}</div>;

// Tabela (29/12): a primeira coluna é o rótulo. Com 2 colunas e a segunda em texto corrido (glossário, agenda), alinha à esquerda.
function Tabela({ p }) {
  const n = p.linhas[0]?.length || 0;
  const texto = n === 2 && p.linhas.some(([, v]) => String(v).length > 24);
  const cel = (i) => ({ padding: '7px 6px', textAlign: i && !texto ? 'right' : 'left', verticalAlign: 'top', fontWeight: i || texto ? (i && !texto ? 700 : i ? 500 : 800) : 500 });
  return (<>
    <Chapeu>{p.chapeu}</Chapeu><H>{p.titulo}</H>
    {p.intro && <P style={{ marginBottom: 8 }}>{p.intro}</P>}
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: n > 3 ? 13 : 14, lineHeight: 1.35, color: C.tinta, margin: '4px 0 12px' }}>
      {p.colunas && <thead><tr>{p.colunas.map((c, i) => <th key={i} style={{ ...cel(i), fontSize: 12, fontWeight: 900, color: C.azul, borderBottom: `2px solid ${C.azul}` }}>{c}</th>)}</tr></thead>}
      <tbody>{p.linhas.map((l, j) => <tr key={j} style={{ borderBottom: `1px solid ${C.linha}` }}>{l.map((v, i) => <td key={i} style={cel(i)}>{v}</td>)}</tr>)}</tbody>
    </table>
    {p.leitura && <P style={{ fontSize: 14, marginBottom: 8 }}>{p.leitura}</P>}
    {p.fonte && <Fonte>{p.fonte}</Fonte>}
  </>);
}

function Barras({ titulo, itens, extra }) {
  if (!itens?.length) return null;
  const max = Math.max(...itens.map((i) => Number(i[1]) || 0), 1);
  return (
    <div style={{ marginTop: 14 }}>
      <div style={{ fontSize: 13, fontWeight: 800, color: C.noite, marginBottom: 6 }}>{titulo}</div>
      {itens.map(([nome, n, med]) => (
        <div key={nome} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 5, fontSize: 12.5, color: C.tinta }}>
          <span style={{ width: 92, flexShrink: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{maiuscula(nome)}</span>
          <span style={{ flex: 1, height: 9, background: '#e8edf4', borderRadius: 5, overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: `${Math.max(2, (n / max) * 100)}%`, background: C.azul }} /></span>
          <span style={{ width: extra ? 130 : 52, textAlign: 'right', flexShrink: 0, fontWeight: 700 }}>{num(n)}{extra && med != null ? <span style={{ color: C.suave, fontWeight: 500 }}> · {reais(med)}</span> : null}</span>
        </div>
      ))}
    </div>
  );
}
function Numeros({ itens }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 9, margin: '12px 0 4px' }}>
      {itens.map(([v, t]) => (
        <div key={t} style={{ background: '#fff', border: `1px solid ${C.linha}`, borderRadius: 10, padding: '10px 12px' }}>
          <div style={{ fontSize: 23, fontWeight: 900, color: C.azul, lineHeight: 1.1 }}>{v}</div>
          <div style={{ fontSize: 12, color: C.suave, lineHeight: 1.35, marginTop: 3 }}>{t}</div>
        </div>
      ))}
    </div>
  );
}

// Destaques do mês (22/12): o que FOI ARREMATADO nos 30 dias antes da publicação, medido pela avaliação (ou FIPE).
// Os números entram no dia da publicação (revista_destaques); antes disso a página só mostra o texto.
const pctDe = (a, b) => (a > 0 && b > 0 ? `${Math.round((a / b) * 100)}%` : '—');
const MOD = { extrajudicial: 'leilão de banco', judicial: 'leilão judicial', venda_online: 'venda on-line da Caixa', venda_direta: 'venda direta da Caixa' };
function Caso({ rotulo, c, veiculo }) {
  if (!c) return null;
  const oque = veiculo ? c.veiculo : `${maiuscula(c.tipo)} em ${c.cidade}${c.uf ? ` (${c.uf})` : ''}${c.bairro ? `, ${c.bairro}` : ''}`;
  // Avaliação desconhecida (o leiloeiro só publicou o mínimo) vem nula: a frase não inventa percentual sobre ela.
  const base = veiculo ? `FIPE ${reais(c.fipe)}` : c.avaliacao ? `avaliado em ${reais(c.avaliacao)}` : '';
  return (
    <div style={{ background: '#fff', border: `1px solid ${C.linha}`, borderRadius: 10, padding: '9px 12px', marginBottom: 7 }}>
      <div style={{ fontSize: 11, fontWeight: 900, letterSpacing: 1, textTransform: 'uppercase', color: C.ouro }}>{rotulo}</div>
      <div style={{ fontSize: 14, fontWeight: 800, color: C.noite, lineHeight: 1.3 }}>{oque}</div>
      <div style={{ fontSize: 13, color: C.tinta, lineHeight: 1.4 }}>
        {base}{c.minimo ? `${base ? ', m' : 'M'}ínimo ${reais(c.minimo)}` : ''}: arrematado por <b>{reais(c.lance)}</b>
        {c.pct != null ? ` (${c.pct}%${veiculo ? ' da FIPE' : ' da avaliação'})` : ''}
        {c.vezes_minimo ? `, ${String(c.vezes_minimo).replace('.', ',')} vezes o mínimo` : ''}
        {c.lances ? `, ${c.lances} lances` : ''}
        {!veiculo && MOD[c.modalidade] ? `, ${MOD[c.modalidade]}` : ''}
      </div>
    </div>
  );
}
function Destaques({ p, veiculo }) {
  const d = p.dados;
  const base = veiculo ? 'da FIPE' : 'da avaliação';
  return (<>
    <Chapeu>Destaques do mês · {veiculo ? 'veículos' : 'imóveis'}</Chapeu><H>{p.titulo}</H>
    {d ? (<>
      <Numeros itens={[
        [num(d.vendidos), `${veiculo ? 'veículos' : 'imóveis'} arrematados em ${d.dias || 30} dias`],
        [pctDe(d.vendidos, d.encerrados), `dos ${num(d.encerrados)} leilões encerrados terminaram em venda`],
        [d.mediana_pct != null ? `${d.mediana_pct}%` : '—', `${base}: o valor do meio pago`],
        veiculo ? [num(d.com_valor), 'arremates com valor e FIPE para comparar'] : [num(d.acima_minimo), 'saíram acima do lance mínimo (houve disputa)'],
      ]} />
      <Barras titulo={`Por quanto saíram (% ${base})`} itens={(d.faixas || []).map(([f, n]) => [f, n])} />
      <div style={{ marginTop: 12 }}>
        {veiculo ? (<>
          <Caso rotulo="O mais caro arrematado" c={d.mais_caro} veiculo />
          <Caso rotulo="O maior desconto" c={d.maior_desconto} veiculo />
        </>) : (<>
          <Caso rotulo="O imóvel residencial mais caro arrematado" c={d.mais_caro} />
          <Caso rotulo="O maior desconto" c={d.maior_desconto} />
          <Caso rotulo="A maior disputa" c={d.maior_disputa} />
        </>)}
      </div>
    </>) : <P>Os números do mês entram nesta página no dia da publicação.</P>}
    {p.leitura && <P style={{ marginTop: 10, fontSize: 14 }}>{p.leitura}</P>}
    <div style={{ fontSize: 11, color: C.suave }}>
      Fonte: resultados registrados pelo BidPro{d ? ` nos ${d.dias || 30} dias até ${data(d.em)}, ${num(d.com_valor)} deles com valor de arremate` : ''}. Percentual sobre {veiculo ? 'a FIPE' : 'a avaliação do edital'}, não sobre o preço de mercado.
    </div>
  </>);
}

// Arremate de destaque (24/12): cliente real, com foto e fala tirada do vídeo de depoimento dele, e na página seguinte a
// operação em datas. Fala entre aspas é o que a pessoa disse; valor e data vêm dos documentos do caso, nunca do vídeo.
// Só entra na edição com a autorização do cliente. `foto` aceita qualquer endereço de imagem.
const Foto = ({ src, alt, legenda, proporcao = '3 / 2', foco = 'center' }) => (
  <figure style={{ margin: '0 0 14px' }}>
    <div style={{ position: 'relative', aspectRatio: proporcao, borderRadius: 12, overflow: 'hidden' }}>
      <img src={src} alt={alt || ''} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', objectPosition: foco }} />
    </div>
    {legenda && <figcaption style={{ fontSize: 11.5, color: C.suave, marginTop: 5 }}>{legenda}</figcaption>}
  </figure>
);
function ArremateDestaque({ p }) {
  return (<>
    <Chapeu>Arremate de destaque</Chapeu><H>{p.titulo}</H>
    {p.foto && <Foto src={p.foto} alt={p.legenda} legenda={p.legenda} proporcao={p.proporcao} foco={p.foco} />}
    {(p.falas || []).map(([fala, quem], i) => (
      <blockquote key={fala} style={{ margin: '0 0 13px', borderLeft: `4px solid ${i ? C.azul : C.ouro}`, padding: '1px 0 1px 13px' }}>
        <div style={{ fontSize: i ? 15 : 17.5, lineHeight: 1.42, fontWeight: i ? 700 : 800, color: C.noite }}>“{fala}”</div>
        <div style={{ fontSize: 12.5, color: C.suave, marginTop: 4, fontWeight: 700 }}>{quem}</div>
      </blockquote>
    ))}
    {(p.paragrafos || []).map((t) => <P key={t} style={{ fontSize: 15, lineHeight: 1.55 }}>{t}</P>)}
  </>);
}
function ArremateOperacao({ p }) {
  return (<>
    <Chapeu>Arremate de destaque · a operação</Chapeu><H>{p.titulo}</H>
    {p.foto && <Foto src={p.foto} alt={p.legenda} legenda={p.legenda} proporcao={p.proporcao || '16 / 8'} foco={p.foco} />}
    {p.numeros?.length > 0 && <Numeros itens={p.numeros} />}
    <div style={{ marginTop: 14 }}>
      {(p.etapas || []).map(([quando, oque]) => (
        <div key={quando + oque} style={{ display: 'flex', gap: 12, padding: '7px 0', borderBottom: `1px solid ${C.linha}`, fontSize: 14, lineHeight: 1.4 }}>
          <span style={{ width: 78, flexShrink: 0, fontWeight: 900, color: C.azul }}>{quando}</span><span style={{ color: C.tinta }}>{oque}</span>
        </div>
      ))}
    </div>
    {p.leitura && <P style={{ margin: '12px 0 8px', fontSize: 14 }}>{p.leitura}</P>}
    <div style={{ fontSize: 11, color: C.suave }}>{p.fonte || 'Fonte: documentos do caso.'} Cada operação tem seu prazo e seu risco: este resultado não é promessa para outras.</div>
  </>);
}

export function PaginaRevista({ p, capa, titulo, aoClicar }) {
  const d = p.dados;
  switch (p.tipo) {
    case 'capa':
      return <img src={capa} alt={titulo} style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain', background: C.noite }} />;
    case 'carta':
      return (<>
        <Chapeu>Carta do mês</Chapeu><H>{p.titulo}</H>
        <img src={FOTO} alt="Tarcísio Nogueira" style={{ float: 'right', width: 128, height: 168, objectFit: 'cover', objectPosition: 'top', borderRadius: 10, margin: '2px 0 10px 16px' }} />
        {p.paragrafos.map((t) => <P key={t}>{t}</P>)}
        <div style={{ marginTop: 14, fontSize: 15, fontWeight: 900, color: C.noite }}>Tarcísio Nogueira</div>
        <div style={{ fontSize: 12.5, color: C.suave }}>BidPro Brasil</div>
      </>);
    case 'raiox_imoveis':
      return (<>
        <Chapeu>Raio-x do mês · imóveis</Chapeu><H>{p.titulo}</H>
        {d ? (<>
          <Numeros itens={[[num(d.total), 'imóveis de leilão ativos na plataforma'], [num(d.metade), 'com lance mínimo de até metade da avaliação'], [num(d.ate200), 'com lance mínimo de até R$ 200 mil'], [reais(d.mediana), 'lance mínimo do meio da lista (mediana)']]} />
          <Barras titulo="Onde estão · quantidade e lance mínimo mediano" itens={d.ufs} extra />
          <Barras titulo="Tipos mais comuns" itens={d.tipos} />
        </>) : <P>Os números entram nesta página no dia da publicação.</P>}
        <P style={{ marginTop: 14, fontSize: 14 }}>{p.leitura}</P>
        <div style={{ fontSize: 11, color: C.suave }}>Fonte: acervo do BidPro{d ? ` em ${data(d.em)}` : ''}. O lance mínimo é o ponto de partida, não o preço final.</div>
      </>);
    case 'raiox_veiculos':
      return (<>
        <Chapeu>Raio-x do mês · veículos</Chapeu><H>{p.titulo}</H>
        {d ? (<>
          <Numeros itens={[[num(d.total), 'veículos de leilão ativos na plataforma'], [num(d.com_fipe), 'com lance e valor FIPE para comparar'], [num(d.abaixo), 'desses, com lance mínimo abaixo da FIPE'], [num(d.metade), 'com lance mínimo de até metade da FIPE']]} />
          <Barras titulo="Tipos" itens={d.tipos} /><Barras titulo="Marcas com mais lotes" itens={d.marcas} />
        </>) : <P>Os números entram nesta página no dia da publicação.</P>}
        <P style={{ marginTop: 14, fontSize: 14 }}>{p.leitura}</P>
        <div style={{ fontSize: 11, color: C.suave }}>Fonte: acervo do BidPro{d ? ` em ${data(d.em)}` : ''}. O lance mínimo é o ponto de partida, não o preço final.</div>
      </>);
    case 'destaques_imoveis':
      return <Destaques p={p} />;
    case 'destaques_veiculos':
      return <Destaques p={p} veiculo />;
    case 'arremate_destaque':
      return <ArremateDestaque p={p} />;
    case 'arremate_operacao':
      return <ArremateOperacao p={p} />;
    case 'tabela':
      return <Tabela p={p} />;
    case 'passos':
      return (<>
        <Chapeu>Passo a passo</Chapeu><H>{p.titulo}</H>{p.intro && <P>{p.intro}</P>}
        {p.passos.map(([t, x], i) => (
          <div key={t} style={{ display: 'flex', gap: 12, marginBottom: 13 }}>
            <span style={{ width: 28, height: 28, borderRadius: 14, background: C.azul, color: '#fff', fontWeight: 900, fontSize: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{i + 1}</span>
            <div><div style={{ fontWeight: 800, fontSize: 15.5, color: C.noite }}>{t}</div><div style={{ fontSize: 14.5, lineHeight: 1.5, color: C.tinta }}>{x}</div></div>
          </div>
        ))}
      </>);
    case 'conta':
      return (<>
        <Chapeu>{p.chapeu || 'Conta na ponta do lápis'}</Chapeu><H>{p.titulo}</H>{p.intro && <P>{p.intro}</P>}
        <div style={{ background: '#fff', border: `1px solid ${C.linha}`, borderRadius: 12, overflow: 'hidden', margin: '6px 0 14px' }}>
          {p.linhas.map(([t, v, forte]) => (
            <div key={t} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '9px 13px', fontSize: 14.5, borderTop: `1px solid ${C.linha}`, background: forte ? '#eef4fd' : '#fff', fontWeight: forte ? 900 : 500, color: forte ? C.noite : C.tinta }}><span>{t}</span><span style={{ whiteSpace: 'nowrap' }}>{v}</span></div>
          ))}
        </div>
        {p.leitura && <P>{p.leitura}</P>}
        <div style={{ fontSize: 11.5, color: C.suave }}>{p.nota || 'Exemplo com números redondos, para mostrar o raciocínio. Não é promessa de resultado.'}</div>
      </>);
    case 'checklist':
      return (<>
        <Chapeu>Para usar hoje</Chapeu><H>{p.titulo}</H>
        {p.itens.map((t) => (
          <div key={t} style={{ display: 'flex', gap: 11, padding: '9px 0', borderBottom: `1px solid ${C.linha}`, fontSize: 15, lineHeight: 1.45, color: C.tinta }}><span style={{ width: 17, height: 17, border: `2px solid ${C.azul}`, borderRadius: 4, flexShrink: 0, marginTop: 2 }} />{t}</div>
        ))}
      </>);
    case 'contracapa':
      return (
        <div style={{ minHeight: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center', textAlign: 'center', color: '#fff' }}>
          <Chapeu>Na próxima edição</Chapeu><H cor="#fff">{p.titulo}</H>
          <P style={{ color: '#cbd5e1' }}>{p.texto}</P>
          {aoClicar && <button onClick={aoClicar} style={{ alignSelf: 'center', marginTop: 8, padding: '12px 22px', borderRadius: 10, border: 'none', background: C.ouro, color: C.noite, fontWeight: 900, fontSize: 15, cursor: 'pointer' }}>Abrir a busca do BidPro</button>}
          <div style={{ marginTop: 30, fontSize: 11.5, lineHeight: 1.6, color: '#94a3b8' }}>{titulo}<br />Conteúdo educativo. Não promete lucro e não substitui a análise de um advogado, contador ou vistoriador antes do lance.<br />© BidPro Brasil. Uso pessoal de quem comprou ou assina.</div>
        </div>
      );
    default:
      return (<>
        {p.chapeu && <Chapeu>{p.chapeu}</Chapeu>}<H>{p.titulo}</H>
        {p.linha && <P style={{ fontSize: 17, color: C.suave, fontWeight: 600 }}>{p.linha}</P>}
        {(p.paragrafos || []).map((t) => <P key={t}>{t}</P>)}
        {p.destaque && <Destaque>{p.destaque}</Destaque>}
        {p.fonte && <Fonte>{p.fonte}</Fonte>}
      </>);
  }
}

const fundo = (tipo) => (tipo === 'capa' || tipo === 'contracapa' ? C.noite : C.papel);

export function imprimirRevista({ paginas, titulo, capa }) {
  const corpo = paginas.map((p, i) => `<section style="background:${fundo(p.tipo)};padding:${p.tipo === 'capa' ? 0 : '13mm 13mm 11mm'}"><div class="m">${renderToStaticMarkup(<PaginaRevista p={p} capa={capa} titulo={titulo} />)}</div>${p.tipo === 'capa' ? '' : `<footer>Revista BidPro · ${i + 1}</footer>`}</section>`).join('');
  imprimirHtml(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><base href="${window.location.origin}/"><style>@page{size:148mm 222mm;margin:0}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{margin:0;font-family:Inter,Segoe UI,Arial,sans-serif}section{width:148mm;height:222mm;overflow:hidden;position:relative;break-after:page}.m{height:100%;zoom:.86}footer{position:absolute;bottom:5mm;left:0;right:0;text-align:center;font-size:9px;color:#94a3b8}</style></head><body>${corpo}</body></html>`, titulo);
}

export default function LeitorRevista({ capitulos, titulo, capa, onClose, onBuscar, itemId, supabase, userId }) {
  const paginas = useMemo(() => lerPaginas(capitulos), [capitulos]);
  const total = paginas.length;
  const [i, setI] = useState(0);
  const pronto = useRef(!userId);
  const toque = useRef(null);
  const folha = useRef(null);
  const ir = useCallback((n) => { pronto.current = true; setI((a) => Math.min(total - 1, Math.max(0, a + n))); }, [total]);

  useEffect(() => {
    if (!userId) return undefined;
    let vivo = true;
    supabase.from('leitura_progresso').select('pagina').eq('user_id', userId).eq('item_tipo', 'ebook').eq('item_id', String(itemId)).maybeSingle()
      .then(({ data: r, error }) => {
        if (!vivo) return;
        if (error) console.warn('[revista] progresso ilegível, começa da capa:', error.message);
        // Só reposiciona quem ainda não virou página enquanto a leitura vinha; edição concluída recomeça da capa.
        if (!pronto.current && r?.pagina > 1 && r.pagina < total) setI(r.pagina - 1);
        pronto.current = true;
      });
    return () => { vivo = false; };
  }, [userId, itemId, total, supabase]);

  useEffect(() => {
    if (folha.current) folha.current.scrollTop = 0;
    if (!userId || !pronto.current || i === 0) return;
    const agora = new Date().toISOString();
    supabase.from('leitura_progresso').upsert({
      user_id: userId, item_tipo: 'ebook', item_id: String(itemId), pagina: i + 1, total_paginas: total,
      pct: Math.round(((i + 1) / total) * 100), concluido_em: i === total - 1 ? agora : null, atualizado_em: agora,
    }, { onConflict: 'user_id,item_tipo,item_id' }).then(({ error }) => { if (error) console.warn('[revista] progresso não salvo:', error.message); });
  }, [i, userId, itemId, total, supabase]);

  useEffect(() => {
    const k = (e) => { if (e.key === 'ArrowRight') ir(1); else if (e.key === 'ArrowLeft') ir(-1); else if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    const antes = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = antes; };
  }, [ir, onClose]);

  const p = paginas[i];
  if (!p) return null;
  const bt = { background: 'rgba(255,255,255,0.12)', color: '#fff', border: 'none', borderRadius: 9, padding: '9px 12px', display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: 13, cursor: 'pointer' };
  return (
    <div role="dialog" aria-label={titulo} style={{ position: 'fixed', inset: 0, zIndex: 9999, background: '#050c18', display: 'flex', flexDirection: 'column' }}
      onTouchStart={(e) => { toque.current = [e.touches[0].clientX, e.touches[0].clientY]; }}
      onTouchEnd={(e) => {
        if (!toque.current) return;
        const dx = e.changedTouches[0].clientX - toque.current[0]; const dy = e.changedTouches[0].clientY - toque.current[1];
        toque.current = null;
        if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.6) ir(dx < 0 ? 1 : -1);
      }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', paddingTop: 'max(10px, env(safe-area-inset-top))' }}>
        <button onClick={onClose} aria-label="Fechar" style={bt}><X size={17} /></button>
        <div style={{ flex: 1, minWidth: 0, color: '#e2e8f0', fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{titulo}</div>
        <button onClick={() => imprimirRevista({ paginas, titulo, capa })} style={bt}><Download size={15} /> PDF</button>
      </div>
      <div style={{ flex: 1, minHeight: 0, display: 'flex', justifyContent: 'center', padding: '0 10px' }}>
        <div ref={folha} style={{ width: '100%', maxWidth: 620, height: '100%', overflowY: 'auto', background: fundo(p.tipo), borderRadius: 10, padding: p.tipo === 'capa' ? 0 : '26px 24px 30px', boxSizing: 'border-box' }}>
          <PaginaRevista p={p} capa={capa} titulo={titulo} aoClicar={onBuscar} />
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14, padding: '10px 12px', paddingBottom: 'max(10px, env(safe-area-inset-bottom))' }}>
        <button onClick={() => ir(-1)} disabled={i === 0} aria-label="Página anterior" style={{ ...bt, opacity: i === 0 ? 0.35 : 1 }}><ChevronLeft size={18} /> Voltar</button>
        <span style={{ color: '#cbd5e1', fontSize: 13, fontWeight: 700, minWidth: 62, textAlign: 'center' }}>{i + 1} de {total}</span>
        <button onClick={() => ir(1)} disabled={i === total - 1} aria-label="Próxima página" style={{ ...bt, background: C.azul, opacity: i === total - 1 ? 0.35 : 1 }}>Próxima <ChevronRight size={18} /></button>
      </div>
    </div>
  );
}
