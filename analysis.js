// Análise e recomendações para a build. Impacto: 3 = alto, 2 = médio, 1 = baixo. Custo: "grátis", "barato", "médio", "caro".
window.ANALYSIS = {
  verdict: "A ofensiva funciona (Ice Strike ~4.3k DPS no nível 56), mas a defesa está crítica: 912 de vida + 380 ES (EHP ~2.1k), fogo e frio sem cap e caos em 4%. Quase todos os acessórios gastam afixos em mana e raridade em vez de vida. A boa notícia é que no Hollow Palm a defesa local dos itens (Evasão/ES) também vira velocidade de ataque e crítico. Então subir a defesa também sobe o dano.",

  scores: [
    { label: "Ofensiva", value: 62, hint: "Boa para o nível, mas o nível da gema e os acessórios estão atrasados" },
    { label: "Defesa", value: 22, hint: "Vida muito baixa, fogo e frio sem cap, caos em 4%" },
    { label: "Sustain", value: 55, hint: "Leech/on-hit 39/s, mana OK (até sobrando)" },
    { label: "Equipamento", value: 35, hint: "Vários itens de ilvl 33-39, afixos desperdiçados" },
  ],

  next: [
    { title: "Fechar o cap de Res. de Fogo e Frio (75%)", impact: 3, cost: "barato", tag: "Defesa",
      detail: "Faltam +20% Fogo e +18% Frio. Raio está 19% acima do cap: troque as 2 Lesser Storm Runes do peitoral por uma runa de Fogo e uma de Frio (Desert/Glacial). Isso dá ~+10/+10 sem perder o cap de Raio (fica em ~74%). O resto vem do cinto/anel novos." },
    { title: "Pegar as 3 recompensas de quest que faltam", impact: 2, cost: "grátis", tag: "Grátis",
      detail: "Ato 5 Cisterns (+5% vida), Ato 4 Abandoned Prison (2 escolhas) e Ato 4 Eye of Hinekora (+5% mana). Poder grátis sem custo nenhum." },
    { title: "Subir o nível do Ice Strike (Uncut Skill Gem)", impact: 3, cost: "barato", tag: "Dano",
      detail: "Com Hollow Palm, o dano base dos socos vem do NÍVEL da skill. Cada nível de gema conta como um upgrade de arma. Use a maior Uncut Skill Gem que seu nível permite e mantenha o Ice Strike sempre no máximo." },
    { title: "Trocar o peitoral por Evasão/ES híbrido com vida", impact: 3, cost: "médio", tag: "Defesa + Dano",
      detail: "O Studded Vest (330 EV, ilvl 35) é o pior slot. Um híbrido EV/ES ilvl 55+ com '% increased Evasion & ES' + 80-100 vida pode dobrar a defesa local. Com Hollow Palm, cada 75 de Evasão local = +1% more velocidade de ataque, e cada 10 de ES local = +0.1% de crit." },
    { title: "Cinto novo: vida + res. de Fogo/Frio", impact: 2, cost: "barato", tag: "Defesa",
      detail: "O Linen Belt atual quase não dá nada. Qualquer cinto com +60 vida e 2 resistências já é um upgrade enorme e barato." },
    { title: "Anel direito novo (substituir o ilvl 35)", impact: 2, cost: "barato", tag: "Defesa",
      detail: "Procure: +vida, Res. Fogo/Frio, e de bônus 'Adds Cold Damage to Attacks' ou velocidade de ataque. O dano plano de fogo/raio do anel atual não vale o slot." },
    { title: "Decidir: Vida cheia OU Low Life (não os dois)", impact: 2, cost: "barato", tag: "Passivos",
      detail: "A árvore tem +40% de dano com vida cheia E +60% em Low Life, e as luvas têm '7% less dano em Low Life'. Low Life com 912 de vida é suicídio. Fique com vida cheia e faça respec dos nós de Low Life para %vida / Evasão+ES." },
    { title: "Amuleto com +Melee, +Spirit e vida", impact: 3, cost: "médio", tag: "Dano",
      detail: "O amuleto atual é só mana + int + res. '+X nível de skills Melee' escala o Hollow Palm direto; +Spirit libera mais auras/buffs. Mantenha as resistências." },
    { title: "Elmo e botas Evasão/ES de ilvl alto", impact: 2, cost: "médio", tag: "Defesa + Dano",
      detail: "Elmo ilvl 33 e botas de ES puro. Bases híbridas somam Evasão local (mais velocidade de ataque) e ES (mais crit). Nas botas, mantenha 25%+ de movimento e adicione vida." },
    { title: "Resistência ao Caos", impact: 1, cost: "médio", tag: "Defesa",
      detail: "4% de caos = max hit de caos de 1.1k. Não precisa capar agora, mas mire em 20-30% nos mapas usando afixos de caos nos novos itens." },
    { title: "Enxugar mana nos acessórios", impact: 1, cost: "grátis", tag: "Otimização",
      detail: "Você tem ~+224 mana plana no equipamento + regen 40/s + frasco forte. Quando trocar itens, priorize vida no lugar de mana. Teste no mapa se a mana sustenta." },
  ],

  passives: {
    take: [
      { title: "% Vida máxima", why: "Prioridade nº 1. Vida baixa é o que vai te matar. Pegue os clusters de vida próximos do seu caminho.", impact: 3 },
      { title: "Evasão + ES híbrido (%)", why: "Escala defesa e, via Hollow Palm, só a parte LOCAL dos itens conta para ataque/crit. Os nós de % da árvore servem como defesa pura.", impact: 2 },
      { title: "Dano de Frio / Freeze / Shatter", why: "Ice Strike + Herald of Ice: freeze mais rápido = clear mais seguro.", impact: 2 },
      { title: "Velocidade de ataque", why: "Ice Strike faz 5.22 ataques/s. Velocidade multiplica o DPS e o leech.", impact: 2 },
      { title: "Precisão (se o acerto cair < 90%)", why: "Hoje está em 94%. Só invista se cair com o nível dos mapas.", impact: 1 },
      { title: "Resistência ao Caos / Elementais", why: "Os nós de res da árvore ajudam a capar enquanto o equipamento não chega.", impact: 1 },
    ],
    drop: [
      { title: "Nós de dano em Low Life (+60%)", why: "Você não joga em Low Life. É dano morto ou incentivo perigoso." },
      { title: "Raridade / Raio de luz (se houver)", why: "Troque por vida até a defesa estar estável." },
    ],
  },

  study: [
    { title: "Increased vs More", body: "Todos os 'increased' se SOMAM entre si (151% + 46% + 40% = 237% increased). Cada 'more' MULTIPLICA separadamente. Por isso um 'more' de 20% costuma valer mais do que +20% increased quando você já tem muito increased." },
    { title: "Cap de resistência (75%)", body: "Cada 1% abaixo do cap aumenta muito o dano recebido. Com 55% de fogo você toma 45% do dano; com 75% toma 25%. Ou seja, quase o DOBRO de dano. Excesso (overcap) só serve para cobrir penalidades e curses." },
    { title: "EHP e Max Hit", body: "EHP (vida + ES ajustados por mitigação) indica o quanto você aguenta. 'Max Hit' é o maior golpe único que você sobrevive. Para mapas iniciais, mire em pelo menos 3-4k de max hit elemental e 2.5k físico." },
    { title: "Hollow Palm Technique", body: "Sem arma, o dano base vem do NÍVEL da skill. A Evasão LOCAL dos itens de armadura vira velocidade de ataque (1%/75) e o ES LOCAL vira crit (0.1%/10). Por isso bases híbridas EV/ES de ilvl alto são o coração da build." },
    { title: "Way of the Stonefist", body: "Suas luvas viram 'Fists of Stone' e os afixos explícitos são transformados em versões mais fortes. Bons afixos de origem nas luvas (vida, res, ataque) viram afixos ainda melhores." },
    { title: "Resonance (cargas)", body: "Gera Power no lugar de Frenzy, Frenzy no lugar de Endurance e Endurance no lugar de Power. Assim skills como Combat Frenzy passam a gerar Power Charges para o Falling Thunder e o bônus de crit." },
    { title: "Como usar o Path of Building 2", body: "Baixe o PoB2 (Community Fork). Em Import/Export Build → Import from code, cole o código da aba 'PoB'. Teste trocas de item e de suporte e veja o ganho de DPS/EHP antes de gastar currency." },
    { title: "Estudar builds no poe.ninja", body: "Em poe.ninja/poe2/builds, filtre por Martial Artist + Ice Strike. Compare os itens e passivos mais usados pelos jogadores de nível maior e veja quais diferem dos seus." },
  ],
};
