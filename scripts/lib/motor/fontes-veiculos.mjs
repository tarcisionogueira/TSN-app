/**
 * Fontes do motor que TAMBÉM têm veículos (21/10). Cada config declara `veiculos: { catalogo, … }`
 * no próprio arquivo de fonte — aqui só a lista do que scraper-veiculos-motor.mjs percorre, na ordem
 * do tamanho do buraco medido na varredura de 21/10 (maior primeiro).
 */
import freitas from './fontes/freitas.mjs';
import mgl from './fontes/mgl.mjs';
import simon from './fontes/simon.mjs';
import jeleiloes from './fontes/jeleiloes.mjs';
import nakakogue from './fontes/nakakogue.mjs';
import globo from './fontes/globo.mjs';
import leilaobrasil from './fontes/leilaobrasil.mjs';
import ares from './fontes/ares.mjs';
import suportev2 from './fontes/suportev2.mjs';
// 26/10: fronts Next.js novos da Suporte (LanceVIP: carros/motos/caminhões; VIX: veículos dos eventos abertos).
import lancevip from './fontes/lancevip.mjs';
import vixleiloes from './fontes/vixleiloes.mjs';
// Portal dos Leilões (26/10): só lote ABERTO dos leilões que o site declara abertos, com gate de cobertura ≥ 90%.
import portaldosleiloes from './fontes/portaldosleiloes.mjs';
// 17/11: tenants que saíram do SUPORTE (veículos iam pelo slv_ do coletor antigo) — mesmo parser dos imóveis.
import suportelei from './fontes/suportelei.mjs';
import suedpeter from './fontes/suedpeter.mjs';
// 05/11: os 34+ leiloeiros da plataforma Degrau (Leilão Eletrônico, Destak, Taba, GF…) — mesmo feed dos imóveis.
import leilaoeletronico from './fontes/leilaoeletronico.mjs';
// 11/11: Klöckner (kleiloes.com.br) virou fonte própria — os veículos saíam pelo jeleiloes, no template antigo.
import kleiloes from './fontes/kleiloes.mjs';
// 06/12 (#590): os 95 tenants da plataforma LeilãoPro (Leffa, Renovar, Fernanda…) — o coletor de imóveis só lia
// /leilao/lotes/imoveis; 53 deles vendem veículo e nenhum entrava.
import leilaopro from './fontes/leilaopro.mjs';
// 07/12: Emílio Matos (plataforma BomValor) — 39 veículos que nenhuma fonte trazia; de graça, fetch direto.
import emiliomatos from './fontes/emiliomatos.mjs';
// 23/12: Mercado Bom Valor — a mesma API de busca dos imóveis, segmento veículos.
import mercadobomvalor from './fontes/mercadobomvalor.mjs';
// 23/12: Leilo (~470 com leilão marcado) e D1 Lance (36) — só os imóveis deles eram coletados.
import leilo from './fontes/leilo.mjs';
import d1lance from './fontes/d1lance.mjs';
// 23/12 (pendência 798): Grupo Lance e os sites menores que já eram lidos para imóvel.
import grupolance from './fontes/grupolance.mjs';
import turani from './fontes/turani.mjs';
import botelho from './fontes/botelho.mjs';
import benedetto from './fontes/benedetto.mjs';
import marcusvinicius from './fontes/marcusvinicius.mjs';
import suporteoferta from './fontes/suporteoferta.mjs';
import eleiloes from './fontes/eleiloes.mjs';
import baston from './fontes/baston.mjs';
import softgt from './fontes/softgt.mjs';
import suporteclassico from './fontes/suporteclassico.mjs';
import leiloar from './fontes/leiloar.mjs';
// 24/12: Grupo Carvalho, Leilões Freire, Celso Cunha e Rossi — sites próprios que nenhuma plataforma cobria.
import { veiculos as sitesproprios } from './fontes/sitesproprios.mjs';

export const FONTES_VEICULOS = [freitas, globo, leilaobrasil, mgl, jeleiloes, kleiloes, simon, nakakogue, ares, suportev2, vixleiloes, lancevip, portaldosleiloes, leilaoeletronico, suportelei, suedpeter, leilaopro, emiliomatos, mercadobomvalor, leilo, d1lance,
  grupolance, turani, botelho, benedetto, marcusvinicius, suporteoferta, eleiloes, baston, softgt, suporteclassico, leiloar, sitesproprios];
