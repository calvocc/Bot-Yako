/**
 * Municipios, islas y áreas no municipalizadas de Colombia, con su código DANE.
 * Fuente: DIVIPOLA del DANE, por `@colombia-kit/divipola` 0.1.1 (datos CC BY-SA 4.0).
 * Con departamento, porque hay nombres repetidos: La Unión está en cuatro.
 */
const POR_DEPARTAMENTO: Record<string, string> = {
  Antioquia:
    '05002Abejorral|05004Abriaquí|05021Alejandría|05030Amagá|05031Amalfi|05034Andes|05036Angelópolis|05038Angostura|05040Anorí|05044Anzá|05045Apartadó|05051Arboletes|05055Argelia|05059Armenia|05079Barbosa|05088Bello|05086Belmira|05091Betania|05093Betulia|05107Briceño|05113Buriticá|05120Cáceres|05125Caicedo|05129Caldas|05134Campamento|05138Cañasgordas|05142Caracolí|05145Caramanta|05147Carepa|05150Carolina|05154Caucasia|05172Chigorodó|05190Cisneros|05101Ciudad Bolívar|05197Cocorná|05206Concepción|05209Concordia|05212Copacabana|05234Dabeiba|05237Donmatías|05240Ebéjico|05250El Bagre|05148El Carmen de Viboral|05697El Santuario|05264Entrerríos|05266Envigado|05282Fredonia|05284Frontino|05306Giraldo|05308Girardota|05310Gómez Plata|05313Granada|05315Guadalupe|05318Guarne|05321Guatapé|05347Heliconia|05353Hispania|05360Itagüí|05361Ituango|05364Jardín|05368Jericó|05376La Ceja|05380La Estrella|05390La Pintada|05400La Unión|05411Liborina|05425Maceo|05440Marinilla|05001Medellín|05467Montebello|05475Murindó|05480Mutatá|05483Nariño|05495Nechí|05490Necoclí|05501Olaya|05541Peñol|05543Peque|05576Pueblorrico|05579Puerto Berrío|05585Puerto Nare|05591Puerto Triunfo|05604Remedios|05607Retiro|05615Rionegro|05628Sabanalarga|05631Sabaneta|05642Salgar|05647San Andrés de Cuerquía|05649San Carlos|05652San Francisco|05656San Jerónimo|05658San José de la Montaña|05659San Juan de Urabá|05660San Luis|05664San Pedro de los Milagros|05665San Pedro de Urabá|05667San Rafael|05670San Roque|05679Santa Bárbara|05042Santa Fé de Antioquia|05686Santa Rosa de Osos|05690Santo Domingo|05674San Vicente Ferrer|05736Segovia|05756Sonsón|05761Sopetrán|05789Támesis|05790Tarazá|05792Tarso|05809Titiribí|05819Toledo|05837Turbo|05842Uramita|05847Urrao|05854Valdivia|05856Valparaíso|05858Vegachí|05861Venecia|05873Vigía del Fuerte|05885Yalí|05887Yarumal|05890Yolombó|05893Yondó|05895Zaragoza',
  Atlántico:
    '08078Baranoa|08001Barranquilla|08137Campo de la Cruz|08141Candelaria|08296Galapa|08372Juan de Acosta|08421Luruaco|08433Malambo|08436Manatí|08520Palmar de Varela|08549Piojó|08558Polonuevo|08560Ponedera|08573Puerto Colombia|08606Repelón|08634Sabanagrande|08638Sabanalarga|08675Santa Lucía|08685Santo Tomás|08758Soledad|08770Suan|08832Tubará|08849Usiacurí',
  'Bogotá, D.C.': '11001Bogotá, D.C.',
  Bolívar:
    '13006Achí|13030Altos del Rosario|13042Arenal|13052Arjona|13062Arroyohondo|13074Barranco de Loba|13140Calamar|13160Cantagallo|13001Cartagena de Indias|13188Cicuco|13222Clemencia|13212Córdoba|13244El Carmen de Bolívar|13248El Guamo|13268El Peñón|13300Hatillo de Loba|13430Magangué|13433Mahates|13440Margarita|13442María La Baja|13458Montecristo|13473Morales|13490Norosí|13549Pinillos|13580Regidor|13600Río Viejo|13620San Cristóbal|13647San Estanislao|13650San Fernando|13654San Jacinto|13655San Jacinto del Cauca|13657San Juan Nepomuceno|13667San Martín de Loba|13670San Pablo|13673Santa Catalina|13468Santa Cruz de Mompox|13683Santa Rosa|13688Santa Rosa del Sur|13744Simití|13760Soplaviento|13780Talaigua Nuevo|13810Tiquisio|13836Turbaco|13838Turbaná|13873Villanueva|13894Zambrano',
  Boyacá:
    '15022Almeida|15047Aquitania|15051Arcabuco|15087Belén|15090Berbeo|15092Betéitiva|15097Boavita|15104Boyacá|15106Briceño|15109Buenavista|15114Busbanzá|15131Caldas|15135Campohermoso|15162Cerinza|15172Chinavita|15176Chiquinquirá|15232Chíquiza|15180Chiscas|15183Chita|15185Chitaraque|15187Chivatá|15236Chivor|15189Ciénega|15204Cómbita|15212Coper|15215Corrales|15218Covarachía|15223Cubará|15224Cucaita|15226Cuítiva|15238Duitama|15244El Cocuy|15248El Espino|15272Firavitoba|15276Floresta|15293Gachantivá|15296Gámeza|15299Garagoa|15317Guacamayas|15322Guateque|15325Guayatá|15332Güicán de la Sierra|15362Iza|15367Jenesano|15368Jericó|15377Labranzagrande|15380La Capilla|15403La Uvita|15401La Victoria|15425Macanal|15442Maripí|15455Miraflores|15464Mongua|15466Monguí|15469Moniquirá|15476Motavita|15480Muzo|15491Nobsa|15494Nuevo Colón|15500Oicatá|15507Otanche|15511Pachavita|15514Páez|15516Paipa|15518Pajarito|15522Panqueba|15531Pauna|15533Paya|15537Paz de Río|15542Pesca|15550Pisba|15572Puerto Boyacá|15580Quípama|15599Ramiriquí|15600Ráquira|15621Rondón|15632Saboyá|15638Sáchica|15646Samacá|15660San Eduardo|15664San José de Pare|15667San Luis de Gaceno|15673San Mateo|15676San Miguel de Sema|15681San Pablo de Borbur|15690Santa María|15686Santana|15693Santa Rosa de Viterbo|15696Santa Sofía|15720Sativanorte|15723Sativasur|15740Siachoque|15753Soatá|15757Socha|15755Socotá|15759Sogamoso|15761Somondoco|15762Sora|15764Soracá|15763Sotaquirá|15774Susacón|15776Sutamarchán|15778Sutatenza|15790Tasco|15798Tenza|15804Tibaná|15806Tibasosa|15808Tinjacá|15810Tipacoque|15814Toca|15816Togüí|15820Tópaga|15822Tota|15001Tunja|15832Tununguá|15835Turmequé|15837Tuta|15839Tutazá|15842Úmbita|15861Ventaquemada|15407Villa de Leyva|15879Viracachá|15897Zetaquira',
  Caldas:
    '17013Aguadas|17042Anserma|17050Aranzazu|17088Belalcázar|17174Chinchiná|17272Filadelfia|17380La Dorada|17388La Merced|17001Manizales|17433Manzanares|17442Marmato|17444Marquetalia|17446Marulanda|17486Neira|17495Norcasia|17513Pácora|17524Palestina|17541Pensilvania|17614Riosucio|17616Risaralda|17653Salamina|17662Samaná|17665San José|17777Supía|17867Victoria|17873Villamaría|17877Viterbo',
  Caquetá:
    '18029Albania|18094Belén de los Andaquíes|18150Cartagena del Chairá|18205Curillo|18247El Doncello|18256El Paujíl|18001Florencia|18410La Montañita|18460Milán|18479Morelia|18592Puerto Rico|18610San José del Fragua|18753San Vicente del Caguán|18756Solano|18785Solita|18860Valparaíso',
  Cauca:
    '19022Almaguer|19050Argelia|19075Balboa|19100Bolívar|19110Buenos Aires|19130Cajibío|19137Caldono|19142Caloto|19212Corinto|19256El Tambo|19290Florencia|19300Guachené|19318Guapi|19355Inzá|19364Jambaló|19392La Sierra|19397La Vega|19418López de Micay|19450Mercaderes|19455Miranda|19473Morales|19513Padilla|19517Páez|19532Patía|19533Piamonte|19548Piendamó - Tunía|19001Popayán|19573Puerto Tejada|19585Puracé|19622Rosas|19693San Sebastián|19698Santander de Quilichao|19701Santa Rosa|19743Silvia|19760Sotará - Paispamba|19780Suárez|19785Sucre|19807Timbío|19809Timbiquí|19821Toribío|19824Totoró|19845Villa Rica',
  Cesar:
    '20011Aguachica|20013Agustín Codazzi|20032Astrea|20045Becerril|20060Bosconia|20175Chimichagua|20178Chiriguaná|20228Curumaní|20238El Copey|20250El Paso|20295Gamarra|20310González|20383La Gloria|20400La Jagua de Ibirico|20621La Paz|20443Manaure Balcón del Cesar|20517Pailitas|20550Pelaya|20570Pueblo Bello|20614Río de Oro|20710San Alberto|20750San Diego|20770San Martín|20787Tamalameque|20001Valledupar',
  Córdoba:
    '23068Ayapel|23079Buenavista|23090Canalete|23162Cereté|23168Chimá|23182Chinú|23189Ciénaga de Oro|23300Cotorra|23350La Apartada|23417Lorica|23419Los Córdobas|23464Momil|23500Moñitos|23466Montelíbano|23001Montería|23555Planeta Rica|23570Pueblo Nuevo|23574Puerto Escondido|23580Puerto Libertador|23586Purísima de la Concepción|23660Sahagún|23670San Andrés de Sotavento|23672San Antero|23675San Bernardo del Viento|23678San Carlos|23682San José de Uré|23686San Pelayo|23807Tierralta|23815Tuchín|23855Valencia',
  Cundinamarca:
    '25001Agua de Dios|25019Albán|25035Anapoima|25040Anolaima|25599Apulo|25053Arbeláez|25086Beltrán|25095Bituima|25099Bojacá|25120Cabrera|25123Cachipay|25126Cajicá|25148Caparrapí|25151Cáqueza|25154Carmen de Carupa|25168Chaguaní|25175Chía|25178Chipaque|25181Choachí|25183Chocontá|25200Cogua|25214Cota|25224Cucunubá|25245El Colegio|25258El Peñón|25260El Rosal|25269Facatativá|25279Fómeque|25281Fosca|25286Funza|25288Fúquene|25290Fusagasugá|25293Gachalá|25295Gachancipá|25297Gachetá|25299Gama|25307Girardot|25312Granada|25317Guachetá|25320Guaduas|25322Guasca|25324Guataquí|25326Guatavita|25328Guayabal de Síquima|25335Guayabetal|25339Gutiérrez|25368Jerusalén|25372Junín|25377La Calera|25386La Mesa|25394La Palma|25398La Peña|25402La Vega|25407Lenguazaque|25426Machetá|25430Madrid|25436Manta|25438Medina|25473Mosquera|25483Nariño|25486Nemocón|25488Nilo|25489Nimaima|25491Nocaima|25513Pacho|25518Paime|25524Pandi|25530Paratebueno|25535Pasca|25572Puerto Salgar|25580Pulí|25592Quebradanegra|25594Quetame|25596Quipile|25612Ricaurte|25645San Antonio del Tequendama|25649San Bernardo|25653San Cayetano|25658San Francisco|25662San Juan de Rioseco|25718Sasaima|25736Sesquilé|25740Sibaté|25743Silvania|25745Simijaca|25754Soacha|25758Sopó|25769Subachoque|25772Suesca|25777Supatá|25779Susa|25781Sutatausa|25785Tabio|25793Tausa|25797Tena|25799Tenjo|25805Tibacuy|25807Tibirita|25815Tocaima|25817Tocancipá|25823Topaipí|25839Ubalá|25841Ubaque|25845Une|25851Útica|25506Venecia|25862Vergara|25867Vianí|25843Villa de San Diego de Ubaté|25871Villagómez|25873Villapinzón|25875Villeta|25878Viotá|25885Yacopí|25898Zipacón|25899Zipaquirá',
  Chocó:
    '27006Acandí|27025Alto Baudó|27050Atrato|27073Bagadó|27075Bahía Solano|27077Bajo Baudó|27099Bojayá|27150Carmen del Darién|27160Cértegui|27205Condoto|27135El Cantón del San Pablo|27245El Carmen de Atrato|27250El Litoral del San Juan|27361Istmina|27372Juradó|27413Lloró|27425Medio Atrato|27430Medio Baudó|27450Medio San Juan|27491Nóvita|27493Nuevo Belén de Bajirá|27495Nuquí|27001Quibdó|27580Río Iró|27600Río Quito|27615Riosucio|27660San José del Palmar|27745Sipí|27787Tadó|27800Unguía|27810Unión Panamericana',
  Huila:
    '41006Acevedo|41013Agrado|41016Aipe|41020Algeciras|41026Altamira|41078Baraya|41132Campoalegre|41206Colombia|41244Elías|41298Garzón|41306Gigante|41319Guadalupe|41349Hobo|41357Íquira|41359Isnos|41378La Argentina|41396La Plata|41483Nátaga|41001Neiva|41503Oporapa|41518Paicol|41524Palermo|41530Palestina|41548Pital|41551Pitalito|41615Rivera|41660Saladoblanco|41668San Agustín|41676Santa María|41770Suaza|41791Tarqui|41799Tello|41801Teruel|41797Tesalia|41807Timaná|41872Villavieja|41885Yaguará',
  'La Guajira':
    '44035Albania|44078Barrancas|44090Dibulla|44098Distracción|44110El Molino|44279Fonseca|44378Hatonuevo|44420La Jagua del Pilar|44430Maicao|44560Manaure|44001Riohacha|44650San Juan del Cesar|44847Uribia|44855Urumita|44874Villanueva',
  Magdalena:
    '47030Algarrobo|47053Aracataca|47058Ariguaní|47161Cerro de San Antonio|47170Chivolo|47189Ciénaga|47205Concordia|47245El Banco|47258El Piñón|47268El Retén|47288Fundación|47318Guamal|47460Nueva Granada|47541Pedraza|47545Pijiño del Carmen|47551Pivijay|47555Plato|47570Puebloviejo|47605Remolino|47660Sabanas de San Ángel|47675Salamina|47692San Sebastián de Buenavista|47707Santa Ana|47720Santa Bárbara de Pinto|47001Santa Marta|47703San Zenón|47745Sitionuevo|47798Tenerife|47960Zapayán|47980Zona Bananera',
  Meta: '50006Acacías|50110Barranca de Upía|50124Cabuyaro|50150Castilla La Nueva|50223Cubarral|50226Cumaral|50245El Calvario|50251El Castillo|50270El Dorado|50287Fuente de Oro|50313Granada|50318Guamal|50350La Macarena|50400Lejanías|50325Mapiripán|50330Mesetas|50450Puerto Concordia|50568Puerto Gaitán|50577Puerto Lleras|50573Puerto López|50590Puerto Rico|50606Restrepo|50680San Carlos de Guaroa|50683San Juan de Arama|50686San Juanito|50689San Martín|50370Uribe|50001Villavicencio|50711Vistahermosa',
  Nariño:
    '52019Albán|52022Aldana|52036Ancuya|52051Arboleda|52079Barbacoas|52083Belén|52110Buesaco|52240Chachagüí|52203Colón|52207Consacá|52210Contadero|52215Córdoba|52224Cuaspud Carlosama|52227Cumbal|52233Cumbitara|52250El Charco|52254El Peñol|52256El Rosario|52258El Tablón de Gómez|52260El Tambo|52520Francisco Pizarro|52287Funes|52317Guachucal|52320Guaitarilla|52323Gualmatán|52352Iles|52354Imués|52356Ipiales|52378La Cruz|52381La Florida|52385La Llanada|52390La Tola|52399La Unión|52405Leiva|52411Linares|52418Los Andes|52427Magüí|52435Mallama|52473Mosquera|52480Nariño|52490Olaya Herrera|52506Ospina|52001Pasto|52540Policarpa|52560Potosí|52565Providencia|52573Puerres|52585Pupiales|52612Ricaurte|52621Roberto Payán|52678Samaniego|52835San Andrés de Tumaco|52685San Bernardo|52683Sandoná|52687San Lorenzo|52693San Pablo|52694San Pedro de Cartago|52696Santa Bárbara|52699Santacruz|52720Sapuyes|52786Taminango|52788Tangua|52838Túquerres|52885Yacuanquer',
  'Norte de Santander':
    '54003Ábrego|54051Arboledas|54099Bochalema|54109Bucarasica|54128Cáchira|54125Cácota|54172Chinácota|54174Chitagá|54206Convención|54223Cucutilla|54239Durania|54245El Carmen|54250El Tarra|54261El Zulia|54313Gramalote|54344Hacarí|54347Herrán|54377Labateca|54385La Esperanza|54398La Playa|54405Los Patios|54418Lourdes|54480Mutiscua|54498Ocaña|54518Pamplona|54520Pamplonita|54553Puerto Santander|54599Ragonvalia|54660Salazar|54670San Calixto|54673San Cayetano|54001San José de Cúcuta|54680Santiago|54720Sardinata|54743Silos|54800Teorama|54810Tibú|54820Toledo|54871Villa Caro|54874Villa del Rosario',
  Quindío:
    '63001Armenia|63111Buenavista|63130Calarcá|63190Circasia|63212Córdoba|63272Filandia|63302Génova|63401La Tebaida|63470Montenegro|63548Pijao|63594Quimbaya|63690Salento',
  Risaralda:
    '66045Apía|66075Balboa|66088Belén de Umbría|66170Dosquebradas|66318Guática|66383La Celia|66400La Virginia|66440Marsella|66456Mistrató|66001Pereira|66572Pueblo Rico|66594Quinchía|66682Santa Rosa de Cabal|66687Santuario',
  Santander:
    '68013Aguada|68020Albania|68051Aratoca|68077Barbosa|68079Barichara|68081Barrancabermeja|68092Betulia|68101Bolívar|68001Bucaramanga|68121Cabrera|68132California|68147Capitanejo|68152Carcasí|68160Cepitá|68162Cerrito|68167Charalá|68169Charta|68176Chima|68179Chipatá|68190Cimitarra|68207Concepción|68209Confines|68211Contratación|68217Coromoro|68229Curití|68235El Carmen de Chucurí|68245El Guacamayo|68250El Peñón|68255El Playón|68264Encino|68266Enciso|68271Florián|68276Floridablanca|68296Galán|68298Gámbita|68307Girón|68318Guaca|68320Guadalupe|68322Guapotá|68324Guavatá|68327Güepsa|68344Hato|68368Jesús María|68370Jordán|68377La Belleza|68385Landázuri|68397La Paz|68406Lebrija|68418Los Santos|68425Macaravita|68432Málaga|68444Matanza|68464Mogotes|68468Molagavita|68498Ocamonte|68500Oiba|68502Onzaga|68522Palmar|68524Palmas del Socorro|68533Páramo|68547Piedecuesta|68549Pinchote|68572Puente Nacional|68573Puerto Parra|68575Puerto Wilches|68615Rionegro|68655Sabana de Torres|68669San Andrés|68673San Benito|68679San Gil|68682San Joaquín|68684San José de Miranda|68686San Miguel|68705Santa Bárbara|68720Santa Helena del Opón|68689San Vicente de Chucurí|68745Simacota|68755Socorro|68770Suaita|68773Sucre|68780Suratá|68820Tona|68855Valle de San José|68861Vélez|68867Vetas|68872Villanueva|68895Zapatoca',
  Sucre:
    '70110Buenavista|70124Caimito|70230Chalán|70204Colosó|70215Corozal|70221Coveñas|70233El Roble|70235Galeras|70265Guaranda|70400La Unión|70418Los Palmitos|70429Majagual|70473Morroa|70508Ovejas|70523Palmito|70670Sampués|70678San Benito Abad|70823San José de Toluviejo|70702San Juan de Betulia|70742San Luis de Sincé|70708San Marcos|70713San Onofre|70717San Pedro|70820Santiago de Tolú|70001Sincelejo|70771Sucre',
  Tolima:
    '73024Alpujarra|73026Alvarado|73030Ambalema|73043Anzoátegui|73055Armero|73067Ataco|73124Cajamarca|73148Carmen de Apicalá|73152Casabianca|73168Chaparral|73200Coello|73217Coyaima|73226Cunday|73236Dolores|73268Espinal|73270Falan|73275Flandes|73283Fresno|73319Guamo|73347Herveo|73349Honda|73001Ibagué|73352Icononzo|73408Lérida|73411Líbano|73449Melgar|73461Murillo|73483Natagaima|73504Ortega|73520Palocabildo|73547Piedras|73555Planadas|73563Prado|73585Purificación|73616Rioblanco|73622Roncesvalles|73624Rovira|73671Saldaña|73675San Antonio|73678San Luis|73443San Sebastián de Mariquita|73686Santa Isabel|73770Suárez|73854Valle de San Juan|73861Venadillo|73870Villahermosa|73873Villarrica',
  'Valle del Cauca':
    '76020Alcalá|76036Andalucía|76041Ansermanuevo|76054Argelia|76100Bolívar|76109Buenaventura|76113Bugalagrande|76122Caicedonia|76126Calima|76130Candelaria|76147Cartago|76233Dagua|76243El Águila|76246El Cairo|76248El Cerrito|76250El Dovio|76275Florida|76306Ginebra|76318Guacarí|76111Guadalajara de Buga|76364Jamundí|76377La Cumbre|76400La Unión|76403La Victoria|76497Obando|76520Palmira|76563Pradera|76606Restrepo|76616Riofrío|76622Roldanillo|76670San Pedro|76001Santiago de Cali|76736Sevilla|76823Toro|76828Trujillo|76834Tuluá|76845Ulloa|76863Versalles|76869Vijes|76890Yotoco|76892Yumbo|76895Zarzal',
  Arauca:
    '81001Arauca|81065Arauquita|81220Cravo Norte|81300Fortul|81591Puerto Rondón|81736Saravena|81794Tame',
  Casanare:
    '85010Aguazul|85015Chámeza|85125Hato Corozal|85136La Salina|85139Maní|85162Monterrey|85225Nunchía|85230Orocué|85250Paz de Ariporo|85263Pore|85279Recetor|85300Sabanalarga|85315Sácama|85325San Luis de Palenque|85400Támara|85410Tauramena|85430Trinidad|85440Villanueva|85001Yopal',
  Putumayo:
    '86219Colón|86001Mocoa|86320Orito|86568Puerto Asís|86569Puerto Caicedo|86571Puerto Guzmán|86573Puerto Leguízamo|86755San Francisco|86757San Miguel|86760Santiago|86749Sibundoy|86865Valle del Guamuez|86885Villagarzón',
  'San Andrés y Providencia': '88564Providencia|88001San Andrés',
  Amazonas:
    '91263El Encanto|91405La Chorrera|91407La Pedrera|91430La Victoria|91001Leticia|91460Mirití - Paraná|91530Puerto Alegría|91536Puerto Arica|91540Puerto Nariño|91669Puerto Santander|91798Tarapacá',
  Guainía:
    '94343Barrancominas|94886Cacahual|94001Inírida|94885La Guadalupe|94888Morichal|94887Pana Pana|94884Puerto Colombia|94883San Felipe',
  Guaviare: '95015Calamar|95025El Retorno|95200Miraflores|95001San José del Guaviare',
  Vaupés: '97161Carurú|97001Mitú|97511Pacoa|97777Papunahua|97666Taraira|97889Yavaraté',
  Vichada: '99773Cumaribo|99524La Primavera|99001Puerto Carreño|99624Santa Rosalía',
};

export interface Municipio {
  /** Cinco dígitos: los dos primeros son el departamento. */
  codigo: string;
  nombre: string;
  departamento: string;
}

export const MUNICIPIOS: readonly Municipio[] = Object.entries(POR_DEPARTAMENTO).flatMap(
  ([departamento, lista]) =>
    lista.split('|').map((m) => ({ codigo: m.slice(0, 5), nombre: m.slice(5), departamento })),
);

const POR_CODIGO = new Map(MUNICIPIOS.map((m) => [m.codigo, m]));

export const esMunicipio = (codigo: string): boolean => POR_CODIGO.has(codigo);

/** «Rionegro, Antioquia». Bogotá es las dos cosas, así que va una sola vez. */
export function describirMunicipio(codigo: string): string {
  const m = POR_CODIGO.get(codigo);
  if (!m) return '';
  return m.nombre === m.departamento ? m.nombre : `${m.nombre}, ${m.departamento}`;
}

const plano = (texto: string): string =>
  texto
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const BUSCABLES = MUNICIPIOS.map((m) => ({
  municipio: m,
  nombre: plano(m.nombre),
  todo: plano(`${m.nombre} ${m.departamento}`),
}));

/** Por nombre, o por nombre y departamento, sin importar tildes. Los más parecidos primero. */
export function buscarMunicipios(texto: string): Municipio[] {
  const buscado = plano(texto);

  if (!buscado) return [];

  const conDepartamento = BUSCABLES.filter((b) => b.todo === buscado);
  const exactos = BUSCABLES.filter((b) => b.nombre === buscado);
  const lista = conDepartamento.length
    ? conDepartamento
    : exactos.length > 0
      ? // «San Pedro» también puede ser San Pedro de los Milagros.
        [...exactos, ...BUSCABLES.filter((b) => b.nombre.startsWith(`${buscado} `))]
      : [
          ...BUSCABLES.filter((b) => b.todo.startsWith(buscado)),
          ...BUSCABLES.filter((b) => ` ${b.todo}`.includes(` ${buscado}`)),
        ];

  return [...new Set(lista.map((b) => b.municipio))];
}
