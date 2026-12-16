// Leitor de transcrição do Meet (16/12) contra um Google falso: paginação, nomes, "aguardar" × "nenhuma".
import assert from 'node:assert/strict';
import { lerTranscricao } from '../../api/_meet.js';

const H = 3600e3;
function fakeGoogle(rotas) {
  globalThis.fetch = async (url) => {
    const u = String(url).replace('https://meet.googleapis.com/v2/', '');
    const chave = Object.keys(rotas).find((k) => u.startsWith(k) && (rotas[k].match ? rotas[k].match(u) : true));
    if (!chave) return new Response(JSON.stringify({ error: { message: `rota não prevista: ${u}` } }), { status: 404 });
    const r = rotas[chave];
    return new Response(JSON.stringify(typeof r.body === 'function' ? r.body(u) : r.body), { status: r.status || 200 });
  };
}

// 1. Reunião encerrada, transcrição pronta, entradas em 2 páginas.
fakeGoogle({
  'conferenceRecords?filter': { body: { conferenceRecords: [{ name: 'conferenceRecords/c1', startTime: '2026-12-21T12:00:00Z', endTime: '2026-12-21T12:40:00Z' }] } },
  'conferenceRecords/c1/transcripts/t1/entries': { body: (u) => u.includes('pageToken=p2')
    ? { transcriptEntries: [{ participant: 'conferenceRecords/c1/participants/b', text: 'Tenho 300 mil.' }] }
    : { transcriptEntries: [{ participant: 'conferenceRecords/c1/participants/a', text: 'Bom dia!' }], nextPageToken: 'p2' } },
  'conferenceRecords/c1/transcripts': { body: { transcripts: [{ name: 'conferenceRecords/c1/transcripts/t1', state: 'FILE_GENERATED' }] } },
  'conferenceRecords/c1/participants/a': { body: { signedinUser: { displayName: 'Tarcísio' } } },
  'conferenceRecords/c1/participants/b': { body: { anonymousUser: { displayName: 'Cliente' } } },
});
let r = await lerTranscricao('tk', 'spaces/x', Date.parse('2026-12-21T14:00:00Z'), Date.parse('2026-12-21T12:00:00Z'));
assert.equal(r.estado, 'pronta'); assert.equal(r.texto, 'Tarcísio: Bom dia!\nCliente: Tenho 300 mil.'); assert.equal(r.duracaoSeg, 2400);

// 2. Transcrição ainda sendo gerada → aguardar.
fakeGoogle({
  'conferenceRecords?filter': { body: { conferenceRecords: [{ name: 'conferenceRecords/c1', startTime: '2026-12-21T12:00:00Z', endTime: '2026-12-21T12:40:00Z' }] } },
  'conferenceRecords/c1/transcripts': { body: { transcripts: [{ name: 'conferenceRecords/c1/transcripts/t1', state: 'ENDED' }] } },
});
r = await lerTranscricao('tk', 'spaces/x', Date.parse('2026-12-21T14:00:00Z'), Date.parse('2026-12-21T12:00:00Z'));
assert.equal(r.estado, 'aguardar');

// 3. Ninguém entrou: aguarda no dia, "nenhuma" depois de 24 h.
fakeGoogle({ 'conferenceRecords?filter': { body: {} } });
assert.equal((await lerTranscricao('tk', 'spaces/x', 2 * H, 0)).estado, 'aguardar');
assert.equal((await lerTranscricao('tk', 'spaces/x', 25 * H, 0)).estado, 'nenhuma');

// 4. Falha de leitura LANÇA (não vira "sem transcrição").
fakeGoogle({ 'conferenceRecords?filter': { status: 403, body: { error: { message: 'insufficient scopes' } } } });
await assert.rejects(() => lerTranscricao('tk', 'spaces/x', 25 * H, 0), /insufficient scopes/);
console.log('meet transcrição: ok');
