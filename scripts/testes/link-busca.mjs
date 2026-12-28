// O link do e-mail de oportunidades abre a busca com os filtros do cliente, bairros incluídos (28/12).
import assert from 'node:assert/strict';
import { caminhoBusca, lerLinkBusca, filtroDoEmail } from '../../src/lib/link-busca.js';
const ler = (c) => lerLinkBusca(Object.fromEntries(new URLSearchParams(c.split('?')[1] || '')));
const base = { tipos: [], estado: 'PR', cidades: ['Curitiba'], bairros: ['Xaxim'], raioKm: 0, valorMin: '', valorMax: '', modalidades: [], pagamento: [], descontoMin: 0, intencao: '', prazo: '', resultadoLeilao: '', aceitaProposta: false };

assert.deepEqual(ler(caminhoBusca(base)), { raioKm: 0, filtros: base });
const cheio = { ...base, estado: 'SP', cidades: ["Santa Bárbara d'Oeste", 'São Paulo'], bairros: ['Vila A, Setor 2', 'Água & Sal'], tipos: ['casa', 'apartamento'],
  modalidades: ['judicial', 'venda_direta'], pagamento: ['aVista', 'financiado'], valorMax: '500000', descontoMin: 40, intencao: 'revenda', prazo: 'este_mes', resultadoLeilao: 'nao_apurado', aceitaProposta: true };
assert.deepEqual(ler(caminhoBusca(cheio)).filtros, cheio);
assert.deepEqual(ler(caminhoBusca({ ...base, bairros: ['Vila A, Setor 2'] })).filtros.bairros, ['Vila A, Setor 2']);
// Raio: vai o km, e bairro não acompanha.
const raio = ler(caminhoBusca({ ...base, __raio: { km: 10, centro: { lat: -17, lng: -41 } } }));
assert.equal(raio.raioKm, 10); assert.deepEqual(raio.filtros.bairros, []);
assert.equal(caminhoBusca({ ...base, raioKm: 50 }).includes('raio='), false);
// Formato antigo (e-mails enviados, WhatsApp) e sem filtro.
const antigo = lerLinkBusca({ estado: 'SP', cidades: 'Barueri,Osasco', tipo: 'casa', modalidade: 'judicial', pagamento: 'aVista,financiado' }).filtros;
assert.deepEqual([antigo.cidades, antigo.tipos, antigo.modalidades, antigo.pagamento], [['Barueri', 'Osasco'], ['casa'], ['judicial'], ['aVista', 'financiado']]);
assert.equal(caminhoBusca({}), '/#/buscar'); assert.equal(lerLinkBusca({}), null);
// Qual filtro o e-mail abre.
const n = (s) => s.toLowerCase();
assert.equal(filtroDoEmail([base], cheio, 'Barueri', n), base);
assert.equal(filtroDoEmail([], base, 'curitiba', n), base);
assert.equal(filtroDoEmail([], base, 'Barueri', n), null);
assert.equal(filtroDoEmail([], base, '', n), base);
console.log('link-busca: ok');
