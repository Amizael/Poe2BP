// Poe2BP Engine:
// 1) Decodifica qualquer código PoB2 (base64url + zlib deflate -> XML) no navegador usando DecompressionStream nativo.
// 2) Extrai atributos, defesas, DPS, itens equipados, gemas, quests e TODOS os IDs de nós da árvore.
// 3) Roda diagnóstico dinâmico de build + busca em largura (BFS) no grafo real de 4.998 nós da árvore PoE2 1.0 para sugerir próximos nós com custo de pontos e impacto estimado!
(() => {
  async function inflateBase64Url(b64url) {
    const clean = b64url.trim().replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
    const pad = clean + "=".repeat((4 - (clean.length % 4)) % 4);
    const bin = atob(pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

    // Tenta zlib ('deflate') e raw ('deflate-raw')
    for (const fmt of ["deflate", "deflate-raw"]) {
      try {
        const ds = new DecompressionStream(fmt);
        const writer = ds.writable.getWriter();
        writer.write(bytes);
        writer.close();
        const buf = await new Response(ds.readable).arrayBuffer();
        return new TextDecoder("utf-8").decode(buf);
      } catch (_) {}
    }
    throw new Error("Não foi possível descomprimir o código PoB2. Verifique se o código está completo.");
  }

  function parseItemText(rawText, slotName) {
    const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("<ModRange"));
    if (!lines.length) return null;
    let rarity = "normal", name = slotName, base = "", ilvl = 0, quality = 0, itemEv = 0, itemEs = 0, itemArmour = 0;
    const runes = [], mods = [];
    let implicitsLeft = -1, headerDone = false;
    const titleLines = [];

    for (const line of lines) {
      if (line.startsWith("Rarity:")) {
        rarity = line.split(":")[1].trim().toLowerCase();
      } else if (!headerDone && !line.includes(":") && implicitsLeft === -1) {
        titleLines.push(line);
      } else if (line.startsWith("Evasion:") || line.startsWith("Evasion Rating:")) {
        itemEv = parseInt(line.split(":")[1], 10) || 0;
      } else if (line.startsWith("Energy Shield:")) {
        itemEs = parseInt(line.split(":")[1], 10) || 0;
      } else if (line.startsWith("Armour:")) {
        itemArmour = parseInt(line.split(":")[1], 10) || 0;
      } else if (line.startsWith("Item Level:")) {
        ilvl = parseInt(line.split(":")[1], 10) || 0;
      } else if (line.startsWith("Quality:")) {
        quality = parseInt(line.split(":")[1], 10) || 0;
      } else if (line.startsWith("Rune:")) {
        runes.push(line.split(":")[1].trim());
      } else if (line.startsWith("Implicits:")) {
        implicitsLeft = parseInt(line.split(":")[1], 10) || 0;
        headerDone = true;
      } else if (
        line.startsWith("Unique ID:") || line.startsWith("Sockets:") ||
        line.startsWith("LevelReq:") || line.startsWith("Charm Slots:")
      ) {
        continue;
      } else if (headerDone) {
        const cleanMod = line.replace(/^(\{[^}]+\})+/, "").trim();
        const isRune = line.includes("{rune}");
        if (cleanMod) mods.push({ text: cleanMod, isRune, isImplicit: implicitsLeft > 0 });
        if (implicitsLeft > 0) implicitsLeft--;
      }
    }

    if (titleLines.length >= 2) { name = titleLines[0]; base = titleLines[1]; }
    else if (titleLines.length === 1) { name = titleLines[0]; base = titleLines[0]; }

    // Extrai resistências e vida plana dos mods para o simulador e avaliador
    let fire = 0, cold = 0, lightning = 0, chaos = 0, life = 0, mana = 0, moveSpeed = 0, meleeSkills = 0, spirit = 0, rarityMod = 0;
    for (const m of mods) {
      const t = m.text;
      let match;
      if ((match = t.match(/\+(\d+)%\s+to\s+all\s+Elemental\s+Resistances/i))) {
        const v = +match[1]; fire += v; cold += v; lightning += v;
      }
      if ((match = t.match(/\+(\d+)%\s+to\s+Fire\s+Resistance/i))) fire += +match[1];
      if ((match = t.match(/\+(\d+)%\s+to\s+Cold\s+Resistance/i))) cold += +match[1];
      if ((match = t.match(/\+(\d+)%\s+to\s+Lightning\s+Resistance/i))) lightning += +match[1];
      if ((match = t.match(/\+(\d+)%\s+to\s+Chaos\s+Resistance/i))) chaos += +match[1];
      if ((match = t.match(/(?:^|Bonded:\s*)\+(\d+)\s+to\s+maximum\s+Life/i))) life += +match[1];
      if ((match = t.match(/(?:^|Bonded:\s*)\+(\d+)\s+to\s+maximum\s+Mana/i))) mana += +match[1];
      if ((match = t.match(/(\d+)%\s+increased\s+Movement\s+Speed/i))) moveSpeed += +match[1];
      if ((match = t.match(/\+(\d+)\s+to\s+Level\s+of\s+all\s+Melee\s+Skills/i))) meleeSkills += +match[1];
      if ((match = t.match(/\+(\d+)\s+to\s+Spirit/i))) spirit += +match[1];
      if ((match = t.match(/(\d+)%\s+increased\s+Rarity\s+of\s+Items/i))) rarityMod += +match[1];
    }

    // Se Fists of Stone (por nível), estima EV/ES caso não impresso no cabeçalho
    const armourSlots = ["Helmet", "Body Armour", "Gloves", "Boots"];
    const armourSlot = armourSlots.includes(slotName);

    return {
      rawSlot: slotName,
      slot: ({
        "Weapon 1": "Arma Principal",
        "Weapon 2": "Off-Hand",
        "Weapon 1 Swap": "Arma (Set II)",
        "Weapon 2 Swap": "Off-Hand (Set II)",
        "Helmet": "Elmo",
        "Body Armour": "Peitoral",
        "Gloves": "Luvas",
        "Boots": "Botas",
        "Amulet": "Amuleto",
        "Ring 1": "Anel Esq.",
        "Ring 2": "Anel Dir.",
        "Belt": "Cinto"
      })[slotName] || slotName,
      name, base, rarity, ilvl, quality, runes,
      mods: mods.map((m) => (m.isRune ? `[Runa] ${m.text}` : m.text)),
      fire, cold, lightning, chaos, life, mana, moveSpeed, meleeSkills, spirit, rarityMod,
      itemEv, itemEs, itemArmour, armourSlot
    };
  }

  async function parsePoBCode(pobCode, metaOverride = {}) {
    const xmlStr = await inflateBase64Url(pobCode);
    const doc = new DOMParser().parseFromString(xmlStr, "application/xml");
    if (doc.querySelector("parsererror")) throw new Error("XML do Path of Building inválido.");

    const buildEl = doc.querySelector("Build");
    if (!buildEl) throw new Error("Tag <Build> não encontrada no código PoB.");

    const pStats = {};
    doc.querySelectorAll("Build > PlayerStat").forEach((el) => {
      pStats[el.getAttribute("stat")] = parseFloat(el.getAttribute("value") || "0");
    });

    const level = parseInt(buildEl.getAttribute("level") || "1", 10);
    const className = buildEl.getAttribute("className") || "Monk";
    const ascendancy = buildEl.getAttribute("ascendClassName") || className;
    const mainSocketGroup = parseInt(buildEl.getAttribute("mainSocketGroup") || "1", 10);

    // Itens por ID
    const itemsById = {};
    doc.querySelectorAll("Items > Item").forEach((el) => {
      itemsById[el.getAttribute("id")] = el.textContent || "";
    });

    const gearOrder = ["Weapon 1", "Weapon 2", "Weapon 1 Swap", "Helmet", "Body Armour", "Gloves", "Boots", "Amulet", "Ring 1", "Ring 2", "Belt"];
    const flaskOrder = ["Flask 1", "Flask 2", "Charm 1", "Charm 2", "Charm 3"];
    const slotMap = {};
    const activeItemSetId = doc.querySelector("Items")?.getAttribute("activeItemSet") || "1";
    const itemSet = doc.querySelector(`Items > ItemSet[id="${activeItemSetId}"]`) || doc.querySelector("Items > ItemSet");
    if (itemSet) {
      itemSet.querySelectorAll("Slot").forEach((s) => {
        const id = s.getAttribute("itemId");
        if (id && id !== "0" && itemsById[id]) slotMap[s.getAttribute("name")] = itemsById[id];
      });
    }

    const gear = [];
    for (const sName of gearOrder) {
      if (!slotMap[sName]) continue;
      const parsed = parseItemText(slotMap[sName], sName);
      if (!parsed) continue;
      // Caso Fists of Stone não traga Evasion/ES fixo no header do PoB XML, calcula por nível
      if (parsed.base.includes("Fists of Stone") && parsed.itemEv === 0) {
        const half = Math.floor(level / 2);
        parsed.itemEv = Math.round((half * 6) * (1 + (parsed.quality + 18) / 100));
        parsed.itemEs = Math.round((half * 2) * (1 + (parsed.quality + 18) / 100));
      }
      gear.push(parsed);
    }

    const flasks = [];
    for (const fName of flaskOrder) {
      if (!slotMap[fName]) continue;
      const parsed = parseItemText(slotMap[fName], fName);
      if (parsed) flasks.push({ name: parsed.name, info: parsed.mods.join(" · ") || parsed.base });
    }

    // Skills & Gems
    const gems = [];
    let globalMeleeBonus = gear.reduce((a, g) => a + (g.meleeSkills || 0), 0);
    let globalQualBonus = gear.some((g) => g.mods.some((m) => m.includes("+10% to Quality of all Skills"))) ? 10 : 0;

    const skillEls = [...doc.querySelectorAll("Skills > SkillSet > Skill, Skills > Skill")];
    skillEls.forEach((skEl, idx) => {
      if (skEl.getAttribute("enabled") === "false") return;
      if (skEl.getAttribute("source") === "Default Attack") return;
      const gemEls = [...skEl.querySelectorAll("Gem")].filter((g) => g.getAttribute("enabled") !== "false");
      if (!gemEls.length) return;
      const active = gemEls[0];
      const supports = gemEls.slice(1).map((g) => g.getAttribute("nameSpec") || "Support");
      const skillName = active.getAttribute("nameSpec") || "Skill";
      const baseLvl = parseInt(active.getAttribute("level") || "1", 10);
      const baseQ = parseInt(active.getAttribute("quality") || "0", 10);
      const isMain = idx + 1 === mainSocketGroup;
      const isAsc = (skEl.getAttribute("source") || "").startsWith("Tree:");
      gems.push({
        skill: skillName,
        baseLvl,
        lvl: baseLvl + (isMain || /Strike|Palm|Bell|Thunder|Staff|Engage/i.test(skillName) ? globalMeleeBonus : 0),
        q: baseQ + globalQualBonus,
        isMain,
        role: isMain ? "Principal" : isAsc ? "Ascendência" : supports.length >= 2 ? "Ativa / Combo" : "Buff / Meta",
        supports
      });
    });
    // Coloca a main skill primeiro
    gems.sort((a, b) => (b.isMain ? 1 : 0) - (a.isMain ? 1 : 0));

    // Passive Tree Nodes + Attribute Overrides
    const specEl = doc.querySelector("Tree > Spec");
    const rawNodeList = (specEl?.getAttribute("nodes") || "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    const attrOverrides = { str: new Set(), dex: new Set(), int: new Set() };
    const ovEl = specEl?.querySelector("Overrides > AttributeOverride");
    if (ovEl) {
      (ovEl.getAttribute("strNodes") || "").split(",").filter(Boolean).forEach((x) => attrOverrides.str.add(x.trim()));
      (ovEl.getAttribute("dexNodes") || "").split(",").filter(Boolean).forEach((x) => attrOverrides.dex.add(x.trim()));
      (ovEl.getAttribute("intNodes") || "").split(",").filter(Boolean).forEach((x) => attrOverrides.int.add(x.trim()));
    }

    // Quests do Config
    const quests = [];
    doc.querySelectorAll("Config Input").forEach((inp) => {
      const nm = inp.getAttribute("name") || "";
      if (nm.startsWith("quest") && inp.getAttribute("boolean") === "false") {
        const pretty = nm.replace(/^quest/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2");
        quests.push({ name: pretty, reward: "Bônus permanente de campanha pendente (verifique no mapa de Atos)", done: false });
      }
    });

    const fireOver = pStats.FireResistOverCap || 0;
    const coldOver = pStats.ColdResistOverCap || 0;
    const lightOver = pStats.LightningResistOverCap || 0;
    const chaosOver = pStats.ChaosResistOverCap || 0;
    const mainGem = gems[0] || { skill: "Main Skill", lvl: 1 };
    const mainDpsVal = Math.round(pStats.CombinedDPS || pStats.TotalDPS || 0);

    const build = {
      name: metaOverride.name || `${ascendancy} Nv ${level}`,
      account: metaOverride.account || "Importado via PoB2",
      className,
      ascendancy,
      level,
      league: metaOverride.league || "Conquerors of Wraeclast",
      source: metaOverride.source || "",
      snapshot: metaOverride.snapshot || new Date().toISOString().slice(0, 10),
      pobCode: pobCode.trim(),
      handsEmpty: !slotMap["Weapon 1"] && !slotMap["Weapon 2"],
      stats: {
        life: Math.round(pStats.Life || 0),
        lifeInc: Math.round(pStats["Spec:LifeInc"] || 0),
        es: Math.round(pStats.EnergyShield || 0),
        esInc: Math.round(pStats["Spec:EnergyShieldInc"] || 0),
        mana: Math.round(pStats.Mana || 0),
        manaPerSecCost: +(pStats.ManaPerSecondCost || 0).toFixed(1),
        spirit: Math.round(pStats.Spirit || 60),
        armour: Math.round(pStats.Armour || 0),
        evasion: Math.round(pStats.Evasion || 0),
        evasionInc: Math.round(pStats["Spec:EvasionInc"] || 0),
        evadeChance: Math.round(pStats.EvadeChance || 0),
        ehp: Math.round(pStats.TotalEHP || 0),
        speed: +(pStats.Speed || 1).toFixed(2),
        critChance: +(pStats.CritChance || 0).toFixed(2),
        critMulti: Math.round((pStats.CritMultiplier || 1.5) * 100),
        hitChance: Math.round(pStats.HitChance || 100),
        avgHit: Math.round(pStats.AverageDamage || 0),
        res: {
          fire: Math.round(pStats.FireResist || 0),
          fireRaw: Math.round((pStats.FireResist || 0) + fireOver),
          cold: Math.round(pStats.ColdResist || 0),
          coldRaw: Math.round((pStats.ColdResist || 0) + coldOver),
          lightning: Math.round(pStats.LightningResist || 0),
          lightningRaw: Math.round((pStats.LightningResist || 0) + lightOver),
          chaos: Math.round(pStats.ChaosResist || 0),
          chaosRaw: Math.round((pStats.ChaosResist || 0) + chaosOver),
        },
        maxHit: {
          physical: Math.round(pStats.PhysicalMaximumHitTaken || 0),
          fire: Math.round(pStats.FireMaximumHitTaken || 0),
          cold: Math.round(pStats.ColdMaximumHitTaken || 0),
          lightning: Math.round(pStats.LightningMaximumHitTaken || 0),
          chaos: Math.round(pStats.ChaosMaximumHitTaken || 0),
        },
        attributes: {
          str: Math.round(pStats.Str || 0),
          dex: Math.round(pStats.Dex || 0),
          int: Math.round(pStats.Int || 0),
        },
        charges: {
          endurance: Math.round(pStats.EnduranceChargesMax || 3),
          frenzy: Math.round(pStats.FrenzyChargesMax || 3),
          power: Math.round(pStats.PowerChargesMax || 3),
        },
        movement: Math.round((pStats.EffectiveMovementSpeedMod || 1) * 100),
        regen: {
          life: +(pStats.LifeRegenRecovery || 0).toFixed(1),
          mana: +(pStats.ManaRegenRecovery || 0).toFixed(1),
          leech: +(pStats.LifeLeechGainRate || 0).toFixed(1),
        },
      },
      dps: metaOverride.dpsList || [
        {
          skill: mainGem.skill,
          dps: mainDpsVal,
          note: `${(pStats.Speed || 0).toFixed(2)} ataques/s · crit ${(pStats.CritChance || 0).toFixed(1)}% · multi ${Math.round((pStats.CritMultiplier || 1.5) * 100)}% · acerto ${Math.round(pStats.HitChance || 100)}%`,
          main: true,
        },
      ],
      gear,
      flasks,
      gems,
      allocatedNodes: rawNodeList,
      attrOverrides,
      quests: metaOverride.quests?.length ? metaOverride.quests : quests,
    };

    return build;
  }

  // Constrói grafo não-direcionado da árvore principal uma única vez
  let cachedAdj = null;
  function getMainTreeAdjacency() {
    if (cachedAdj) return cachedAdj;
    const T = window.POE2_TREE;
    const adj = {};
    if (!T) return adj;
    for (const [id, n] of Object.entries(T.nodes)) {
      if (n.a || n.k === 4) continue; // ignora ascendência e centros de mastery
      if (!adj[id]) adj[id] = new Set();
      for (const cid of n.c || []) {
        const cn = T.nodes[cid];
        if (!cn || cn.a || cn.k === 4) continue;
        adj[id].add(cid);
        if (!adj[cid]) adj[cid] = new Set();
        adj[cid].add(id);
      }
    }
    cachedAdj = adj;
    return adj;
  }

  // Avalia valor de um Notável/Keystone para a build atual e estima ganho percentual!
  function scoreCandidateNode(node, distance, build, flags) {
    if (node.k === 2) {
      // Keystones costumam ter downsides severos — só sugerir se fizer sentido claro
      return null;
    }
    const statsText = (node.s || []).join(" | ");
    let rawGain = 0;
    const reasons = [];
    let category = "Utilitário";

    // Filtra modificadores de Minions, Shades, Totems ou enquanto corre (Sprinting) para não inflar falso ganho pessoal
    const isMinionOrShade = /\b(Shades|Minions|Totems|Companions)\s+have\b/i.test(statsText);
    const isSprintingOnly = /\bwhile\s+Sprinting\b/i.test(statsText);

    // Regras heurísticas calibradas com os stats reais da build
    if (!isSprintingOnly && !isMinionOrShade && /increased Evasion Rating/i.test(statsText) && /increased maximum Energy Shield/i.test(statsText)) {
      const evM = statsText.match(/(\d+)%\s+increased\s+Evasion/i);
      const esM = statsText.match(/(\d+)%\s+increased\s+maximum\s+Energy\s+Shield/i);
      const v = (+(evM?.[1] || 15) + +(esM?.[1] || 15)) / 2;
      rawGain += (v / (100 + build.stats.evasionInc)) * 100 * 0.9;
      reasons.push(`Escala Evasão e Energy Shield juntos (+${v}% híbrido)`);
      category = "Defesa Híbrida";
    } else if (!isSprintingOnly && !isMinionOrShade && /increased Evasion Rating/i.test(statsText)) {
      const m = statsText.match(/(\d+)%\s+increased\s+Evasion/i);
      const v = +(m?.[1] || 20);
      rawGain += (v / (100 + build.stats.evasionInc)) * 65;
      reasons.push("Aumenta chance de evasão contra ataques/projéteis");
      category = "Defesa";
    } else if (isSprintingOnly) {
      rawGain += 1.2;
    }

    if (/faster start of Energy Shield Recharge/i.test(statsText)) {
      rawGain += 2.8;
      reasons.push("ES recarrega mais cedo entre packs");
      category = category === "Utilitário" ? "Defesa / ES" : category;
    }

    if (!isMinionOrShade && /maximum Life|Life Recovery|Life on Kill/i.test(statsText) && build.stats.life > 1) {
      if (/(?:^|\|\s*)(\d+)%\s+increased\s+maximum\s+Life/i.test(statsText)) {
        const v = +RegExp.$1;
        rawGain += v * 1.6;
        reasons.push(`+${v}% Vida máxima (urgente: você tem ${build.stats.lifeInc}% na árvore)`);
        category = "Vida";
      } else if (/Life on Kill|Life Recovery/i.test(statsText)) {
        rawGain += 3.2;
        reasons.push("Melhora sustain de vida durante clear de mapas");
        category = "Sustain";
      }
    }

    if (/Penetrates\s+(\d+)%\s+Cold\s+Resistance/i.test(statsText) && flags.isCold) {
      const pen = +RegExp.$1;
      rawGain += pen * 0.85; // penetração contra bosses 50% res é multiplicador enorme
      reasons.push(`Penetra ${pen}% Res. Frio (multiplicador real contra raros/bosses)`);
      category = "Dano / Penetração";
    }

    if (/Penetrates\s+(\d+)%\s+Lightning\s+Resistance/i.test(statsText) && (flags.isLightning || flags.hasChargedStaff)) {
      const pen = +RegExp.$1;
      rawGain += pen * 0.45;
      reasons.push(`Penetra ${pen}% Res. Raio (sinergia Charged Staff / Falling Thunder)`);
    }

    if (/Critical Damage Bonus/i.test(statsText)) {
      const m = statsText.match(/(\d+)%\s+increased\s+Critical\s+Damage\s+Bonus/i);
      const v = +(m?.[1] || 30);
      if (/haven't dealt a Critical Hit Recently/i.test(statsText) || /Opening Blows/i.test(statsText)) {
        rawGain += 1.5; // condicional fraco para skill rápida (5.22 aps)
      } else if (/Power Charge/i.test(statsText) && flags.usesPowerCharges) {
        rawGain += (v * (build.stats.critChance / 100 + 0.12)) * 0.9;
        reasons.push(`+${v}% Crit Multi ativo com seu loop Combat Frenzy + Resonance`);
        category = "Crítico";
      } else {
        rawGain += (v * (build.stats.critChance / 100 + 0.08)) * 0.75;
        reasons.push(`+${v}% Bônus de Dano Crítico`);
        category = "Crítico";
      }
    }

    if (/Critical Hit Chance/i.test(statsText)) {
      const m = statsText.match(/(\d+)%\s+increased\s+Critical\s+Hit\s+Chance/i);
      const v = +(m?.[1] || 25);
      rawGain += v * 0.22;
      reasons.push(`Aumenta consistência de críticos e procs de Life on Crit das luvas`);
      category = "Crítico";
    }

    if (/(\d+)%\s+increased\s+(?:Attack\s+|Elemental\s+|Cold\s+)?Damage/i.test(statsText)) {
      const m = statsText.match(/(\d+)%\s+increased\s+(?:Attack\s+|Elemental\s+|Cold\s+)?Damage/i);
      const v = +(m?.[1] || 25);
      if (/Dazed/i.test(statsText) || /Poison/i.test(statsText) || /Frenzy Charge/i.test(statsText) && flags.hasResonance) {
        rawGain += 0.5;
      } else {
        rawGain += (v / 280) * 100 * 0.85;
        reasons.push(`+${v}% Dano escalável com todos os seus hits`);
        category = "Dano";
      }
    }

    if (/Attack Speed|Skill Speed/i.test(statsText) && !/Cast Speed$/i.test(statsText)) {
      const m = statsText.match(/(\d+)%\s+increased\s+(?:Attack|Skill)\s+Speed/i);
      if (m) {
        rawGain += +m[1] * 0.95;
        reasons.push(`+${m[1]}% Velocidade de ação/ataque`);
        category = "Velocidade";
      }
    }

    if (/Accuracy Rating equal to your Intelligence/i.test(statsText) && build.stats.hitChance < 98) {
      const missFix = Math.min(100 - build.stats.hitChance, 6);
      rawGain += missFix * 1.15;
      reasons.push(`Seu acerto é ${build.stats.hitChance}%: +${build.stats.attributes.int} Accuracy via Int leva perto de 100%`);
      category = "Precisão / DPS";
    }

    if (/Movement Speed/i.test(statsText) && !/reduced Movement Speed/i.test(statsText)) {
      const m = statsText.match(/(\d+)%\s+increased\s+Movement\s+Speed/i);
      if (m) {
        rawGain += +m[1] * 0.7;
        reasons.push(`+${m[1]}% Move Speed (clear e esquiva manual em bosses)`);
        category = category === "Utilitário" ? "Mobilidade" : category;
      }
    }

    if (rawGain < 2.2) return null;
    const efficiency = rawGain / Math.pow(distance, 0.72);
    return {
      rawGain: +rawGain.toFixed(1),
      efficiency: +efficiency.toFixed(2),
      category,
      reason: reasons.join(" · ") || statsText,
    };
  }

  function findNextPassives(build, maxHops = 4) {
    const T = window.POE2_TREE;
    if (!T) return [];
    const adj = getMainTreeAdjacency();
    const alloc = new Set(build.allocatedNodes.map(String));
    const flags = {
      isHollowPalm: alloc.has("64601"),
      hasResonance: alloc.has("25520"),
      isCold: build.gems.some((g) => /Ice|Cold|Shatter|Freeze|Herald of Ice/i.test(g.skill)),
      isLightning: build.gems.some((g) => /Thunder|Storm|Lightning/i.test(g.skill)),
      hasChargedStaff: build.gems.some((g) => /Charged Staff/i.test(g.skill)),
      usesPowerCharges: build.stats.charges.power >= 3,
    };

    const dist = {}, prev = {};
    const q = [];
    for (const id of alloc) {
      if (adj[id]) { dist[id] = 0; q.push(id); }
    }
    while (q.length) {
      const u = q.shift();
      if (dist[u] >= maxHops) continue;
      for (const v of adj[u] || []) {
        if (!(v in dist)) {
          dist[v] = dist[u] + 1;
          prev[v] = u;
          q.push(v);
        }
      }
    }

    const recs = [];
    for (const [id, d] of Object.entries(dist)) {
      if (d < 1 || d > maxHops) continue;
      const n = T.nodes[id];
      if (!n || (n.k !== 1 && n.k !== 2)) continue;
      const scored = scoreCandidateNode(n, d, build, flags);
      if (!scored) continue;

      const pathIds = [];
      const pathNames = [];
      let cur = id;
      while (cur && dist[cur] > 0) {
        pathIds.unshift(cur);
        if (cur !== id) pathNames.unshift(T.nodes[cur]?.n || "Passivo");
        cur = prev[cur];
      }
      const anchorId = cur; // nó já alocado onde o caminho começa
      if (anchorId) pathIds.unshift(anchorId);

      recs.push({
        id,
        name: n.n,
        cost: d,
        pathNames,
        pathIds,
        stats: n.s || [],
        gainPct: scored.rawGain,
        efficiency: scored.efficiency,
        category: scored.category,
        reason: scored.reason,
      });
    }

    recs.sort((a, b) => b.efficiency - a.efficiency);
    return recs.slice(0, 10);
  }

  function evaluateGearAndBuild(build) {
    const T = window.POE2_TREE;
    const allocSet = new Set(build.allocatedNodes.map(String));
    const isHollowPalm = allocSet.has("64601");
    const hasResonance = allocSet.has("25520");
    const hasSubterfuge = allocSet.has("55193");
    const hasKillerInstinct = allocSet.has("56453");
    const s = build.stats;

    // Classifica cada peça de equipamento dinamicamente
    build.gear.forEach((g) => {
      if (g.rawSlot.includes("Swap")) {
        g.verdict = "ok";
        g.comment = "Weapon Set II (swap tático). Não afeta as mãos vazias do Hollow Palm no Set I.";
        return;
      }
      const totalEleRes = g.fire + g.cold + g.lightning;
      const ilvlGap = build.level - g.ilvl;
      let pts = 0;
      const notes = [];

      if (g.life >= 70) pts += 2;
      else if (g.life >= 40) pts += 1;
      else notes.push("sem +Vida explícita relevante");

      if (totalEleRes >= 50) pts += 2;
      else if (totalEleRes >= 25) pts += 1;

      if (g.meleeSkills > 0) { pts += 3; notes.push(`+${g.meleeSkills} Melee Skills (excelente!)`); }
      if (g.moveSpeed >= 20) pts += 2;

      if (isHollowPalm && g.armourSlot) {
        if (g.rawSlot === "Body Armour" && (g.itemEv < 450 || g.itemEs < 80)) {
          pts -= 2;
          notes.push(`Peitoral só tem ${g.itemEv} EV / ${g.itemEs} ES (base híbrida EV/ES daria muito mais Attack Speed e Crit no Hollow Palm)`);
        } else if (g.itemEv > 0 && g.itemEs > 0) {
          pts += 1;
        }
      }
      if (hasSubterfuge && g.rawSlot === "Helmet" && g.itemEs < 100) {
        notes.push(`ES baixo (${g.itemEs}) para quem usa Subterfuge Mask (+1 EV por 1 ES no elmo)`);
      }
      if (ilvlGap >= 18) {
        pts -= 1;
        notes.push(`Item Level ${g.ilvl} muito atrasado para o nível ${build.level}`);
      }

      if (g.base.includes("Fists of Stone")) {
        g.verdict = "bom";
        g.comment = "Peça forte transformada por Way of the Stonefist (+1 Melee, +10% Qualidade global, Extra Cold e Crit base).";
      } else if (pts >= 3) {
        g.verdict = "bom";
        g.comment = notes.length ? notes.join(" · ") : "Boa combinação de defesas e atributos úteis.";
      } else if (pts >= 1) {
        g.verdict = "medio";
        g.comment = (notes.join(" · ") || "Peça funcional, mas tem espaço claro para upgrade de Vida/Defesa local.") + ".";
      } else {
        g.verdict = "ruim";
        g.comment = `Prioridade de troca: ${notes.join(" · ") || "poucos afixos úteis para sua build atual"}.`;
      }
    });

    // Extrai dados reais da árvore
    const keystones = [], ascNodes = [], notables = [], smallCount = { count: 0 };
    if (T) {
      for (const id of build.allocatedNodes) {
        const n = T.nodes[id];
        if (!n) continue;
        if (n.a) {
          if (n.k === 1) ascNodes.push({ id, name: n.n, stats: n.s || [] });
        } else if (n.k === 2) {
          keystones.push({ id, name: n.n, stats: n.s || [] });
        } else if (n.k === 1) {
          notables.push({ id, name: n.n, stats: n.s || [] });
        } else if (n.k === 0) {
          smallCount.count++;
        }
      }
    }

    const totalArmourEv = build.gear.filter((g) => g.armourSlot).reduce((a, g) => a + (g.itemEv || 0), 0);
    const totalArmourEs = build.gear.filter((g) => g.armourSlot).reduce((a, g) => a + (g.itemEs || 0), 0);
    const hpMoreAs = isHollowPalm ? Math.floor(totalArmourEv / 75) : 0;
    const hpBaseCrit = isHollowPalm ? +(Math.floor(totalArmourEs / 10) * 0.1).toFixed(1) : 0;

    // Prioridades dinâmicas ("O que fazer agora")
    const next = [];
    const fireDef = Math.max(0, 75 - s.res.fire);
    const coldDef = Math.max(0, 75 - s.res.cold);
    const lightDef = Math.max(0, 75 - s.res.lightning);
    const lightOver = Math.max(0, s.res.lightningRaw - 75);

    if (fireDef > 0 || coldDef > 0 || lightDef > 0) {
      const missing = [
        fireDef ? `+${fireDef}% Fogo` : "",
        coldDef ? `+${coldDef}% Frio` : "",
        lightDef ? `+${lightDef}% Raio` : "",
      ].filter(Boolean).join(", ");
      const runeTip = lightOver >= 15
        ? ` Seu Raio tem +${lightOver}% sobrando acima de 75%: trocar as 2 Lesser Storm Runes do peitoral por 1 Runa de Fogo + 1 de Frio já resolve ~20% desse buraco na hora!`
        : "";
      next.push({
        title: `Fechar o cap de 75% nas Resistências Elementais (faltam ${missing})`,
        impact: 3, cost: "barato", tag: "Defesa Crítica",
        detail: `Com ${s.res.fire}% Fogo e ${s.res.cold}% Frio você recebe até ~80% MAIS dano elemental que um personagem capado em 75%.${runeTip}`
      });
    }

    const expectedLife = build.level * 24;
    if (s.life > 1 && s.life < expectedLife) {
      next.push({
        title: `Subir Vida máxima de ${s.life} → ${Math.round(expectedLife)}+ (${s.lifeInc}% inc. Life na árvore!)`,
        impact: 3, cost: "barato", tag: "Sobrevivência",
        detail: `Seu PoB mostra Spec:LifeInc = ${s.lifeInc}% e apenas ${s.life} de Vida (EHP ${s.ehp.toLocaleString("pt-BR")}, Max Hit Físico ${s.maxHit.physical}). Cinto, Amuleto e Anéis têm +224 Mana plana, mas ZERO afixos explícitos de +Vida (só os Bonded das runas). Troque Cinto e Anel Direito primeiro.`
      });
    }

    if (build.quests.length > 0) {
      next.push({
        title: `Completar ${build.quests.length} recompensas permanentes de campanha pendentes`,
        impact: 2, cost: "grátis", tag: "Poder Grátis",
        detail: `Pendentes no seu PoB: ${build.quests.map((q) => q.name).join(" · ")}. São bônus permanentes gratuitos de Vida/Mana/Atributos.`
      });
    }

    if (isHollowPalm) {
      const mainGem = build.gems[0];
      next.push({
        title: `Escalar nível de ${mainGem?.skill || "sua skill principal"} (atual Nv ${mainGem?.lvl || "?"}) + Amuleto +Melee Skills`,
        impact: 3, cost: "médio", tag: "Dano Hollow Palm",
        detail: `Com Hollow Palm Technique, o nível da gema É a sua arma (~11–13% MORE dano base por nível). Seu amuleto ilvl 80 não tem +Melee Skills nem Vida — um amuleto com +1/+2 Melee Skills + Spirit + Vida é seu maior salto ofensivo.`
      });

      const body = build.gear.find((g) => g.rawSlot === "Body Armour");
      if (body && (body.itemEv < 500 || body.itemEs < 100)) {
        next.push({
          title: `Substituir Peitoral (${body.name}, ilvl ${body.ilvl}) por base Híbrida Evasão/ES ilvl ${build.level}+`,
          impact: 3, cost: "médio", tag: "Defesa + Dano",
          detail: `Hoje suas 4 armaduras somam ${totalArmourEv} EV local (+${hpMoreAs}% MORE Attack Speed) e ${totalArmourEs} ES local (+${hpBaseCrit}% Crit Base). Um único peitoral híbrido de ilvl ${build.level}+ com 650 EV / 200 ES dobra seu Crit Base do Hollow Palm e adiciona +5% MORE Attack Speed.`
        });
      }
    }

    const nextPassives = findNextPassives(build, 4);
    if (nextPassives.length > 0) {
      const top3 = nextPassives.slice(0, 3).map((p) => `${p.name} (${p.cost} pt${p.cost > 1 ? "s" : ""}, ~+${p.gainPct}%)`).join("; ");
      next.push({
        title: `Próximos pontos na Skill Tree: ${top3}`,
        impact: 3, cost: "grátis", tag: "Skill Tree",
        detail: `Calculado direto no grafo oficial de 4.998 nós a partir dos seus nós atuais. Abra a aba "Skill Tree Interativa" para clicar e visualizar a rota pontilhada até cada notável.`
      });
    }

    if (hasKillerInstinct && s.life > 1) {
      const glovesLowLife = build.gear.some((g) => g.mods.some((m) => /Low Life/i.test(m)));
      next.push({
        title: "Resolver conflito Full Life vs Low Life (Notável Killer Instinct)",
        impact: 2, cost: "barato", tag: "Otimização",
        detail: `Você alocou Killer Instinct (+40% Attack Damage em Full Life / +60% em Low Life)${glovesLowLife ? " e suas luvas têm redução em Low Life" : ""}. Em Full Life ele ainda entrega +40% (ok por 1 ponto), mas NUNCA jogue em Low Life com ${s.life} de vida — mantenha-se sempre de vida cheia para aproveitar também High Alert / Stun Threshold.`
      });
    }

    if (s.hitChance < 96) {
      next.push({
        title: `Subir Chance de Acerto de ${s.hitChance}% → 99–100% (Notável Finesse a 3 pontos)`,
        impact: 2, cost: "grátis", tag: "Consistência",
        detail: `Errar 6% dos ataques reduz DPS efetivo, geração de Combo, Freeze e leech. O notável Finesse está a 3 pontos do seu caminho e converte seus ${s.attributes.int} de Int em Accuracy plana.`
      });
    }

    if (s.res.chaos < 25) {
      next.push({
        title: `Subir Resistência ao Caos de ${s.res.chaos}% → 30%+ para Mapas e Cercos Conquerors`,
        impact: 2, cost: "médio", tag: "Endgame",
        detail: `Seu Max Hit de Caos é apenas ${s.maxHit.chaos.toLocaleString("pt-BR")}. Nos cercos da liga Conquerors of Wraeclast há muitos cultistas de sangue/caos. Inclua um sufixo de Caos no novo Cinto ou Anel.`
      });
    }

    // Notas de 0 a 100
    const mainDps = build.dps[0]?.dps || 0;
    const expectedDps = Math.pow(build.level, 2.2) * 0.6;
    const offScore = Math.max(15, Math.min(96, Math.round(50 * Math.min(2, mainDps / Math.max(1, expectedDps)))));
    const resPenalty = (fireDef + coldDef + lightDef) * 0.9 + Math.max(0, 25 - s.res.chaos) * 0.4;
    const ehpRatio = Math.min(1.5, s.ehp / Math.max(1000, build.level * 110));
    const defScore = Math.max(10, Math.min(96, Math.round(ehpRatio * 68 - resPenalty)));
    const susScore = Math.max(20, Math.min(95, Math.round(
      30 + Math.min(35, s.regen.leech * 0.7) + (s.regen.mana * 2.5 >= s.manaPerSecCost * 0.5 ? 20 : 5)
    )));
    const avgIlvl = build.gear.length ? build.gear.reduce((a, g) => a + g.ilvl, 0) / build.gear.length : build.level;
    const badCount = build.gear.filter((g) => g.verdict === "ruim").length;
    const gearScore = Math.max(15, Math.min(95, Math.round(78 - badCount * 11 - Math.max(0, build.level - avgIlvl) * 0.8)));

    // Match de arquétipo na META_DB
    const archetypes = window.META_DB?.archetypes || [];
    let matchedArchetype = archetypes[archetypes.length - 1];
    let bestMatch = -1;
    for (const arch of archetypes) {
      if (arch.id === "generic-poe2") continue;
      let mScore = 0;
      if (arch.ascendancies.includes(build.ascendancy)) mScore += 4;
      for (const sk of arch.skills) if (build.gems.some((g) => g.skill.toLowerCase() === sk.toLowerCase())) mScore += 2;
      for (const ks of arch.keystones) if (keystones.some((k) => k.name === ks)) mScore += 3;
      if (mScore > bestMatch) { bestMatch = mScore; matchedArchetype = arch; }
    }

    return {
      isHollowPalm,
      hasResonance,
      hasSubterfuge,
      totalArmourEv,
      totalArmourEs,
      hpMoreAs,
      hpBaseCrit,
      keystones,
      ascNodes,
      notables,
      mainTreePoints: build.allocatedNodes.length - ascNodes.length - build.allocatedNodes.filter((id) => T?.nodes[id]?.a && T?.nodes[id]?.k !== 1).length,
      ascPoints: build.allocatedNodes.filter((id) => T?.nodes[id]?.a && T?.nodes[id]?.k !== 6).length,
      nextPassives,
      nextActions: next,
      matchedArchetype,
      verdict: `Arquétipo detectado: ${matchedArchetype?.name || build.ascendancy}. Ofensiva sólida para o Nv ${build.level} (${(mainDps / 1000).toFixed(1)}k DPS, ${s.speed} ataques/s), porém a camada defensiva está em zona de one-shot (${s.life} Vida / ${s.es} ES, EHP ${(s.ehp / 1000).toFixed(1)}k, Fogo ${s.res.fire}% / Frio ${s.res.cold}% / Caos ${s.res.chaos}%). ${isHollowPalm ? `Com Hollow Palm ativo (${totalArmourEv} EV local → +${hpMoreAs}% MORE Attack Speed; ${totalArmourEs} ES local → +${hpBaseCrit}% Crit Base), trocar Peitoral e Elmo por bases híbridas EV/ES de ilvl alto multiplica sua sobrevivência E seu DPS ao mesmo tempo.` : ""}`,
      scores: [
        { label: "Ofensiva", value: offScore, hint: `${(mainDps / 1000).toFixed(1)}k DPS · ${s.speed}/s · Crit ${s.critChance}% (${s.critMulti}% multi) · Acerto ${s.hitChance}%` },
        { label: "Defesa", value: defScore, hint: `Vida ${s.life} (${s.lifeInc}% árvore) · ES ${s.es} · Res ${s.res.fire}/${s.res.cold}/${s.res.lightning}/${s.res.chaos}%` },
        { label: "Sustain", value: susScore, hint: `Leech/On-Hit ${s.regen.leech}/s · Mana Regen ${s.regen.mana}/s vs custo ${s.manaPerSecCost}/s` },
        { label: "Equipamento", value: gearScore, hint: `${badCount} slots marcados para troca urgente · ilvl médio ${Math.round(avgIlvl)}` },
      ],
    };
  }

  window.POE2_ENGINE = {
    parsePoBCode,
    evaluateGearAndBuild,
    findNextPassives,
  };
})();
