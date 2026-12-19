// Base de conhecimento PoE 2 (1.0 - Conquerors of Wraeclast):
// Meta snapshots (poe.ninja), guias de progressão (Mobalytics), mecânicas/transformações (PoE2DB) e Patch Notes 1.0+.
window.META_DB = {
  version: "PoE 2 · 1.0.0c (Conquerors of Wraeclast)",

  // Arquétipos para matching automático com qualquer build importada
  archetypes: [
    {
      id: "ma-icestrike-hollow",
      name: "Ice Strike Hollow Palm (Martial Artist)",
      ascendancies: ["Martial Artist", "Invoker"],
      skills: ["Ice Strike", "Shattering Palm", "Tempest Bell", "Falling Thunder"],
      keystones: ["Hollow Palm Technique", "Resonance"],
      tier: "S-Tier League Starter & Endgame",
      summary: "Arquétipo dominante de Monk em Conquerors of Wraeclast: usa Hollow Palm Technique para escalar dano base pelo nível da gema (sem depender de arma cara), Evasão local das armaduras para More Attack Speed e ES local para Chance de Crítico Base, combinado com Way of the Stonefist nas luvas.",
      variants: [
        {
          name: "Campanha / Early Maps — Híbrido Vida + EV/ES (MrRonit / SpudTheKing)",
          source: "Mobalytics · Budget Friendly",
          url: "https://mobalytics.gg/poe-2/builds",
          levelRange: "Nv 45–75",
          targetStats: { life: 1850, es: 950, evasion: 5500, ehp: 8500, dps: 28000, crit: 24, fire: 75, cold: 75, lightning: 75, chaos: 35 },
          coreKeystones: ["Hollow Palm Technique", "Resonance"],
          coreNotables: ["Subterfuge Mask", "Essence of the Mountain", "Mindful Awareness", "Storm Swell", "The Power Within", "Crashing Wave", "Overflowing Power", "High Alert"],
          ascendancyOrder: [
            "1º Lab (2 pts): Way of the Stonefist — transforma luvas em Fists of Stone (+1 Melee, Extra Cold, Crit base).",
            "2º Lab (4 pts): Hollow Focus Technique — sinos astrais que explodem em AoE com Ice Strike / Herald of Ice.",
            "3º Lab (6 pts): Hollow Resonance Technique OU Runic Meridians (+5 slots de Runa no corpo!).",
            "4º Lab (8 pts): Runic Meridians (endgame scaling absurdo de defesas/resistências) ou Way of the Mountain."
          ],
          gemSetup: [
            { skill: "Ice Strike", supports: ["Close Combat II", "Martial Tempo / Rapid Attacks II", "Elemental Armament II", "Crescendo II", "Cold Penetration / Supercritical (5º link)"] },
            { skill: "Tempest Bell", supports: ["Close Combat II", "Concentrated Area", "Heavy Swing / Brutality ou Cold Infusion", "Rage II"] },
            { skill: "Herald of Ice", supports: ["Cold Attunement", "Magnified Area II", "Elemental Armament II"] },
            { skill: "Combat Frenzy", supports: ["Charge Profusion II", "Cannibalism / Precision (se sobrar Spirit)"] },
            { skill: "Charged Staff", supports: ["Perpetual Charge", "Prolonged Duration II", "Shock / Innervate"] }
          ],
          keyDifferences: [
            "Zero nós de Low Life: foca 100% em Full Life / Hybrid EV+ES até ter ES suficiente para CI.",
            "Peitoral híbrido Evasão + ES de ilvl alto (1.100+ EV e 350+ ES) — sozinho entrega ~15% MORE Attack Speed e +3.5% Crit Base.",
            "Amuleto com +2/+3 Melee Skills e +Spirit (libera Wind Dancer + Ghost Dance + Herald of Ice + Combat Frenzy)."
          ]
        },
        {
          name: "Endgame T15+ / Pinnacles — Chaos Inoculation (CI) + Runic Meridians",
          source: "poe.ninja Top Ladder · Conquerors of Wraeclast",
          url: "https://poe.ninja/poe2/builds?class=Martial+Artist&skill=Ice+Strike",
          levelRange: "Nv 82–96+",
          targetStats: { life: 1, es: 5200, evasion: 14000, ehp: 34000, dps: 420000, crit: 55, fire: 75, cold: 75, lightning: 75, chaos: 100 },
          coreKeystones: ["Hollow Palm Technique", "Resonance", "Chaos Inoculation"],
          coreNotables: ["Subterfuge Mask", "Mindful Awareness", "Shimmering", "Mystic Stance", "Storm Swell", "The Power Within", "Crashing Wave", "Overflowing Power"],
          ascendancyOrder: [
            "Way of the Stonefist (obrigatório em 98%+ do ladder)",
            "Runic Meridians (+5 slots extras de Runa: 1 Elmo, 2 Peitoral, 1 Luvas, 1 Botas)",
            "Hollow Focus Technique",
            "Martial Adept (Combo duplo + recarga instantânea de ES ao gastar Combo) ou Hollow Form Technique"
          ],
          gemSetup: [
            { skill: "Ice Strike (Nv 24+)", supports: ["Close Combat II", "Rapid Attacks II", "Elemental Armament II", "Supercritical", "Ice Bite / Crescendo II"] },
            { skill: "Ghost Dance + Wind Dancer", supports: ["Recupera ES ao ser atingido com alta Evasão — imortalidade em mapas"] }
          ],
          keyDifferences: [
            "Transição para Chaos Inoculation (Vida = 1, Imune a Caos) quando passa de ~3.800 ES.",
            "Troca Way of the Mountain por Runic Meridians ou Martial Adept: +5 runas Iron/Bonded inflam EV/ES local e alimentam Hollow Palm.",
            "Luvas únicas (ex.: Thunderfist / Facebreaker transformadas pelo Stonefist) ou Raras T1 com +2 Melee + Crit + Flat Cold."
          ]
        },
        {
          name: "Alternativa Quarterstaff Crítico (Sem Hollow Palm — Endgame High Budget)",
          source: "FastAF / Maxroll · Quarterstaff Crit",
          url: "https://maxroll.gg/poe2/build-guides",
          levelRange: "Nv 78+",
          targetStats: { life: 2200, es: 2400, evasion: 9000, ehp: 19000, dps: 650000, crit: 68, fire: 75, cold: 75, lightning: 75, chaos: 75 },
          coreKeystones: ["Resonance"],
          coreNotables: ["Subterfuge Mask", "Storm Swell", "The Power Within", "Overflowing Power"],
          ascendancyOrder: ["Martial Adept", "Martial Master", "Hollow Focus Technique", "Runic Meridians"],
          gemSetup: [],
          keyDifferences: [
            "Quando você compra um Quarterstaff físico/elemental de 650+ pDPS e 10%+ crit base, remover Hollow Palm pode superar o dano desarmado.",
            "Mantém Ice Strike + Tempest Bell + Charged Staff, mas libera as luvas de precisarem carregar todo o flat/level."
          ]
        }
      ],
      progressionRoadmap: [
        {
          stage: "Fase 1 · Estabilização Imediata (Nv 55–65 · Campanha Final / White Maps)",
          budget: "0–5 Exalted / Gold",
          goals: [
            "Resistências Elementais 75/75/75 (trocar 2x Lesser Storm Rune do peitoral por 1 Fogo + 1 Frio).",
            "Subir Vida de 912 → 1.500+ (trocar Cinto, Anel Direito e Amuleto por peças com +70–100 Vida + Res).",
            "Completar as 3 quests pendentes (+5% Vida máxima, +5% Mana, recompensa de escolha).",
            "Manter Ice Strike sempre no nível máximo permitido pela maior Uncut Skill Gem."
          ]
        },
        {
          stage: "Fase 2 · Motor Hollow Palm & Spirit (Nv 65–78 · Tier 1–10 Maps)",
          budget: "10–40 Exalted",
          goals: [
            "Peitoral Híbrido EV/ES ilvl 65+ (800+ EV, 250+ ES, +90 Vida): dispara Attack Speed e Crit Base.",
            "Elmo de ES alto (200+ ES) para explorar seu notável Subterfuge Mask (+1 EV por 1 ES no elmo = +200 EV grátis).",
            "Amuleto com +1/+2 Melee Skills e +30–50 Spirit para ativar Ghost Dance ou Wind Dancer junto de Herald of Ice + Combat Frenzy.",
            "Alocar Mindful Awareness (1 pt!), The Power Within (2 pts), Crashing Wave (2 pts) e Storm Swell (3 pts)."
          ]
        },
        {
          stage: "Fase 3 · Endgame T15+ & Bosses Pinnacle (Nv 78–92+)",
          budget: "1–10+ Divines",
          goals: [
            "Avaliar respec de Way of the Mountain → Runic Meridians (+5 slots de runa em armaduras = +70–90% inc. defesas locais ou resistências resolvidas).",
            "Gemas Nv 20 + Corrupção 21 + Amuleto +3 Melee + Luvas Stonefist +2 Melee = Ice Strike Nv 26+ (dano base desarmado massivo).",
            "Decidir defesa final: Híbrido Vida/ES (2.2k Vida / 2k ES / 50%+ Caos) OU Chaos Inoculation (4.5k+ ES, imune a Caos/Bleed poison)."
          ]
        }
      ]
    },
    {
      id: "generic-poe2",
      name: "Arquétipo Customizado PoE 2",
      ascendancies: [],
      skills: [],
      keystones: [],
      tier: "Custom Build",
      summary: "Análise universal baseada em regras fundamentais de Path of Exile 2 (resistências, EHP, sinergia de árvore, escalonamento More vs Increased e eficiência de itens).",
      variants: [],
      progressionRoadmap: []
    }
  ],

  // Documentação técnica consolidada (PoE2DB + PoB2 Mechanics)
  poedbDocs: [
    {
      topic: "Hollow Palm Technique (Keystone · PoE2DB)",
      category: "Keystone",
      mechanics: [
        "Requer AMBAS as mãos vazias (Main Hand e Off Hand sem itens no Weapon Set ativo).",
        "Dano Físico Base desarmado é substituído por dano escalado exponencialmente pelo Nível da Skill (cada +1 nível vale ~10–13% MORE base damage).",
        "Velocidade de Ataque: 1% MORE Attack Speed a cada 75 de Evasion Rating LOCAL nas peças de armadura equipadas (Elmo, Peitoral, Luvas, Botas).",
        "Crítico Base: +0.1% Base Critical Hit Chance a cada 10 de Energy Shield LOCAL nas armaduras equipadas (somado aos 5% base desarmado!).",
        "Pegadinha crítica: Nós de '% increased Evasion/ES' da árvore NÃO aumentam o Attack Speed nem o Crit do Hollow Palm — apenas os valores locais impressos na peça de armadura (base + flat + % local + Iron Runes)!"
      ],
      sourceUrl: "https://poe2db.tw/us/Hollow_Palm_Technique"
    },
    {
      topic: "Way of the Stonefist (Martial Artist · PoE2DB)",
      category: "Ascendência",
      mechanics: [
        "Transforma o tipo base de qualquer luva equipada em 'Fists of Stone' e ignora requisitos de atributos.",
        "Todos os modificadores explícitos das luvas são metamorfoseados em versões superiores ligadas a combate marcial (ex.: mods comuns viram +Nível de Melee Skills, +10% Qualidade global de TODAS as skills, Extra Cold Damage, Base Crit +0.67%, Life on Hit em Crítico).",
        "Runas de Iron encaixadas nas luvas escalam a Evasão/ES por nível da base Fists of Stone.",
        "Interage também com luvas únicas específicas (como Thunderfist / Facebreaker), criando variantes de skills exclusivas."
      ],
      sourceUrl: "https://poe2db.tw/us/Way_of_the_Stonefist"
    },
    {
      topic: "Runic Meridians vs Way of the Mountain (Martial Artist · PoE2DB)",
      category: "Ascendência",
      mechanics: [
        "Way of the Mountain gera até 30 cargas de Mountain's Teachings ao imobilizar/congelar, mas você PERDE cargas ao ser atingido ou atacar.",
        "Runic Meridians tatua runas no corpo e adiciona +5 soquetes exclusivos de Runa: +1 Elmo, +2 Peitoral, +1 Luvas, +1 Botas.",
        "Com Hollow Palm, colocar Greater Iron Runes (+18% EV/ES local) nesses 5 slots extras multiplica o EV e o ES LOCAL das armaduras, convertendo-se diretamente em MORE Attack Speed e +Base Crit, além de ativar bônus Bonded (+Vida/+Mana)."
      ],
      sourceUrl: "https://poe2db.tw/us/Martial_Artist"
    },
    {
      topic: "Resonance + Combat Frenzy (Motor de Cargas · PoE2DB)",
      category: "Sinergia",
      mechanics: [
        "Resonance rotaciona cargas: Frenzy ganhas viram Power Charges; Endurance viram Frenzy; Power viram Endurance.",
        "Combat Frenzy gera Frenzy Charge ao aplicar Freeze, Electrocute ou Pin (com cooldown curto).",
        "Como Ice Strike congela constantemente, Combat Frenzy + Resonance + Charge Profusion II gera Power Charges automaticamente sem precisar usar Killing Palm ou Siphoning Strike!",
        "Essas Power Charges alimentam Charged Staff (buff de dano flat Lightning + ondas), Falling Thunder e os nós de +60% Crit Damage ao consumir Power Charge."
      ],
      sourceUrl: "https://poe2db.tw/us/Resonance"
    },
    {
      topic: "Subterfuge Mask + Bases Híbridas (PoE2DB / PoB2)",
      category: "Defesa",
      mechanics: [
        "Subterfuge Mask concede +1 de Evasion Rating global para cada 1 de Energy Shield no Elmo equipado (escalado depois por % increased Evasion da árvore).",
        "Nota: essa evasão bônus é global (ótima para chance de evadir), enquanto o ES local do elmo também dá +0.1% Base Crit por 10 ES no Hollow Palm — duplo aproveitamento perfeito."
      ],
      sourceUrl: "https://poe2db.tw/us/Subterfuge_Mask"
    }
  ],

  // Notas de Atualização 1.0 / Conquerors of Wraeclast relevantes para builds & progressão
  patchNotes: [
    {
      patch: "1.0.0 — Conquerors of Wraeclast (Launch)",
      impact: "alto",
      title: "Lançamento da Ascendência Martial Artist & Liga de Exércitos/Cercos",
      details: "Introduziu Martial Artist (Hollow Focus, Hollow Resonance, Hollow Form, Way of the Stonefist, Runic Meridians) e batalhas de cerco em fortalezas (Rathmire, Lazarin, Moruka, Sevira). Cercos têm alta densidade de projéteis físicos e caos — builds com <1.5k Vida ou resistências destampadas sofrem one-shot frequente nos comandantes.",
      buildAction: "Priorize EHP físico/elemental antes de forçar cercos de fortaleza; Freeze em área (Ice Strike + Herald of Ice) neutraliza esquadrões inteiros."
    },
    {
      patch: "1.0.0b / 1.0.0c — Post-Launch Balance & QoL",
      impact: "medio",
      title: "Custos de Ouro reduzidos pela metade & Unidades Veteran/Elite",
      details: "Custo em Gold para recrutar/upar tropas no Endgame caiu 50%, e cada missão Conquerors agora dropa um baú exclusivo de Gold para o dono do mapa. Isso deixa muito mais Gold sobrando para Respec na árvore de passivas com The Hooded One / Doryani e gamble de itens (cintos/amuletos/anéis).",
      buildAction: "Use o Gold excedente para remover nós ineficientes (ex.: dano Low Life em build de vida cheia) e fazer gamble de Amuletos/Anéis buscando +Melee Skills e Vida."
    },
    {
      patch: "1.0.0c — Moedas de Reforge da Campanha & Bônus Bonded de Runas",
      impact: "medio",
      title: "Sanguar Resin/Thread/Oil & Runas com modificadores Bonded",
      details: "Moedas de reforge de campanha foram padronizadas (Sanguar Resin, Thread, Oil) e runas encaixadas concedem bônus Bonded adicionais (+20/+40 Vida e Mana nas peças do seu PoB!).",
      buildAction: "Nunca deixe slots de armadura sem soquete de Artificer's Orb: além da defesa local para o Hollow Palm, os bônus Bonded dão Vida plana valiosa."
    }
  ],

  // Filtros prontos de Trade para upgrades certeiros
  tradeSearches: [
    {
      slot: "Peitoral Híbrido EV/ES (Upgrade #1 Hollow Palm)",
      budget: "1–5 Exalted",
      stats: ["Evasion Rating: mín. 550+", "Energy Shield: mín. 160+", "+Maximum Life: mín. 75+", "Total Elemental Resistances: mín. 40%+"],
      why: "Sobe sua defesa local de 330 EV / 0 ES para ~750+ EV / 200+ ES → ganha +5–6% MORE Attack Speed e +2.0% Crit Base de uma só vez!",
      url: "https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast"
    },
    {
      slot: "Cinto Raro (Fechar Cap Fogo/Frio + Vida)",
      budget: "1–2 Exalted",
      stats: ["+Maximum Life: mín. 70+", "+Fire Resistance: mín. 25%+", "+Cold Resistance: mín. 25%+", "2+ Charm Slots (se ilvl permitir)"],
      why: "Substitui o Linen Belt ilvl 39 sem perder nada útil e resolve quase todo o déficit de Fogo e Frio.",
      url: "https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast"
    },
    {
      slot: "Amuleto (+Melee Skills + Spirit + Vida)",
      budget: "3–15 Exalted",
      stats: ["+1 ou +2 to Level of all Melee Skills", "+Maximum Life: mín. 60+", "+Spirit: 25+ (opcional, enorme upgrade)", "Resistências Fogo/Frio/Caos"],
      why: "Com Hollow Palm, +2 Melee Skills equivale a trocar de arma por uma ~25% mais forte, além de liberar Spirit para Ghost Dance / Wind Dancer.",
      url: "https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast"
    },
    {
      slot: "Anel Direito (Vida + Flat Cold + Res Caos/Ele)",
      budget: "1–3 Exalted",
      stats: ["+Maximum Life: mín. 65+", "Adds Cold Damage to Attacks", "Resistência Elemental / Caos: 35%+ combinado"],
      why: "Substitui o Sapphire Ring ilvl 35 sem vida e amplifica Freeze + Herald of Ice.",
      url: "https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast"
    }
  ]
};
