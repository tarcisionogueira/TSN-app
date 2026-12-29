import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Gift, Check, ArrowRight, Share2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../utils/supabase';

// ── Termo de ADESÃO ao Programa de Parceiros (FONTE ÚNICA) ────────────────────
// Definido aqui e reutilizado por HomeCliente, Atendimento (equipe) e LeiloeiroPortal.
// Só indica/recebe quem aceitar. (Sem revelar percentuais: estrutura comercial reservada.)
// v7 (15/08/2026) — ALINHA O TERMO À REGRA QUE JÁ VALE NO SERVIDOR.
//
// Os itens 2 e 4 ainda descreviam o desenho ANTERIOR a 08/08: exigiam assinatura ativa para
// PARTICIPAR e diziam que a comissão só era devida se, na data da cobrança do indicado, a
// assinatura do parceiro estivesse em dia. `regra_negocio.comissao.gratis_ganha`, aplicada por
// `pode_ganhar_comissao()`, diz o contrário desde 08/08: o parceiro gratuito GANHA em todos os
// fluxos, sem teto de ganho — a exigência de plano pago (mais nota fiscal) só aparece no SAQUE,
// acima do teto mensal. Conferido no banco: `pode_ganhar_comissao('explorador')` = true.
//
// Era um termo que prometia menos do que o sistema entrega, na cara de quem está decidindo
// entrar. Decisão do dono (15/08): "qualquer um pode ser parceiro e qualquer um pode indicar e
// ganhar; a partir de R$ 2.500 por mês precisa ser pagante e carregar a nota fiscal".
//
// A VERSÃO SOBE, MAS NINGUÉM É OBRIGADO A RE-ACEITAR — e isso é proposital. `aceitar_parceria()`
// devolve a data existente sem tocar em `parceiro_aceite_versao` quando já houve aceite, e o
// gate de saque olha os TERMOS DE USO da plataforma (`saque.exige_termos_vigentes`), não este
// termo. Então subir aqui registra a versão nova para quem aceitar de agora em diante, preserva
// a versão de quem já aceitou (que é o correto para auditoria) e não trava saque de ninguém.
export const TERMO_PARCEIRO_VERSAO = 'v20-2026-12'; // v20 (29/12, dono): prazo de 90 dias para regularizar (itens 5 e 10). v19 (29/12, dono e contador): a condição do item 5 vale para TODO valor a receber, saque incluído. v18 (29/12, dono): repasse na hora só com conta Asaas da empresa e certificado digital; nota da sua parte sai da sua empresa (itens 5 e 6). v17 (21/12): êxito segue a tabela de honorário por faixa (item 3d). v16 (11/12, dono): CURSOS 25% na indicação direta (os 30% são só da coprodução do PPA7D); a REDE também cai por split na conta Asaas. v15 (05/12): líquido do curso = valor pago − tarifas padrão do meio de pagamento (texto neutro: vários gateways). v14 (05/12): pagamento mensal no dia 10 (item 5); curso 30% sobre o líquido (item 3). v13 (16/10): NF em todo saque
// v12 (16/10): rede só em assinatura e curso (item 3)
// v11 (16/10): êxito de arrematação de 5% para 10% do honorário (item 3d)

// RECEBE E REPASSA (10/10, pedido do dono): o checkbox comprova a ciência de que o BidPro só
// intermedia o pagamento e é responsável fiscal apenas pela própria parte. A MESMA frase vale para
// parceiro e advogado — por isso mora aqui, numa constante só, e é usada em toda tela de aceite.
export const DECLARACAO_REPASSE = 'Declaro ciência de que o BidPro Brasil apenas recebe o valor do cliente e me repassa a minha parte pelo valor BRUTO, sem retenção, sendo responsável fiscal somente pela parcela que lhe cabe; a nota fiscal de cada saque, no valor bruto repassado, e os tributos e encargos sobre o valor que eu recebo são de minha exclusiva responsabilidade.';

// ⚠️ O "R$ 2.500,00" do item 5 é uma CÓPIA de `regra_negocio.saque.teto_sem_nf` (campo `valor`).
// Aqui a cópia é inevitável e correta: termo jurídico precisa do número por extenso, não de um
// ponteiro. Mas é cópia, e cópia envelhece — então quem mudar o teto no banco tem de subir a
// versão deste termo no MESMO commit, como se faz com migração e função. Consulta para conferir:
//   select valor->>'valor' from regra_negocio where chave = 'saque.teto_sem_nf';
//
// ⚠️ MESMA REGRA para os PERCENTUAIS do item 3, escritos em 28/08 a pedido do dono. Até a v7 o
// termo não citava número nenhum — e dizia, por escrito, que NÃO havia recompensa sobre
// honorários de êxito, o que passou a ser falso quando o parceiro entrou no split (0,5% do
// arremate de 14/09 a 15/10; 1% antes e de novo desde 16/10, decisão comercial do dono e do time). Termo que contradiz o que o sistema paga é pior
// que termo omisso: é promessa escrita valendo contra a empresa. As duas fontes de verdade a conferir antes de mexer:
//   select tipo, nivel, pct from comissao_regras where ativo order by tipo, nivel;  -- assinatura / venda_direta
//   select titulo, comissao_pct from cursos_admin union all select titulo, comissao_pct from ebooks_admin;
//   select total_pct, advogado_pct, analista_pct, consultor_pct from config_honorarios where id = 1;
export const TERMO_PARCEIRO_PREAMBULO = 'Este Termo de Adesão rege sua participação no Programa de Parceiros do BidPro Brasil (indicação/afiliação) e complementa os Termos de Uso e a Política de Privacidade da plataforma. Ao aceitar, você concorda com as condições abaixo.';
export const TERMO_PARCEIRO = [
  { t: '1. Natureza da relação', d: 'O Programa é de indicação/afiliação. Você atua de forma autônoma, por conta e risco próprios e sem exclusividade. Este Termo NÃO cria vínculo empregatício, societário, de representação comercial ou de sociedade com o BidPro Brasil.' },
  { t: '2. Elegibilidade', d: 'QUALQUER pessoa cadastrada pode ser parceira, inclusive no plano gratuito: não é preciso ter assinatura para participar, indicar nem para ganhar comissão. Para participar você deve ser maior de 18 anos e ter um cadastro completo e verídico (nome, CPF, telefone). Para RECEBER, é necessário cadastrar uma empresa (pessoa jurídica) da qual você seja sócio — ver item 5. Você é INTEGRAL e exclusivamente responsável pela veracidade e autenticidade das informações e documentos que fornecer. Para a sua segurança e a da plataforma, a verificação de identidade (selfie + documento) pode ser exigida; ao enviá-la, você autoriza a coleta e o armazenamento dessas imagens para prevenção à fraude e auditoria. Dados falsos impedem o pagamento e podem encerrar a participação.' },
  { t: '3. Como você é recompensado', d: 'A recompensa incide sobre pagamentos efetivamente realizados e não estornados por pessoas que você indicar. Sobre o valor pago, os percentuais da sua indicação DIRETA são: (a) ASSINATURAS da plataforma — 25%, a cada cobrança paga, enquanto a assinatura durar; (b) CURSOS — 25% sobre o valor LÍQUIDO recebido pelo BidPro Brasil (o valor pago descontadas as tarifas padrão do meio de pagamento utilizado; o juro do parcelamento no cartão, quando repassado ao cliente, não entra na base); E-BOOKS — 25%; (c) ASSESSORIA e LEILÃO CLUB — 10%; (d) ÊXITO DE ARREMATAÇÃO — 10% do honorário de êxito recebido pelo BidPro Brasil. O honorário segue a tabela por faixa do contrato com o cliente (10% do valor arrematado até R$ 2 milhões, decrescendo por faixa até 6% acima de R$ 10 milhões), então a sua parte corresponde a 1% do valor arrematado até R$ 2 milhões e a uma fração menor nas faixas acima. Em ASSINATURAS e em CURSOS você também recebe pelas indicações feitas pela sua REDE abaixo, em percentuais menores por nível, exibidos na tela "Indicações"; em E-BOOKS, em ASSESSORIA/LEILÃO CLUB e no ÊXITO a recompensa é apenas da indicação direta. NÃO há recompensa sobre recarga de créditos. Os percentuais podem ser alterados na forma do item 9.' },
  { t: '4. Condições e estorno', d: 'A comissão é devida pelas cobranças efetivamente pagas pelos seus indicados (e pela rede abaixo), INDEPENDENTEMENTE de você ter ou não uma assinatura: o parceiro no plano gratuito ganha do mesmo modo, e não há teto para o quanto se pode GANHAR. A condição de plano pago aparece apenas no SAQUE, e só acima do teto mensal — ver item 5. O vínculo do indicado com você permanece. Valores relativos a pagamentos posteriormente cancelados, estornados (chargeback) ou identificados como fraude são estornados do seu saldo e podem ser descontados de pagamentos seguintes.' },
  { t: '5. Pagamento (modelo B2B / pessoa jurídica)', d: 'Os repasses são pagos por PIX, UMA VEZ POR MÊS, no DIA 10 (saques solicitados até o meio-dia do dia 10 entram naquele mês; depois disso, no dia 10 do mês seguinte), após conferência, para a conta de uma EMPRESA (pessoa jurídica) da qual você é sócio, mediante as condições abaixo. CONDIÇÃO PARA RECEBER: a parceria só fica apta a receber valores, por saque ou por repasse na hora, quando a sua empresa tiver, ao mesmo tempo: (i) conta no Asaas aberta no CNPJ validado e aprovada; (ii) certificado digital válido e inscrição municipal cadastrados nessa conta, para emitir nota fiscal; e (iii) essa situação conferida no BidPro Brasil, pela lista de verificação da tela de comissões. Enquanto faltar qualquer item, ou se o certificado vencer, a recompensa fica guardada no saldo, sem repasse nem saque. PRAZO DE 90 DIAS: a recompensa só se torna devida quando a sua empresa cumprir a condição para receber. O prazo é de 90 dias, contados do aviso do primeiro valor a receber, com lembretes por e-mail. Sem a regularização nesse prazo, a parceria é encerrada, o seu cadastro volta a ser de usuário comum e os valores pendentes deixam de ser devidos. Você pode aderir de novo, sem recuperar esses valores. REPASSE NA HORA: cumpridas as condições, a recompensa da sua indicação DIRETA e da sua REDE em vendas cobradas pelo Asaas é repassada automaticamente na sua conta Asaas assim que o pagamento compensa (split), sem pedido de saque. A nota fiscal da sua parte é emitida pela SUA empresa, no valor que você recebeu, para o cliente da venda, ou contra o BidPro Brasil quando a natureza do serviço assim exigir, e você autoriza a emissão automática a partir da sua conta Asaas quando esse recurso estiver disponível. O BidPro Brasil fatura apenas a parte dele. O valor repassado conta no limite mensal abaixo; acima dele, sem assinatura paga ativa, a recompensa volta para o saldo e segue a regra geral. Em cancelamento ou estorno de um valor já repassado, ele é descontado das suas próximas recompensas. TODO saque exige NOTA FISCAL DE SERVIÇO emitida pela sua empresa contra o BidPro Brasil, no valor BRUTO exato do saque — uma nota por saque, anexada na tela de saque. A nota é lida e conferida automaticamente (emitente, tomador, valor e data) e, quando não for possível confirmar a emissão junto à prefeitura, é conferida pela nossa equipe. A nota anexada não pode ser excluída nem trocada pelo parceiro; a substituição depende de liberação da equipe. ATÉ R$ 2.500,00 por mês-calendário, o saque NÃO exige plano pago — vale para o parceiro gratuito. ACIMA desse valor no mesmo mês, passa a ser exigida também assinatura paga ativa. Para liberar o saque, você cadastra o CNPJ, a razão social e a chave PIX da empresa, ANEXA o contrato social (ou documento equivalente) e DECLARA ser sócio da empresa informada — o que é conferido junto ao quadro societário da Receita Federal. O primeiro saque pode ser liberado automaticamente quando essa conferência confirmar que você é sócio; os saques seguintes passam por conferência manual da nossa equipe. Se a titularidade não for comprovada, o saque é bloqueado até o envio da documentação correta. Caso ainda não tenha empresa, é possível abrir um MEI. Enquanto a empresa não estiver cadastrada e validada, o saldo apurado fica retido, observado o prazo de 90 dias acima, e disponível para saque assim que a condição para receber for cumprida.' },
  { t: '6. Tributos e repasse', d: 'Os valores são repassados à sua empresa pelo valor BRUTO, sem retenção, contra nota fiscal do mesmo valor; os tributos, contribuições e encargos incidentes sobre o valor recebido são de responsabilidade exclusiva do parceiro/da sua empresa, conforme a legislação aplicável. O BidPro Brasil atua apenas como INTERMEDIÁRIA do pagamento: recebe do cliente o valor integral e repassa a você a sua parte. O valor repassado é receita SUA, não do BidPro Brasil — a emissão da nota fiscal e os tributos sobre ele são de sua responsabilidade exclusiva. O BidPro Brasil é responsável fiscal apenas pela parcela que lhe cabe na movimentação.' },
  { t: '7. Conduta e anti-fraude', d: 'Você se compromete a indicar de forma honesta e lícita, sendo VEDADO: spam, autoindicação, contas falsas, informações enganosas, uso indevido da marca e captação em canais não autorizados. A violação acarreta o cancelamento das comissões relacionadas e a exclusão do Programa.' },
  { t: '8. Proteção de dados (LGPD)', d: 'O tratamento segue a Lei nº 13.709/2018 (LGPD) e a Política de Privacidade do BidPro Brasil. Na tela "Indicações" você visualiza: (a) dos seus INDICADOS DIRETOS — pessoas que você mesmo trouxe (sua venda direta) — nome, cidade/UF e CONTATO (telefone e e-mail), para o relacionamento comercial legítimo com quem você indicou; (b) da REDE ABAIXO deles (indicações feitas pelos seus próprios indicados) — apenas NOME e CIDADE/UF, nunca contato. Esses dados são disponibilizados só para você conduzir e acompanhar o Programa: ao acessá-los você atua como CORRESPONSÁVEL pelo tratamento e se compromete a usá-los exclusivamente para esse fim, respeitando a LGPD, não os repassando a terceiros nem os usando para outra finalidade. Para prevenção a fraudes, registramos metadados do seu aceite e transações (data/hora, IP e dispositivo).' },
  { t: '9. Alterações do Programa', d: 'O BidPro Brasil pode alterar regras, condições e percentuais do Programa mediante aviso prévio razoável pelos canais oficiais. A continuidade da participação após o aviso implica concordância.' },
  { t: '10. Vigência e encerramento', d: 'A adesão vigora por prazo indeterminado. Qualquer das partes pode encerrar a participação a qualquer tempo; o encerramento não prejudica comissões já devidas até a data. Quando o encerramento ocorrer pelo fim do prazo de 90 dias do item 5, os valores ainda pendentes de regularização não chegam a ser devidos.' },
  { t: '11. Legislação e foro', d: 'Aplica-se a legislação brasileira. Fica eleito o foro do domicílio do parceiro para dirimir controvérsias, sem prejuízo das normas de proteção ao consumidor, quando aplicáveis.' },
  { t: '12. Verificação, responsabilidade e auditoria', d: 'Você declara serem verdadeiros e autênticos todos os dados e documentos enviados (identidade, contrato social, nota fiscal e dados da empresa), assumindo integral responsabilidade civil e penal por eles. As imagens e documentos são armazenados de forma segura para prevenção à fraude, cumprimento de obrigações legais e eventual auditoria ou questionamento posterior. A prestação de informação falsa, ou a interposição de pessoa/empresa da qual você não seja efetivamente sócio, acarreta o bloqueio dos valores, o cancelamento da participação e as medidas legais cabíveis.' },
];

// Modal do termo — extraível p/ reuso. onAceitar recebe o clique de "Aceitar e ativar".
export function TermoParceiroModal({ onFechar, onAceitar, concordo, setConcordo, aceitando, bloqueante }) {
  return (
    <div onClick={() => !aceitando && !bloqueante && onFechar()}
      style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 4000, padding: 16 }}>
      <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: 18, padding: 24, width: '100%', maxWidth: 520, maxHeight: '88vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <Gift size={20} color="#0D63DB" />
          <div style={{ fontSize: 18, fontWeight: 900, color: '#084BA6' }}>Programa de Parceiros</div>
        </div>
        <p style={{ fontSize: 12.5, color: '#475569', lineHeight: 1.6, margin: '0 0 14px' }}>{TERMO_PARCEIRO_PREAMBULO}</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 14 }}>
          {TERMO_PARCEIRO.map((c, i) => (
            <div key={i} style={{ fontSize: 12.5, color: '#334155', lineHeight: 1.6 }}>
              <strong style={{ color: '#111' }}>{c.t}.</strong> {c.d}
            </div>
          ))}
        </div>
        <div style={{ fontSize: 11.5, color: '#64748b', lineHeight: 1.6, marginBottom: 14 }}>
          Este termo complementa os <a href="#/termos" target="_blank" rel="noreferrer" style={{ color: '#7c3aed', fontWeight: 700 }}>Termos de Uso</a> e a <a href="#/privacidade" target="_blank" rel="noreferrer" style={{ color: '#7c3aed', fontWeight: 700 }}>Política de Privacidade</a>. Versão {TERMO_PARCEIRO_VERSAO}.
        </div>
        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer', marginBottom: 16 }}>
          <input type="checkbox" checked={concordo} onChange={e => setConcordo(e.target.checked)} style={{ marginTop: 3, width: 16, height: 16, cursor: 'pointer' }} />
          <span style={{ fontSize: 13, color: '#334155', lineHeight: 1.5 }}>Li e concordo com o Termo de Adesão ao Programa de Parceiros. {DECLARACAO_REPASSE}</span>
        </label>
        <div style={{ display: 'flex', gap: 10 }}>
          {!bloqueante && <button onClick={() => !aceitando && onFechar()} disabled={aceitando}
            style={{ flex: '0 0 auto', padding: '11px 18px', background: '#f1f5f9', color: '#475569', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 13, cursor: aceitando ? 'default' : 'pointer' }}>
            Agora não
          </button>}
          <button onClick={onAceitar} disabled={!concordo || aceitando}
            style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '11px', background: (!concordo || aceitando) ? '#93c5fd' : '#0D63DB', color: 'white', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 13, cursor: (!concordo || aceitando) ? 'default' : 'pointer' }}>
            <Check size={15} /> {aceitando ? 'Ativando…' : 'Aceitar e ativar'}
          </button>
        </div>
      </div>
    </div>
  );
}

// Card compacto "Programa de Parceiros" p/ telas de equipe/leiloeiro: convida a virar
// parceiro (com o termo) ou, se já for, leva ao link de venda (Minha Rede).
export default function ConviteParceiro({ maxWidth = 1100, style }) {
  const nav = useNavigate();
  const { user, effectiveRole } = useAuth();
  const [aceite, setAceite] = useState(undefined); // undefined=carregando · null=não · ts=sim
  const [showTermo, setShowTermo] = useState(false);
  const [concordo, setConcordo] = useState(false);
  const [aceitando, setAceitando] = useState(false);

  useEffect(() => {
    if (!user?.id) return;
    let vivo = true;
    supabase.from('perfis').select('parceiro_aceite_em').eq('id', user.id).maybeSingle()
      .then(({ data }) => { if (vivo) setAceite(data?.parceiro_aceite_em || null); })
      .catch(() => { if (vivo) setAceite(null); });
    return () => { vivo = false; };
  }, [user?.id]);

  const aceitar = async () => {
    if (!concordo || aceitando) return;
    setAceitando(true);
    try {
      const { data, error } = await supabase.rpc('aceitar_parceria', { p_versao: TERMO_PARCEIRO_VERSAO });
      if (!error) {
        setAceite(data || new Date().toISOString()); setShowTermo(false);
        // Avisa o Header (mostra "Indicações" na hora) e o modal de KYC do parceiro (pede
        // selfie+documento). Sem isto, o menu só atualizava no próximo login.
        window.dispatchEvent(new Event('tsn:parceiro-atualizado'));
        nav('/minha-rede');
      }
    } finally { setAceitando(false); }
  };

  // Admin já tem tudo; enquanto carrega o estado, não pisca nada.
  if (effectiveRole === 'admin' || aceite === undefined) return null;

  const jaParceiro = !!aceite;

  return (
    <div style={{ maxWidth, margin: '0 auto 16px', ...style }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', background: 'linear-gradient(135deg, #eff6ff 0%, #e0ecff 100%)', border: '1px solid #bfdbfe', borderRadius: 14, padding: '14px 18px' }}>
        <div style={{ width: 40, height: 40, borderRadius: 10, background: '#0D63DB', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <Gift size={20} color="white" />
        </div>
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ fontSize: 14.5, fontWeight: 900, color: '#084BA6' }}>Programa de Parceiros</div>
          <div style={{ fontSize: 12.5, color: '#1e3a8a', lineHeight: 1.5 }}>
            {jaParceiro
              ? 'Você já é parceiro. Pegue seu link de venda e acompanhe suas indicações.'
              : 'Indique investidores e ganhe comissões. Ative sua participação e libere seu link de venda.'}
          </div>
        </div>
        {jaParceiro ? (
          <button onClick={() => nav('/minha-rede')}
            style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 13, cursor: 'pointer', flexShrink: 0 }}>
            <Share2 size={15} /> Meu link de venda <ArrowRight size={15} />
          </button>
        ) : (
          <button onClick={() => { setConcordo(false); setShowTermo(true); }}
            style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 13, cursor: 'pointer', flexShrink: 0 }}>
            <Gift size={15} /> Quero ser parceiro
          </button>
        )}
      </div>

      {showTermo && (
        <TermoParceiroModal
          onFechar={() => setShowTermo(false)}
          onAceitar={aceitar}
          concordo={concordo}
          setConcordo={setConcordo}
          aceitando={aceitando}
        />
      )}
    </div>
  );
}
