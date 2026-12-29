/**
 * api/_parceiro-fiscal.js — confere se a conta Asaas do parceiro está pronta para emitir a nota da parte dele (29/12).
 * A chave informada é usada só nesta conferência (GETs) e NUNCA é gravada nem vai para log. O Asaas não informa a
 * validade do certificado: quem declara é o parceiro, e a conferência vence nessa data.
 */
const so = (v) => String(v || '').replace(/\D/g, '');

/** Puro. O que falta na conta, em frases que vão para a tela. */
export function faltaNaConta({ comercial, situacao, fiscal, carteiras }, { cnpj, wallet }) {
  const f = [];
  if (!cnpj) f.push('empresa validada no seu cadastro do BidPro');
  else if (so(comercial?.cpfCnpj) !== so(cnpj)) f.push('conta Asaas no CNPJ da empresa validada no BidPro');
  if (situacao?.general !== 'APPROVED') f.push('conta aprovada pelo Asaas (documentos enviados)');
  if (!wallet) f.push('carteira (Wallet ID) cadastrada no BidPro');
  else if (!(carteiras || []).some((c) => String(c?.id || '').toLowerCase() === String(wallet).toLowerCase())) f.push('a mesma carteira (Wallet ID) cadastrada no BidPro');
  if (!fiscal?.certificateSent) f.push('certificado digital enviado no Asaas');
  if (!String(fiscal?.municipalInscription || '').trim()) f.push('inscrição municipal preenchida no Asaas');
  return f;
}

/** AAAA-MM-DD de hoje até 5 anos; qualquer outra coisa é null. */
export function validadeCertificado(v, hoje = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v || ''))) return null;
  const d = new Date(`${v}T12:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return null;
  const min = hoje.toISOString().slice(0, 10), max = new Date(hoje.getTime() + 5 * 366 * 864e5).toISOString().slice(0, 10);
  return v >= min && v <= max ? v : null;
}

/** Lê a conta. Lança Error com `.publico` quando a mensagem pode ir para a tela; não conseguir ler nunca vira "falta". */
export async function lerContaAsaas(chave, buscar = fetch) {
  const raiz = process.env.ASAAS_ENV === 'sandbox' ? 'https://api-sandbox.asaas.com' : 'https://api.asaas.com';
  const ler = async (rota, vazio404 = false) => {
    let r;
    try { r = await buscar(`${raiz}/v3${rota}`, { headers: { access_token: chave, 'User-Agent': 'app' }, signal: AbortSignal.timeout(12000) }); }
    catch (e) { throw Object.assign(new Error('O Asaas não respondeu agora. Tente de novo em instantes.', { cause: e }), { publico: true, status: 503 }); }
    if (r.status === 404 && vazio404) return null;
    if (r.status === 401) throw Object.assign(new Error('O Asaas não reconheceu esta chave. Copie a chave inteira, sem espaços.'), { publico: true, status: 400 });
    if (r.status === 403) throw Object.assign(new Error('Esta chave não pode ler os dados da conta e as informações fiscais. Libere essas leituras e confira se não há restrição de IP.'), { publico: true, status: 400 });
    if (!r.ok) throw Object.assign(new Error('O Asaas não respondeu agora. Tente de novo em instantes.'), { publico: true, status: 503 });
    return r.json();
  };
  const [comercial, situacao, carteiras, fiscal] = await Promise.all([
    ler('/myAccount/commercialInfo/'), ler('/myAccount/status/'), ler('/wallets/'), ler('/fiscalInfo/', true)]);
  if (!Array.isArray(carteiras?.data)) throw Object.assign(new Error('O Asaas respondeu de forma incompleta. Tente de novo em instantes.'), { publico: true, status: 503 });
  return { comercial, situacao, carteiras: carteiras.data, fiscal };
}
