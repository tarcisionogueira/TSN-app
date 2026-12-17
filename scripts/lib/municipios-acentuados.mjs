/**
 * Palavras ACENTUADAS dos nomes dos 5.570 municípios do IBGE (tabela municipio_norm, extraída em 17/12).
 * Alimenta repararLatin1Perdido: no Gestão (Fidalgo) 70 de 307 lotes ficaram com o U+FFFD porque o nome da cidade
 * (Maceió, Timbaúba, Gravatá, Criciúma, Ivaiporã…) não estava no léxico. Só entra a palavra cujo esqueleto é ÚNICO
 * nesta lista (ver reparar-latin1.mjs) — esqueleto ambíguo continua com o U+FFFD, nunca chuta letra.
 */
export const PALAVRAS_MUNICIPIOS = `
abadiânia abaeté abaíra abaré abatiá abreulândia açailândia acará acaraú acauã aceguá acrelândia acreúna açu açúcar
açucena adelândia adélia adrianópolis afrânio afuá agricolândia agrolândia agronômica aguaí aguapeí aguiarnópolis
aimorés airão alcântara alcântaras alcinópolis alcobaça além alexânia algodão aliança aloândia alpinópolis
altinópolis altônia alumínio alvarães alvinlândia alvinópolis amapá amaporã amaturá amélia américa américo
amorinópolis ampére anagé anajás analândia anamã ananás anápolis anastácio anaurilândia andaraí andirá andré
andrelândia angelândia angélica anísio anitápolis antão antônio aperibé apiacá apiacás apiaí apiúna aporá aporé
aprazível apuí apuiarés aquidabã arabutã araçá araçagi araçaí aracanguá araçariguama araçás araçatuba araçoiaba araçu
araçuaí aragarças aragoiânia araguaçu araguaína araguanã arambaré arapeí araporã arapuá arapuã araranguá ararendá
araricá aratuípe arauá araucária araújos araxá areiópolis arenápolis arenópolis arês aripuanã armação armazém aruanã
arujá aspásia assaí assaré assunção ataléia atílio augustinópolis aurilândia avaí avaré avelinópolis axixá azeitão
babaçulândia badaró bagé baía baianópolis baião balneário bálsamo bambuí banabuiú banzaê barão baraúna baraúnas
bárbara barracão barrolândia basílio basílios batayporã baturité belágua belém beltrão bequimão bertolínia bertópolis
betânia biguaçu bocaiúva bodó bodocó bonfinópolis bonifácio bonópolis boqueirão borá boracéia borrazópolis botuporã
botuverá braço bragança brandão brás brasilândia brasiléia brasília braúna braúnas brazópolis brejão brejões
brejolândia bréscia brígida britânia brunópolis buenópolis buíque bulhões buricá buritinópolis butiá búzios caaporã
caarapó cabaçal cabeça cabrália cabreúva cabrobó caçador caçapava cacaulândia cáceres caçu caculé caém caetanópolis
caeté caetés caetité café cafelândia caí caiapônia caibaté caiçara caicó caiuá cajapió calçado calçoene caldeirão
califórnia camaçari camalaú camapuã camaquã câmara cambará cambé camboriú cambucá cambuí cametá campanário campinaçu
campinápolis canaã cananéia canápolis canário candelária cândido candói canguçu canindé cansanção cantá capão caparaó
capinópolis capitão capitólio capões caraá caracaraí caraí caraíbas carajás carambeí caranaíba carandaí carapã
carapicuíba caraúbas careaçu cariré caririaçu cariús carlópolis carmésia carmolândia carmópolis carnaíba carnaúba
carú carvalhópolis cássia cassilândia castelândia catalão catiguá catolândia catolé catuípe caturaí caturité caxingó
ceará cecília centenário césar cesário céu chã chácara chalé chapadão chapecó chapéu choça choró chorrochó chuí
cícero cidelândia cipó cipotânea ciríaco cláudia cláudio clevelândia codajás codó coité colégio colíder colméia
colômbia colônia conceição concórdia condeúba cônego confusão consolação corá coração corações corbélia cordeirópolis
cordislândia coreaú cornélio coroatá corrêa córrego córregos cortês corumbá corumbaíba corumbataí corupá cosmópolis
cotiporã cotriguaçu craíbas crateús cravolândia criciúma crisólita crisópolis cristalândia cristália cristianópolis
cristinápolis cristópolis cristóvão crixás croatá cromínia crucilândia cruzália cruzília cubatão cuiabá cuité cunhãs
cunhataí curaçá curimatá curionópolis curiúva curuá curuçá curvelândia custódia damianópolis damião damolândia
darcinópolis dário davinópolis delfinópolis deodápolis desidério dianópolis dionísio divinésia divinolândia
divinópolis divisópolis dolcinópolis doresópolis doverlândia dueré durandé echaporã edéia efigênia eirunepé elesbão
elisiário elísio elói embaúba emídio emilianópolis enéas epitácio epitaciolândia erê ereré ervália esperança
esperantinópolis esperidião espigão espírito estação estância estêvão eugênio eugenópolis eunápolis eusébio euzébia
falcão família fátima fé feijó felício félix felixlândia fênix fernandópolis fernão férrer fidélis figueirão
figueirópolis filadélfia firminópolis floraí florânia florestópolis florianópolis flórida florínea francinópolis
franciscópolis fumaça fundão funilândia gália galiléia galvão garambéu garça garças garrafão gastão gaúcha gaúchos
gavião gervásio getúlio gilbués giruá glaucilândia glicério glória godói goianá goianápolis goianésia goiânia goiás
goioerê goitá gonçalo gonçalves gouvelândia graça graças grajaú grão gravatá gravataí groaíras guaçu guaçuí guaíba
guaiçara guaimbê guaíra guairaçá guaiúba guajará guamá guamaré guanhães guapé guapiaçu guapó guaporé guará guaraçaí
guaraí guaraíta guaranésia guaraniaçu guarantã guaraqueçaba guarará guaratinguetá guareí guarujá guatambú guatapará
guaxupé guimarães guimarânia gurguéia gurinhatã gurinhém gurjão gurupá guzolândia heitoraí heliópolis herculândia
hidrolândia hipólito honório hortêncio hortolândia humaitá iaçu ibaté ibiá ibiaçá ibiaí ibiassucê ibicaraí ibicaré
ibicuí ibiporã ibirá ibiraçu ibirapuã ibirapuitã ibirité ibirubá ibititá ibitiúra ibiúna içá icapuí içara icaraí
icaraíma icém icó iepê igaporã igaraçu igarapé igaratá igrapiúna iguaçu iguaí iguaraçu ijuí ijuís ilhéus ilicínea
ilópolis imaruí imbaú imbé inácio inaciolândia inajá indaiá independência indianópolis indiaporã indiavaí inês ingá
ingaí inhacorá inhaúma inocência inocêncio inúbia iomerê ipanguaçu ipê ipecaetá iperó ipeúna ipiaçu ipiaú ipiguá
ipirá iporá iporã ipuã ipuaçu ipuiúna iracemápolis iraí irapuã irará irauçuba irecê irineópolis irmãos isaías
israelândia itá itaberá itaberaí itaboraí itacajá itacaré itaeté itagibá itaguaçu itaguaí itaguajé itaí itaíba
itaiçaba itainópolis itaiópolis itaipé itaipulândia itajá itajaí itajubá itajuípe itamaracá itambaracá itambé
itanhaém itanhangá itanhém itapajé itapé itaperiú itaperuçu itapirapuã itapiúna itapoá itápolis itaporã itapuã itapuí
itaquiraí itararé itarumã itatiaiuçu itaú itaúba itauçu itaúna itirapuã itiruçu itiúba itororó ituaçu ituberá iúna
ivaí ivaiporã ivaté ivolândia ivorá jaboatão jaborá jaçanã jacaraú jacaré jacareí jacuí jacuípe jacundá jaguapitã
jaguaraçu jaguarão jaguaré jaguariaíva jaguariúna jaíba jaicós janaúba jandaíra janduís jânio janiópolis januária
januário japaraíba japoatã japorã japurá jaraguá jardinópolis jataí jataúba jateí jatobá jaú jequiá jequié jequitaí
jequitibá jericó jerônimo jesuânia jesuítas jesúpolis jetibá jiquiriçá jitaúna joaçaba joaíma joanésia joanópolis
joão jóia jordânia jordão josé joselândia josenópolis joviânia jucás jucuruçu juína julião júlio jundiá jundiaí
junqueirópolis jupiá juquiá juruá jutaí juvenília kaloré lá lábrea lacerdópolis ladário lagoão lajedão lamarão
lângaro lapão lavínia leão leitão lençóis leônidas leópolis lério licínio lidianópolis lindóia lobão longá lourenço
lucélia lúcia lucianópolis lucrécia luís luislândia luiziânia luminárias lupércio lupionópolis lutécia luziânia
luzilândia luzinópolis luzitânia macaé macaíba maçambará macapá macaúbas macedônia maceió macururé mãe magalhães magé
mairiporã mambaí mamborê mamoré manaíra mâncio mandaguaçu manfrinópolis manhuaçu manicoré mansidão mantenópolis
maquiné maraã marabá maracaçumé maracaí maracajá maracanã maracanaú maracás marajá maranhão maranhãozinho maratá
marataízes maraú marcação marcelândia marcionílio marcolândia marianópolis mariápolis maricá marilândia marília
maringá marinópolis mário mariópolis maripá marizópolis marliéria marmelópolis martinópole martinópolis martírios
marzagão massapê matão matelândia materlândia matipó matões matrinchã matupá maturéia mauá maués maurício maurilândia
mazagão médici medicilândia melgaço mendonça mercês mesópolis miguelópolis milhã minaçu miraguaí miraí miraíma
mirandópolis mirassolândia miravânia missão missões módica moiporá mojuí mombaça monção monções mondaí mongaguá
mônica montalvânia monteirópolis moraújo moreilândia mormaço morpará mossâmedes mossoró mourão mozarlândia muaná
mucajaí mucugê muçum mundaú muquém muriaé muricilândia mutuípe mutunópolis não napoleão natalândia natércia naviraí
nazaré nazária nazário negrão neópolis nerópolis nhamundá nilópolis nipoã niquelândia nísia niterói nóia nortelândia
ocauçu olegário olímpia olímpio olivença onça oratórios orindiúva oriximiná orizânia orlândia orobó orocó orós osório
otacílio ourém ouriçangas ourilândia ourolândia pacajá paço pacuí pacujá pádua paiçandu pajeú palhoça palmácia
palmeirândia palmeirópolis palminópolis palmópolis panamá pão paquetá pará paraguaçu paraí paraíba paraíso
paraisópolis paraná paranã paranaguá paranaíba paranaíta paranapuã paranavaí parapuã paraú paraúna parnaguá parnaíba
parobé paruá passabém passé patrício patrocínio paulicéia paulínia paulistânia pavão pé peçanha pedranópolis pedrão
pedrinópolis pejuçara penápolis pendências perdigão perdões peritoró pérola perolândia peruíbe petrolândia petrópolis
piaçabuçu piancó piatã piauí piçarra piçarras picuí piên pilão pilões pilõezinhos pindaí pindaré pindobaçu pinhalão
pinhão pintópolis piraí pirajuí piranguçu pirapó piraquê piraúba pirenópolis piriá piripá piúma plácido poá poção
poço poções poconé poços polêsine pompéia pompéu pongaí pontão porã porciúncula porfírio portão porteirão portelândia
poté potiraguá poxoréu pracuúba pradópolis pratânia pratápolis princípio procópio promissão propício propriá protásio
prudentópolis puxinanã quaraí quatá quatiguá querência quipapá quirinópolis quissamã quitéria quiterianópolis quixadá
quixelô quixeré ramilândia rebouças recursolândia redenção regeneração reginópolis régis remédios remígio renascença
retirolândia riachão rianápolis ribeirão ribeirãozinho ribeirópolis rincão rinópolis riolândia ritápolis roça rogério
rolândia romão romelândia rondolândia rondônia rondonópolis rorainópolis rosalândia rosário rubiácea rubinéia
rurópolis sá sabará sabáudia sabinópolis sairé salesópolis salinópolis salmourão saloá sambaíba sanclerlândia
sandolândia sangão sanharó santanópolis santarém santíssima santópolis são sapé sapeaçu sapucaí sarapuí sardoá
sarutaiá sátiro saúde sayão sé sebastianópolis sebastião sêca selvíria sengés sepé seridó sério seropédica
serranópolis serrolândia sertânia sertanópolis sertão sertãozinho severínia sião siderópolis sidrolândia silvânia
silvanópolis silveirânia silvério silvianópolis simão simões simolândia simonésia simplício sincorá sirinhaém sítio
sobrália solânea solidão solonópole sossêgo suaçuí sumaré sumé suzanápolis tabaí tabaporã tabapuã taboão tabocão
tacaimbó taguaí taiaçu tailândia taió taiúva talismã tamandaré tambaú tangará tanguá tanhaçu tapauá taperoá tapiraí
tapiramutá taquaraçu taquarivaí taquaruçu tarauacá tarumã tatuí tauá taubaté távora tefé teixeirópolis tejuçuoca
tejupá telêmaco tenório teofilândia teófilo teolândia teotônio teresópolis terezópolis teutônia tianguá tietê tílias
timbaúba timbé timbó timóteo tocantínia tocantinópolis tomás tomé torixoréu tracunhaém traição trairão trairí
tramandaí tremembé três tubarão tucumã tucuruí tufilândia tugúrio tunápolis tupã tupanciretã tupãssi turiaçu
turilândia turiúba turuçu turvânia turvelândia turvolândia tutóia uatumã uauá ubá ubaí ubaíra ubatã uberlândia
ubiratã uibaí uiramutã uiraúna ulianópolis umbaúba unaí união uraí urânia uruaçu uruará urucânia urucará uruçuca
uruçuí urupá urupês urutaí valença valério valparaíso vargeão varjão várzea varzelândia venâncio venécia veranópolis
verdelândia verê veríssimo viamão vianópolis vicência vicentinópolis viçosa viçoso vieirópolis virgínia virginópolis
virgolândia vitória vivácqua wanderlândia westfália xambioá xambrê xanxerê xexéu zabelê zé zortéa
`.split(/\s+/).filter(Boolean);
