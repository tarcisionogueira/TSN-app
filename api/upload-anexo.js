/**
 * POST /api/upload-anexo
 * Upload MANUAL de um documento (matrícula/edital) do computador do usuário para o
 * bucket privado `documentos` e registro em `imovel_anexos` (por imovel_id).
 *
 * É o fallback do `baixar-doc` (que baixa de URL): a matrícula da Caixa só existe
 * no portal (sem URL direta), então o analista baixa e anexa o arquivo aqui.
 *
 * Recebe multipart/form-data:
 *   file        — o arquivo (PDF/JPG/PNG), até 20 MB
 *   imovel_id   — id do imóvel (compartilhado entre casos)
 *   tipo        — 'matricula' | 'edital'
 *   data_leilao — opcional (YYYY-MM-DD), usado pelo cron de retenção
 *
 * Resposta: { anexo_id, url_publica, storage_path, replaced }
 *
 * Acesso: equipe (analista/advogado/admin) — mesma regra do índice/RLS de imovel_anexos.
 * Usa SERVICE_KEY (server-side) para contornar a ausência de policy de UPDATE e o
 * índice único parcial (imovel_id,tipo): substitui o documento existente sem atrito.
 */
export const config = { runtime: 'edge' };

import { detectarArquivoAceito, FORMATOS_ACEITOS_TXT } from './_tipo-arquivo.js';
import { getAuthUser } from './_auth.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const BUCKET       = 'documentos';
const ROLES_STAFF  = ['analista', 'advogado', 'admin'];
// Documentos do CICLO do arremate (prova + pós-leilão) — atribuição pela equipe
// alimenta a IA com o caso real e ficam PERMANENTES (arrematado=true → o cron nunca
// apaga). Aceitam múltiplos arquivos e podem ser anexados ao longo do tempo.
// Auto/carta de arrematação: exclusivos do judicial. Boleto do sinal/aquisição,
// contrato do banco (financiado), escritura (lavratura), matrícula registrada e
// comprovante de pagamento: existem em QUALQUER modalidade — judicial também tem
// sinal e aquisição à vista (18/09, correção do dono: rótulo antigo dizia
// "extrajudicial" e não fazia sentido para leilão judicial).
const TIPOS_ARREMATE = ['auto_arrematacao', 'carta_arrematacao', 'contrato_banco', 'escritura', 'boleto_sinal', 'boleto_aquisicao', 'matricula_registrada', 'comprovante_pagamento', 'guia_parcela', 'comprovante_parcela', 'itbi'];
const TIPOS_OK     = ['matricula', 'edital', 'regras_venda', ...TIPOS_ARREMATE, 'outro'];
// Só matrícula/edital são únicos por imóvel (índice parcial). Os demais tipos
// aceitam vários arquivos — leilões podem ter anexos extras (laudo, ata, etc.).
// 29/08 — `carta_arrematacao` e `matricula_registrada` entram aqui porque cada imóvel tem UMA
// de cada, e porque a tela oferece "Substituir" para elas: sem estarem nesta lista o botão
// prometia trocar e o servidor INSERIA uma segunda linha, deixando duas cartas no mesmo imóvel
// e a errada podendo ser a primeira que o leitor encontra. São também os dois documentos que
// encerram a assessoria (`regra_negocio['assessoria.encerramento']`) — duplicata ali é ruído no
// exato ponto que decide o fim de um serviço pago.
const TIPOS_UNICOS = ['matricula', 'edital', 'carta_arrematacao', 'matricula_registrada'];
const GUARDA_ANTERIOR = ['matricula', 'matricula_registrada'];
const MAX_BYTES    = 20 * 1024 * 1024; // 20 MB

function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(opts.headers || {}),
    },
  });
}

function storage(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/storage/v1/${path}`, {
    ...opts,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      ...(opts.headers || {}),
    },
  });
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 });
  if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
  if (!SERVICE_KEY) return json({ error: 'Storage não configurado' }, 500);

  const user = await getAuthUser(req);
  if (!user) return json({ error: 'Não autenticado' }, 401);

  // Qualquer usuário AUTENTICADO pode anexar a matrícula/edital do lote que está
  // analisando — sem os documentos ele não consegue gerar os relatórios nem
  // agendar. O arquivo também vira CACHE (beneficia as próximas análises). A
  // equipe segue com as mesmas permissões; o tipo/tamanho é validado abaixo.
  const [perfil] = await (await sb(`perfis?id=eq.${user.id}&select=role`)).json();
  if (!perfil) return json({ error: 'Perfil não encontrado.' }, 403);

  let form;
  try { form = await req.formData(); } catch { return json({ error: 'Envio inválido (esperado multipart/form-data)' }, 400); }

  const file = form.get('file');
  const imovel_id = form.get('imovel_id');
  const tipo = String(form.get('tipo') || '').toLowerCase();
  const data_leilao = form.get('data_leilao') || null;
  // Descrição livre opcional (16/09, pedido do dono: "comprovante de pagamento" varia de
  // propósito — sinal, saldo, taxa — e sem descrição a rastreabilidade da lista some).
  const descricao = String(form.get('descricao') || '').trim().slice(0, 300) || null;
  // Documentos de arremate são PERMANENTES (nunca apagados pela retenção). NÃO confiar
  // no campo do cliente (antes: arrematado='true' fixava doc permanente em imóvel
  // alheio). Deriva no servidor: tipo de doc de arremate, staff, ou usuário que REALMENTE
  // arrematou este imóvel — checado logo após validar o imovel_id.
  let arrematadoPerm = TIPOS_ARREMATE.includes(tipo);

  if (!file || typeof file.arrayBuffer !== 'function') return json({ error: 'Arquivo obrigatório' }, 400);
  // imovel_id precisa ser UUID válido antes de entrar em URLs PostgREST/Storage.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(imovel_id || ''))) return json({ error: 'imovel_id inválido' }, 400);
  if (!TIPOS_OK.includes(tipo)) return json({ error: `tipo inválido (use: ${TIPOS_OK.join(', ')})` }, 400);

  // Escalona "permanente" só por motivo confiável: staff, ou o usuário arrematou ESTE
  // imóvel de fato (tabela arrematados). Sem isso a retenção limpa normalmente.
  if (!arrematadoPerm) {
    if (ROLES_STAFF.includes(perfil.role)) {
      arrematadoPerm = true;
    } else {
      const arrRes = await sb(`arrematados?user_id=eq.${encodeURIComponent(user.id)}&imovel_id=eq.${encodeURIComponent(imovel_id)}&select=id&limit=1`);
      if (arrRes.ok) { const [a] = await arrRes.json().catch(() => []); if (a) arrematadoPerm = true; }
    }
  }

  // 18/10 (bug bounty): guia e comprovante de PARCELA alimentam o parcelas-documentos-cron, que liga o
  // arquivo ao arremate parcelado do imóvel e marca parcela paga / troca a guia que vai ao cliente. Sem
  // este gate, qualquer conta logada podia mandar um "Parcela 01 de 16" para o imóvel de outra pessoa.
  // Vale para TODO documento do ciclo do arremate: `carta_arrematacao` + `matricula_registrada` encerram a
  // assessoria paga sozinhos (concluir_assessorias_entregues), e o resto vira documento permanente do caso.
  if (TIPOS_ARREMATE.includes(tipo) && !ROLES_STAFF.includes(perfil.role)) {
    const donoRes = await sb(`arrematados?user_id=eq.${encodeURIComponent(user.id)}&imovel_id=eq.${encodeURIComponent(imovel_id)}&select=id&limit=1`);
    if (!donoRes.ok) return json({ error: 'Não consegui conferir o arremate deste imóvel. Tente de novo.' }, 503);
    const [dono] = await donoRes.json().catch(() => []);
    if (!dono) return json({ error: 'Só o arrematante deste imóvel ou a equipe podem enviar documentos do arremate.' }, 403);
  }

  if (file.size > MAX_BYTES) return json({ error: 'Arquivo excede 20 MB' }, 413);

  const buffer = await file.arrayBuffer();
  if (buffer.byteLength > MAX_BYTES) return json({ error: 'Arquivo excede 20 MB' }, 413);

  // Tipo pelos BYTES (o content-type do cliente é forjável) — e é o tipo DETECTADO que vai para o
  // Storage. 02/10: aceita foto (inclusive HEIC/WEBP/TIFF), PDF, Word .docx, texto e .zip; quem lê
  // depois converte (api/_doc-blocos.js). Antes: só PDF/JPG/PNG, e a tela oferecia outros formatos.
  const tipoArq = detectarArquivoAceito(buffer, file.name || '');
  if (!tipoArq.ok) return json({ error: `Formato não aceito: ${tipoArq.motivo}. Envie ${FORMATOS_ACEITOS_TXT}.` }, 415);
  const contentType = tipoArq.mime;
  const ext = tipoArq.ext;
  const baseNome = (file.name || `${tipo}.${ext}`).replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `casos/${imovel_id}/${Date.now()}_${baseNome}`;

  // Doc anterior do mesmo (imovel_id, tipo) — para substituir (só tipos únicos).
  // 'regras_venda'/'outro' aceitam múltiplos arquivos → sempre insere novo.
  let anterior = null;
  if (TIPOS_UNICOS.includes(tipo)) {
    const jaRes = await sb(`imovel_anexos?imovel_id=eq.${encodeURIComponent(imovel_id)}&tipo=eq.${encodeURIComponent(tipo)}&select=id,storage_path,role_criador,criado_por&limit=1`);
    if (jaRes.ok) {
      const [e] = await jaRes.json().catch(() => []);
      if (e) anterior = e;
    }
  }

  // Anti-poisoning: um documento (matrícula/edital) já enviado pela EQUIPE não pode
  // ser sobrescrito por um usuário não-staff. Uploads NOVOS (sem anterior) e a
  // substituição de docs enviados por não-staff continuam abertos — o cliente
  // precisa poder anexar o documento do lote que está analisando.
  // 19/10 (bug bounty): a trava só olhava `role_criador` da EQUIPE — mas o que a captura grava vem com
  // 'sistema' (2.369 matrículas, 1.837 editais) ou nulo, e um explorador trocava a matrícula do lote (e
  // apagava o original do Storage) para todos os clientes. Quem não é da equipe só substitui o que ELE enviou.
  const ehStaff = ROLES_STAFF.includes(perfil.role);
  if (anterior && !ehStaff && anterior.criado_por !== user.id) {
    return json({ error: 'Este imóvel já tem este documento. Fale com a equipe para substituí-lo.' }, 403);
  }

  // Sobe o novo arquivo
  const up = await storage(`object/${BUCKET}/${storagePath}`, {
    method: 'POST',
    headers: { 'Content-Type': contentType, 'x-upsert': 'true' },
    body: buffer,
  });
  if (!up.ok) {
    console.error('upload-anexo storage erro:', await up.text());
    return json({ error: 'Erro ao salvar no storage' }, 500);
  }

  // Signed URL CURTA (1h) apenas por conveniência imediata — o link definitivo é
  // sempre assinado SOB DEMANDA a partir do storage_path (nada de 1 ano no banco).
  let urlPublica = null;
  try {
    const signRes = await storage(`object/sign/${BUCKET}/${storagePath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn: 3600 }),
    });
    if (signRes.ok) {
      const { signedURL } = await signRes.json();
      if (signedURL) urlPublica = `${SUPABASE_URL}/storage/v1${signedURL}`;
    }
  } catch (_) { /* segue com url null; readers assinam pelo storage_path */ }

  const payload = {
    tipo,
    nome: baseNome,
    url: urlPublica,
    storage_path: storagePath,
    origem_url: null,
    data_leilao: data_leilao || null,
    arrematado: arrematadoPerm,
    descricao,
    tamanho_kb: Math.round(buffer.byteLength / 1024),
    criado_por: user.id,
    role_criador: perfil.role,
  };

  let anexo;
  let guardouAnterior = false;
  // 22/12 (dono: "sempre que qualquer pessoa gerar uma matrícula, mantenha atualizado na pasta do imóvel"): matrícula
  // nova NÃO apaga a anterior — ela fica na pasta como "Matrícula anterior" (é a base do comparativo do relatório
  // documental, api/_comparar-matricula.js). Antes o arquivo antigo era apagado do Storage na troca.
  if (anterior && GUARDA_ANTERIOR.includes(tipo)) {
    const hoje = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const dem = await sb(`imovel_anexos?id=eq.${anterior.id}`, { method: 'PATCH', body: JSON.stringify({ tipo: 'outro', descricao: `Matrícula anterior (substituída em ${hoje})` }) });
    const demotada = dem.ok ? await dem.json().catch(() => []) : [];
    if (!demotada.length) {
      await storage(`object/${BUCKET}/${storagePath}`, { method: 'DELETE' });
      console.error('upload-anexo: matrícula anterior não foi guardada:', dem.status, await dem.text().catch(() => ''));
      return json({ error: 'Erro ao guardar a matrícula anterior; nada foi trocado' }, 500);
    }
    guardouAnterior = true;
    anterior = null; // a vaga do tipo ficou livre: segue para o insert abaixo, sem apagar arquivo nenhum
  }
  if (anterior) {
    // Substitui o registro existente (não há policy de UPDATE p/ client; aqui é service key)
    const upd = await sb(`imovel_anexos?id=eq.${anterior.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
    if (!upd.ok) {
      await storage(`object/${BUCKET}/${storagePath}`, { method: 'DELETE' });
      console.error('upload-anexo update erro:', await upd.text());
      return json({ error: 'Erro ao registrar anexo' }, 500);
    }
    [anexo] = await upd.json();
    // Remove o arquivo antigo do storage (best-effort)
    if (anterior.storage_path && anterior.storage_path !== storagePath) {
      await storage(`object/${BUCKET}/${anterior.storage_path}`, { method: 'DELETE' }).catch(() => {});
    }
  } else {
    const ins = await sb('imovel_anexos', { method: 'POST', body: JSON.stringify({ imovel_id, ...payload }) });
    if (!ins.ok) {
      await storage(`object/${BUCKET}/${storagePath}`, { method: 'DELETE' });
      console.error('upload-anexo insert erro:', await ins.text());
      return json({ error: 'Erro ao registrar anexo' }, 500);
    }
    [anexo] = await ins.json();
  }

  return json({ anexo_id: anexo?.id, url_publica: urlPublica, storage_path: storagePath, replaced: !!anterior || guardouAnterior, anterior_guardada: guardouAnterior });
}
