// BR Code de Pix ESTÁTICO (EMV/QRCPS), gerado aqui, sem banco nem taxa. Mesmo formato de
// gerarPixBRCode em src/components/PagamentoServico.jsx, com nome/cidade sem acento (o padrão EMV
// só aceita ASCII; "SÃO PAULO" com til gera QR que alguns bancos recusam).
const ascii = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '').trim();

export function pixEstatico({ chave, nome, cidade, valor, txid }) {
  const campo = (id, v) => `${id}${String(v.length).padStart(2, '0')}${v}`;
  const conta = campo('00', 'br.gov.bcb.pix') + campo('01', String(chave).trim());
  const id = String(txid || '***').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  let p = campo('00', '01')
    + campo('26', conta)
    + campo('52', '0000')
    + campo('53', '986')
    + (Number(valor) > 0 ? campo('54', Number(valor).toFixed(2)) : '')
    + campo('58', 'BR')
    + campo('59', ascii(nome).toUpperCase().slice(0, 25))
    + campo('60', ascii(cidade).toUpperCase().slice(0, 15))
    + campo('62', campo('05', id))
    + '6304';
  let crc = 0xFFFF;
  for (let i = 0; i < p.length; i++) {
    crc ^= p.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
  }
  return p + crc.toString(16).toUpperCase().padStart(4, '0');
}
