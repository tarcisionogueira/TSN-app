// "MOTOR CASA" é motorhome, não casa (15/11, HASTA 12301 ativo como tipo casa).
import assert from 'node:assert/strict';
import { naoEhImovel } from '../lib/dom-parse-util.mjs';
const T = 'RENAULT/MARIMAR MCA06.CH (MOTOR CASA) (MOTOR INCOMPLETO) — Salvador/BA';
assert.equal(naoEhImovel(T, T), true, 'motorhome é bem móvel');
assert.equal(naoEhImovel('Motorhome Fiat Ducato 2015', 'Motorhome Fiat Ducato'), true);
assert.equal(naoEhImovel('Casa com 3 quartos em Salvador/BA', 'Casa 3 quartos'), false, 'casa continua imóvel');
assert.equal(naoEhImovel('Casa térrea, garagem para trailer, 200 m²', 'Casa térrea'), false, 'citar trailer não desfaz a casa');
// 29/11 (#371): ônibus da Flex — marca "M.benz/mpolo" no título e a GARAGEM onde está guardado na descrição.
const B = 'M.benz/mpolo Torino - 2013/2014';
assert.equal(naoEhImovel(`${B} Veículo placa JDY6G65. Endereço de localização do Bem: Garagem no Setor Sol Nascente, Lote 01`, B), true, 'ônibus M.Benz/Marcopolo');
assert.equal(naoEhImovel('Lote de terreno e FIAT/UNO 2010', 'Lote de terreno e FIAT/UNO 2010'), false, 'lote misto com terreno segue imóvel');
console.log('nao-imovel-motor-casa: ok');
// 24/12 (PB Castro 3327): cofre, mesas e computadores saíam imóvel comercial.
assert.equal(naoEhImovel('Bens Diversos de Escritório cofre de aço, mesa para escritório, computadores', 'Bens Diversos de Escritório'), true, 'móveis de escritório');
assert.equal(naoEhImovel('Casa em Curitiba/PR com bens móveis dentro', 'Casa em Curitiba/PR'), false, 'casa com bens móveis segue imóvel');
