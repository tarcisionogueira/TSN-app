import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { PARTES, CAMPOS_PERFIL, parteDaAula, progressoPerfil, statusDe } from '../utils/dossie';

/**
 * CARTÃO "TAREFA DA AULA" (08/12, PPA7D) — abaixo da descrição da aula, nos cursos com Dossiê.
 * Mostra a parte do Dossiê que aquela aula preenche e quanto dela já está feito.
 * Aula 1 = Parte 1 = perfil de investidor: "60% — falta a capacidade de pagamento".
 * Falha de leitura esconde o percentual (não inventa 0%), mas os botões continuam.
 */
export default function TarefaAulaCard({ userId, aulaN, cor = '#0D63DB' }) {
  const nav = useNavigate();
  const parte = parteDaAula(aulaN);
  const [prog, setProg] = useState(null); // { pct, falta? }

  useEffect(() => {
    if (!userId || !parte) return undefined;
    let vivo = true;
    (async () => {
      if (parte === 1) {
        const { data, error } = await supabase.from('perfis')
          .select(CAMPOS_PERFIL.join(', '))
          .eq('id', userId).single();
        if (error) { console.error('[tarefa-aula] nao li o perfil:', error.message); return; }
        if (vivo) setProg(progressoPerfil(data));
      } else {
        const { data, error } = await supabase.from('dossie_arrematacao').select('progresso').eq('user_id', userId).maybeSingle();
        if (error) { console.error('[tarefa-aula] nao li o dossie:', error.message); return; }
        if (vivo) setProg({ pct: Number(data?.progresso?.[`p${parte}`]) || 0 });
      }
    })();
    return () => { vivo = false; };
  }, [userId, parte]);

  if (!parte) return null;
  const info = PARTES.find((p) => p.n === parte);
  const st = prog ? statusDe(prog.pct) : null;
  const completo = st === 'concluida';

  let linha = null;
  if (prog && parte === 1) linha = completo ? 'Perfil completo ✓' : `Perfil ${prog.pct}% preenchido — falta ${prog.falta.slice(0, 2).join(' e ')}${prog.falta.length > 2 ? ` (+${prog.falta.length - 2})` : ''}`;
  else if (prog) linha = completo ? `Parte ${parte} concluída ✓` : `Parte ${parte} ${prog.pct}% preenchida`;

  const btn = { padding: '8px 14px', borderRadius: 8, fontSize: 12.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' };
  return (
    <div style={{ marginTop: 16, border: `1px solid ${cor}33`, background: `${cor}0d`, borderRadius: 12, padding: '14px 16px' }}>
      <div style={{ fontSize: 11, fontWeight: 800, color: cor, textTransform: 'uppercase', letterSpacing: 0.4 }}>Tarefa da aula · Dossiê, Parte {parte}</div>
      <div style={{ fontSize: 14, fontWeight: 800, color: '#0f172a', marginTop: 2 }}>{info.titulo}</div>
      {linha && <div style={{ fontSize: 13, color: completo ? '#047857' : '#334155', marginTop: 4 }}>{linha}</div>}
      {prog && (
        <div style={{ height: 6, background: '#e2e8f0', borderRadius: 4, overflow: 'hidden', marginTop: 8 }}>
          <div style={{ width: `${prog.pct}%`, height: '100%', background: completo ? '#10b981' : cor }} />
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
        <button type="button" onClick={() => nav(`/membros/dossie?parte=${parte}`)} style={{ ...btn, border: 'none', background: cor, color: 'white' }}>
          {parte === 1 ? (completo ? 'Revisar perfil' : 'Preencher perfil') : (completo ? `Revisar a Parte ${parte}` : `Preencher a Parte ${parte}`)}
        </button>
        <button type="button" onClick={() => nav('/membros/dossie')} style={{ ...btn, border: `1px solid ${cor}`, background: 'white', color: cor, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <BookOpen size={15} /> Abrir meu Dossiê
        </button>
      </div>
    </div>
  );
}
