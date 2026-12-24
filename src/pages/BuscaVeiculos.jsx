import { marcasDoTermo } from '../lib/marcas';
import InputReais from '../components/InputReais';
import React, { useEffect, useRef, useState } from 'react';
import { ORIGEM_VENDA, ORIGENS_EXTRAJUDICIAIS } from '../utils/origemVeiculo';
import { useNavigate } from 'react-router-dom';
import { Car, Filter, Loader2, Lock, MapPin, X } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { parseDataLocal } from '../utils/format';
import { useIsMobile } from '../utils/useIsMobile';
import { lerSessao, gravarSessao, useRolagemDaLista } from '../utils/estadoLista';
import { useAuth } from '../contexts/AuthContext';
import { registrarEvento } from '../utils/tracker';
import { usePlanos } from '../contexts/PlanosContext';
import SeletorAcervo from '../components/SeletorAcervo';
import { ehEquipeVeiculos, fonteVeiculos, rotaVeiculo, dadosRestritosVeiculos, useAcessoVeiculos, CHECKOUT_VEICULOS } from '../utils/veiculosAcesso';

// Card da busca SÓ mostra o veículo e leva à página dele (30/09, dono): FIPE sob demanda, link do
// leiloeiro e proposta de compra direta ficam em VeiculoDetalhe (components/PropostaVeiculoModal).

const ESTADOS = ['AC','AL','AM','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT','PA','PB','PE','PI','PR','RJ','RN','RO','RR','RS','SC','SE','SP','TO'];
const POR_PAGINA = 20;

// Mesma lição de `Busca.jsx` (imóveis): NUNCA `select('*')`. `raw` e `descricao` completa
// (sem truncar no banco) ficam de fora — pesam e não aparecem no card.
// 15/10 (dono): SÓ pátio confirmado — 'nao_confirmado' (opção 2 de 05/10) saiu: "isso pode trazer complicações".
// 06/12 (dono, "Libere ambos"): só fica fora o veículo que ainda precisa de RETOMADA (o executado esconde o carro).
// 'nao_confirmado' volta, com selo: local de vistoria informado OU origem não identificada sem sinal de retomada
// (trigger trg_veiculo_origem_venda). 'indefinido' = judicial sem prova, "em mãos de" ou sinal de retomada — fora.
// 23/12 (dono, "Mostrar com aviso"): nos sites de veiculo_fonte_com_aviso (hoje todos) o 'indefinido' também aparece, com selo próprio —
// o banco marca exibir_com_aviso, nunca quando o texto diz que o carro está com o devedor.
const PATIO_VISIVEL = 'status_patio.in.(confirmado,nao_confirmado),exibir_com_aviso.is.true';
const COLUNAS = [
  'id', 'titulo', 'descricao', 'marca', 'marca_busca', 'modelo', 'ano_fabricacao', 'ano_modelo', 'placa', 'km',
  'valor_minimo', 'valor_avaliacao', 'valor_fipe', 'fipe_status', 'desconto_percentual', 'desconto_fipe_percentual', 'modalidade', 'origem_venda', 'cidade', 'estado', 'fotos', 'data_leilao', 'leiloeiro',
  // Direto da API do leiloeiro (11/09) — ver supabase/migrations/veiculos_leilao_sinais_leiloeiro.sql
  'sinistro', 'is_sucata', 'financiavel', 'combustivel', 'cambio', 'cor', 'motor_alerta', 'ipva_situacao',
  // Categoria do veículo (13/09, pedido do dono) — ver supabase/migrations/veiculos_leilao_tipo_veiculo.sql
  'tipo_veiculo',
  // Resultado REAL do leilão (21/09) — apurado por api/apurar-resultado-leilao-cron.js
  // revisitando a página de cada lote. Substitui a antiga inferência por data ("negativo").
  'resultado_leilao', 'valor_lance_vencedor', 'teve_lance',
  // Motor declarado pelo leiloeiro (29/09) — ver supabase/migrations/20260929_veiculo_motor_status.sql
  'motor_status',
  // Pátio (05/10, opção 2 do dono): 'nao_confirmado' aparece com selo — ver scripts/lib/patio-veiculo.mjs
  'status_patio',
  // Pátio (29/09): nome do pátio quando o leiloeiro tem vários na mesma cidade ("Guarulhos III").
  'patio',
  // 2ª praça (22/10): o mesmo carro publicado como 2 lotes vira 1 card — ver 20261022_veiculos_gemeos.sql.
  'valor_minimo_2', 'data_leilao_2',
  // Piso do vendedor (31/10) — Superbid "Tomada de preço"; selo e filtro "Aceita proposta" (api/_superbid-preco.js).
  'valor_piso_proposta',
].join(',');
// PÚBLICO (20/10): a vitrine não tem o que leva ao leiloeiro — descrição, placa, nome e pátio chegam
// por dadosRestritosVeiculos() só para quem tem o plano (ver utils/veiculosAcesso.js).
const RESTRITAS = new Set(['descricao', 'placa', 'leiloeiro', 'patio']);
const COLUNAS_PUBLICAS = COLUNAS.split(',').filter((c) => !RESTRITAS.has(c)).join(',');

// RESULTADO DO LEILÃO — mesmo par de opções/critério de Busca.jsx (imóveis), mesma apuração
// (api/apurar-resultado-leilao-cron.js processa os dois acervos no mesmo run). 'sem_lance'
// agrupa 'sem_lance' E 'indeterminado' (pedido do dono, 21/09: "coloque para parecer junto
// com sem lance") — nenhum dos dois tem sinal de venda; a distinção honesta fica só na tela do
// veículo, que reapura contra o leiloeiro ao abrir e resolve o indeterminado quando dá. Já
// 'nao_apurado' aqui é só NULL (nunca tentado).
// MOTOR (29/09, pedido do dono): o que o LEILOEIRO declarou — "motor: funcionando" no bloco de
// vistoria, "motor: danificado", "veículo não funciona". Só ~7% dos lotes dizem alguma coisa
// (LJUD nunca), então "Não informado" é opção de primeira classe e o padrão continua "Qualquer":
// escolher "Funcionando" esconde os 93% desconhecidos, e o rótulo deixa claro que é declaração
// do edital, não garantia nossa.
const MOTOR_OPTS = [
  ['funciona', 'Funcionando (declarado)', 'O leiloeiro declarou o motor funcionando. É informação do edital, não garantia.'],
  ['nao_funciona', 'Não funciona / avariado', 'O leiloeiro declarou motor avariado, danificado, sem funcionar ou sem motor.'],
  // 30/09: duas declarações que caíam em "não informado" (migração 20260930_motor_nao_testado_servivel).
  ['nao_testado', 'Não testado (declarado)', 'O leiloeiro declarou que o motor não foi testado — o funcionamento é incerto.'],
  // 'servivel' ("Sucata — motor servível") SAIU em 30/10: sucata ficou fora do acervo (decisão do dono).
  ['nao_informado', 'Não informado', 'O leiloeiro não diz nada sobre o motor — a maioria dos lotes.'],
];

const RESULTADO_OPTS = [
  // 'Com lance' SAIU (13/10, dono): lote arrematado não aceita proposta e já sai da vitrine na
  // varredura horária (desativar_leiloes_encerrados) — o filtro só listaria o que não se pode comprar.
  ['sem_lance', 'Sem lance', 'Confirmado na página do leiloeiro: o leilão encerrou sem nenhum lance. Oportunidade de propor compra direta.'],
  // 22/10: a busca só mostra o que ainda dá para disputar — vencido sem resultado não aparece em lugar nenhum.
  ['nao_apurado', 'Ainda não apurado', 'Leilão ainda aberto, sem resultado. O vencido só aparece em "Sem lance", depois de apurado.'],
];

// "Tipo de veículo" (13/09, pedido do dono) — NÃO é o mesmo campo que `tipoMonta`
// (severidade de dano/sucata, coluna `sinistro`) nem `modalidade` (judicial/extrajudicial).
// Sem opção "não classificado" de propósito: ao contrário de `modalidade`, `tipo_veiculo`
// é inferência best-effort (igual `marca`) — muita coisa ainda fica NULL (marca+modelo sem
// nenhuma palavra de categoria reconhecível), e "Qualquer" já cobre esse caso sem precisar
// de uma opção própria para "não sei".
const TIPOS_VEICULO_LABEL = {
  carro: 'Carro', moto: 'Moto', caminhao: 'Caminhão', onibus: 'Ônibus',
  van_utilitario: 'Van/Utilitário', maquina: 'Máquina/Trator', reboque: 'Reboque', embarcacao: 'Embarcação',
};

// 'nao_identificado' é ESTADO, não ausência — mesmo princípio de classificarPatio() (a
// dúvida também aparece na lista, nunca vira um lote invisível).

// Opções de "tipo de monta" (11/09, filtro pedido pelo dono). As 4 classificações padrão do
// mercado segurador — mesmas que `SINISTRO_COR` já reconhece. "grande monta"/"perda total"
// não têm ocorrência no acervo ainda (só SODRE/SUPORTE rodaram), mas são categorias REAIS que
// o leiloeiro usa, não inventadas — ficam disponíveis desde já para quando aparecerem.
// Avaliação/desconto (24/09): só ~2% dos lotes de veículo trazem avaliação do leiloeiro — o
// filtro é honesto (não inventa valor), mas precisa DIZER que deixa de fora quem não informa,
// senão a lista curta parece "não há oportunidade".
const AVISO_SEM_AVALIACAO = 'Poucos leiloeiros de veículos informam avaliação — este filtro mostra só os lotes que informam.';
// REFERÊNCIA = FIPE, ou a avaliação do leiloeiro quando não há FIPE (13/10, dono: "coloco quanto pretendo
// investir e quero saber qual FIPE consigo comprar"). FIPE primeiro: é a mesma régua para todo o
// acervo; a avaliação judicial varia de perito para perito. Sem nenhuma das duas, o lote fica fora.
const AVISO_SEM_REFERENCIA = 'Usa a FIPE e, sem ela, a avaliação do leiloeiro — lote sem nenhuma das duas fica fora. A FIPE do acervo é preenchida aos poucos (lote noturno + ao abrir o veículo).';
const avisoCobertura = { display: 'block', marginTop: 4, fontSize: 11, color: '#64748b', lineHeight: 1.3 };

const TIPOS_MONTA = ['sem sinistro', 'pequena monta', 'média monta', 'grande monta', 'perda total'];
// "Não informado" (23/09): 8.307 dos ~8.800 veículos ativos vêm SEM classificação de monta do
// leiloeiro — sem esta opção, marcar "Sem sinistro" escondia quase todo o acervo.
const MONTA_NAO_INFORMADA = 'nao_informado';

// FILTROS QUE ESCONDEM QUEM NÃO INFORMOU (26/10, dono). Cada um diz: quando está ativo, quais lotes ficam de
// fora SÓ porque o leiloeiro não trouxe aquele dado (`semInfo` aplica o "não informado" na consulta), o texto
// do aviso e o que o botão faz (`ver`: mostra exatamente esses; sem `ver`, o botão tira o filtro).
const FILTROS_SEM_INFO = [
  { k: 'motor', ativo: (f) => f.motor && f.motor !== 'nao_informado', rotulo: 'a condição do motor',
    semInfo: (q) => q.is('motor_status', null), ver: (f) => ({ ...f, motor: 'nao_informado' }) },
  { k: 'tipoMonta', ativo: (f) => f.tipoMonta.length > 0 && !f.tipoMonta.includes(MONTA_NAO_INFORMADA), rotulo: 'o tipo de monta (sinistro)',
    semInfo: (q) => q.is('sinistro', null), ver: (f) => ({ ...f, tipoMonta: [...f.tipoMonta, MONTA_NAO_INFORMADA] }), verRotulo: 'Incluir os sem informação' },
  { k: 'valorRefMin', ativo: (f) => !!f.valorRefMin, rotulo: 'FIPE nem avaliação',
    semInfo: (q) => q.is('valor_fipe', null).or('valor_avaliacao.is.null,valor_avaliacao.eq.0') },
  { k: 'valorAvaliacaoMax', ativo: (f) => !!f.valorAvaliacaoMax, rotulo: 'FIPE nem avaliação',
    semInfo: (q) => q.is('valor_fipe', null).or('valor_avaliacao.is.null,valor_avaliacao.eq.0') },
  { k: 'descontoMin', ativo: (f) => !!f.descontoMin, rotulo: 'referência para calcular o desconto',
    semInfo: (q) => q.is('desconto_fipe_percentual', null).is('desconto_percentual', null) },
  { k: 'anoMin', ativo: (f) => !!f.anoMin, rotulo: 'o ano', semInfo: (q) => q.is('ano_fabricacao', null) },
  { k: 'anoMax', ativo: (f) => !!f.anoMax, rotulo: 'o ano', semInfo: (q) => q.is('ano_fabricacao', null) },
  { k: 'valorMin', ativo: (f) => !!f.valorMin, rotulo: 'o lance mínimo', semInfo: (q) => q.is('valor_minimo', null) },
  { k: 'valorMax', ativo: (f) => !!f.valorMax, rotulo: 'o lance mínimo', semInfo: (q) => q.is('valor_minimo', null) },
];
const OPCOES_MONTA = [...TIPOS_MONTA.map(t => [t, t[0].toUpperCase() + t.slice(1)]), [MONTA_NAO_INFORMADA, 'Não informado']];

// Múltipla escolha num campo do tamanho de um <select> (23/09, pedido do dono: "permitir uma
// múltipla escolha nesse filtro"). Vazio = qualquer. Fecha ao clicar fora.
const chaveBusca = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
function MultiEscolha({ valores, opcoes, onChange, busca = false, vazio = 'Qualquer' }) {
  const [aberto, setAberto] = useState(false);
  const [termo, setTermo] = useState('');
  const ref = useRef(null);
  useEffect(() => {
    if (!aberto) return undefined;
    const fora = (e) => { if (ref.current && !ref.current.contains(e.target)) setAberto(false); };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [aberto]);
  const rotulo = !valores.length ? vazio
    : valores.length === 1 ? (opcoes.find(([v]) => v === valores[0])?.[1] || valores[0])
    : `${valores.length} selecionados`;
  const alternar = (v) => onChange(valores.includes(v) ? valores.filter(x => x !== v) : [...valores, v]);
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" onClick={() => setAberto(a => !a)} style={{ ...inp, textAlign: 'left', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{rotulo}</span>
        <span style={{ fontSize: 10, color: '#64748b', marginLeft: 6 }}>▾</span>
      </button>
      {aberto && (
        <div style={{ position: 'absolute', zIndex: 30, top: '100%', left: 0, right: busca ? 'auto' : 0, minWidth: '100%', width: busca ? 260 : undefined, marginTop: 4, background: 'white', border: '1px solid #e2e8f0', borderRadius: 8, boxShadow: '0 8px 20px rgba(15,23,42,.12)', padding: 6, maxHeight: 320, overflowY: 'auto' }}>
          {busca && (
            <input autoFocus placeholder="Buscar…" value={termo} onChange={e => setTermo(e.target.value)}
              style={{ ...inp, marginBottom: 4, position: 'sticky', top: 0 }} />
          )}
          {valores.length > 0 && (
            <button type="button" onClick={() => onChange([])} style={{ background: 'none', border: 'none', color: '#2563eb', fontSize: 12, fontWeight: 700, cursor: 'pointer', padding: '4px 8px' }}>Limpar seleção</button>
          )}
          {busca && !opcoes.length && <div style={{ padding: '6px 8px', fontSize: 12, color: '#94a3b8' }}>Carregando…</div>}
          {opcoes.filter(([v, l]) => !busca || !termo || valores.includes(v) || chaveBusca(l).includes(chaveBusca(termo))).map(([v, l]) => (
            <label key={v} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', fontSize: 13, cursor: 'pointer', borderRadius: 6 }}>
              <input type="checkbox" checked={valores.includes(v)} onChange={() => alternar(v)} /> {l}
            </label>
          ))}
          {valores.length > 0 && (
            <button type="button" onClick={() => onChange([])} style={{ marginTop: 4, width: '100%', background: 'none', border: 'none', color: '#0D63DB', fontSize: 12, fontWeight: 700, cursor: 'pointer', padding: 6 }}>Limpar seleção</button>
          )}
        </div>
      )}
    </div>
  );
}

// PRAZO DO LEILÃO — mesma regra de src/pages/Busca.jsx (imóveis, pedido do dono 11/09):
// janelas CUMULATIVAS a partir de hoje, e 'sem_data' como opção EXPLÍCITA (não omissão) —
// leiloeiro que ainda não marcou a praça não pode sumir da lista por causa disso.
// 'negativo' (17/09) SAIU DAQUI em 21/09: era só INFERÊNCIA por data ("a data já passou e o
// veículo continua ativo" — nenhuma fonte informava o resultado de verdade). Virou o filtro
// "Resultado do leilão" abaixo, com apuração REAL (api/apurar-resultado-leilao-cron.js
// revisita a página de cada lote) — mesmo padrão de Busca.jsx (imóveis).
function calcularJanelaPrazo(opcao) {
  if (!opcao) return null;
  if (opcao === 'sem_data') return { tipo: 'sem_data' };
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const iso = (d) => d.toISOString().slice(0, 10);
  const dias = opcao === 'proximos_7' ? 7 : opcao === 'proximos_15' ? 15 : null;
  if (dias) return { tipo: 'janela', de: iso(hoje), ate: iso(new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + dias)) };
  const meses = opcao === 'este_mes' ? 1 : opcao === 'proximo_mes' ? 2 : opcao === 'proximo_trimestre' ? 4 : null;
  if (!meses) return null;
  const fim = new Date(hoje.getFullYear(), hoje.getMonth() + meses, 0);
  return { tipo: 'janela', de: iso(hoje), ate: iso(fim) };
}

// Nome do card (22/10): sem modelo (SUPERBID ~3,3 mil, LJUD todos) o card dizia só "CHEVROLET" — cinco
// Spark diferentes pareciam o mesmo carro repetido. Sem modelo, usa o 1º trecho do título do leiloeiro.
const nomeDoCard = (v) => {
  const marca = v.marca ? (v.marca_busca || v.marca) : null;
  if (v.modelo) return [marca, v.modelo].filter(Boolean).join(' ');
  const t = String(v.titulo || '').split(/,|\s[–-]\s/)[0].trim();
  return (t.length > 60 ? `${t.slice(0, 58)}…` : t) || marca || 'Veículo';
};
const fmtBRL = (v) => (v ? 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—');

function fmtDataLeilao(d) {
  if (!d) return 'A confirmar';
  const dt = parseDataLocal(d);
  if (!dt) return d;
  return dt.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

// Mesmo estilo de contagem regressiva de `Busca.jsx` — reescrito aqui em vez de
// importado porque o de lá carrega premissas de modalidade de imóvel que não existem
// em veículo (venda_direta/venda_online).
// dias < 0 (17/09, copy corrigida 21/09): NÃO vira null — o leilão já passou, ponto; deixou de
// AFIRMAR "sem comprador" aqui porque agora existe sinal REAL pra isso (`v.resultado_leilao`,
// renderizado à parte no card) — esta função só descreve DATA, nunca resultado.
function contagemLeilao(d) {
  if (!d) return null;
  const dt = parseDataLocal(d);
  if (!dt) return null;
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const alvo = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
  const dias = Math.round((alvo - hoje) / 86400000);
  const data = dt.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
  if (dias < 0) return { dias, encerrado: true, texto: `Leilão encerrado · ${data}`, bg: '#f1f5f9', fg: '#475569' };
  const texto = dias === 0 ? `Encerra hoje · ${data}` : dias === 1 ? `Encerra amanhã · ${data}` : `Encerra em ${dias} dias · ${data}`;
  const cor = dias <= 3 ? { bg: '#fee2e2', fg: '#b91c1c' } : dias <= 10 ? { bg: '#fef3c7', fg: '#92400e' } : { bg: '#eff6ff', fg: '#084BA6' };
  return { dias, texto, ...cor };
}

// Badge de RESULTADO REAL (21/09) — distinto da contagem de data acima. Só aparece quando a
// apuração já rodou; ausente = "ainda não apurado" (nada exibido, não é "sem resultado").
// 'indeterminado' aparece no CARD com o nome honesto — o filtro "Sem lance" já o inclui junto
// (pedido do dono, 21/09), mas o rótulo individual não pode fingir confirmação que não existe.
// Só DUAS saídas para o cliente (dono, 24/09): "Com lance" ou "Sem lance". 'indeterminado' continua
// no banco (a reapuração usa), mas não aparece: sem sinal de lance, é tratado como sem lance.
// `teve_lance` (24/09): lance registrado na fonte (SUPERBID: preço acima do mínimo) — o Ka e o Compass
// do dono tinham lance abaixo da reserva e apareciam como "indeterminado" dentro de "Sem lance".
const RESULTADO_BADGE = {
  vendido: { texto: 'Com lance', bg: '#dcfce7', fg: '#15803d' },
  sem_lance: { texto: 'Sem lance', bg: '#f3e8ff', fg: '#6d28d9' },
};
// 24/09 (tarde, Montana SUPERBID do dono): 'indeterminado' NÃO é sem lance — na SUPERBID quase
// sempre é lance abaixo da reserva (condicional). Sem confirmação não há selo nem filtro: fica
// como "ainda não apurado" até a apuração decidir. Continuam só duas saídas visíveis.
// só vale depois de apurado: leilão ainda aberto com lance não tem RESULTADO
const chaveResultado = (v) => (v.teve_lance && v.resultado_leilao ? 'vendido' : v.resultado_leilao);

// Desconto = quanto o lance mínimo está abaixo da avaliação do PRÓPRIO leiloeiro. Sem
// avaliação (comum quando a API não a traz), não há desconto para mostrar — melhor
// omitir do que inventar um número. Trava contra outlier (avaliação absurdamente baixa
// ou lance acima da avaliação) na mesma linha do que já existe para imóveis.
function desconto(v) {
  // Prefere a coluna gravada pelo scraper (11/09) — mesmo cálculo, só evita reprocessar em
  // todo render. Recalcula só para linha antiga que ainda não passou pela migração/backfill.
  if (v.desconto_percentual != null) return v.desconto_percentual;
  const min = Number(v.valor_minimo) || 0;
  const aval = Number(v.valor_avaliacao) || 0;
  if (!min || !aval || min >= aval) return null;
  const pct = Math.round((1 - min / aval) * 100);
  if (pct <= 0 || pct > 95) return null;
  return pct;
}

// Cores por severidade — "monta" é a classificação padrão do mercado segurador
// (pequena/média/grande monta, perda total). Vem DIRETO do leiloeiro (lot_sinister), não é
// inferência nossa.
const SINISTRO_COR = {
  'pequena monta': { bg: '#fef3c7', fg: '#92400e' },
  'média monta': { bg: '#fed7aa', fg: '#9a3412' },
  'grande monta': { bg: '#fecaca', fg: '#991b1b' },
  'perda total': { bg: '#fecaca', fg: '#991b1b' },
};
const corSinistro = (s) => SINISTRO_COR[String(s || '').toLowerCase()] || { bg: '#f1f5f9', fg: '#475569' };

function fotosArray(v) {
  const f = v?.fotos;
  // Foto pelo nosso proxy (vitrine pública): o card pede a miniatura WebP 480 px, cacheada na CDN.
  if (Array.isArray(f)) return f.filter(Boolean).map((u) => (String(u).startsWith('/api/img-proxy?veiculo=') ? `${u}&w=480` : u));
  return [];
}

// Mesmo componente de `Busca.jsx`: só carrega a imagem quando entra na viewport, e
// avança para o próximo candidato se o primeiro link quebrar (hotlink do leiloeiro cai
// com frequência).
function LazyImage({ src, alt, style }) {
  const ref = useRef(null);
  const [visible, setVisible] = useState(false);
  const cands = Array.isArray(src) ? src.filter(Boolean) : (src ? [src] : []);
  const [idx, setIdx] = useState(0);
  useEffect(() => { setIdx(0); }, [Array.isArray(src) ? src.join('|') : src]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setVisible(true); obs.disconnect(); }
    }, { rootMargin: '100px' });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  const atual = cands[idx] || null;
  return (
    <div ref={ref} style={{ ...style, background: '#f1f5f9', overflow: 'hidden', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {visible && atual
        ? <img src={atual} alt={alt} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} onError={() => setIdx(i => i + 1)} />
        : <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, color: '#cbd5e1', width: '100%', height: '100%' }}>
            <Car size={28} strokeWidth={1.5} />
            {(!cands.length || idx >= cands.length) && (
              <span style={{ fontSize: 9, color: '#94a3b8', fontWeight: 600, textAlign: 'center' }}>{cands.length ? 'Foto indisponível' : 'Leiloeiro não divulgou foto'}</span>
            )}
          </div>
      }
    </div>
  );
}

const inp = { width: '100%', padding: '9px 10px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, background: 'white', color: '#111111', boxSizing: 'border-box' };
const lbl = { fontSize: 10, fontWeight: 700, color: '#475569', display: 'block', marginBottom: 5, textTransform: 'uppercase', letterSpacing: 0.5 };

function filtrosVazios() {
  return {
    estado: [], cidade: [], tipoVeiculo: '', marca: '', modelo: '', anoMin: '', anoMax: '', valorMin: '', valorMax: '',
    valorRefMin: '', valorAvaliacaoMax: '', descontoMin: '', descontoBase: '', tipoMonta: [], origem: '', prazo: '', resultadoLeilao: '', motor: '', ordenacao: 'atualizado_desc',
    aceitaProposta: '', // '' = desligado, '1' = ligado — `filtroAtivo` trata qualquer string não vazia como ativo
  };
}

// Filtros da busca como FUNÇÃO (24/09): a mesma régua serve à busca e ao diagnóstico do "nenhum
// veículo" — `ign` tira filtros para medir quanto cada um corta. Uma cópia só da regra.
function aplicarFiltros(q, f, ign = new Set()) {
  // ESTADO e CIDADE DO PÁTIO em múltipla escolha (29/09, pedido do dono). A cidade vem normalizada
  // pelo nome oficial do IBGE (trigger trg_zz_veiculo_local) e o valor é "Cidade|UF" — há
  // municípios homônimos em estados diferentes, então o par é comparado junto.
  if (!ign.has('estado') && f.estado.length) q = q.in('estado', f.estado);
  if (!ign.has('cidade') && f.cidade.length) {
    const pares = f.cidade.map((c) => { const [nome, uf] = String(c).split('|'); return `and(cidade.eq."${nome.replace(/"/g, '')}",estado.eq.${uf})`; });
    q = q.or(pares.join(','));
  }
  if (!ign.has('tipoVeiculo') && f.tipoVeiculo) q = q.eq('tipo_veiculo', f.tipoVeiculo);
  // Marca: OR com o título (24/09) — 30% dos lotes vêm sem `marca` (SODRE/SUPERBID trazem só
  // "HONDA CG 160..." no título) e o ilike só na coluna os escondia, como o `modelo` acima.
  // 02/10 (dono: "não separar VW de Volkswagen"): `marca_busca` é a marca CANÔNICA (VW→VOLKSWAGEN,
  // GM→CHEVROLET, M.BENZ→MERCEDES-BENZ…), ou a inferida do título quando a fonte não traz — ver
  // migração 20261002_marca_busca_canonica. O que se digita expande pelos apelidos (src/lib/marcas.js):
  // "vw" acha VOLKSWAGEN e "volk" acha os lotes gravados como VW.
  if (!ign.has('marca') && f.marca.trim()) {
    const t = f.marca.trim().replace(/[,()"]/g, ' ');
    const canon = marcasDoTermo(t);
    q = q.or([`marca_busca.ilike.%${t}%`, `marca.ilike.%${t}%`, `titulo.ilike.%${t}%`,
      ...(canon.length ? [`marca_busca.in.(${canon.map((c) => `"${c}"`).join(',')})`] : [])].join(','));
  }
  // Nome/modelo: OR com o título — SUPORTE ainda não separa marca/modelo (~117 de 237
  // linhas sem `modelo`), e o nome do carro vem só dentro do título nesses casos. Buscar
  // só em `modelo` esconderia esse leiloeiro inteiro do filtro.
  if (!ign.has('modelo') && f.modelo.trim()) { const t = f.modelo.trim(); q = q.or(`modelo.ilike.%${t}%,titulo.ilike.%${t}%`); }
  if (!ign.has('anoMin') && f.anoMin) q = q.gte('ano_fabricacao', Number(f.anoMin));
  if (!ign.has('anoMax') && f.anoMax) q = q.lte('ano_fabricacao', Number(f.anoMax));
  if (!ign.has('valorMax') && f.valorMax) q = q.lte('valor_minimo', Number(f.valorMax));
  if (!ign.has('valorMin') && f.valorMin) q = q.gte('valor_minimo', Number(f.valorMin));
  // Faixa de REFERÊNCIA (FIPE; sem FIPE, a avaliação) — cada limite num `or` próprio, e o PostgREST
  // combina os dois por AND. `valorAvaliacaoMax` manteve o nome por compatibilidade; hoje é o teto da referência.
  if (!ign.has('valorRefMin') && f.valorRefMin) { const n = Number(f.valorRefMin); q = q.or(`valor_fipe.gte.${n},and(valor_fipe.is.null,valor_avaliacao.gte.${n})`); }
  if (!ign.has('valorAvaliacaoMax') && f.valorAvaliacaoMax) { const n = Number(f.valorAvaliacaoMax); q = q.or(`valor_fipe.lte.${n},and(valor_fipe.is.null,valor_avaliacao.gt.0,valor_avaliacao.lte.${n})`); }
  // DESCONTO SOBRE (14/10, dono): FIPE · avaliação · padrão = FIPE e, sem FIPE, a avaliação — a mesma
  // régua da faixa de referência acima. `desconto_fipe_percentual` é mantido por trigger no banco.
  if (!ign.has('descontoMin') && f.descontoMin) {
    const n = Number(f.descontoMin);
    if (f.descontoBase === 'fipe') q = q.gte('desconto_fipe_percentual', n);
    else if (f.descontoBase === 'avaliacao') q = q.gte('desconto_percentual', n);
    else q = q.or(`desconto_fipe_percentual.gte.${n},and(valor_fipe.is.null,desconto_percentual.gte.${n})`);
  }
  // "Aceita proposta" (31/10, dono): piso do vendedor abaixo do preço publicado.
  if (!ign.has('aceitaProposta') && f.aceitaProposta) q = q.not('valor_piso_proposta', 'is', null);
  if (!ign.has('tipoMonta') && f.tipoMonta.length) {
    const montas = f.tipoMonta.filter(t => t !== MONTA_NAO_INFORMADA);
    const conds = [];
    if (montas.length) conds.push(`sinistro.in.(${montas.map(t => `"${t}"`).join(',')})`);
    if (f.tipoMonta.includes(MONTA_NAO_INFORMADA)) conds.push('sinistro.is.null');
    q = q.or(conds.join(','));
  }
  // Origem da venda (25/09): "extrajudicial" agrupa todas as origens sem processo.
  if (!ign.has('origem') && f.origem) q = f.origem === 'extrajudicial' ? q.in('origem_venda', ORIGENS_EXTRAJUDICIAIS) : q.eq('origem_venda', f.origem);
  const janelaPrazo = ign.has('prazo') ? null : calcularJanelaPrazo(f.prazo);
  if (janelaPrazo?.tipo === 'sem_data') q = q.is('data_leilao', null);
  else if (janelaPrazo?.tipo === 'janela') q = q.gte('data_leilao', janelaPrazo.de).lte('data_leilao', janelaPrazo.ate);
  // RESULTADO DO LEILÃO (21/09) — mesma régua de Busca.jsx (imóveis): 'sem_lance' agrupa
  // 'sem_lance' E 'indeterminado' (nenhum tem sinal de venda); 'nao_apurado' é só NULL.
  if (ign.has('resultadoLeilao')) { /* ignorado no diagnóstico */ }
  else if (f.resultadoLeilao === 'sem_lance') q = q.eq('resultado_leilao', 'sem_lance').eq('teve_lance', false);
  else if (f.resultadoLeilao === 'nao_apurado') q = q.is('resultado_leilao', null);
  else if (f.resultadoLeilao === 'vendido') q = q.or('resultado_leilao.eq.vendido,and(teve_lance.is.true,resultado_leilao.not.is.null)');
  else if (f.resultadoLeilao) q = q.eq('resultado_leilao', f.resultadoLeilao);
  // SÓ O QUE DÁ PARA DISPUTAR (22/10, dono) — mesma regra da busca de imóveis: o vencido sem lance
  // aparece SÓ no filtro "Sem lance". `data_leilao` do veículo é o ENCERRAMENTO (última praça).
  // Fica fora do `ign` de propósito: o diagnóstico de "por que não achei" não pode sugerir vencido.
  if (ign.has('resultadoLeilao') || f.resultadoLeilao !== 'sem_lance') q = q.or(`data_leilao.gte.${new Date().toISOString()},data_leilao.is.null`);
  if (ign.has('motor') || !f.motor) { /* sem filtro */ }
  else if (f.motor === 'nao_informado') q = q.is('motor_status', null);
  else q = q.eq('motor_status', f.motor);
  // SUCATA (30/10, dono: "retire dos filtros do leilão as sucatas"): fora do acervo — o gatilho
  // trg_zz_veiculo_fora_do_acervo grava sucata inativa. Isto é a 2ª barreira, sem opção na tela e fora do `ign`.
  q = q.or('is_sucata.is.null,is_sucata.eq.false');
  return q;
}

// Rótulo de cada filtro no diagnóstico do resultado vazio.
const ROTULO_FILTRO = { estado: 'Estado', cidade: 'Cidade do pátio', tipoVeiculo: 'Tipo de veículo', marca: 'Marca', modelo: 'Modelo', anoMin: 'Ano de', anoMax: 'Ano até', valorMin: 'Lance mín.', valorMax: 'Lance máx.', valorRefMin: 'FIPE/avaliação mín.', valorAvaliacaoMax: 'FIPE/avaliação máx.', descontoMin: 'Desconto mín.', tipoMonta: 'Tipo de monta', origem: 'Origem da venda', prazo: 'Prazo do leilão', resultadoLeilao: 'Resultado do leilão', motor: 'Motor', aceitaProposta: 'Aceita proposta' };
const filtroAtivo = (f, k) => Array.isArray(f[k]) ? f[k].length > 0 : String(f[k] ?? '').trim() !== '';

// `embutido` (29/09, pedido do dono): a aba Veículos do Admin mostra lotes e filtros direto, sem
// navegar para esta página — mesmo componente, sem título e sem margens de página.
export default function BuscaVeiculos({ embutido = false } = {}) {
  const nav = useNavigate();
  const isMobile = useIsMobile();
  const { user, role } = useAuth();
  // Preço SÓ do planos_config (25/10, "todo preço vem de usePlanos") — era "R$ 29,90/mês" fixo no convite.
  const planosCtx = usePlanos();
  const precoVeic = planosCtx?.top2?.doBanco && Number(planosCtx.top2.preco) > 0 ? Number(planosCtx.top2.preco) : null;
  const equipe = ehEquipeVeiculos(role);
  const acesso = useAcessoVeiculos(user, role);
  // 25/10 (arena pré-login): o clique de desbloqueio passa a ser medido (lp_cta) e o visitante vai direto ao
  // CADASTRO (o Login também abriria em cadastro por causa do next=/checkout — aqui fica explícito).
  const desbloquear = () => {
    registrarEvento('lp_cta', { alvo: `veiculos_desbloquear${user ? '' : '_anon'}` });
    const planoVeic = new URLSearchParams(String(CHECKOUT_VEICULOS).split('?')[1] || '').get('plano') || 'top2';
    nav(user ? CHECKOUT_VEICULOS : `/login?modo=cadastro&plano=${encodeURIComponent(planoVeic)}&next=${encodeURIComponent(CHECKOUT_VEICULOS)}`);
  };
  // Filtros e página sobrevivem a abrir um veículo e voltar (pedido do dono, 24/09) — por aba,
  // em sessionStorage (ver utils/estadoLista.js). Mescla com o vazio para chave nova não faltar.
  const [filtros, setFiltros] = useState(() => {
    const salvo = { ...filtrosVazios(), ...(lerSessao('veic_filtros', null) || {}) };
    // Sessão de antes de 29/09 guardava estado/cidade como TEXTO: vira lista (cidade livre não
    // tem UF para formar o par, então é descartada em vez de filtrar errado).
    if (!Array.isArray(salvo.estado)) salvo.estado = salvo.estado ? [salvo.estado] : [];
    if (!Array.isArray(salvo.cidade)) salvo.cidade = [];
    return salvo;
  });
  // Opções de cidade: só onde HÁ veículo ativo, com contagem (RPC veiculos_cidades) — a lista
  // acompanha a coleta sozinha, e segue os estados marcados.
  const [cidadesOpc, setCidadesOpc] = useState([]);
  useEffect(() => {
    let vivo = true;
    (async () => {
      const { data, error } = await supabase.rpc('veiculos_cidades', { p_ufs: filtros.estado.length ? filtros.estado : null });
      if (!vivo) return;
      if (error) { console.warn('[veiculos] cidades do filtro:', error.message); setCidadesOpc([]); return; }
      const variosUf = filtros.estado.length !== 1;
      setCidadesOpc((data || []).map((r) => [`${r.cidade}|${r.estado}`, `${r.cidade}${variosUf ? ` — ${r.estado}` : ''} (${r.n})`]));
    })();
    return () => { vivo = false; };
  }, [filtros.estado.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const [mostrarFiltros, setMostrarFiltros] = useState(!isMobile);
  const [resultados, setResultados] = useState([]);
  const [total, setTotal] = useState(0);
  const [diagnostico, setDiagnostico] = useState(null); // resultado vazio: quanto cada filtro corta
  // MOTOR SEM INFORMAÇÃO (26/10, print do dono: "filtros não funcionam"): 89% dos carros vêm do leiloeiro
  // sem dizer nada do motor, e "Funcionando" mostrava 123 de 2.378 sem avisar que o resto ficou de fora.
  const [foraSemInfo, setForaSemInfo] = useState([]); // [{ k, n }] por filtro ativo que esconde "não informado"
  const [pagina, setPagina] = useState(() => Math.max(1, Number(lerSessao('veic_pagina', 1)) || 1));
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState('');


  // RESULTADO VAZIO EXPLICADO (24/09, print do dono: carro + sem lance + ano + lance + avaliação +
  // monta → 0, sem dizer por quê). Tira UM filtro por vez e conta quantos voltariam — só roda quando
  // a busca vem vazia (contagens `head`, sem trazer linhas). Motivo real do caso: 43 dos 47 carros
  // "sem lance" (Superbid) não informam avaliação nem monta, e o filtro por esses campos os exclui.
  async function diagnosticarVazio(f) {
    const ativos = Object.keys(ROTULO_FILTRO).filter(k => filtroAtivo(f, k));
    if (ativos.length < 2) return;
    const base = () => supabase.from(fonteVeiculos(role)).select('id', { count: 'exact', head: true }).eq('ativo', true).or(PATIO_VISIVEL);
    try {
      const contagens = await Promise.all(ativos.map(async k => {
        const { count, error } = await aplicarFiltros(base(), f, new Set([k]));
        return error ? null : { k, n: count || 0 };
      }));
      const ok = contagens.filter(Boolean);
      if (ok.length !== ativos.length) return; // alguma contagem falhou: melhor não sugerir nada do que sugerir errado
      const umSo = ok.filter(c => c.n > 0).sort((a, b) => b.n - a.n).slice(0, 3);
      if (umSo.length || ativos.length > 7) { setDiagnostico(umSo); return; }
      // Nenhum filtro sozinho destrava (o caso do print: avaliação E monta cortam os mesmos
      // veículos) → testa PARES. Até 21 contagens, e só quando a busca vem vazia.
      const pares = [];
      for (let i = 0; i < ativos.length; i++) for (let j = i + 1; j < ativos.length; j++) pares.push([ativos[i], ativos[j]]);
      const cp = await Promise.all(pares.map(async ks => {
        const { count, error } = await aplicarFiltros(base(), f, new Set(ks));
        return error ? null : { ks, n: count || 0 };
      }));
      if (cp.some(c => !c)) return;
      setDiagnostico(cp.filter(c => c.n > 0).sort((a, b) => b.n - a.n).slice(0, 3));
    } catch (e) {
      console.warn('[veiculos] diagnóstico do resultado vazio falhou:', e?.message || e);
    }
  }

  async function buscar(p, f) {
    setLoading(true); setErro('');
    try {
      let q = supabase.from(fonteVeiculos(role)).select(equipe ? COLUNAS : COLUNAS_PUBLICAS, { count: 'exact' }) // exato (26/10): o número aparece na tela por filtro; a estimativa do planejador erra com filtro
        .eq('ativo', true)
        // Rede de segurança pública (11/09, pedido do dono): nunca bem em posse do executado.
        // 05/10 (opção 2 do dono): além dos CONFIRMADOS em pátio, entram os 'nao_confirmado' — local de
        // vistoria informado e nenhum sinal de devedor —, sempre com o selo "Pátio não confirmado".
        // `indefinido` (nada, ou "em mãos de" uma pessoa) continua fora.
        .or(PATIO_VISIVEL);
      q = aplicarFiltros(q, f);
      const [coluna, dir] = f.ordenacao === 'valor_asc' ? ['valor_minimo', true]
        : f.ordenacao === 'valor_desc' ? ['valor_minimo', false]
        : f.ordenacao === 'ano_desc' ? ['ano_fabricacao', false]
        : f.ordenacao === 'desconto_desc' ? ['desconto_percentual', false]
        : f.ordenacao === 'desconto_fipe_desc' ? ['desconto_fipe_percentual', false]
        : ['atualizado_em', false];
      q = q.order(coluna, { ascending: dir, nullsFirst: false });
      const de = (p - 1) * POR_PAGINA;
      const { data, error, count } = await q.range(de, de + POR_PAGINA - 1);
      if (error) { setErro('Não foi possível carregar os veículos agora. Tente de novo em instantes.'); setResultados([]); setTotal(0); return; }
      let linhas = data || [];
      // Assinante: junta leiloeiro/placa/pátio da página (o banco devolve vazio para quem não tem plano).
      if (!equipe && user?.id && linhas.length) {
        try {
          const extra = await dadosRestritosVeiculos(linhas.map((v) => v.id));
          if (extra.size) linhas = linhas.map((v) => ({ ...v, ...(extra.get(v.id) || {}) }));
        } catch (e) { console.warn('[veiculos] dados do leiloeiro:', e?.message || e); }
      }
      setResultados(linhas); setTotal(count || 0);
      setDiagnostico(null);
      setForaSemInfo([]);
      if (p === 1) {
        // Para cada filtro ativo: quantos SEM aquele dado batem com todos os outros filtros (contagem `head`,
        // sem trazer linhas). Falha de uma contagem = esse aviso não aparece, em vez de um número errado.
        const ativos = FILTROS_SEM_INFO.filter((d) => d.ativo(f));
        Promise.all(ativos.map(async (d) => {
          const base = supabase.from(fonteVeiculos(role)).select('id', { count: 'exact', head: true }).eq('ativo', true).or(PATIO_VISIVEL);
          const { count: n, error: e2 } = await d.semInfo(aplicarFiltros(base, f, new Set([d.k])));
          if (e2) { console.warn(`[veiculos] contagem sem informação (${d.k}) falhou:`, e2.message); return null; }
          return n > 0 ? { k: d.k, n } : null;
        })).then((r) => setForaSemInfo(r.filter(Boolean)))
          .catch((e2) => console.warn('[veiculos] contagem sem informação falhou:', e2?.message || e2));
      }
      if (!(data || []).length && p === 1) diagnosticarVazio(f);
    } catch (e) {
      console.warn('[veiculos] busca falhou:', e?.message || e);
      setErro('Não foi possível carregar os veículos agora. Tente de novo em instantes.');
    } finally { setLoading(false); }
  }

  // Carga inicial na página LEMBRADA (voltar do detalhe cai onde estava, não na página 1).
  useEffect(() => { buscar(pagina, filtros); /* eslint-disable-line react-hooks/exhaustive-deps */ }, [role, user?.id]);
  useEffect(() => { gravarSessao('veic_filtros', filtros); }, [filtros]);
  useEffect(() => { gravarSessao('veic_pagina', pagina); }, [pagina]);
  useRolagemDaLista('veiculos', !loading && resultados.length > 0);

  // Busca reativa (11/09, pedido do dono: "retire o botão buscar, deixe interativo... como é
  // o dos imóveis") — mesmo padrão de debounce de 600ms de Busca.jsx. `primeiraRef` evita
  // duplicar a carga inicial (o efeito acima já busca uma vez no mount).
  const primeiraRef = useRef(true);
  const buscarDebounceRef = useRef(null);
  useEffect(() => {
    if (primeiraRef.current) { primeiraRef.current = false; return; }
    clearTimeout(buscarDebounceRef.current);
    buscarDebounceRef.current = setTimeout(() => { setPagina(1); buscar(1, filtros); }, 600);
    return () => clearTimeout(buscarDebounceRef.current);
  }, [filtros]); // eslint-disable-line react-hooks/exhaustive-deps

  const limparFiltros = () => { const f = filtrosVazios(); setFiltros(f); setPagina(1); buscar(1, f); };
  const irPara = (p) => { setPagina(p); buscar(p, filtros); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const totalPaginas = Math.max(1, Math.ceil(total / POR_PAGINA));

  return (
    <div style={{ maxWidth: embutido ? 'none' : 1280, margin: embutido ? 0 : '0 auto', padding: embutido ? 0 : (isMobile ? '12px' : '20px'), display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: embutido ? 'flex-end' : 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0, display: embutido ? 'none' : 'block' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Car size={22} color="#0D63DB" />
            <h1 style={{ fontSize: 20, fontWeight: 900, color: '#111111', margin: 0 }}>Leilão de Veículos</h1>
          </div>
          <p style={{ fontSize: 12.5, color: '#64748b', margin: '4px 0 0' }}>
            Cada veículo traz o que se sabe sobre onde ele está. Sem confirmação de pátio, o aviso aparece no card: pergunte ao leiloeiro antes do lance.
          </p>
        </div>
        <button onClick={() => setMostrarFiltros(v => !v)}
          style={{ display: isMobile ? 'flex' : 'none', alignItems: 'center', gap: 6, padding: '8px 14px', background: 'white', border: '1px solid #e2e8f0', borderRadius: 10, fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}>
          <Filter size={14} /> Filtros
        </button>
      </div>

      {!embutido && <SeletorAcervo ativo="veiculos" logado={!!user} role={role} />}

      {/* Convite do plano (20/10, dono): toda a comunicação aponta para gerar o relatório e desbloquear o leiloeiro. */}
      {!embutido && acesso === false && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 14, padding: '12px 16px' }}>
          <div style={{ fontSize: 13, color: '#1e3a8a', lineHeight: 1.5, flex: 1, minWidth: 0 }}>
            <strong>Descubra quem é o leiloeiro de cada carro</strong> e gere o relatório por IA antes de dar o lance.
            <span style={{ color: '#475569' }}> Investidor Pro, imóveis e veículos num plano só{precoVeic ? ` — R$ ${precoVeic.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/mês` : ''}.</span>
          </div>
          <button onClick={desbloquear} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '9px 16px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap' }}>
            <Lock size={14} /> Desbloquear o leiloeiro
          </button>
        </div>
      )}

      {mostrarFiltros && (
        <div style={{ background: 'white', borderRadius: 14, border: '1px solid #e2e8f0', padding: 14, display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr) minmax(0, 1fr)' : 'repeat(auto-fill, minmax(130px, 1fr))', gap: 10, alignItems: 'end' }}>
          <div>
            <label style={lbl}>Estado</label>
            <MultiEscolha valores={filtros.estado} opcoes={ESTADOS.map(uf => [uf, uf])} vazio="Todos" busca
              onChange={v => setFiltros(f => ({
                ...f, estado: v,
                // Desmarcar um estado tira as cidades dele — senão o filtro pede cidade de UF fora da lista e zera.
                cidade: v.length ? f.cidade.filter(c => v.includes(String(c).split('|')[1])) : f.cidade,
              }))} />
          </div>
          <div>
            <label style={lbl}>Cidade do pátio</label>
            <MultiEscolha valores={filtros.cidade} opcoes={cidadesOpc} vazio="Todas" busca
              onChange={v => setFiltros(f => ({ ...f, cidade: v }))} />
          </div>
          <div>
            <label style={lbl}>Tipo de veículo</label>
            <select style={inp} value={filtros.tipoVeiculo} onChange={e => setFiltros(f => ({ ...f, tipoVeiculo: e.target.value }))}>
              <option value="">Qualquer</option>
              {Object.entries(TIPOS_VEICULO_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
          </div>
          <div>
            <label style={lbl}>Marca</label>
            <input style={inp} placeholder="Ex.: Fiat" value={filtros.marca} onChange={e => setFiltros(f => ({ ...f, marca: e.target.value }))} />
          </div>
          <div>
            <label style={lbl}>Modelo</label>
            <input style={inp} placeholder="Ex.: Uno" value={filtros.modelo} onChange={e => setFiltros(f => ({ ...f, modelo: e.target.value }))} />
          </div>
          <div>
            <label style={lbl}>Ano de</label>
            <input style={inp} type="number" placeholder="Ex.: 2010" value={filtros.anoMin} onChange={e => setFiltros(f => ({ ...f, anoMin: e.target.value }))} />
          </div>
          <div>
            <label style={lbl}>Ano até</label>
            <input style={inp} type="number" placeholder="Ex.: 2024" value={filtros.anoMax} onChange={e => setFiltros(f => ({ ...f, anoMax: e.target.value }))} />
          </div>
          <div>
            <label style={lbl}>Lance mín. (R$)</label>
            <InputReais style={inp} placeholder="Ex.: R$ 34.000" value={filtros.valorMin} onChange={v => setFiltros(f => ({ ...f, valorMin: v }))} />
          </div>
          <div>
            <label style={lbl}>Lance máx. (R$)</label>
            <InputReais style={inp} placeholder="Ex.: R$ 50.000" value={filtros.valorMax} onChange={v => setFiltros(f => ({ ...f, valorMax: v }))} />
          </div>
          <div>
            <label style={lbl}>FIPE/avaliação mín. (R$)</label>
            <InputReais style={inp} placeholder="Ex.: R$ 50.000" value={filtros.valorRefMin} onChange={v => setFiltros(f => ({ ...f, valorRefMin: v }))} />
            {(filtros.valorRefMin || filtros.valorAvaliacaoMax) && <small style={avisoCobertura}>{AVISO_SEM_REFERENCIA}</small>}
          </div>
          <div>
            <label style={lbl}>FIPE/avaliação máx. (R$)</label>
            <InputReais style={inp} placeholder="Ex.: R$ 80.000" value={filtros.valorAvaliacaoMax} onChange={v => setFiltros(f => ({ ...f, valorAvaliacaoMax: v }))} />
          </div>
          <div>
            <label style={lbl}>Desconto mín.</label>
            <select style={inp} value={filtros.descontoMin} onChange={e => setFiltros(f => ({ ...f, descontoMin: e.target.value }))}>
              <option value="">Qualquer</option>
              <option value="20">20% ou mais</option>
              <option value="40">40% ou mais</option>
              <option value="60">60% ou mais</option>
            </select>
            {filtros.descontoMin && (
              <select style={{ ...inp, marginTop: 6 }} value={filtros.descontoBase} onChange={e => setFiltros(f => ({ ...f, descontoBase: e.target.value }))} title="Sobre qual valor o desconto é medido">
                <option value="">sobre a FIPE (sem FIPE, avaliação)</option>
                <option value="fipe">só sobre a FIPE</option>
                <option value="avaliacao">só sobre a avaliação</option>
              </select>
            )}
            {filtros.descontoMin && <small style={avisoCobertura}>{filtros.descontoBase === 'avaliacao' ? AVISO_SEM_AVALIACAO : AVISO_SEM_REFERENCIA}</small>}
          </div>
          <div>
            <label style={lbl} title="Lotes em que o vendedor informou à plataforma um piso abaixo do preço publicado. Ele analisa cada proposta: não há garantia de aceite.">Proposta</label>
            <select style={inp} value={filtros.aceitaProposta} onChange={e => setFiltros(f => ({ ...f, aceitaProposta: e.target.value }))}>
              <option value="">Qualquer</option>
              <option value="1">Aceita proposta (piso informado)</option>
            </select>
          </div>
          <div>
            <label style={lbl}>Tipo de monta</label>
            <MultiEscolha valores={filtros.tipoMonta} opcoes={OPCOES_MONTA} onChange={v => setFiltros(f => ({ ...f, tipoMonta: v }))} />
          </div>
          <div>
            <label style={lbl} title="Quem está vendendo o veículo">Origem da venda</label>
            <select style={inp} value={filtros.origem} onChange={e => setFiltros(f => ({ ...f, origem: e.target.value }))}>
              <option value="">Qualquer</option>
              <option value="judicial">Judicial (com processo)</option>
              <option value="extrajudicial">Extrajudicial (todas abaixo)</option>
              {ORIGENS_EXTRAJUDICIAIS.map(k => <option key={k} value={k}>  · {ORIGEM_VENDA[k].rotulo}</option>)}
              <option value="nao_identificado">Não identificado</option>
            </select>
          </div>
          <div>
            <label style={lbl}>Prazo do leilão</label>
            <select style={inp} value={filtros.prazo} onChange={e => setFiltros(f => ({ ...f, prazo: e.target.value }))}>
              <option value="">Qualquer</option>
              <option value="proximos_7">Próximos 7 dias</option>
              <option value="proximos_15">Próximos 15 dias</option>
              <option value="este_mes">Este mês</option>
              <option value="proximo_mes">Próximo mês</option>
              <option value="proximo_trimestre">Próximo trimestre</option>
              <option value="sem_data">Sem data definida</option>
            </select>
          </div>
          <div>
            <label style={lbl}>Resultado do leilão</label>
            <select style={inp} value={filtros.resultadoLeilao} onChange={e => setFiltros(f => ({ ...f, resultadoLeilao: e.target.value }))}>
              <option value="">Qualquer</option>
              {RESULTADO_OPTS.map(([val, label, desc]) => <option key={val} value={val} title={desc}>{label}</option>)}
            </select>
          </div>
          <div>
            <label style={lbl}>Motor</label>
            <select style={inp} value={filtros.motor || ''} onChange={e => setFiltros(f => ({ ...f, motor: e.target.value }))}>
              <option value="">Qualquer</option>
              {MOTOR_OPTS.map(([val, label, desc]) => <option key={val} value={val} title={desc}>{label}</option>)}
            </select>
          </div>
          <div>
            <label style={lbl}>Ordenar por</label>
            <select style={inp} value={filtros.ordenacao} onChange={e => setFiltros(f => ({ ...f, ordenacao: e.target.value }))}>
              <option value="atualizado_desc">Mais recentes</option>
              <option value="valor_asc">Menor lance</option>
              <option value="valor_desc">Maior lance</option>
              <option value="ano_desc">Ano (mais novo)</option>
              <option value="desconto_desc">Maior desconto (avaliação)</option>
              <option value="desconto_fipe_desc">Maior desconto (FIPE)</option>
            </select>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <button onClick={limparFiltros} title="Limpar filtros"
              style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '9px 12px', background: 'white', border: '1px solid #e2e8f0', borderRadius: 8, cursor: 'pointer', color: '#64748b', fontSize: 12.5, fontWeight: 700 }}>
              <X size={14} /> Limpar
            </button>
          </div>
        </div>
      )}

      {loading && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '60px 0', color: '#64748b' }}>
          <Loader2 size={18} className="animate-spin" /> Carregando veículos…
        </div>
      )}

      {!loading && erro && (
        <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '12px 14px', color: '#b91c1c', fontSize: 13 }}>{erro}</div>
      )}

      {!loading && !erro && resultados.length === 0 && (
        <div style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: 14, padding: '50px 20px', textAlign: 'center', color: '#64748b' }}>
          <Car size={32} color="#cbd5e1" style={{ marginBottom: 8 }} />
          <div style={{ fontWeight: 700, color: '#111111', marginBottom: 4 }}>Nenhum veículo encontrado</div>
          {diagnostico?.length > 0 ? (
            <div style={{ fontSize: 13, color: '#334155', maxWidth: 520, margin: '8px auto 0', textAlign: 'left' }}>
              <div style={{ marginBottom: 6 }}>A combinação de filtros não fecha. {diagnostico[0]?.ks ? 'Tirando dois deles:' : <>Tirando <strong>um</strong> deles:</>}</div>
              {diagnostico.map(d => { const ks = d.ks || [d.k]; return (
                <div key={ks.join('+')} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '6px 10px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, marginBottom: 6 }}>
                  <span>sem <strong>{ks.map(k => ROTULO_FILTRO[k]).join(' e ')}</strong> → {d.n} veículo{d.n > 1 ? 's' : ''}</span>
                  <button onClick={() => setFiltros(prev => { const nf = { ...prev }; ks.forEach(k => { nf[k] = Array.isArray(prev[k]) ? [] : ''; }); return nf; })}
                    style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, cursor: 'pointer', fontSize: 12.5, whiteSpace: 'nowrap' }}>{ks.length > 1 ? 'Tirar estes filtros' : 'Tirar este filtro'}</button>
                </div>
              ); })}
              {diagnostico.some(d => (d.ks || [d.k]).some(k => k === 'valorAvaliacaoMax' || k === 'valorRefMin' || k === 'tipoMonta')) && (
                <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>Muitos leiloeiros (ex.: Superbid) não informam avaliação nem tipo de monta — esses veículos saem quando você filtra por esses campos. Em "Tipo de monta", marque também "Não informado" para incluí-los.</div>
              )}
            </div>
          ) : (
            <div style={{ fontSize: 12.5 }}>Ajuste os filtros ou volte mais tarde — o piloto ainda está em expansão para novas fontes.</div>
          )}
        </div>
      )}

      {!loading && !erro && foraSemInfo.length > 0 && (
        <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 10, padding: '10px 14px', marginBottom: 10, fontSize: 13, color: '#78350f', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {foraSemInfo.map(({ k, n }) => { const d = FILTROS_SEM_INFO.find((x) => x.k === k); return (
            <div key={k} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <span><strong>+{n.toLocaleString('pt-BR')} veículos</strong> com os demais filtros ficaram de fora porque o leiloeiro não informou {d.rotulo}.</span>
              <button onClick={() => { const f = d.ver ? d.ver(filtros) : { ...filtros, [k]: '' }; setFiltros(f); setPagina(1); buscar(1, f); }}
                style={{ background: '#b45309', color: 'white', border: 'none', borderRadius: 8, padding: '5px 11px', fontWeight: 800, fontSize: 12, cursor: 'pointer' }}>
                {d.ver ? (d.verRotulo || 'Ver os sem informação') : `Tirar o filtro ${ROTULO_FILTRO[k]}`}
              </button>
            </div>
          ); })}
        </div>
      )}
      {/* QUANTOS VEÍCULOS (26/10, dono: "igual aos imóveis") — o total que bate com os filtros aplicados. */}
      {!loading && !erro && resultados.length > 0 && (
        <div style={{ fontSize: 13, color: '#334155', fontWeight: 700, margin: '0 0 10px' }}>
          {total.toLocaleString('pt-BR')} veículo{total === 1 ? '' : 's'} encontrado{total === 1 ? '' : 's'}
          {totalPaginas > 1 && <span style={{ color: '#64748b', fontWeight: 600 }}> · página {pagina} de {totalPaginas}</span>}
        </div>
      )}
      {!loading && !erro && resultados.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : 'repeat(4, minmax(0, 1fr))', gap: 12 }}>
          {resultados.map(v => {
            // Selo: desconto sobre a FIPE quando há (mesma régua do filtro); senão, sobre a avaliação.
            const descFipe = v.desconto_fipe_percentual ?? null;
            const desc = descFipe ?? desconto(v);
            const fotos = fotosArray(v);
            const cont = contagemLeilao(v.data_leilao);
            const anoLabel = [v.ano_fabricacao, v.ano_modelo].filter(Boolean).join('/');
            return (
              <div key={v.id}
                style={{ background: 'white', borderRadius: 14, border: '1px solid #e2e8f0', overflow: 'hidden', display: 'flex', flexDirection: 'column', cursor: 'pointer', transition: 'box-shadow 0.15s' }}
                onClick={e => { if (e.target.closest('a,button')) return; nav(rotaVeiculo(role, v.id), { state: { deBusca: true } }); }}
                onMouseEnter={e => e.currentTarget.style.boxShadow = '0 4px 16px rgba(0,0,0,0.1)'}
                onMouseLeave={e => e.currentTarget.style.boxShadow = 'none'}>
                <div style={{ width: '100%', height: isMobile ? 180 : 150, position: 'relative' }}>
                  <LazyImage src={fotos} alt={v.titulo} style={{ width: '100%', height: '100%' }} />
                  {/* 25/10 (print do dono): lance = avaliação dava um selo "-0%" vermelho — sem desconto, sem selo. */}
                  {desc != null && desc > 0 && (
                    <div style={{ position: 'absolute', top: 8, right: 8, background: desc >= 40 ? '#16a34a' : desc >= 20 ? '#d97706' : '#dc2626', color: 'white', fontWeight: 900, fontSize: 13, padding: '3px 8px', borderRadius: 8 }}>
                      -{desc}%{descFipe != null && <span style={{ fontSize: 9, fontWeight: 800, marginLeft: 3 }}>FIPE</span>}
                    </div>
                  )}
                  {v.leiloeiro ? (
                    <div title={`Leiloeiro: ${v.leiloeiro}`} style={{ position: 'absolute', bottom: 8, left: 8, maxWidth: 'calc(100% - 16px)', background: 'rgba(15,23,42,0.82)', color: 'white', fontSize: 9, fontWeight: 800, padding: '2px 8px', borderRadius: 8, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      🔨 {v.leiloeiro}
                    </div>
                  ) : !equipe && acesso === false && (
                    <button onClick={e => { e.stopPropagation(); desbloquear(); }} title="Investidor Pro: veja o leiloeiro e gere o relatório por IA"
                      style={{ position: 'absolute', bottom: 8, left: 8, display: 'flex', alignItems: 'center', gap: 4, background: 'rgba(15,23,42,0.82)', color: 'white', fontSize: 9, fontWeight: 800, padding: '3px 8px', borderRadius: 8, border: 'none', cursor: 'pointer' }}>
                      <Lock size={10} /> Leiloeiro — desbloquear
                    </button>
                  )}
                </div>
                <div style={{ flex: 1, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <div style={{ fontWeight: 700, color: '#111111', fontSize: isMobile ? 14 : 12, lineHeight: 1.3, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                    {/* Marca da fonte no nome canônico ("VW" → VOLKSWAGEN) — a inferida do título não vira rótulo. */}
                    {nomeDoCard(v)}
                  </div>
                  <div style={{ fontSize: 10, color: '#64748b', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {anoLabel && <span>{anoLabel}</span>}
                    {v.km != null && <span>· {Number(v.km).toLocaleString('pt-BR')} km</span>}
                    {v.placa && <span>· {v.placa}</span>}
                  </div>
                  <div style={{ fontSize: 10, color: '#64748b', display: 'flex', alignItems: 'center', gap: 3, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
                    <MapPin size={9} style={{ flexShrink: 0 }} />{[v.patio ? `Pátio ${v.patio}` : null, [v.cidade, v.estado].filter(Boolean).join(', ')].filter(Boolean).join(' · ') || '—'}
                  </div>
                  {/* Sinal do próprio leiloeiro (11/09) — sinistro, sucata, financiamento e
                      alerta de motor. Nunca inventado: o que ele não informa fica de fora. */}
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                    {v.sinistro && (() => { const c = corSinistro(v.sinistro); return (
                      <span title="Classificação do sinistro, informada pelo leiloeiro" style={{ fontSize: 9, fontWeight: 700, background: c.bg, color: c.fg, padding: '1px 6px', borderRadius: 8, textTransform: 'capitalize' }}>{v.sinistro}</span>
                    ); })()}
                    {v.status_patio === 'nao_confirmado' && (
                      <span title="Não há sinal de que o veículo esteja com o devedor ou precise ser retomado — mas o leiloeiro não confirma que já foi recolhido a pátio. Confira no edital antes do lance." style={{ fontSize: 9, fontWeight: 800, background: '#fef3c7', color: '#92400e', padding: '1px 6px', borderRadius: 8 }}>Pátio não confirmado</span>
                    )}
                    {v.status_patio === 'indefinido' && (
                      <span title="Não achamos no anúncio onde o carro está. Pode ainda estar com o devedor e precisar ser retomado. Pergunte ao leiloeiro antes do lance." style={{ fontSize: 9, fontWeight: 800, background: '#ffedd5', color: '#9a3412', padding: '1px 6px', borderRadius: 8 }}>⚠️ Localização não confirmada</span>
                    )}
                    {v.is_sucata && (
                      <span title="Vendido sem ATPV-E — só certificado de baixa; a transferência não é a padrão" style={{ fontSize: 9, fontWeight: 800, background: '#fecaca', color: '#991b1b', padding: '1px 6px', borderRadius: 8 }}>⚠️ Sucata</span>
                    )}
                    {v.motor_status === 'funciona' && (
                      <span title="O leiloeiro declarou o motor funcionando — informação do edital, não garantia" style={{ fontSize: 9, fontWeight: 700, background: '#dcfce7', color: '#15803d', padding: '1px 6px', borderRadius: 8 }}>🔧 Motor funcionando</span>
                    )}
                    {(v.motor_alerta || v.motor_status === 'nao_funciona') && (
                      <span title="Menção de dano no motor na descrição do leiloeiro" style={{ fontSize: 9, fontWeight: 800, background: '#fecaca', color: '#991b1b', padding: '1px 6px', borderRadius: 8 }}>⚠️ Motor</span>
                    )}
                    {v.motor_status === 'nao_testado' && !v.motor_alerta && (
                      <span title="O leiloeiro declarou que o motor não foi testado" style={{ fontSize: 9, fontWeight: 700, background: '#fef3c7', color: '#92400e', padding: '1px 6px', borderRadius: 8 }}>❔ Motor não testado</span>
                    )}
                    {v.motor_status === 'servivel' && (
                      <span title="Sucata com motor servível (aproveitável como peça) — não quer dizer que funciona" style={{ fontSize: 9, fontWeight: 700, background: '#f1f5f9', color: '#475569', padding: '1px 6px', borderRadius: 8 }}>🔩 Motor servível</span>
                    )}
                    {v.financiavel === false && (
                      <span title="Não financiável — só à vista, conforme o leiloeiro" style={{ fontSize: 9, fontWeight: 700, background: '#f1f5f9', color: '#475569', padding: '1px 6px', borderRadius: 8 }}>À vista</span>
                    )}
                    {v.financiavel === true && (
                      <span title="Aceita financiamento, conforme o leiloeiro" style={{ fontSize: 9, fontWeight: 700, background: '#dcfce7', color: '#15803d', padding: '1px 6px', borderRadius: 8 }}>💳 Financiável</span>
                    )}
                    {v.ipva_situacao && (
                      <span style={{ fontSize: 9, color: '#94a3b8' }}>IPVA {v.ipva_situacao.toLowerCase()}</span>
                    )}
                  </div>
                  {(v.cambio || v.combustivel || v.cor) && (
                    <div style={{ fontSize: 9.5, color: '#94a3b8' }}>
                      {[v.cambio, v.combustivel, v.cor].filter(Boolean).map(s => s[0].toUpperCase() + s.slice(1)).join(' · ')}
                    </div>
                  )}
                  {v.descricao && (
                    <div style={{ fontSize: 10, color: '#64748b', lineHeight: 1.4, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                      {v.descricao}
                    </div>
                  )}
                  <div style={{ marginTop: 2 }}>
                    <div style={{ fontSize: 9, color: '#94a3b8', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.4 }}>Lance Mín.</div>
                    <div style={{ fontWeight: 900, color: '#111111', fontSize: isMobile ? 18 : 15 }}>{fmtBRL(v.valor_minimo)}</div>
                    {v.valor_minimo_2 > 0 && <div style={{ fontSize: 10, color: '#0f766e', fontWeight: 700 }}>2ª praça {fmtBRL(v.valor_minimo_2)}{v.data_leilao_2 ? ` · ${new Date(v.data_leilao_2).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}` : ''}</div>}
                    {v.valor_fipe > 0 && <div style={{ fontSize: 10, color: '#64748b' }}>FIPE{v.fipe_status === 'aproximado' ? ' ~' : v.fipe_status === 'leiloeiro' ? ' (leiloeiro)' : ''} {fmtBRL(v.valor_fipe)}</div>}
                    {v.valor_piso_proposta > 0 && v.valor_piso_proposta < v.valor_minimo && (
                      <div title="Piso que o vendedor informou à plataforma (o site do leiloeiro não mostra). Ele analisa cada proposta — sem garantia de aceite; a proposta é vinculativa."
                        style={{ display: 'inline-block', fontSize: 10, fontWeight: 800, color: '#1e3a8a', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 6, padding: '1px 6px', marginTop: 3 }}>
                        Aceita proposta · piso {fmtBRL(v.valor_piso_proposta)} (−{Math.round(100 * (1 - v.valor_piso_proposta / v.valor_minimo))}%)
                      </div>
                    )}
                    {/* Desconto na FIPE + QUEM VENDE lado a lado (25/10, pesquisa de mercado aprovada pelo dono):
                        o desconto atrai, a origem (financeira, seguradora, pátio…) diz o risco. Só origem classificada. */}
                    {(descFipe > 0 || (ORIGEM_VENDA[v.origem_venda] && v.origem_venda !== 'nao_identificado')) && (
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center', marginTop: 3 }}>
                        {descFipe > 0 && <span title="Lance mínimo abaixo da FIPE de referência" style={{ fontSize: 9, fontWeight: 800, background: '#dcfce7', color: '#15803d', padding: '1px 6px', borderRadius: 8 }}>-{descFipe}% FIPE</span>}
                        {ORIGEM_VENDA[v.origem_venda] && v.origem_venda !== 'nao_identificado' && (
                          <span title={ORIGEM_VENDA[v.origem_venda].dica} style={{ fontSize: 9, fontWeight: 700, background: ORIGEM_VENDA[v.origem_venda].fundo, color: ORIGEM_VENDA[v.origem_venda].cor, padding: '1px 6px', borderRadius: 8 }}>{ORIGEM_VENDA[v.origem_venda].rotulo}</span>
                        )}
                      </div>
                    )}
                    {v.valor_avaliacao > 0 && <div style={{ fontSize: 10, color: '#64748b' }}>Aval. {fmtBRL(v.valor_avaliacao)}</div>}
                  </div>
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center', marginTop: 2 }}>
                    {/* Resultado REAL (21/09) — quando já apurado, é o sinal que importa;
                        a contagem de data abaixo é só complemento, nunca contradiz este. */}
                    {chaveResultado(v) && RESULTADO_BADGE[chaveResultado(v)] && (() => { const rb = RESULTADO_BADGE[chaveResultado(v)]; return (
                      <span title={chaveResultado(v) === 'vendido' ? 'Apurado na página do leiloeiro — o lote recebeu lance' : 'Apurado na página do leiloeiro — encerrou sem lance, candidato a proposta de venda direta'} style={{ fontSize: 9, fontWeight: 800, background: rb.bg, color: rb.fg, padding: '1px 6px', borderRadius: 8 }}>{rb.texto}</span>
                    ); })()}
                    {cont
                      ? <span title="Data do leilão" style={{ fontSize: 9, fontWeight: 800, background: cont.bg, color: cont.fg, padding: '1px 6px', borderRadius: 8 }}>🗓 {cont.texto}</span>
                      : <span style={{ fontSize: 9, color: '#94a3b8' }}>🗓 {fmtDataLeilao(v.data_leilao)}</span>}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, padding: '8px 12px', borderTop: '1px solid #f1f5f9', background: '#fafafa' }}>
                  {/* Página interna primeiro (24/09, pedido do dono): dados do leiloeiro, local do pátio,
                      documentos e FIPE sob demanda; o site do leiloeiro vira o botão secundário. */}
                  <button onClick={e => { e.stopPropagation(); nav(rotaVeiculo(role, v.id), { state: { deBusca: true } }); }}
                    style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '8px 4px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 8, fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
                    Ver detalhes
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!loading && totalPaginas > 1 && (
        <div style={{ background: 'white', borderRadius: 12, border: '1px solid #e2e8f0', padding: '12px 18px', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8 }}>
          <button onClick={() => irPara(Math.max(1, pagina - 1))} disabled={pagina === 1}
            style={{ padding: '6px 14px', border: '1px solid #e2e8f0', borderRadius: 7, fontWeight: 700, fontSize: 12, cursor: pagina === 1 ? 'not-allowed' : 'pointer', background: pagina === 1 ? '#f8fafc' : 'white', color: pagina === 1 ? '#cbd5e1' : '#334155' }}>
            ← Anterior
          </button>
          <span style={{ fontSize: 12, color: '#64748b', fontWeight: 600 }}>Página {pagina} de {totalPaginas}</span>
          <button onClick={() => irPara(Math.min(totalPaginas, pagina + 1))} disabled={pagina === totalPaginas}
            style={{ padding: '6px 14px', border: '1px solid #e2e8f0', borderRadius: 7, fontWeight: 700, fontSize: 12, cursor: pagina === totalPaginas ? 'not-allowed' : 'pointer', background: pagina === totalPaginas ? '#f8fafc' : 'white', color: pagina === totalPaginas ? '#cbd5e1' : '#334155' }}>
            Próxima →
          </button>
        </div>
      )}

      {equipe && !embutido && (
        <button onClick={() => nav('/admin?aba=Scrapers')} style={{ alignSelf: 'center', marginTop: 4, background: 'none', border: 'none', color: '#94a3b8', fontSize: 12, cursor: 'pointer' }}>
          ← Voltar à Operação de Coleta
        </button>
      )}

    </div>
  );
}
