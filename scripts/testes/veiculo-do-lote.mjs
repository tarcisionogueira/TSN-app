// Teste puro de lib/veiculo-do-lote.mjs (21/10) — casos reais da varredura de captura.
import { veiculoDoLote, ehVeiculoInteiro } from '../lib/veiculo-do-lote.mjs';
let falhas = 0;
const ok = (c, m) => { if (!c) { falhas++; console.error('✗', m); } else console.log('✓', m); };

const base = { valor_minimo: 45000, valor_avaliacao: 0, cidade: 'Santo André', estado: 'SP', data_leilao: '2026-10-23', url_lote: 'https://x/lote/1', link_foto: 'https://x/f.jpg' };
const corolla = veiculoDoLote({ ...base, titulo: 'TOYOTA/COROLLA GLI UPPER - 2018/2019', descricao: 'TOYOTA/COROLLA GLI UPPER, 18/19, PLACA: QXX1A27, GASOL/ALC, PRATA IPVA 2026 PAGO AR COND. DIR. HIDR. Comitente: FINANCEIRA' }, { id: '8132-1', fonte: 'FREITAS' });
ok(corolla.row && !corolla.motivo, 'Freitas Corolla vira veículo');
ok(corolla.row?.marca === 'TOYOTA' && corolla.row?.ano_modelo === 2019, 'marca e ano do título');
ok(corolla.row?.status_patio === 'confirmado', 'comitente financeira = pátio confirmado');
ok(corolla.row?.fonte_id === 'freitas_veic_8132-1', 'fonte_id com _veic_');
ok(corolla.row?.data_leilao === '2026-10-23T12:00:00-03:00', 'data texto → timestamptz');
ok(corolla.row?.placa === 'QXX1A27', 'placa');

const executado = veiculoDoLote({ ...base, titulo: 'VW/GOL 1.0 2012/2013', descricao: 'Veículo VW/GOL 1.0, ano 2012/2013. O bem encontra-se COM O EXECUTADO no endereço Rua X, 10, Centro.' }, { id: '2', fonte: 'X' });
ok(executado.motivo && /executado/.test(executado.motivo), 'bem com o executado nunca é gravado');

const semFicha = veiculoDoLote({ ...base, titulo: 'HONDA/CG 160 FAN 2022/2023', descricao: 'HONDA/CG 160 FAN 2022/2023' }, { id: '3', fonte: 'X' });
ok(semFicha.row?.status_patio === 'indefinido' && /não lida/.test(semFicha.row?.status_patio_motivo), 'sem ficha: indefinido dizendo que não leu');
ok(semFicha.row?.tipo_veiculo === 'moto', 'CG 160 é moto');

ok(!ehVeiculoInteiro('SUCATA VEICULAR FIAT UNO'), 'sucata fica fora');
ok(!ehVeiculoInteiro('Trator Massey Ferguson 275'), 'trator fica fora');
ok(!ehVeiculoInteiro('Apartamento em Santos/SP com vaga de garagem'), 'imóvel fica fora');
ok(ehVeiculoInteiro('Caminhão Mercedes-Benz 710'), 'caminhão entra');
// 07/12 (Emílio Matos): `\b` não casa antes de letra acentuada — "Ônibus…" no começo do título saía recusado.
ok(ehVeiculoInteiro('Ônibus Mercedes-Benz Induscar Apache A 2003'), 'ônibus com acento no começo entra');
ok(ehVeiculoInteiro('Kombi Volkswagen'), 'kombi entra');
// 28/11, ANANDALEILOES: imóveis gravados como "carro" (a ficha cita "veículo" no menu) e peça como veículo.
for (const t of ['Apto c/ 02 qtos | B. Granja de Freitas, Belo Horizonte/MG', 'Cobertura Duplex c/ 04 qtos (01 suíte) e 03 vagas |B. Sion, Belo Horizonte/MG',
  'Casa de 2 pav c/ 268m², 04 qtos, 03 banheiros e garagem | B. Saúde, Pouso Alegre/MG', 'Lote c/ 420m² | Jaboticatubas/MG',
  'FRAÇÃO IDEAL DE 50% DE LOTE MURADO COM 583,84 m² – ESTORIL |', 'OPORTUNIDADE RURAL EM CONCEIÇÃO DO MATO DENTRO/MG! ÁREA DE 74,5 HECTARES COM PASTAGENS',
  'OPORTUNIDADE EM ESMERALDAS/MG! LOTE DE 416,5 m² NO RESIDENCIAL MACEIÓ', '10 portas para veículo automóvel Volkswagen'])
  ok(!ehVeiculoInteiro(t, 'Veículos Imóveis Diversos — veículo'), `Ananda fica fora: ${t.slice(0, 40)}`);
ok(ehVeiculoInteiro('Caminhão baú com 5 m² de carroceria'), 'm² em veículo não o torna imóvel');
ok(ehVeiculoInteiro('AUTOMOVEL VW/GOL SPECIAL | PRETO | 1.0 | 2 PORTAS | 2002/2002'), '"2 PORTAS" do carro não é peça');
ok(veiculoDoLote({ ...base, valor_minimo: 0, titulo: 'FIAT/UNO 2010/2011', descricao: '' }, { id: '4', fonte: 'X' }).motivo === 'sem valor', 'sem valor não grava');

// Simon (21/10): ficha com "Depósito Em mãos do executado" → nunca gravado; sucata só no slug → fora.
import { complementoGenerico } from '../lib/veiculo-do-lote.mjs';
const htmlSimon = '<div>Descrição do lote Marca/Modelo: I/VW JETTA 2.0, Ano de Fabricação/Modelo: 2013 / 2014, Placa: AXV-1H84, Cor: PRATA. Informações adicionais Vendedor Vara Cível Depósito Em mãos do executado: Linha Cabeceira Barra Bonita</div>';
const cS = complementoGenerico(htmlSimon);
ok(cS.titulo === 'I/VW JETTA 2.0 2013/2014', 'Marca/Modelo + ano viram título');
const simon = veiculoDoLote({ ...base, titulo: cS.titulo, descricao: cS.ficha }, { id: '13202', fonte: 'SIMONLEILOES' });
ok(simon.row?.marca === 'VOLKSWAGEN', 'I/VW vira VOLKSWAGEN');
ok(/executado/.test(simon.motivo || ''), 'Simon "em mãos do executado" não grava');
ok(veiculoDoLote({ ...base, url_lote: 'https://x/lotes/sucata-de-veiculo-inservivel-vara-n1-13198', titulo: 'FIAT/UNO 2010/2011', descricao: 'FIAT/UNO' }, { id: '5', fonte: 'X' }).motivo === 'não é veículo inteiro', 'sucata só no slug fica fora');

// JE (21/10): título de reserva do parser de imóvel é refeito pela descrição.
const je = veiculoDoLote({ ...base, titulo: 'Imóvel JE Leilões 41454', descricao: 'Imóvel JE Leilões 41454 BEM: 01 (um) veículo, FORD FIESTA 1.6 HATCH - PLACAS ARZ-1C96 Cor preta, flex, ano/modelo 2009/2010, odômetro marcando 193.545' }, { id: '41454', fonte: 'JELEILOES' });
ok(je.row?.marca === 'FORD' && je.row?.ano_modelo === 2010, `JE: "Imóvel JE…" vira FORD FIESTA 2010 (${je.row?.titulo || je.motivo})`);

// GLOBO/Balbino (21/10): ano sozinho no fim do título e "Localização:" rotulado na ficha.
const globo = veiculoDoLote({ ...base, titulo: 'Ford F-250 XLT L 1999', descricao: 'INFORMAÇÕES DO ATIVO: Marca: Ford Modelo: F-250 XLT L Ano de fabricação: 1999 Ano modelo: 1999 Chassi: 9BFFF25L3XDXXXXXX Localização: Secretaria de Obras de Nova Ubiratã, Rua Pedro Duarte, 371, Centro' }, { id: '3740', fonte: 'GLOBOLEILOES' });
ok(globo.row?.ano_modelo === 1999 && globo.row?.modelo === 'F-250 XLT L', `GLOBO: ano do fim do título (${globo.row?.modelo} ${globo.row?.ano_modelo})`);
ok(globo.row?.status_patio === 'nao_confirmado', 'GLOBO: "Localização:" é local informado (selo)');

if (falhas) { console.error(`\n${falhas} falha(s)`); process.exit(1); }
console.log('\nveiculo-do-lote: todos os casos passaram');

// 01/11 — PESTANA: "Gas/Alc" não é "MARCA/MODELO" (912 de 1.334 saíam com modelo "Alc").
{
  const r1 = veiculoDoLote({ ...base, titulo: 'Nissan March 10S FLEX 2012 2013 Gas/Alc', descricao: '' }, { id: 'p1', fonte: 'PESTANA' });
  ok(/^March 10S( FLEX)?$/.test(r1.row?.modelo || '') && /nissan/i.test(r1.row?.marca || ''), `PESTANA Gas/Alc → ${r1.row?.marca} | ${r1.row?.modelo} (${r1.motivo || ''})`);
  const r2 = veiculoDoLote({ ...base, titulo: 'AUDI A4 2.0T 180HP 2011 2012 Gasolina', descricao: '' }, { id: 'p2', fonte: 'PESTANA' });
  ok(r2.row?.modelo === 'A4 2.0T 180HP', `PESTANA Gasolina no fim → ${r2.row?.modelo} (${r2.motivo || ''})`);
}
if (falhas) process.exit(1);
// 24/12 — VZ Leilões: "…Buritis/MG" casava com a marca MG e a gleba saía carro de R$ 3 milhões.
{
  const g = veiculoDoLote({ ...base, titulo: 'Uma Gleba de Terras no Distrito de Serra Bonita - Comarca de Buritis/MG', descricao: '' }, { id: 'g1', fonte: 'VZLEILOES' });
  ok(!g.row, `gleba em Buritis/MG não é veículo (${g.motivo})`);
  if (falhas) process.exit(1);
}
