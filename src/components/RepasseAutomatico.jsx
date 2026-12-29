// 29/12 (dono): o saque por pedido acabou. O repasse é automático, na conta Asaas da empresa do parceiro.
// Aparece no lugar do formulário de saque quando /api/saque devolve `saque_manual: false`
// (regra `repasse.somente_automatico`; quem trava de verdade é o banco).
import React from 'react';

export default function RepasseAutomatico({ temSaldo = false }) {
  return (
    <div style={{ marginTop: 12, fontSize: 12, color: '#084BA6', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 10, padding: '10px 12px', lineHeight: 1.6 }}>
      <strong>O repasse é automático.</strong> Com a conta Asaas da sua empresa conferida, a sua parte cai nela quando o cliente paga. Não é preciso pedir saque.
      {temSaldo && ' O saldo que você já tem continua registrado aqui. Avisaremos quando ele puder ser transferido para a sua conta Asaas, também sem pedido.'}
    </div>
  );
}
