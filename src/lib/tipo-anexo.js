// 06/12 (dono: "não pedir desnecessariamente matrícula e edital"). Muitos anexos chegam com tipo 'outro'
// e o nome diz o que são: em 06/12 eram 4.359 'outro' com nome de matrícula ("Matrícula", "RGI",
// "Matr_cula_ap.pdf" — o acento vira "_" no upload) e 10.697 com nome de edital. A tela só olhava o
// tipo e pedia ao cliente um documento que já estava na barra lateral. O servidor lê todos pelo
// conteúdo; aqui o nome basta para não travar o botão (quem decide o parecer continua sendo ele).
const sem = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// "Matr_cula", "matricula", "RGI", "certidão de inteiro teor", "ônus reais". Não casa "matriz".
// 11/12: + "Certidão de Ônus/do Imóvel/Imobiliária", "RI n. 138.611" e o código ARISP ("certidao 638435 - 375072").
const RE_MATRICULA = /\bmatr(?:[i_]cula|\.)|\brgi\b|inteiro\s*teor|onus\s*reais|certidao\s+(?:d[eo]\s+)?(?:imovel|imobili|onus)|\bri\s*n[o.]?\s*\.?\s*\d|certidao[\s_-]+\d{5,}[\s_-]+\d{3,}/;
const RE_EDITAL = /edital|regras?\s*(?:da\s*)?venda|condicoes\s*de\s*venda/;
// 13/12 (#577): "Mat. 164.870", "lote 43 mat 28399", "RI - MAT. 149.743", "Mat.Consolidada" — a abreviação sozinha.
// Igual ao servidor (api/gerar-documental.js) e ao selo do banco; fora o que cita outro documento.
const RE_MAT_ABREV = /(?:^|[^a-z])mat(?:[^a-z]|$)/;
const RE_MAT_OUTRO_DOC = /iptu|parecer|despacho|penhora|memoria|processo|extrato|testamento|enfit|debito|prefeitura/;

export function tipoDoAnexo(a) {
  const tipo = String(a?.tipo || '').toLowerCase();
  if (tipo && tipo !== 'outro') return tipo;
  // O CONTEÚDO vence o nome (api/classificar-anexos-cron.js lê o PDF e grava tipo_conteudo).
  if (['matricula', 'edital', 'laudo'].includes(a?.tipo_conteudo)) return a.tipo_conteudo;
  const nome = sem(`${a?.nome || ''} ${String(a?.url || '').split('?')[0].split('/').pop()}`);
  // Nome que cita as duas coisas (texto de página colado no nome) não decide nada.
  const m = RE_MATRICULA.test(nome) || (RE_MAT_ABREV.test(nome) && !RE_MAT_OUTRO_DOC.test(nome)), e = RE_EDITAL.test(nome);
  if (m && !e) return 'matricula';
  if (e && !m) return 'edital';
  return tipo || 'outro';
}
