// Teste puro de lib/soleon-veiculo.mjs (24/12). HTML sintético no molde da plataforma; nomes, placas e chassis inventados.
import { fichaVeiculoSoleon, precoVendaDiretaSoleon, idsDeSucataSoleon, semNomeDeParte } from '../lib/soleon-veiculo.mjs';
import { tipoVeiculo } from '../lib/nordeste-veiculo.mjs';
let falhas = 0; const ok = (c, m) => { if (!c) { falhas++; console.error('✗', m); } else console.log('✓', m); };

const detran = fichaVeiculoSoleon(`<h4>DETRAN - SP (MUNICIPIOS DE PERUIBE)</h4><h3>Detalhes do Lote</h3> Compartilhar: <b>Comitente:</b> DEPARTAMENTO X
 <b>Marca/Modelo:</b> CHEVROLET/ONIX 1.0MT LT <b>Placa:</b> AAA0A00 <b>Ano/Modelo:</b> 2014/2015 <b>Cor:</b> PRETA <b>Endereço:</b> PÁTIO Y <footer>CONTATOS Rua Z, São Paulo / SP</footer>`);
ok(detran.marcaModelo === 'CHEVROLET/ONIX 1.0MT LT', 'marca/modelo com a ficha terminando em CONTATOS');
ok(detran.ano === '2014/2015', 'ano da ficha');
ok(detran.cidade === 'Peruibe' && detran.estado === 'SP', 'cidade do pátio único do Detran, não a do rodapé');
ok(fichaVeiculoSoleon('DETRAN - SP (MUNICIPIOS DE ITU E SALTO) Detalhes do Lote Marca/Modelo: FIAT/UNO Placa: X CONTATOS').cidade === null, 'dois municípios: não escolhe');

const jud = fichaVeiculoSoleon(`Detalhes do Lote Compartilhar: Comitente: 2ª VARA Descrição: M.BENZ/A 160, ano/modelo 2002/2003, cor prata, registrado em nome de FULANO DE TAL, bom estado. Processo: 1 Vara: 2ª Vara
 Exequente: ORDEM X Executado: BELTRANO DE TAL Local de Exposição Endereço: Rua A, 1 Cidade: Joinville / SC CONTATOS`);
ok(!/FULANO|BELTRANO/.test(jud.ficha), 'nome das partes fica fora');
ok(/bom estado/.test(jud.ficha) && jud.cidade === 'Joinville' && jud.ano === '2002/2003', 'resto da ficha, cidade e ano preservados');
ok(!/FULANO/.test(semNomeDeParte('GOL, registrado em nome de FULANO DE TAL, prata')), 'descrição solta também');

const antigo = fichaVeiculoSoleon('Detalhes do Lote Marca/Modelo: VW/GOL Placa: X Exposição na Rua B, Campinas/SP Consultar Documentação CONTATOS');
ok(antigo.marcaModelo === 'VW/GOL' && antigo.cidade === 'Campinas', 'fim de ficha antigo continua valendo');

ok(precoVendaDiretaSoleon('<div class="label_lote venda_direta">Venda Direta</div><h3 class="a" id="lance_inicial">R$7.690,07</h3>') === 7690.07, 'preço da venda direta');
ok(precoVendaDiretaSoleon('<div class="label_lote aberto">Aberto</div><h3 id="lance_inicial">R$7.690,07</h3>') === null, 'fora da venda direta não mexe');

const lista = '<a href="https://x/item/1/detalhes?page=1">\n <h5>SUCATA APROVEITÁVEL</h5></a><a href="https://x/item/2/detalhes?page=1"> <h5>VEÍCULO CONSERVADO</h5></a>';
ok([...idsDeSucataSoleon(lista)].join() === '1', 'só o cartão de sucata é pulado');
ok(tipoVeiculo('VW/DELIVERY 11.180, ANO 2023/2024') === 'caminhao' && tipoVeiculo('HONDA/C100 BIZ ES') === 'moto' && tipoVeiculo('HONDA/CIVIC LXS') === 'carro', 'Delivery é caminhão, C100 é moto, Civic segue carro');
if (falhas) { console.error(`${falhas} falha(s)`); process.exit(1); }
