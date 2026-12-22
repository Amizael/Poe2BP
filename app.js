(async () => {
  window.__POE2BP_JS_ERRORS__ = [];
  window.__POE2BP_GEMINI_CALLS__ = 0;
  window.addEventListener("error", (ev) => {
    window.__POE2BP_JS_ERRORS__.push(String(ev.message || ev.error || "Unknown JS error"));
  });
  window.addEventListener("unhandledrejection", (ev) => {
    window.__POE2BP_JS_ERRORS__.push(String(ev.reason || "Unhandled promise rejection"));
  });

  const DESKTOP = window.__POE2BP_DESKTOP__ || null;
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => {
    const val = Number(n || 0);
    if (val >= 1000000) return (val / 1000000).toFixed(2).replace(".00", "") + "M";
    if (val >= 1000) return (val / 1000).toFixed(1).replace(".0", "") + "k";
    return String(Math.round(val));
  };
  const RES_CAP = 75;
  const RES_META = [
    ["fire", "Fogo", "var(--fire)"],
    ["cold", "Frio", "var(--cold)"],
    ["lightning", "Raio", "var(--lightning)"],
    ["chaos", "Caos", "var(--chaos)"],
  ];
  const stars = (n) => "★".repeat(Math.max(1, Math.min(3, n))) + "☆".repeat(3 - Math.max(1, Math.min(3, n)));
  const scoreColor = (v) => v >= 65 ? "var(--good)" : v >= 40 ? "var(--warn)" : "var(--bad)";
  const verdictPill = { bom: ["good", "Bom"], ok: ["good", "OK"], medio: ["warn", "Upgrade médio"], ruim: ["bad", "Trocar"] };

  const SAVED_KEY = "poe2bp-saved-builds-v1";
  let savedBuilds = JSON.parse(localStorage.getItem(SAVED_KEY) || "[]");
  let localPobBuilds = [];
  let healthInfo = null;
  let rawParsedBuild = null;
  let currentBuild = null;
  let currentAnalysis = null;
  let currentEnginePayload = null;
  let treeController = null;
  let activeViewMode = "boss"; // "boss" | "clear" | "compare"
  let includeLineageSupports = false;
  let lastTradePicksState = { gen: -1, profile: "", slot: "", budget: "", objective: "balanced", data: null, loading: false, error: "" };
  let lastEvalItemState = { slot: "Ring 1", profile: "boss", price: "", text: "", result: null, error: "" };

  const BOSS_OVERRIDE_CATALOG = [
    ["frenzy_sustained_on_boss", "Frenzy no Boss (Swap/Unique)"],
    ["power_sustained_on_boss", "Power Charges no Boss"],
    ["enemy_frozen_for_snipe", "Inimigo Congelado (Snipe)"],
    ["enemy_ignited_via_swap", "Inimigo Ignited (Swap)"],
    ["cold_exposure", "Cold Exposure"],
    ["flasks_active_on_boss", "Frascos Ativos"],
  ];

  const EQUIP_SLOT_OPTIONS = [
    "Weapon 1", "Weapon 2", "Helmet", "Body Armour", "Gloves", "Boots", "Amulet", "Ring 1", "Ring 2", "Belt",
  ];

  const SAMPLE_CTRLC_ITEMS = {
    "Ring 1": `Item Class: Rings\nRarity: Rare\nVortex Loop\nRuby Ring\n--------\nItem Level: 79\n--------\n+26% to Fire Resistance (implicit)\n--------\n+88 to maximum Life\n+31% to Cold Resistance\n+29% to Lightning Resistance\n+19% to Chaos Resistance\n+24 to Dexterity`,
    "Ring 2": `Item Class: Rings\nRarity: Rare\nStorm Circle\nTopaz Ring\n--------\nItem Level: 79\n--------\n+27% to Lightning Resistance (implicit)\n--------\n+84 to maximum Life\n+32% to Fire Resistance\n+28% to Cold Resistance\n+17% to Chaos Resistance`,
    "Amulet": `Item Class: Amulets\nRarity: Rare\nSoul Pendant\nSolar Amulet\n--------\nItem Level: 81\n--------\n+15 to Spirit (implicit)\n--------\n+2 to Level of all Projectile Skills\n+85 to maximum Life\n+35 to Spirit\n+26% to All Elemental Resistances`,
    "Belt": `Item Class: Belts\nRarity: Rare\nGolem Bind\nHeavy Belt\n--------\nItem Level: 80\n--------\n+28 to Strength (implicit)\n--------\n+105 to maximum Life\n+35% to Fire Resistance\n+33% to Cold Resistance\n+21% to Chaos Resistance`,
    "Body Armour": `Item Class: Body Armours\nRarity: Rare\nPhantom Shroud\nExpert Waxed Jacket\n--------\nItem Level: 82\n--------\nEvasion Rating: 760\nEnergy Shield: 245\n--------\n+118 to maximum Life\n+42 to Spirit\n+32% to Cold Resistance\n+30% to Lightning Resistance`,
    default: `Item Class: Boots\nRarity: Rare\nGale Stride\nExpert Lizardscale Boots\n--------\nItem Level: 80\n--------\nEvasion Rating: 310\n--------\n35% increased Movement Speed\n+92 to maximum Life\n+31% to Fire Resistance\n+29% to Cold Resistance`,
  };

  async function apiFetch(path, options = {}) {
    if (!DESKTOP || !DESKTOP.token) {
      throw new Error("API local indisponível no modo estático.");
    }
    if (path.startsWith("/api/chat") || path.startsWith("/api/config/test")) {
      window.__POE2BP_GEMINI_CALLS__ = (window.__POE2BP_GEMINI_CALLS__ || 0) + 1;
    }
    const base = DESKTOP.apiBase || "";
    const headers = {
      "X-Poe2BP-Token": DESKTOP.token,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    };
    const resp = await fetch(base + path, { ...options, headers });
    if (!resp.ok) {
      let detail = `HTTP ${resp.status}`;
      try {
        const errJson = await resp.json();
        if (errJson?.detail) detail = errJson.detail;
      } catch (_) {}
      throw new Error(detail);
    }
    return resp.json();
  }

  function updateEngineStatusPill(info, busyText = "") {
    const pill = $("#desktop-engine-status");
    if (!pill) return;
    if (!DESKTOP) {
      pill.className = "pill warn";
      pill.textContent = "Modo Web Offline (Heurístico)";
      return;
    }
    if (busyText) {
      pill.className = "pill gold";
      pill.textContent = busyText;
      return;
    }
    if (!info) {
      pill.className = "pill";
      pill.textContent = "Conectando ao motor local…";
      return;
    }
    if (info.bootstrap_status === "error") {
      pill.className = "pill bad";
      pill.textContent = "Erro PoB2: verifique cache";
      pill.title = info.bootstrap_message || "";
      return;
    }
    if (!info.pob2_ready || info.bootstrap_status === "bootstrapping" || info.bootstrap_status === "warming") {
      pill.className = "pill gold";
      pill.textContent = info.bootstrap_status === "bootstrapping"
        ? "Baixando runtime PoB2…"
        : "Aquecendo LuaJIT PoB2 1.0…";
      pill.title = info.bootstrap_message || "";
      return;
    }
    pill.className = "pill good";
    pill.textContent = `✓ PoB2 ${info.patch} · poe2brain v${info.poe2brain_version}`;
    pill.title = info.attribution || "";
  }

  async function pollDesktopHealth() {
    if (!DESKTOP) {
      updateEngineStatusPill(null);
      return;
    }
    try {
      const base = DESKTOP.apiBase || "";
      const resp = await fetch(base + "/api/health");
      if (resp.ok) {
        healthInfo = await resp.json();
        updateEngineStatusPill(healthInfo);
        if (!healthInfo.pob2_warmed_up && healthInfo.bootstrap_status !== "error") {
          setTimeout(pollDesktopHealth, 1500);
        }
      }
    } catch (_) {
      updateEngineStatusPill(null);
    }
  }

  async function loadDesktopLists() {
    if (!DESKTOP) return;
    try {
      const [localRes, savedRes] = await Promise.all([
        apiFetch("/api/local-builds"),
        apiFetch("/api/saved-builds"),
      ]);
      localPobBuilds = localRes?.builds || [];
      if (Array.isArray(savedRes?.builds) && savedRes.builds.length > 0) {
        const seen = new Set(savedRes.builds.map((b) => b.id));
        const merged = [...savedRes.builds, ...savedBuilds.filter((b) => !seen.has(b.id))].slice(0, 25);
        savedBuilds = merged;
        localStorage.setItem(SAVED_KEY, JSON.stringify(savedBuilds));
        refreshSavedDropdown();
      }
      if (currentBuild && $("#p-pob")?.innerHTML) {
        renderPoBPanel(currentBuild);
      }
    } catch (_) {}
  }

  // ---------- Navegação por Abas ----------
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const panels = [...document.querySelectorAll('[role="tabpanel"]')];
  function selectTab(tab, focus = true) {
    if (!tab) return;
    tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute("aria-selected", on);
      t.tabIndex = on ? 0 : -1;
    });
    panels.forEach((p) => {
      const on = p.getAttribute("aria-labelledby") === tab.id;
      p.hidden = !on;
      on ? p.setAttribute("tabindex", "0") : p.removeAttribute("tabindex");
    });
    if (focus) tab.focus();
    history.replaceState(null, "", "#" + tab.id.replace("tab-", ""));
    if (tab.id === "tab-tree" && treeController) {
      requestAnimationFrame(() => treeController.refreshSize());
    }
    if (tab.id === "tab-roadmap" && DESKTOP && currentEnginePayload) {
      ensureDefaultTradePicks();
    }
  }
  tabs.forEach((t) => t.addEventListener("click", () => selectTab(t)));
  $(".tablist").addEventListener("keydown", (e) => {
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    const map = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
    let n = null;
    if (e.key in map) n = (i + map[e.key] + tabs.length) % tabs.length;
    if (e.key === "Home") n = 0;
    if (e.key === "End") n = tabs.length - 1;
    if (n !== null) { e.preventDefault(); selectTab(tabs[n]); }
  });

  $("#open-import-btn").addEventListener("click", () => selectTab($("#tab-pob")));

  document.addEventListener("click", (e) => {
    const go = e.target.closest("[data-goto]");
    if (go) selectTab($("#tab-" + go.dataset.goto));
  });

  // ---------- Helpers ----------
  function resBars(res) {
    return RES_META.map(([k, label, color]) => {
      const overcapVal = res[k + "Overcap"];
      const rawKey = k + "Raw";
      const v = Math.min(res[k] ?? 0, k === "chaos" && res.chaosImmune ? 100 : RES_CAP);
      const raw = res[rawKey] !== undefined ? res[rawKey] : v + Math.max(0, overcapVal || 0);
      const effOver = overcapVal !== undefined ? Math.round(overcapVal) : (raw - RES_CAP);
      let overBadge = "";
      if (k === "chaos" && res.chaosImmune) {
        overBadge = ` <span class="pill good">Chaos Inoculation (Imune)</span>`;
      } else if (k !== "chaos" && v >= RES_CAP) {
        const cls = effOver < 30 ? "warn" : "good";
        overBadge = ` <span class="pill ${cls}">Overcap ${effOver >= 0 ? "+" : ""}${effOver}%${effOver < 30 ? " (risco Exposure)" : ""}</span>`;
      } else if (effOver > 0) {
        overBadge = ` <span class="pill good">+${effOver}% acima do cap</span>`;
      }
      const state = (k === "chaos" && res.chaosImmune)
        ? "good"
        : k === "chaos"
        ? (v >= 30 ? "good" : v >= 0 ? "warn" : "bad")
        : v >= RES_CAP ? "good" : "bad";
      const barPct = (k === "chaos" && res.chaosImmune) ? 100 : Math.min(100, (Math.max(0, v) / RES_CAP) * 100);
      return `<div class="res-row">
        <span>${label}</span>
        <div class="bar" role="img" aria-label="${label} ${v}%"><span style="width:${barPct}%;background:${color}"></span></div>
        <span class="val" style="color:var(--${state === "good" ? "good" : state === "warn" ? "warn" : "bad"})">${k === "chaos" && res.chaosImmune ? "CI" : v + "%"}</span>
      </div>${overBadge ? `<div class="muted" style="font-size:.78rem;text-align:end">${overBadge}</div>` : ""}`;
    }).join("");
  }

  function resolveFullTreePath(rawPathIds, targetNodeId, allocatedSet) {
    const T = window.POE2_TREE;
    const targetStr = String(targetNodeId);
    let ids = (rawPathIds || []).map(String).filter((id) => !allocatedSet.has(id));
    if (!ids.length && targetStr) ids = [targetStr];
    if (ids.length > 1 && ids[0] === targetStr && ids[ids.length - 1] !== targetStr) {
      ids = [...ids].reverse();
    }
    if (T && ids.length > 0) {
      const firstNode = T.nodes[ids[0]];
      let anchor = null;
      for (const cid of firstNode?.c || []) {
        const cStr = String(cid);
        if (allocatedSet.has(cStr)) {
          anchor = cStr;
          break;
        }
      }
      if (!anchor) {
        // Check reverse neighbor links in case edges in tree-data are one-way
        for (const allocId of allocatedSet) {
          const an = T.nodes[allocId];
          if (an?.c?.some((cid) => String(cid) === ids[0])) {
            anchor = allocId;
            break;
          }
        }
      }
      if (anchor) ids.unshift(anchor);
    }
    return ids;
  }

  function convertPobNodesToViewerList(pobNodes, allocatedSet, modeLabel = "DPS") {
    const T = window.POE2_TREE;
    return (pobNodes || []).map((n) => {
      const fullPath = resolveFullTreePath(n.path_node_ids, n.node_id, allocatedSet);
      const viaNames = fullPath
        .filter((id) => !allocatedSet.has(id) && id !== String(n.node_id))
        .map((id) => T?.nodes[id]?.n || "Passivo");
      const anointTxt = n.anoint_emotions?.length
        ? `Anoint: ${n.anoint_emotions.join(" + ")}`
        : "";
      return {
        id: String(n.node_id),
        name: n.name,
        cost: n.path_dist || 1,
        pathNames: viaNames,
        pathIds: fullPath,
        stats: n.stats || [],
        gainPct: Number(n.full_path_pct || 0),
        perPointPct: Number(n.per_point_pct || 0),
        efficiency: Number(n.per_point_pct || n.full_path_pct || 0),
        category: modeLabel,
        anointEmotions: n.anoint_emotions || [],
        reason: [
          anointTxt,
          `+${Number(n.per_point_pct || 0).toFixed(2)}% ${modeLabel}/pt`,
          ...(n.stats || []).slice(0, 2),
        ].filter(Boolean).join(" · "),
      };
    });
  }

  function applyEnginePayload(baseBuild, baseAnalysis, payload) {
    if (!payload) return { build: baseBuild, analysis: baseAnalysis };
    const effectiveMode = activeViewMode === "clear" ? "clear" : "boss";
    payload.active_profile = effectiveMode;
    const activeKey = effectiveMode;
    const prof = payload.profiles?.[activeKey] || payload.profiles?.boss;
    const clearProf = payload.profiles?.clear || prof;
    const bossProf = payload.profiles?.boss || prof;
    const rawProf = payload.profiles?.raw || prof;
    const aud = payload.audit || {};
    const charMeta = payload.character || {};

    const C = {
      ...baseBuild,
      name: charMeta.name || baseBuild.name,
      className: charMeta.class_name || prof.class_name || baseBuild.className,
      ascendancy: charMeta.ascendancy || prof.ascendancy_name || baseBuild.ascendancy,
      level: charMeta.level || prof.level || baseBuild.level,
      league: charMeta.league || baseBuild.league,
      source: charMeta.source_url || baseBuild.source,
      pobCode: payload.pob_code || baseBuild.pobCode,
      enginePayload: payload,
      stats: {
        ...baseBuild.stats,
        life: prof.life,
        es: prof.es,
        mana: prof.mana,
        manaCost: prof.mana_cost,
        manaPerSecCost: prof.mana_per_sec_cost,
        manaNetSustain: prof.mana_net_sustain,
        manaSustainable: prof.mana_sustainable,
        spirit: prof.spirit_total,
        spiritReserved: prof.spirit_reserved,
        spiritUnreserved: prof.spirit_unreserved,
        armour: prof.armour,
        physDrPct: prof.phys_dr_pct,
        evasion: prof.evasion,
        evadeChance: prof.evade_chance,
        deflectChance: prof.deflect_chance,
        blockChance: prof.block_chance,
        ehp: prof.ehp,
        speed: prof.speed,
        critChance: prof.crit_chance,
        critMulti: prof.crit_multi,
        hitChance: prof.hit_chance,
        avgHit: prof.avg_hit,
        movement: prof.movement_pct,
        itemRarityPct: prof.item_rarity_pct,
        res: { ...baseBuild.stats.res, ...prof.res },
        maxHit: { ...baseBuild.stats.max_hit, ...prof.max_hit },
        attributes: { ...baseBuild.stats.attributes, ...prof.attributes },
        regen: { ...baseBuild.stats.regen, ...prof.regen },
      },
      quests: (aud.unselected_quest_rewards || []).map((q) => ({
        name: q.name,
        reward: q.reward,
        done: false,
      })),
    };

    // Build deterministic DPS table across Clear, Pinnacle Boss & Raw Tooltip
    const dpsRows = [
      {
        skill: `${bossProf.main_skill} (Pinnacle Boss / Single-Target)`,
        dps: bossProf.dps,
        note: `${bossProf.speed}/s · crit ${bossProf.crit_chance}% (${bossProf.crit_multi}% multi) · acerto ${bossProf.hit_chance}% · mana ${bossProf.mana_net_sustain >= 0 ? "+" : ""}${bossProf.mana_net_sustain}/s`,
        main: activeKey === "boss",
      },
      {
        skill: `${clearProf.main_skill} (Mapa / Clear)`,
        dps: clearProf.dps,
        note: `${clearProf.speed}/s · crit ${clearProf.crit_chance}% (${clearProf.crit_multi}% multi) · acerto ${clearProf.hit_chance}% · mana ${clearProf.mana_net_sustain >= 0 ? "+" : ""}${clearProf.mana_net_sustain}/s`,
        main: activeKey === "clear",
      },
    ];
    if (activeKey === "clear") dpsRows.reverse();
    if (Math.abs((rawProf?.dps || 0) - bossProf.dps) >= 1) {
      dpsRows.push({
        skill: `${rawProf.main_skill} (Tooltip Bruto Exportado)`,
        dps: rawProf.dps,
        note: aud.dps_inflation_pct
          ? `Inflação de ${aud.dps_inflation_pct > 0 ? "+" : ""}${aud.dps_inflation_pct}% sobre o Pinnacle Boss`
          : "Sem inflação detectada",
        main: false,
      });
    }
    C.dps = dpsRows;

    const allocSet = new Set((C.allocatedNodes || []).map(String));
    const pobDpsNodes = convertPobNodesToViewerList(
      payload.tree_recommendations?.dps_nodes,
      allocSet,
      "DPS"
    );
    const pobEhpNodes = convertPobNodesToViewerList(
      payload.tree_recommendations?.ehp_nodes,
      allocSet,
      "EHP"
    );
    const pobAnoints = convertPobNodesToViewerList(
      payload.tree_recommendations?.anoints,
      allocSet,
      "Anoint"
    );

    // Deterministic Next Actions from poe2brain solvers (valid for all 10 classes & 27 Ascendancies)
    const actions = [];
    if (C.quests.length > 0) {
      actions.push({
        title: `Resgatar ${C.quests.length} recompensas permanentes de campanha pendentes`,
        impact: 3,
        cost: "grátis",
        tag: "Campanha 1.0",
        detail: C.quests.map((q) => `${q.name}: ${q.reward}`).join(" · "),
      });
    }
    const topSwap = payload.supports?.[activeKey]?.top_swaps?.[0];
    if (topSwap && topSwap.dps_pct >= 3) {
      const actionVerb = topSwap.replaces_gem
        ? `Trocar ${topSwap.replaces_gem} → ${topSwap.name}`
        : `Adicionar suporte ${topSwap.name}`;
      actions.push({
        title: `${payload.supports[activeKey].skill_name}: ${actionVerb} (+${topSwap.dps_pct}% DPS real no PoB2)`,
        impact: 3,
        cost: "barato",
        tag: "Gemas PoB2",
        detail: `DPS sobe de ${fmt(topSwap.dps_before)} → ${fmt(topSwap.dps_after)} (custo de mana ${topSwap.mana_cost_before} → ${topSwap.mana_cost_after}).`,
      });
    }
    for (const risk of (aud.hc_rip_risks || []).slice(0, 3)) {
      actions.push({
        title: `[${risk.severity.toUpperCase()}] ${risk.title}`,
        impact: risk.severity === "critical" || risk.severity === "high" ? 3 : 2,
        cost: "barato",
        tag: "Sobrevivência PoB2",
        detail: `${risk.summary}${risk.mitigation ? " · Solução: " + risk.mitigation : ""}`,
      });
    }
    const spirOpt = aud.spirit_optimization;
    if (spirOpt && (spirOpt.unreserved_after >= 10 || (spirOpt.added_candidates || []).length > 0)) {
      const cands = (spirOpt.added_candidates || []).map((c) => typeof c === "string" ? c : (c.skill_name || c.name || JSON.stringify(c))).join(", ");
      actions.push({
        title: `Otimizar Spirit (${prof.spirit_reserved}/${prof.spirit_total} reservado · ${prof.spirit_unreserved} livre)`,
        impact: 2,
        cost: "grátis",
        tag: "Spirit",
        detail: cands ? `Sugestões que cabem no seu Spirit atual: ${cands}.` : (spirOpt.notes || []).join(" · ") || `Você possui ${prof.spirit_unreserved} Spirit ocioso.`,
      });
    }
    if (pobDpsNodes.length > 0) {
      actions.push({
        title: `Melhores próximos notáveis (PoB2): ${pobDpsNodes.slice(0, 3).map((p) => `${p.name} (${p.cost} pts, +${p.gainPct.toFixed(1)}%)`).join(" · ")}`,
        impact: 3,
        cost: "grátis",
        tag: "Skill Tree 1.0",
        detail: "Calculado exatamente no daemon LuaJIT PoB2. Clique na aba Skill Tree Interativa para traçar a rota pontilhada.",
      });
    }
    for (const bn of (aud.bottlenecks || []).slice(0, 3)) {
      actions.push({
        title: "Gargalo detectado pelo poe2brain",
        impact: 2,
        cost: "médio",
        tag: "Auditoria",
        detail: bn,
      });
    }

    const strippedSummary = (aud.stripped_flags || []).length
      ? ` Flags infladas removidas no perfil Pinnacle: ${aud.stripped_flags.map((f) => f.flag).join(", ")} (inflação bruta de ${aud.dps_inflation_pct > 0 ? "+" : ""}${aud.dps_inflation_pct}% DPS).`
      : " Nenhuma inflação artificial de config detectada.";

    const A = {
      ...baseAnalysis,
      nextPassives: pobDpsNodes.length ? pobDpsNodes : baseAnalysis.nextPassives,
      pobDpsNodes,
      pobEhpNodes,
      pobAnoints,
      nextActions: actions.length ? actions : baseAnalysis.nextActions,
      verdict: `Auditoria determinística PoB2 1.0 (${payload.timing_ms} ms): ${C.ascendancy} (${C.className}) Nv ${C.level} com ${fmt(prof.dps)} DPS sustentável em ${prof.main_skill} (Tooltip bruto: ${fmt(rawProf.dps)}) e ${fmt(prof.ehp)} EHP (${prof.life} Vida / ${prof.es} ES, Max Hit Físico ${fmt(prof.max_hit.physical)}, Caos ${fmt(prof.max_hit.chaos)}).${strippedSummary}`,
    };

    return { build: C, analysis: A };
  }

  async function reconfigureProfiles({
    clearSkillGroup = null,
    bossSkillGroup = null,
    clearWeaponSet = null,
    bossWeaponSet = null,
    bossOverrides = null,
    refreshSupports = false,
    includeLineage = includeLineageSupports,
  } = {}) {
    if (!DESKTOP || !currentEnginePayload) return currentEnginePayload;
    const body = {
      clear_skill_group: clearSkillGroup,
      boss_skill_group: bossSkillGroup,
      clear_weapon_set: clearWeaponSet,
      boss_weapon_set: bossWeaponSet,
      boss_overrides: bossOverrides,
      refresh_supports: Boolean(refreshSupports),
      include_lineage: Boolean(includeLineage),
    };
    const updated = await apiFetch("/api/reconfigure-profiles", {
      method: "POST",
      body: JSON.stringify(body),
    });
    currentEnginePayload = updated;
    if (rawParsedBuild) {
      renderAll(rawParsedBuild, updated);
    }
    return updated;
  }

  function renderContextBar(P) {
    const bar = $("#combat-context-bar");
    if (!bar) return;
    if (!P || !DESKTOP) {
      bar.hidden = true;
      bar.innerHTML = "";
      return;
    }
    bar.hidden = false;
    const charMeta = P.character || {};
    const groups = charMeta.skill_groups || [];
    const clearGrp = Number(charMeta.clear_skill_group || 1);
    const bossGrp = Number(charMeta.boss_skill_group || 1);
    const activeOverrides = charMeta.boss_overrides || {};
    const activeOverrideCount = Object.values(activeOverrides).filter(Boolean).length;
    const clearProf = P.profiles?.clear || {};
    const bossProf = P.profiles?.boss || {};
    const timingBadge = P.reconfigure_timing_ms !== undefined
      ? `<span class="pill good" title="Tempo real do último recálculo no daemon LuaJIT">⚡ ${P.reconfigure_timing_ms} ms</span>`
      : `<span class="pill gold">PoB2 Dual-Slot</span>`;

    const buildGroupOptions = (selectedIdx) => groups.map((g) => {
      const label = `#${g.group_index} · ${g.skill_name} (${g.support_count} sup)`;
      return `<option value="${g.group_index}" ${Number(g.group_index) === selectedIdx ? "selected" : ""}>${esc(label)}</option>`;
    }).join("");

    const wasOverridesOpen = Boolean(bar.querySelector("details.ctx-overrides")?.open);

    bar.innerHTML = `
      <div class="ctx-row-top">
        <div style="display:flex;align-items:center;gap:.55rem;flex-wrap:wrap">
          <div class="seg-group" role="group" aria-label="Perfil de combate ativo">
            <button type="button" class="seg-btn ${activeViewMode === "clear" ? "active" : ""}" data-view-mode="clear">
              Mapa / Clear (${fmt(clearProf.dps)} DPS)
            </button>
            <button type="button" class="seg-btn ${activeViewMode === "boss" ? "active" : ""}" data-view-mode="boss">
              Pinnacle Boss / Single-Target (${fmt(bossProf.dps)} DPS)
            </button>
            <button type="button" class="seg-btn ${activeViewMode === "compare" ? "active" : ""}" data-view-mode="compare">
              Comparar Clear vs. Boss
            </button>
          </div>
          ${timingBadge}
        </div>
        <div class="ctx-selectors">
          <label>Skill Clear:
            <select id="ctx-clear-skill" aria-label="Skill principal de Clear">
              ${buildGroupOptions(clearGrp)}
            </select>
          </label>
          <label>Skill Boss:
            <select id="ctx-boss-skill" aria-label="Skill principal de Pinnacle Boss">
              ${buildGroupOptions(bossGrp)}
            </select>
          </label>
        </div>
      </div>
      <details class="ctx-overrides" ${wasOverridesOpen || activeOverrideCount > 0 ? "open" : ""}>
        <summary>⚙ Mecânicas Sustentadas no Boss (${activeOverrideCount} ativas — ex.: Frenzy via Weapon Swap / Snipe em Freeze)</summary>
        <div class="override-grid">
          ${BOSS_OVERRIDE_CATALOG.map(([key, label]) => `
            <label>
              <input type="checkbox" data-boss-override="${esc(key)}" ${activeOverrides[key] ? "checked" : ""}>
              ${esc(label)}
            </label>
          `).join("")}
        </div>
      </details>
    `;

    bar.querySelectorAll("[data-view-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeViewMode = btn.dataset.viewMode || "boss";
        if (rawParsedBuild) renderAll(rawParsedBuild, currentEnginePayload);
      });
    });

    const clearSel = bar.querySelector("#ctx-clear-skill");
    const bossSel = bar.querySelector("#ctx-boss-skill");
    if (clearSel) {
      clearSel.addEventListener("change", async () => {
        await reconfigureProfiles({ clearSkillGroup: Number(clearSel.value) });
      });
    }
    if (bossSel) {
      bossSel.addEventListener("change", async () => {
        await reconfigureProfiles({ bossSkillGroup: Number(bossSel.value) });
      });
    }
    bar.querySelectorAll("[data-boss-override]").forEach((chk) => {
      chk.addEventListener("change", async () => {
        const nextOverrides = {};
        bar.querySelectorAll("[data-boss-override]").forEach((el) => {
          if (el.checked) nextOverrides[el.dataset.bossOverride] = true;
        });
        await reconfigureProfiles({ bossOverrides: nextOverrides });
      });
    });
  }

  // ---------- Renderização Completa de uma Build ----------
  function renderAll(rawBuild, payload = currentEnginePayload) {
    rawParsedBuild = rawBuild;
    const baseAnalysis = window.POE2_ENGINE.evaluateGearAndBuild(rawBuild);
    const merged = applyEnginePayload(rawBuild, baseAnalysis, payload);
    currentBuild = merged.build;
    currentAnalysis = merged.analysis;

    const C = currentBuild;
    const A = currentAnalysis;
    const M = window.META_DB;
    const s = C.stats;
    const P = C.enginePayload;

    renderContextBar(P);

    $("#char-sub").textContent = `${C.name} · Nv ${C.level}`;
    const linkEl = $("#ninja-link");
    if (C.source) { linkEl.href = C.source; linkEl.hidden = false; }
    else { linkEl.hidden = true; }

    // 1) VISÃO GERAL
    const activeProfKey = activeViewMode === "clear" ? "clear" : "boss";
    const activeProfObj = P?.profiles?.[activeProfKey];
    const clearProfObj = P?.profiles?.clear;
    const bossProfObj = P?.profiles?.boss;
    const mainDps = C.dps[0] || { skill: "Skill", dps: 0 };
    const topUpgradeGain = A.nextPassives.slice(0, 2).reduce((acc, p) => acc + p.gainPct, 0).toFixed(1);
    const rawTooltipDps = P?.profiles?.raw?.dps;
    const inflationPct = P?.audit?.dps_inflation_pct || 0;
    const patchAlerts = P?.audit?.patch_1_0_alerts || [];
    const tempResCharms = (C.flasks || []).filter((f) => /ruby charm|sapphire charm|topaz charm|amethyst charm|resist/i.test(`${f.name} ${f.info}`));

    $("#p-overview").innerHTML = `
      <header style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.6rem;align-items:end">
        <div>
          <h1>${esc(C.name)}</h1>
          <p class="muted" style="margin:0">${esc(C.ascendancy)} (${esc(C.className || "Monk")}) · Nível ${C.level} · ${esc(C.league)} · ${P ? `Motor PoB2 Real (${P.timing_ms} ms)` : esc(C.snapshot)}</p>
        </div>
        <div style="display:flex;gap:.45rem;flex-wrap:wrap">
          ${P ? `<span class="pill ${P.audit?.pinnacle_ready ? "good" : "warn"}">${P.audit?.pinnacle_ready ? "✓ Pinnacle Ready" : "⚠ Atenção Defensiva"}</span>` : `<span class="pill gold">${esc(A.matchedArchetype?.tier || "Build")}</span>`}
          <button type="button" class="btn secondary btn-sm" data-goto="tree">Abrir Skill Tree (${A.mainTreePoints} pts)</button>
          <button type="button" class="btn secondary btn-sm" data-goto="gems">Gemas &amp; Swaps</button>
        </div>
      </header>

      <div class="grid-6">
        <div class="card metric">
          <span class="label">${P ? (activeProfKey === "clear" ? "DPS Mapa (Clear)" : "DPS Sustentável (Pinnacle)") : "DPS principal"}</span>
          <span class="value">${fmt(activeProfObj?.dps ?? mainDps.dps)}</span>
          <span class="sub">${esc(activeProfObj?.main_skill || mainDps.skill)} (${s.speed}/s)${rawTooltipDps && Math.abs(rawTooltipDps - (activeProfObj?.dps ?? mainDps.dps)) > 5 ? ` · Bruto: ${fmt(rawTooltipDps)}` : ""}</span>
        </div>
        <div class="card metric">
          <span class="label">Vida / ES</span>
          <span class="value" style="color:${s.life < C.level * 22 && s.es < 2500 ? "var(--bad)" : "var(--good)"}">${s.life} <small class="muted">/ ${s.es}</small></span>
          <span class="sub">Spirit: ${s.spiritReserved !== undefined ? `${s.spiritReserved}/${s.spirit}` : s.spirit} · Mana ${s.manaNetSustain !== undefined ? `${s.manaNetSustain >= 0 ? "+" : ""}${s.manaNetSustain}/s` : s.mana}</span>
        </div>
        <div class="card metric">
          <span class="label">EHP Sustentável</span>
          <span class="value" style="color:${s.ehp < C.level * 70 ? "var(--bad)" : "var(--good)"}">${fmt(s.ehp)}</span>
          <span class="sub">Max hit físico ${fmt(s.maxHit.physical)}</span>
        </div>
        <div class="card metric">
          <span class="label">Evasão / Mitigação</span>
          <span class="value">${Number(s.evasion || 0).toLocaleString("pt-BR")}</span>
          <span class="sub">${s.evadeChance}% evadir${s.deflectChance ? ` · ${s.deflectChance}% deflect` : ` · ${s.armour} AR`}</span>
        </div>
        <div class="card metric">
          <span class="label">Crítico / Acerto</span>
          <span class="value">${s.critChance}%</span>
          <span class="sub">Multi ${s.critMulti}% · Acerto ${s.hitChance}%</span>
        </div>
        <div class="card metric">
          <span class="label">Próx. 2 Notáveis</span>
          <span class="value" style="color:var(--good)">+${topUpgradeGain}%</span>
          <span class="sub">${P ? "Medido no PoB2 1.0" : "Potencial imediato na árvore"}</span>
        </div>
      </div>

      ${P && activeViewMode === "compare" && clearProfObj && bossProfObj ? `
      <div class="card verdict">
        <h3>⚔ Comparativo Lado a Lado: Mapa / Clear vs. Pinnacle Boss (Single-Target)</h3>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Métrica Real (PoB2 1.0)</th>
                <th class="num">Mapa / Clear (${esc(clearProfObj.main_skill)})</th>
                <th class="num">Pinnacle Boss (${esc(bossProfObj.main_skill)})</th>
                <th class="num">Tooltip Bruto</th>
              </tr>
            </thead>
            <tbody>
              <tr><td><b>DPS Sustentável</b></td><td class="num">${fmt(clearProfObj.dps)}</td><td class="num" style="color:var(--gold);font-weight:700">${fmt(bossProfObj.dps)}</td><td class="num muted">${fmt(rawTooltipDps)}</td></tr>
              <tr><td>Velocidade (Ataques/Casts/s)</td><td class="num">${clearProfObj.speed}/s</td><td class="num">${bossProfObj.speed}/s</td><td class="num muted">${P.profiles.raw.speed}/s</td></tr>
              <tr><td>Crítico / Multiplicador</td><td class="num">${clearProfObj.crit_chance}% (${clearProfObj.crit_multi}%)</td><td class="num">${bossProfObj.crit_chance}% (${bossProfObj.crit_multi}%)</td><td class="num muted">${P.profiles.raw.crit_chance}%</td></tr>
              <tr><td>Sustento Líquido de Mana</td><td class="num">${clearProfObj.mana_net_sustain >= 0 ? "+" : ""}${clearProfObj.mana_net_sustain}/s</td><td class="num" style="color:${bossProfObj.mana_sustainable ? "var(--good)" : "var(--bad)"}">${bossProfObj.mana_net_sustain >= 0 ? "+" : ""}${bossProfObj.mana_net_sustain}/s</td><td class="num muted">${P.profiles.raw.mana_net_sustain}/s</td></tr>
              <tr><td>Total EHP</td><td class="num">${fmt(clearProfObj.ehp)}</td><td class="num">${fmt(bossProfObj.ehp)}</td><td class="num muted">${fmt(P.profiles.raw.ehp)}</td></tr>
              <tr><td>Max Hit Físico / Caos</td><td class="num">${fmt(clearProfObj.max_hit.physical)} / ${fmt(clearProfObj.max_hit.chaos)}</td><td class="num">${fmt(bossProfObj.max_hit.physical)} / ${fmt(bossProfObj.max_hit.chaos)}</td><td class="num muted">${fmt(P.profiles.raw.max_hit.physical)}</td></tr>
            </tbody>
          </table>
        </div>
      </div>` : ""}

      ${P && (P.audit?.stripped_flags?.length || P.audit?.overcap_warnings?.length || tempResCharms.length) ? `
      <div class="card" style="border-color:#5a4424;background:linear-gradient(90deg,#1a140e,#15181e)">
        <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.5rem;align-items:start">
          <div>
            <strong style="color:var(--gold)">🔍 Auditoria Anti-Inflação (Dewatered Pinnacle Boss)</strong>
            <div class="muted" style="font-size:.85rem;margin-top:.25rem">
              Tooltip Bruto: <b>${fmt(rawTooltipDps)} DPS</b> → Pinnacle Boss Sustentável: <b style="color:var(--good)">${fmt(bossProfObj?.dps ?? mainDps.dps)} DPS</b>
              ${inflationPct ? ` (<span style="color:var(--warn)">${inflationPct > 0 ? "+" : ""}${inflationPct}% inflação no código bruto</span>)` : ""}
            </div>
            ${P.audit.stripped_flags.length ? `<div class="chips" style="margin-top:.4rem;display:flex;flex-wrap:wrap;gap:.3rem">
              ${P.audit.stripped_flags.map((sf) => `<span class="chip miss" title="${esc(sf.reason)}">− ${esc(sf.flag)}</span>`).join("")}
            </div>` : ""}
            ${(P.audit.overcap_warnings?.length || tempResCharms.length) ? `<ul style="margin:.45rem 0 0;padding-inline-start:1.1rem;font-size:.82rem;color:var(--warn)">
              ${(P.audit.overcap_warnings || []).map((w) => `<li>${esc(w)}</li>`).join("")}
              ${tempResCharms.length ? `<li>Charms reativos detectados (${esc(tempResCharms.map((c) => c.name).join(", "))}): lembre-se de que Charms só ativam ao receber o hit gatilho e não substituem cap permanente de 75% (+30% overcap).</li>` : ""}
            </ul>` : ""}
          </div>
        </div>
      </div>` : ""}

      ${A.isHollowPalm ? `
      <div class="card" style="border-color:#4b3a22;background:linear-gradient(90deg,#1b150f,#151b20)">
        <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.5rem;align-items:center">
          <div>
            <strong style="color:var(--gold)">⚡ Motor Hollow Palm Technique Ativo</strong>
            <div class="muted" style="font-size:.86rem">
              Armaduras somam <b>${A.totalArmourEv} Evasão local</b> → <b style="color:var(--good)">+${A.hpMoreAs}% MORE Attack Speed</b> &nbsp;|&nbsp;
              <b>${A.totalArmourEs} ES local</b> → <b style="color:var(--accent)">+${A.hpBaseCrit}% Chance de Crítico Base</b>
            </div>
          </div>
          <button type="button" class="btn secondary btn-sm" data-goto="sim">Testar Upgrade →</button>
        </div>
      </div>` : ""}

      <div class="card verdict">
        <h3>Diagnóstico Determinístico</h3>
        <p>${esc(A.verdict)}</p>
        <div style="display:flex;gap:.5rem;flex-wrap:wrap">
          <button type="button" class="btn" data-goto="next">Ver plano de ação (${A.nextActions.length} passos) →</button>
          <button type="button" class="btn secondary" data-goto="tree">Ver rota na Skill Tree →</button>
        </div>
      </div>

      ${patchAlerts.length ? `
      <div class="card">
        <h3>Alertas Mecânicos do Patch 1.0.0 / 1.0.0c</h3>
        <ul style="margin:.35rem 0 0;padding-inline-start:1.1rem;font-size:.86rem">
          ${patchAlerts.slice(0, 5).map((al) => `<li style="margin-bottom:.35rem"><strong>${esc(al.title)}:</strong> <span class="muted">${esc(al.detail)}</span></li>`).join("")}
        </ul>
      </div>` : ""}

      <div class="grid-2">
        <div class="card">
          <h3>Nota da build (0–100)</h3>
          <div class="score">${A.scores.map((x) => `
            <div class="score-row" title="${esc(x.hint)}"><span>${esc(x.label)}</span>
              <div class="bar"><span style="width:${x.value}%;background:${scoreColor(x.value)}"></span></div>
              <span class="num">${x.value}</span></div>
            <div class="muted" style="font-size:.78rem;margin:-.2rem 0 .35rem">${esc(x.hint)}</div>`).join("")}
          </div>
        </div>
        <div class="card">
          <h3>Resistências &amp; Atributos</h3>
          ${resBars(s.res)}
          <div class="muted" style="font-size:.8rem;margin-top:.5rem">
            Atributos: <b>${s.attributes.str} Str</b>${s.attributes.req_str ? ` (req ${s.attributes.req_str})` : ""} ·
            <b>${s.attributes.dex} Dex</b>${s.attributes.req_dex ? ` (req ${s.attributes.req_dex})` : ""} ·
            <b>${s.attributes.int} Int</b>${s.attributes.req_int ? ` (req ${s.attributes.req_int})` : ""}
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <h3>Dano Calculado</h3>
          <div class="table-wrap"><table>
            <thead><tr><th>Contexto / Skill</th><th class="num">DPS</th><th>Detalhes</th></tr></thead>
            <tbody>${C.dps.map((d) => `<tr><td>${d.main ? "⭐ " : ""}${esc(d.skill)}</td><td class="num">${fmt(d.dps)}</td><td class="muted">${esc(d.note)}</td></tr>`).join("")}</tbody>
          </table></div>
        </div>
        <div class="card">
          <h3>Max Hit Sobrevivido por Elemento</h3>
          <div class="table-wrap"><table>
            <thead><tr><th>Tipo de Dano</th><th class="num">Seu Max Hit</th><th class="num">Referência Segura</th></tr></thead>
            <tbody>${[
              ["physical", "Físico", C.level >= 85 ? 5000 : 2500],
              ["fire", "Fogo", C.level >= 85 ? 9000 : 3800],
              ["cold", "Frio", C.level >= 85 ? 9000 : 3800],
              ["lightning", "Raio", C.level >= 85 ? 9000 : 3800],
              ["chaos", "Caos", C.level >= 85 ? 4500 : 2200],
            ].map(([k, lbl, goal]) => {
              const v = s.maxHit[k] || 0;
              return `<tr><td>${lbl}</td>
                <td class="num" style="font-weight:600;color:${v < goal * 0.65 ? "var(--bad)" : v < goal ? "var(--warn)" : "var(--good)"}">${fmt(v)}</td>
                <td class="num muted">${fmt(goal)}+</td></tr>`;
            }).join("")}</tbody>
          </table></div>
        </div>
      </div>`;

    // 2) SKILL TREE INTERATIVA
    $("#p-tree").innerHTML = `
      <header style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.5rem;align-items:end">
        <div>
          <h1>Skill Tree Interativa (PoE 2 · 1.0)</h1>
          <p class="muted" style="margin:0">Arraste para mover, scroll para zoom, clique em qualquer nó para planejar ou clique em "Upar a seguir" para traçar a rota.</p>
        </div>
      </header>
      <div id="tree-mount"></div>
      <div class="grid-2">
        <div class="card">
          <h3>Keystones &amp; Ascendência Alocados</h3>
          ${A.keystones.map((k) => `<p style="margin:.35rem 0"><strong style="color:var(--gold)">◆ ${esc(k.name)}</strong><br><span class="muted" style="font-size:.84rem">${esc(k.stats.join(" · "))}</span></p>`).join("") || `<p class="muted">Nenhuma keystone alocada.</p>`}
          <hr style="border:0;border-top:1px solid var(--border);margin:.7rem 0">
          ${A.ascNodes.map((n) => `<p style="margin:.35rem 0"><strong>✦ ${esc(n.name)}</strong><br><span class="muted" style="font-size:.83rem">${esc(n.stats.join(" · "))}</span></p>`).join("")}
        </div>
        <div class="card">
          <h3>Todos os ${A.notables.length} Notáveis Alocados no seu PoB</h3>
          <ul style="margin:0;padding-inline-start:1.1rem;font-size:.85rem">
            ${A.notables.map((n) => `<li style="margin-bottom:.3rem"><strong>${esc(n.name)}</strong>: <span class="muted">${esc(n.stats.join(" · "))}</span></li>`).join("")}
          </ul>
        </div>
      </div>
    `;
    treeController = window.POE2_TREE_VIEWER.createTreeViewer($("#tree-mount"), C, A);

    // 3) O QUE FAZER AGORA
    const DONE_KEY = "poe2bp-done-" + C.name;
    const done = new Set(JSON.parse(localStorage.getItem(DONE_KEY) || "[]"));
    $("#p-next").innerHTML = `
      <header>
        <h1>O que fazer agora — Plano de Ação</h1>
        <p class="muted">Gerado automaticamente a partir das fraquezas e sinergias reais da build <b>${esc(C.name)}</b>.</p>
      </header>
      <ol class="todo">${A.nextActions.map((n, i) => `
        <li>
          <div><strong>${esc(n.title)}</strong>
            <p>${esc(n.detail)}</p>
            <div class="meta"><span class="pill gold">${esc(n.tag)}</span>
              <span class="pill">Impacto <span class="stars">${stars(n.impact)}</span></span>
              <span class="pill ${n.cost === "grátis" ? "good" : n.cost === "caro" ? "bad" : ""}">Custo: ${esc(n.cost)}</span></div>
          </div>
          <span></span>
          <label><input type="checkbox" data-i="${i}" ${done.has(i) ? "checked" : ""}> Feito</label>
        </li>`).join("")}
      </ol>
      ${C.quests.length ? `<div class="card"><h3>Recompensas permanentes de Campanha faltando (${C.quests.length})</h3>
        <ul>${C.quests.map((q) => `<li><strong>${esc(q.name)}</strong>: <span class="muted">${esc(q.reward)}</span></li>`).join("")}</ul></div>` : ""}`;
    $("#p-next").onchange = (e) => {
      if (!e.target.matches("input[data-i]")) return;
      const i = Number(e.target.dataset.i);
      e.target.checked ? done.add(i) : done.delete(i);
      localStorage.setItem(DONE_KEY, JSON.stringify([...done]));
    };

    // 4) BUILDS SEMELHANTES & META
    const arch = A.matchedArchetype;
    const userNotableNames = new Set(A.notables.map((n) => n.name));
    const userKeystoneNames = new Set(A.keystones.map((k) => k.name));

    $("#p-meta").innerHTML = `
      <header>
        <h1>Builds Semelhantes &amp; Comparação com o Meta</h1>
        <p class="muted">Cruzamento da sua build com snapshots de <b>poe.ninja</b> e guias de progressão do <b>Mobalytics / Maxroll</b> (${esc(M.version)}).</p>
      </header>

      <div class="card verdict">
        <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.5rem">
          <h3>Arquétipo: ${esc(arch.name)}</h3>
          <span class="pill gold">${esc(arch.tier)}</span>
        </div>
        <p style="margin:.3rem 0 0">${esc(arch.summary)}</p>
      </div>

      ${(arch.variants || []).map((v) => {
        const missingNotables = (v.coreNotables || []).filter((nm) => !userNotableNames.has(nm));
        const sharedNotables = (v.coreNotables || []).filter((nm) => userNotableNames.has(nm));
        const missingKs = (v.coreKeystones || []).filter((nm) => !userKeystoneNames.has(nm));
        const t = v.targetStats;
        return `
        <article class="card">
          <div class="item-head" style="flex-wrap:wrap">
            <div>
              <h3 style="margin:0">${esc(v.name)}</h3>
              <div class="muted" style="font-size:.84rem">${esc(v.source)} · Faixa ${esc(v.levelRange)}</div>
            </div>
            <a href="${esc(v.url)}" target="_blank" rel="noopener" class="btn secondary btn-sm">Abrir referência ↗</a>
          </div>

          <div class="table-wrap" style="margin-top:.7rem">
            <table>
              <thead><tr><th>Métrica</th><th class="num">Você (Nv ${C.level})</th><th class="num">Meta (${esc(v.levelRange)})</th><th>Gap / Leitura</th></tr></thead>
              <tbody>
                <tr><td>DPS Principal</td><td class="num">${fmt(mainDps.dps)}</td><td class="num">${fmt(t.dps)}</td>
                  <td class="muted">${mainDps.dps < t.dps ? "Escala com níveis de gema, links e arma/armaduras" : "Acima da referência!"}</td></tr>
                <tr><td>Vida / ES</td><td class="num">${s.life} / ${s.es}</td><td class="num">${t.life === 1 ? "1 (CI)" : t.life} / ${t.es}</td>
                  <td class="muted">${t.life === 1 ? "Variante Chaos Inoculation (imune a Caos)" : `Faltam +${Math.max(0, t.life - s.life)} Vida e +${Math.max(0, t.es - s.es)} ES`}</td></tr>
                <tr><td>Evasão</td><td class="num">${Number(s.evasion || 0).toLocaleString("pt-BR")}</td><td class="num">${t.evasion.toLocaleString("pt-BR")}</td>
                  <td class="muted">Camada de evasão e mitigação secundária</td></tr>
                <tr><td>Chance de Crítico</td><td class="num">${s.critChance}%</td><td class="num">${t.crit}%+</td>
                  <td class="muted">Consistência de crítico</td></tr>
                <tr><td>Resistências (F/C/L/Caos)</td><td class="num">${s.res.fire}/${s.res.cold}/${s.res.lightning}/${s.res.chaos}%</td>
                  <td class="num">${t.fire}/${t.cold}/${t.lightning}/${t.chaos === 100 ? "Imune" : t.chaos + "%"}</td>
                  <td class="muted">${s.res.fire < 75 || s.res.cold < 75 || s.res.lightning < 75 ? "Prioridade máxima: fechar 75/75/75" : "Elementais fechadas"}</td></tr>
              </tbody>
            </table>
          </div>

          <div class="grid-2" style="margin-top:.8rem">
            <div>
              <strong style="font-size:.86rem">Notáveis &amp; Keystones do Meta:</strong>
              <div class="chips" style="margin-top:.35rem;display:flex;flex-wrap:wrap;gap:.3rem">
                ${missingKs.map((k) => `<span class="chip miss">◆ ${esc(k)} (Keystone)</span>`).join("")}
                ${missingNotables.map((n) => `<span class="chip miss">+ ${esc(n)}</span>`).join("")}
                ${sharedNotables.map((n) => `<span class="chip">✓ ${esc(n)}</span>`).join("")}
              </div>
              <strong style="font-size:.86rem;display:block;margin-top:.65rem">Ordem recomendada de Ascendência:</strong>
              <ol style="margin:.3rem 0 0;padding-inline-start:1.2rem;font-size:.83rem;color:var(--muted)">
                ${v.ascendancyOrder.map((ao) => `<li>${esc(ao)}</li>`).join("")}
              </ol>
            </div>
            <div>
              <strong style="font-size:.86rem">Diferenças-chave e Recomendações Alternativas:</strong>
              <ul style="margin:.35rem 0;padding-inline-start:1.1rem;font-size:.84rem">
                ${v.keyDifferences.map((kd) => `<li style="margin-bottom:.3rem">${esc(kd)}</li>`).join("")}
              </ul>
              ${v.gemSetup?.length ? `
                <strong style="font-size:.86rem">Links de Gemas usados no Meta:</strong>
                <ul style="margin:.3rem 0 0;padding-inline-start:1.1rem;font-size:.82rem;color:#b9d8ff">
                  ${v.gemSetup.map((gs) => `<li><b>${esc(gs.skill)}</b>: ${esc(gs.supports.join(" · "))}</li>`).join("")}
                </ul>` : ""}
            </div>
          </div>
        </article>`;
      }).join("")}
    `;

    // 5) PROGRESSÃO & TRADE
    renderRoadmapPanel(C, arch, M, P);

    // 6) EQUIPAMENTO
    $("#p-gear").innerHTML = `
      <header><h1>Auditoria de Equipamento</h1><p class="muted">Extraído diretamente do seu código PoB (incluindo encantamentos Bonded de runas e fraturas).</p></header>
      <div class="grid-2">${C.gear.map((g) => {
        const [cls, txt] = verdictPill[g.verdict || "ok"];
        const defLine = (g.itemEv || g.itemEs || g.itemArmour)
          ? `<div class="muted" style="font-size:.8rem;margin-top:.2rem">Defesa Local: ${[
              g.itemEv ? `${g.itemEv} Evasão` : "",
              g.itemEs ? `${g.itemEs} ES` : "",
              g.itemArmour ? `${g.itemArmour} Armadura` : "",
            ].filter(Boolean).join(" · ")}</div>`
          : "";
        return `<article class="card item ${esc(g.rarity)}">
          <div class="item-head"><div><h3>${esc(g.name)}</h3><div class="base">${esc(g.slot)} · ${esc(g.base)} · ilvl ${g.ilvl}</div>${defLine}</div>
            <span class="pill ${cls}">${txt}</span></div>
          <ul>${g.mods.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>
          <div class="comment">💡 ${esc(g.comment || "")}</div>
        </article>`;
      }).join("")}</div>
      <div class="card"><h3>Frascos e Charms</h3>
        <ul>${C.flasks.map((f) => `<li><strong>${esc(f.name)}</strong>: <span class="muted">${esc(f.info)}</span></li>`).join("")}</ul>
      </div>`;

    // 7) GEMAS & LINKS
    renderGemsPanel(C, P);

    // 8) SIMULADOR DE UPGRADE
    renderSimulator(C, A, P);

    // 9) POE2DB & PATCH NOTES + ESTUDAR
    const studyItems = window.ANALYSIS?.study || [];
    $("#p-docs").innerHTML = `
      <header>
        <h1>Documentação PoE2DB, Patch Notes &amp; Guia de Estudo</h1>
        <p class="muted">Regras mecânicas exatas do PoE2DB, impacto dos patches de <b>Conquerors of Wraeclast (1.0–1.0.0c)</b> e fundamentos de theorycrafting.</p>
      </header>

      <h2>Mecânicas do PoE2DB aplicadas à sua Build</h2>
      <div class="grid-2">
        ${M.poedbDocs.map((d) => `
          <article class="card">
            <div class="item-head">
              <h3 style="margin:0">${esc(d.topic)}</h3>
              <span class="pill gold">${esc(d.category)}</span>
            </div>
            <ul style="margin:.55rem 0;padding-inline-start:1.1rem;font-size:.85rem">
              ${d.mechanics.map((m) => `<li style="margin-bottom:.3rem">${esc(m)}</li>`).join("")}
            </ul>
            <a href="${esc(d.sourceUrl)}" target="_blank" rel="noopener" style="font-size:.82rem">Ver no PoE2DB ↗</a>
          </article>
        `).join("")}
      </div>

      <h2>Notas de Atualização Relevantes (Conquerors of Wraeclast 1.0 → 1.0.0c)</h2>
      <div style="display:flex;flex-direction:column;gap:.75rem">
        ${M.patchNotes.map((p) => `
          <article class="card patch-card ${esc(p.impact)}">
            <div class="item-head" style="flex-wrap:wrap">
              <h3 style="margin:0">${esc(p.title)}</h3>
              <span class="pill ${p.impact === "alto" ? "bad" : "warn"}">${esc(p.patch)}</span>
            </div>
            <p style="margin:.4rem 0;font-size:.88rem">${esc(p.details)}</p>
            <div class="muted" style="font-size:.85rem">🎯 <b>Impacto na sua progressão:</b> ${esc(p.buildAction)}</div>
          </article>
        `).join("")}
      </div>

      <h2>Fundamentos para Estudar Builds</h2>
      ${studyItems.map((x, i) => `<details class="study" ${i === 0 ? "open" : ""}><summary>${esc(x.title)}</summary><p>${esc(x.body)}</p></details>`).join("")}
    `;

    // 10) IMPORTAR / EXPORTAR POB
    renderPoBPanel(C);

    if ($("#tab-roadmap")?.getAttribute("aria-selected") === "true" && DESKTOP && P) {
      ensureDefaultTradePicks();
    }

    window.dispatchEvent(
      new CustomEvent("poe2bp:build-updated", {
        detail: { build: currentBuild, analysis: currentAnalysis, payload: currentEnginePayload, viewMode: activeViewMode },
      })
    );
  }

  async function fetchTradePicks({
    equipSlot = lastTradePicksState.slot || null,
    maxPriceExalted = lastTradePicksState.budget ? Number(lastTradePicksState.budget) : null,
    objective = lastTradePicksState.objective || "balanced",
    profile = activeViewMode === "clear" ? "clear" : "boss",
  } = {}) {
    if (!DESKTOP || !currentEnginePayload) return null;
    lastTradePicksState = {
      ...lastTradePicksState,
      gen: currentEnginePayload.build_generation,
      profile,
      slot: equipSlot || "",
      budget: maxPriceExalted ? String(maxPriceExalted) : "",
      objective,
      loading: true,
      error: "",
    };
    if (currentBuild) renderRoadmapPanel(currentBuild, currentAnalysis?.matchedArchetype || {}, window.META_DB, currentEnginePayload);
    try {
      const res = await apiFetch("/api/trade-picks", {
        method: "POST",
        body: JSON.stringify({
          equip_slot: equipSlot || null,
          max_price_exalted: maxPriceExalted || null,
          objective,
          profile,
        }),
      });
      lastTradePicksState = { ...lastTradePicksState, data: res, loading: false, error: "" };
      if (currentBuild) renderRoadmapPanel(currentBuild, currentAnalysis?.matchedArchetype || {}, window.META_DB, currentEnginePayload);
      return res;
    } catch (err) {
      lastTradePicksState = { ...lastTradePicksState, loading: false, error: err.message || String(err) };
      if (currentBuild) renderRoadmapPanel(currentBuild, currentAnalysis?.matchedArchetype || {}, window.META_DB, currentEnginePayload);
      throw err;
    }
  }

  function ensureDefaultTradePicks() {
    if (!DESKTOP || !currentEnginePayload || lastTradePicksState.loading) return;
    const targetProf = activeViewMode === "clear" ? "clear" : "boss";
    if (lastTradePicksState.gen === currentEnginePayload.build_generation && lastTradePicksState.data && lastTradePicksState.profile === targetProf) {
      return;
    }
    fetchTradePicks({ profile: targetProf }).catch(() => {});
  }

  function renderRoadmapPanel(C, arch, M, P) {
    const td = (P && lastTradePicksState.gen === P.build_generation) ? lastTradePicksState.data : null;
    const rx = td?.waystone_regex;

    $("#p-roadmap").innerHTML = `
      <header>
        <h1>Roteiro de Progressão, Trade2 Ponderado &amp; Waystone Regex</h1>
        <p class="muted">Pesquisas ponderadas pelos pesos reais do seu PoB2 no Trade2 oficial e Regex de Waystones segura (<code>&lt;= 50</code> caracteres).</p>
      </header>

      ${DESKTOP && P ? `
      <div class="card verdict">
        <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.6rem;align-items:center">
          <div>
            <h3 style="margin:0">⚖ Curadoria PoE 2 Trade2 &amp; Regex Segura de Waystones</h3>
            <small class="muted">Calculado sobre o perfil ativo (${activeViewMode === "clear" ? "Mapa / Clear" : "Pinnacle Boss"}) em <b>${esc(C.league)}</b>.</small>
          </div>
          <span class="pill gold">GGG Trade2 Oficial</span>
        </div>

        <div class="form-grid" style="margin-top:.7rem">
          <label class="field">Slot Alvo
            <select id="tr-slot">
              <option value="" ${!lastTradePicksState.slot ? "selected" : ""}>Principais (Peitoral, Amuleto, Anel, Cinto)</option>
              ${EQUIP_SLOT_OPTIONS.map((sl) => `<option value="${esc(sl)}" ${lastTradePicksState.slot === sl ? "selected" : ""}>${esc(sl)}</option>`).join("")}
            </select>
          </label>
          <label class="field">Orçamento Máx. (Exalted)
            <input type="number" id="tr-budget" min="1" step="1" placeholder="Ex.: 20" value="${esc(lastTradePicksState.budget)}">
          </label>
          <label class="field">Objetivo de Pesos PoB2
            <select id="tr-objective">
              <option value="balanced" ${lastTradePicksState.objective === "balanced" ? "selected" : ""}>Balanceado (DPS + EHP)</option>
              <option value="dps" ${lastTradePicksState.objective === "dps" ? "selected" : ""}>Máximo FullDPS</option>
              <option value="ehp" ${lastTradePicksState.objective === "ehp" ? "selected" : ""}>Máximo TotalEHP</option>
            </select>
          </label>
          <div class="field" style="justify-content:end">
            <button type="button" class="btn" id="btn-run-trade-picks" ${lastTradePicksState.loading ? "disabled" : ""}>
              ${lastTradePicksState.loading ? "Calculando pesos no PoB2…" : "Gerar Top Picks & Regex"}
            </button>
          </div>
        </div>

        ${lastTradePicksState.error ? `<p style="color:var(--bad);font-size:.85rem;margin:.5rem 0 0">Erro: ${esc(lastTradePicksState.error)}</p>` : ""}

        ${rx ? `
        <div style="margin-top:.85rem">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem;flex-wrap:wrap">
            <strong style="font-size:.88rem;color:var(--gold)">🗺 Waystone Regex Segura para esta Build</strong>
            <span class="pill ${rx.char_count <= 50 ? "good" : "bad"}">${rx.char_count} / ${rx.max_chars || 50} chars</span>
          </div>
          <div class="regex-box">
            <code id="waystone-regex-code">${esc(rx.regex)}</code>
            <button type="button" class="btn secondary btn-sm" id="btn-copy-waystone-rx">Copiar Regex</button>
            <span id="waystone-rx-msg" class="muted" style="font-size:.78rem"></span>
          </div>
          ${rx.excluded_hazards?.length ? `<div class="muted" style="font-size:.78rem;margin-top:.3rem">Mods fatais filtrados/notas: ${esc(rx.excluded_hazards.join(" · "))}</div>` : ""}
        </div>` : ""}
      </div>

      ${td?.trade_cards?.length ? `
      <h2>Filtros Ponderados &amp; Top-3 Upgrades Verificados (${esc(C.name)})</h2>
      <div class="grid-2">
        ${td.trade_cards.map((tc) => `
          <div class="card">
            <div class="item-head">
              <h3 style="margin:0">${esc(tc.slot)}</h3>
              <span class="pill gold">Foco: ${esc(tc.objective)}</span>
            </div>
            ${tc.top_weights?.length ? `
              <div class="chips" style="margin:.45rem 0;display:flex;flex-wrap:wrap;gap:.3rem">
                ${tc.top_weights.map((w) => `<span class="chip">${esc(w.label)}: <b>${w.weight}</b></span>`).join("")}
              </div>` : `<p class="muted" style="font-size:.82rem;margin:.4rem 0">${esc(tc.weights_note || "Filtro base pronto para o Trade2 oficial.")}</p>`}
            ${tc.top_picks?.length ? `
              <div style="margin:.55rem 0;display:flex;flex-direction:column;gap:.45rem">
                ${tc.top_picks.map((pk, idx) => `
                  <div style="background:var(--surface-2);border:1px solid var(--border);border-radius:7px;padding:.5rem .65rem;font-size:.83rem">
                    <div style="display:flex;justify-content:space-between;gap:.4rem;flex-wrap:wrap">
                      <strong>#${idx + 1} ${esc(pk.item_name)}</strong>
                      <span class="pill good">${esc(pk.price)}</span>
                    </div>
                    <div style="margin:.2rem 0;color:var(--good);font-weight:600">
                      PoB2 Real: ${pk.dps_pct >= 0 ? "+" : ""}${pk.dps_pct}% DPS · ${pk.ehp_pct >= 0 ? "+" : ""}${pk.ehp_pct}% EHP
                    </div>
                    ${pk.mods?.length ? `<div class="muted" style="font-size:.78rem">${pk.mods.map(esc).join(" · ")}</div>` : ""}
                  </div>
                `).join("")}
              </div>` : ""}
            ${tc.trade_url ? `<a href="${esc(tc.trade_url)}" target="_blank" rel="noopener" class="btn secondary btn-sm" style="margin-top:.35rem;display:inline-block">Abrir Busca Ponderada no PoE 2 Trade2 ↗</a>` : ""}
          </div>
        `).join("")}
      </div>` : ""}` : ""}

      <h2>Fases de Evolução da Build</h2>
      <div class="grid-3">
        ${(arch?.progressionRoadmap || []).map((st) => `
          <div class="card stage-card">
            <div style="display:flex;justify-content:space-between;gap:.4rem;align-items:start">
              <h3 style="margin:0">${esc(st.stage)}</h3>
            </div>
            <span class="pill gold" style="margin:.35rem 0 .5rem">Orçamento: ${esc(st.budget)}</span>
            <ul style="margin:.3rem 0 0;padding-inline-start:1.1rem;font-size:.86rem">
              ${st.goals.map((g) => `<li style="margin-bottom:.35rem">${esc(g)}</li>`).join("")}
            </ul>
          </div>
        `).join("")}
      </div>

      ${(!DESKTOP || !td?.trade_cards?.length) ? `
      <h2>Referências Gerais de Busca no Trade</h2>
      <div class="grid-2">
        ${(M?.tradeSearches || []).map((ts) => `
          <div class="card">
            <div class="item-head">
              <h3 style="margin:0">${esc(ts.slot)}</h3>
              <span class="pill good">${esc(ts.budget)}</span>
            </div>
            <ul style="margin:.5rem 0;padding-inline-start:1.1rem;font-size:.85rem;color:#cfe2ff">
              ${ts.stats.map((st) => `<li>${esc(st)}</li>`).join("")}
            </ul>
            <p class="muted" style="font-size:.84rem;margin:.4rem 0 .6rem">💡 ${esc(ts.why)}</p>
            <a href="${esc(ts.url)}" target="_blank" rel="noopener" class="btn secondary btn-sm">Abrir PoE 2 Trade ↗</a>
          </div>
        `).join("")}
      </div>` : ""}
    `;

    const runBtn = $("#btn-run-trade-picks");
    if (runBtn) {
      runBtn.addEventListener("click", () => {
        const slotVal = $("#tr-slot")?.value || "";
        const budVal = $("#tr-budget")?.value ? Number($("#tr-budget").value) : null;
        const objVal = $("#tr-objective")?.value || "balanced";
        fetchTradePicks({
          equipSlot: slotVal || null,
          maxPriceExalted: budVal,
          objective: objVal,
          profile: activeViewMode === "clear" ? "clear" : "boss",
        }).catch(() => {});
      });
    }
    const copyRxBtn = $("#btn-copy-waystone-rx");
    if (copyRxBtn && rx) {
      copyRxBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(rx.regex);
          $("#waystone-rx-msg").textContent = "Regex copiada!";
        } catch (_) {
          $("#waystone-rx-msg").textContent = "Selecione e use Ctrl+C.";
        }
      });
    }
  }

  function renderGemsPanel(C, P) {
    const activeKey = activeViewMode === "clear" ? "clear" : "boss";
    const activeSup = P?.supports?.[activeKey];
    const clearSup = P?.supports?.clear;
    const bossSup = P?.supports?.boss;

    const renderSupReportCard = (supRep, titlePrefix, isBossProfile) => {
      if (!supRep || (!supRep.current_impacts?.length && !supRep.top_swaps?.length)) return "";
      const zeroGems = (supRep.current_impacts || []).filter((ci) => ci.zero_impact);
      return `
        <div class="card verdict">
          <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.5rem;align-items:center">
            <h3 style="margin:0">${esc(titlePrefix)} — ${esc(supRep.skill_name)} (Grupo #${supRep.group_index})</h3>
            ${zeroGems.length && isBossProfile ? `<span class="pill bad">⚠ ${zeroGems.length} suporte(s) com 0% ganho no Boss</span>` : `<span class="pill good">Auditado no PoB2</span>`}
          </div>

          ${supRep.current_impacts?.length ? `
          <div style="margin-top:.6rem">
            <strong style="font-size:.83rem" class="muted">Contribuição Real Medida por Suporte Equipado:</strong>
            <div class="chips" style="margin-top:.35rem;display:flex;flex-wrap:wrap;gap:.35rem">
              ${supRep.current_impacts.map((ci) => {
                const zeroCls = ci.zero_impact ? " zero-boss" : (ci.is_weakest ? " miss" : "");
                const pctTxt = ci.zero_impact
                  ? (isBossProfile ? "0% no Boss!" : "0% DPS")
                  : `${ci.dps_contribution_pct > 0 ? "+" : ""}${ci.dps_contribution_pct}% DPS`;
                return `<span class="chip${zeroCls}" title="Perda ao remover: ${ci.dps_loss_pct}%">${esc(ci.name)} · <b>${esc(pctTxt)}</b></span>`;
              }).join("")}
            </div>
          </div>` : ""}

          ${supRep.top_swaps?.length ? `
          <div class="table-wrap" style="margin-top:.75rem">
            <table>
              <thead><tr><th>Top 3 Swaps Sugeridos (PoB2)</th><th class="num">DPS Antes</th><th class="num">DPS Depois</th><th class="num">Δ DPS</th><th class="num">Mana (Custo)</th><th>Status</th></tr></thead>
              <tbody>
                ${supRep.top_swaps.slice(0, 3).map((sw) => `
                  <tr>
                    <td><b>${esc(sw.replaces_gem ? `${sw.replaces_gem} → ${sw.name}` : `+ ${sw.name}`)}</b>${sw.is_lineage ? ` <span class="pill gold">Lineage</span>` : ""}</td>
                    <td class="num">${fmt(sw.dps_before)}</td>
                    <td class="num">${fmt(sw.dps_after)}</td>
                    <td class="num ${sw.dps_pct >= 0 ? "delta-pos" : "delta-neg"}">${sw.dps_pct >= 0 ? "+" : ""}${sw.dps_pct}%</td>
                    <td class="num">${sw.mana_cost_before} → ${sw.mana_cost_after}</td>
                    <td>
                      <span class="pill ${sw.mana_sustainable_after && sw.attributes_met_after ? "good" : "warn"}">
                        ${!sw.attributes_met_after ? "Falta Atributo" : (sw.mana_sustainable_after ? "Sustentável" : "Atenção Mana")}
                      </span>
                    </td>
                  </tr>`).join("")}
              </tbody>
            </table>
          </div>` : `<p class="muted" style="font-size:.84rem;margin:.55rem 0 0">Os suportes atuais já são ótimos para este perfil!</p>`}
        </div>`;
    };

    const showBoth = activeViewMode === "compare" && clearSup && bossSup && (clearSup.group_index !== bossSup.group_index || clearSup.skill_name !== bossSup.skill_name);

    $("#p-gems").innerHTML = `
      <header style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.6rem;align-items:end">
        <div>
          <h1>Gemas &amp; Links de Suporte</h1>
          <p class="muted" style="margin:0">${C.gems.length} grupos ativos detectados.${activeSup ? ` Exibindo auditoria PoB2 real para <b>${esc(activeSup.skill_name)}</b>.` : ""}</p>
        </div>
        ${DESKTOP && P ? `
        <div style="display:flex;gap:.6rem;align-items:center;flex-wrap:wrap">
          <label style="font-size:.82rem;display:inline-flex;align-items:center;gap:.3rem;cursor:pointer">
            <input type="checkbox" id="chk-include-lineage" ${includeLineageSupports ? "checked" : ""}>
            Incluir Lineage Supports
          </label>
          <button type="button" class="btn secondary btn-sm" id="btn-rerank-supports">↻ Recalcular Suportes no PoB2</button>
        </div>` : ""}
      </header>

      ${showBoth
        ? renderSupReportCard(bossSup, "Pinnacle Boss / Single-Target", true) + renderSupReportCard(clearSup, "Mapa / Clear", false)
        : renderSupReportCard(activeSup, activeKey === "clear" ? "Perfil Mapa / Clear" : "Perfil Pinnacle Boss", activeKey !== "clear")}

      <div class="grid-2">${C.gems.map((g, i) => {
        const matchSup = [bossSup, clearSup].find((sr) => sr && sr.skill_name && g.skill && sr.skill_name.toLowerCase().includes(g.skill.toLowerCase()));
        const refSup = (i === 0 && !matchSup) ? activeSup : matchSup;
        return `
        <article class="card gem ${refSup ? "main" : ""}">
          <div class="item-head"><h3>${esc(g.skill)}</h3><span class="pill ${refSup ? "gold" : ""}">${esc(g.role)}</span></div>
          <div class="muted" style="font-size:.85rem">Nível efetivo ${g.lvl} · Qualidade ${g.q}%</div>
          <div class="chips">${g.supports.length ? g.supports.map((x) => {
            const imp = refSup?.current_impacts?.find((ci) => ci.name.toLowerCase() === x.toLowerCase());
            const badge = imp ? (imp.zero_impact ? " (0% Boss)" : ` (${imp.dps_contribution_pct > 0 ? "+" : ""}${imp.dps_contribution_pct}%)`) : "";
            const zeroCls = imp?.zero_impact ? " zero-boss" : "";
            return `<span class="chip${zeroCls}">${esc(x + badge)}</span>`;
          }).join("") : `<span class="muted" style="font-size:.82rem">Sem suportes linkados</span>`}</div>
        </article>`;
      }).join("")}</div>`;

    const linChk = $("#chk-include-lineage");
    const rerankBtn = $("#btn-rerank-supports");
    if (linChk) {
      linChk.addEventListener("change", () => {
        includeLineageSupports = linChk.checked;
      });
    }
    if (rerankBtn) {
      rerankBtn.addEventListener("click", async () => {
        rerankBtn.disabled = true;
        rerankBtn.textContent = "Calculando no PoB2…";
        try {
          await reconfigureProfiles({ refreshSupports: true, includeLineage: includeLineageSupports });
        } finally {
          rerankBtn.disabled = false;
        }
      });
    }
  }

  async function evaluateClipboardItem({
    equipSlot,
    itemText,
    profile = activeViewMode === "clear" ? "clear" : "boss",
    priceExalted = null,
  }) {
    const res = await apiFetch("/api/eval-item", {
      method: "POST",
      body: JSON.stringify({
        equip_slot: equipSlot,
        item_text: itemText,
        profile,
        price_exalted: priceExalted ? Number(priceExalted) : null,
      }),
    });
    lastEvalItemState = {
      slot: equipSlot,
      profile,
      price: priceExalted ? String(priceExalted) : "",
      text: itemText,
      result: res,
      error: "",
    };
    return res;
  }

  function renderSimulator(C, A, P = currentEnginePayload) {
    const s = C.stats;
    const armour = C.gear.filter((g) => g.armourSlot);
    const sum = (arr, k) => arr.reduce((a, g) => a + (g[k] || 0), 0);
    const gearRes = Object.fromEntries(RES_META.map(([k]) => [k, sum(C.gear, k)]));
    const offset = {
      fire: (s.res.fireRaw ?? s.res.fire) - gearRes.fire,
      cold: (s.res.coldRaw ?? s.res.cold) - gearRes.cold,
      lightning: (s.res.lightningRaw ?? s.res.lightning) - gearRes.lightning,
      chaos: (s.res.chaosRaw ?? s.res.chaos) - gearRes.chaos,
    };
    const hp = (ev, es) => ({ as: Math.floor(ev / 75), crit: +(Math.floor(es / 10) * 0.1).toFixed(1) });

    const renderEvalDiffResult = (res) => {
      if (!res) return "";
      const dRow = (lbl, bv, av, deltaVal, pctVal = null, unit = "") => {
        const d = Number(deltaVal ?? ((av ?? 0) - (bv ?? 0)));
        const cls = Math.abs(d) < 0.05 ? "" : d > 0 ? "delta-pos" : "delta-neg";
        const pctTxt = pctVal !== null && pctVal !== undefined && Math.abs(Number(pctVal)) >= 0.05
          ? ` (${Number(pctVal) > 0 ? "+" : ""}${Number(pctVal).toFixed(1)}%)`
          : "";
        const dTxt = Math.abs(d) < 0.05 ? "–" : `${d > 0 ? "+" : ""}${Math.abs(d) >= 100 ? fmt(d) : d.toFixed(1).replace(".0", "")}${unit}${pctTxt}`;
        const fmtCell = (v) => (v !== undefined && v !== null ? (Math.abs(v) >= 1000 ? fmt(v) : Math.round(v * 10) / 10) + unit : "–");
        return `<tr>
          <td>${esc(lbl)}</td>
          <td class="num">${fmtCell(bv)}</td>
          <td class="num">${fmtCell(av)}</td>
          <td class="num ${cls}" style="font-weight:600">${dTxt}</td>
        </tr>`;
      };
      const dpsBefore = res.full_dps_before ?? res.total_dps_before ?? 0;
      const dpsAfter = res.full_dps_after ?? res.total_dps_after ?? 0;
      const dpsDelta = res.full_dps_delta ?? (dpsAfter - dpsBefore);
      const dpsPct = res.full_dps_pct ?? res.total_dps_pct ?? 0;
      const ehpBefore = res.total_ehp_before ?? 0;
      const ehpAfter = res.total_ehp_after ?? 0;
      const rDeltas = res.resist_deltas || {};
      const warnings = [...(res.warnings || [])];
      if (res.breaks_attrs) warnings.unshift("⚠ BRICK DE ATRIBUTOS: remover o item atual deixará atributos insuficientes para gemas/equipamentos!");
      if (res.breaks_spirit) warnings.unshift("⚠ BRICK DE SPIRIT: Spirit insuficiente após a troca!");
      if (res.uncaps_resists) warnings.unshift("⚠ RESISTÊNCIAS ABAIXO DE 75%: esta troca abre buraco nas resistências elementais!");

      return `
        <div style="margin-top:.85rem;border-top:1px solid var(--border);padding-top:.75rem">
          <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.5rem;align-items:center">
            <strong style="color:var(--gold)">Resultado Exato no PoB2 (${esc(res.equipment_slot || lastEvalItemState.slot)} · ${esc(res.candidate_label || "Candidato")})</strong>
            <div style="display:flex;gap:.4rem;flex-wrap:wrap">
              ${res.is_brick ? `<span class="pill bad">⚠ BRICK DETECTADO</span>` : `<span class="pill good">✓ Requisitos Válidos</span>`}
              ${res.dps_per_exalted ? `<span class="pill gold">Eficiência: ${res.dps_per_exalted > 0 ? "+" : ""}${fmt(res.dps_per_exalted)} DPS / Exalted</span>` : ""}
            </div>
          </div>
          ${warnings.length ? `<ul style="margin:.4rem 0;padding-inline-start:1.1rem;font-size:.82rem;color:var(--bad)">
            ${warnings.map((w) => `<li>${esc(w)}</li>`).join("")}
          </ul>` : ""}
          <div class="table-wrap" style="margin-top:.45rem">
            <table>
              <thead><tr><th>Métrica PoB2 Real</th><th class="num">Item Atual</th><th class="num">Item Colado</th><th class="num">Delta Exato</th></tr></thead>
              <tbody>
                ${dRow("DPS Sustentável", dpsBefore, dpsAfter, dpsDelta, dpsPct)}
                ${dRow("Total EHP", ehpBefore, ehpAfter, res.total_ehp_delta, res.total_ehp_pct)}
                ${dRow("Vida Máxima", s.life, s.life + (res.life_delta || 0), res.life_delta || 0)}
                ${dRow("Energy Shield", s.es, s.es + (res.es_delta || 0), res.es_delta || 0)}
                ${dRow("Spirit Livre", (res.spirit_unreserved_after ?? s.spiritUnreserved ?? 0) - (res.spirit_unreserved_delta || 0), res.spirit_unreserved_after ?? s.spiritUnreserved ?? 0, res.spirit_unreserved_delta || 0)}
                ${dRow("Max Hit Físico", s.maxHit?.physical, (s.maxHit?.physical || 0) + (res.phys_max_hit_delta || 0), res.phys_max_hit_delta || 0)}
                ${dRow("Res. Fogo (Δ bruto)", undefined, undefined, rDeltas.fire ?? rDeltas.Fire ?? 0, null, "%")}
                ${dRow("Res. Frio (Δ bruto)", undefined, undefined, rDeltas.cold ?? rDeltas.Cold ?? 0, null, "%")}
                ${dRow("Res. Raio (Δ bruto)", undefined, undefined, rDeltas.lightning ?? rDeltas.Lightning ?? 0, null, "%")}
                ${dRow("Res. Caos (Δ bruto)", undefined, undefined, rDeltas.chaos ?? rDeltas.Chaos ?? 0, null, "%")}
              </tbody>
            </table>
          </div>
        </div>
      `;
    };

    $("#p-sim").innerHTML = `
      <header><h1>Simulador de Upgrade de Item</h1>
        <p class="muted">Cole qualquer item copiado do Path of Exile 2 ou Trade2 (<code>Ctrl+C</code>) para calcular o delta exato no daemon LuaJIT PoB2, ou use o sandbox rápido abaixo.</p></header>

      ${DESKTOP && P ? `
      <div class="card verdict">
        <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.5rem;align-items:center">
          <h3 style="margin:0">📋 Colar Item do Jogo (<code>Ctrl+C</code>) — Avaliação Exata no PoB2</h3>
          <button type="button" class="btn secondary btn-sm" id="btn-fill-sample-item">Inserir Exemplo Ctrl+C</button>
        </div>
        <div class="form-grid" style="margin:.65rem 0">
          <label class="field">Slot de Equipamento
            <select id="eval-item-slot">
              ${EQUIP_SLOT_OPTIONS.map((sl) => `<option value="${esc(sl)}" ${lastEvalItemState.slot === sl ? "selected" : ""}>${esc(sl)}</option>`).join("")}
            </select>
          </label>
          <label class="field">Perfil de Combate
            <select id="eval-item-profile">
              <option value="boss" ${lastEvalItemState.profile !== "clear" ? "selected" : ""}>Pinnacle Boss (Single-Target)</option>
              <option value="clear" ${lastEvalItemState.profile === "clear" ? "selected" : ""}>Mapa / Clear</option>
            </select>
          </label>
          <label class="field">Preço Opcional (Exalted)
            <input type="number" id="eval-item-price" min="0" step="0.5" placeholder="Ex.: 15" value="${esc(lastEvalItemState.price)}">
          </label>
          <div class="field" style="justify-content:end">
            <button type="button" class="btn" id="btn-eval-item-run">Avaliar no PoB2 Real</button>
          </div>
        </div>
        <textarea class="code" id="eval-item-text" style="min-height:125px" placeholder="No jogo ou no site de Trade2, pressione Ctrl+C sobre o item e cole (Ctrl+V) o texto completo aqui (Item Class / Rarity / Mods)...">${esc(lastEvalItemState.text)}</textarea>
        <div id="eval-item-status" class="muted" style="font-size:.82rem;margin-top:.35rem">${lastEvalItemState.error ? `<span style="color:var(--bad)">${esc(lastEvalItemState.error)}</span>` : ""}</div>
        <div id="eval-item-output">${renderEvalDiffResult(lastEvalItemState.result)}</div>
      </div>` : ""}

      <div class="card">
        <h3 style="margin-top:0">Sandbox Rápido de Atributos &amp; Resistências</h3>
        <div class="form-grid">
          <label class="field">Slot<select id="sim-slot">${C.gear.map((g, i) => `<option value="${i}">${esc(g.slot)}: ${esc(g.name)}</option>`).join("")}</select></label>
          ${[
            ["fire", "Res. Fogo %"], ["cold", "Res. Frio %"], ["lightning", "Res. Raio %"], ["chaos", "Res. Caos %"],
            ["life", "+Vida plana"], ["itemEv", "Evasão local"], ["itemEs", "ES local"], ["meleeSkills", "+Nível Melee"]
          ].map(([k, l]) => `<label class="field">${l}<input type="number" id="sim-${k}" step="1" min="0"></label>`).join("")}
        </div>
        <div style="display:flex;gap:1rem;flex-wrap:wrap;margin-top:.8rem;font-size:.88rem">
          <label><input type="checkbox" id="sim-runes"> Trocar 2 Storm Runes do peitoral por 1 Fogo + 1 Frio (+10/+10, −20 Raio)</label>
          <label><input type="checkbox" id="sim-quest"> Incluir +5% Vida máxima de quest pendente</label>
        </div>
        <div style="margin-top:.8rem;display:flex;gap:.5rem;flex-wrap:wrap">
          <button type="button" class="btn secondary btn-sm" id="sim-preset-body">Preset: Peitoral Híbrido Meta (700 EV / 220 ES / 90 Vida)</button>
          <button type="button" class="btn secondary btn-sm" id="sim-preset-belt">Preset: Cinto Vida + Res (80 Vida / 30 Fogo / 25 Frio)</button>
          <button type="button" class="btn secondary btn-sm" id="sim-reset">Restaurar item atual</button>
        </div>
      </div>
      <div class="grid-2">
        <div class="card"><h3>Comparativo Antes vs Depois</h3><div class="table-wrap"><table id="sim-table"></table></div></div>
        <div class="card"><h3>Resistências após a troca</h3><div id="sim-res"></div></div>
      </div>`;

    const fields = ["fire", "cold", "lightning", "chaos", "life", "itemEv", "itemEs", "meleeSkills"];
    function loadSlot() {
      const g = C.gear[$("#sim-slot").value];
      if (!g) return;
      fields.forEach((k) => { $("#sim-" + k).value = g[k] || 0; });
      $("#sim-itemEv").disabled = !g.armourSlot;
      $("#sim-itemEs").disabled = !g.armourSlot;
      runSim();
    }
    function runSim() {
      const idx = Number($("#sim-slot").value);
      const old = C.gear[idx];
      if (!old) return;
      const nw = Object.fromEntries(fields.map((k) => [k, Number($("#sim-" + k).value) || 0]));
      const gear2 = C.gear.map((g, i) => (i === idx ? { ...g, ...nw } : g));
      const runes = $("#sim-runes").checked;
      const quest = $("#sim-quest").checked;

      const raw = Object.fromEntries(RES_META.map(([k]) => [k, sum(gear2, k) + offset[k]]));
      if (runes) { raw.fire += 10; raw.cold += 10; raw.lightning -= 20; }

      const lifeMult = 1 + (s.lifeInc || 0) / 100 + (quest ? 0.05 : 0);
      const baseLifeMult = 1 + (s.lifeInc || 0) / 100;
      const lifeNow = s.life;
      const flatDelta = nw.life - (old.life || 0);
      const lifeNew = Math.round((s.life / baseLifeMult + flatDelta) * lifeMult);

      const evNow = sum(armour, "itemEv"), esNow = sum(armour, "itemEs");
      const arm2 = gear2.filter((g) => g.armourSlot);
      const ev2 = sum(arm2, "itemEv"), es2 = sum(arm2, "itemEs");
      const hpNow = hp(evNow, esNow), hpNew = hp(ev2, es2);

      let dpsMult = 1;
      if (A.isHollowPalm) {
        dpsMult *= (1 + hpNew.as / 100) / (1 + hpNow.as / 100);
        const critDiff = hpNew.crit - hpNow.crit;
        const effCritNew = Math.min(100, Math.max(0, s.critChance + critDiff * 1.4));
        const critFactorOld = 1 + (s.critChance / 100) * ((s.critMulti - 100) / 100);
        const critFactorNew = 1 + (effCritNew / 100) * ((s.critMulti - 100) / 100);
        dpsMult *= critFactorNew / Math.max(1, critFactorOld);
      }
      const lvlDiff = nw.meleeSkills - (old.meleeSkills || 0);
      if (lvlDiff !== 0) dpsMult *= Math.pow(1.115, lvlDiff);
      const dpsNow = C.dps[0]?.dps || 0;
      const dpsNew = Math.round(dpsNow * dpsMult);

      const row = (label, a, b, unit = "") => {
        const d = +(b - a).toFixed(1);
        const cls = d === 0 ? "" : d > 0 ? "delta-pos" : "delta-neg";
        const ds = d === 0 ? "–" : (d > 0 ? "+" : "") + (Number.isInteger(d) ? d : d.toFixed(1)) + unit;
        return `<tr><td>${label}</td><td class="num">${Number.isInteger(a) ? a : a.toFixed(1)}${unit}</td><td class="num">${Number.isInteger(b) ? b : b.toFixed(1)}${unit}</td><td class="num ${cls}">${ds}</td></tr>`;
      };
      const capd = (v) => Math.min(v, RES_CAP);
      $("#sim-table").innerHTML = `<thead><tr><th>Atributo</th><th class="num">Atual</th><th class="num">Novo</th><th class="num">Δ</th></tr></thead><tbody>
        ${row("DPS Principal (estim.)", dpsNow, dpsNew)}
        ${row("Vida Máxima (estim.)", lifeNow, lifeNew)}
        ${row("Res. Fogo", s.res.fire, capd(raw.fire), "%")}
        ${row("Res. Frio", s.res.cold, capd(raw.cold), "%")}
        ${row("Res. Raio", s.res.lightning, capd(raw.lightning), "%")}
        ${row("Res. Caos", s.res.chaos, capd(raw.chaos), "%")}
        ${row("Evasão local (4 armaduras)", evNow, ev2)}
        ${row("ES local (4 armaduras)", esNow, es2)}
        ${A.isHollowPalm ? row("Hollow Palm: MORE Attack Speed", hpNow.as, hpNew.as, "%") : ""}
        ${A.isHollowPalm ? row("Hollow Palm: +Crit Base", hpNow.crit, hpNew.crit, "%") : ""}
      </tbody>`;
      $("#sim-res").innerHTML = resBars({
        fire: capd(raw.fire), fireRaw: raw.fire,
        cold: capd(raw.cold), coldRaw: raw.cold,
        lightning: capd(raw.lightning), lightningRaw: raw.lightning,
        chaos: capd(raw.chaos), chaosRaw: raw.chaos,
      });
    }

    const fillSampleBtn = $("#btn-fill-sample-item");
    const evalRunBtn = $("#btn-eval-item-run");
    if (fillSampleBtn) {
      fillSampleBtn.addEventListener("click", () => {
        const slotSel = $("#eval-item-slot")?.value || "Ring 1";
        const sample = SAMPLE_CTRLC_ITEMS[slotSel] || SAMPLE_CTRLC_ITEMS.default;
        const txtArea = $("#eval-item-text");
        if (txtArea) txtArea.value = sample;
      });
    }
    if (evalRunBtn) {
      evalRunBtn.addEventListener("click", async () => {
        const slotVal = $("#eval-item-slot")?.value || "Ring 1";
        const profVal = $("#eval-item-profile")?.value || "boss";
        const priceVal = $("#eval-item-price")?.value ? Number($("#eval-item-price").value) : null;
        const rawTxt = $("#eval-item-text")?.value?.trim() || "";
        const statusEl = $("#eval-item-status");
        const outEl = $("#eval-item-output");
        if (!rawTxt) {
          if (statusEl) statusEl.innerHTML = `<span style="color:var(--bad)">Cole o texto do item (Ctrl+C no jogo ou no Trade2) antes de avaliar.</span>`;
          return;
        }
        evalRunBtn.disabled = true;
        evalRunBtn.textContent = "Simulando no PoB2…";
        if (statusEl) statusEl.textContent = "Calculando delta exato no daemon LuaJIT PoB2…";
        try {
          const diffRes = await evaluateClipboardItem({
            equipSlot: slotVal,
            itemText: rawTxt,
            profile: profVal,
            priceExalted: priceVal,
          });
          if (statusEl) statusEl.textContent = "✓ Simulação concluída com sucesso no PoB2 Real.";
          if (outEl) outEl.innerHTML = renderEvalDiffResult(diffRes);
        } catch (err) {
          lastEvalItemState.error = err.message || String(err);
          if (statusEl) statusEl.innerHTML = `<span style="color:var(--bad)">Erro: ${esc(lastEvalItemState.error)}</span>`;
        } finally {
          evalRunBtn.disabled = false;
          evalRunBtn.textContent = "Avaliar no PoB2 Real";
        }
      });
    }

    $("#sim-slot").addEventListener("change", loadSlot);
    $("#p-sim").addEventListener("input", (e) => { if (e.target.matches("input[id^='sim-']")) runSim(); });
    $("#sim-reset").addEventListener("click", loadSlot);
    $("#sim-preset-body").addEventListener("click", () => {
      const bi = C.gear.findIndex((g) => g.rawSlot === "Body Armour");
      if (bi >= 0) {
        $("#sim-slot").value = bi;
        loadSlot();
        $("#sim-itemEv").value = 700;
        $("#sim-itemEs").value = 220;
        $("#sim-life").value = 130;
        $("#sim-fire").value = 25;
        $("#sim-cold").value = 25;
        $("#sim-runes").checked = true;
        runSim();
      }
    });
    $("#sim-preset-belt").addEventListener("click", () => {
      const bi = C.gear.findIndex((g) => g.rawSlot === "Belt");
      if (bi >= 0) {
        $("#sim-slot").value = bi;
        loadSlot();
        $("#sim-life").value = 80;
        $("#sim-fire").value = 30;
        $("#sim-cold").value = 25;
        $("#sim-chaos").value = 17;
        $("#sim-runes").checked = true;
        runSim();
      }
    });
    loadSlot();
  }

  async function analyzeAndRender({ pobCode = "", localXmlPath = "", url = "", name = "", source = "", saveToHistory = false } = {}) {
    let previewParsed = null;
    if (pobCode) {
      previewParsed = await window.POE2_ENGINE.parsePoBCode(pobCode, {
        name: name || undefined,
        source: source || url || "",
      });
      // Instant <50ms preview before Headless PoB2 finishes
      if (!DESKTOP) {
        currentEnginePayload = null;
        renderAll(previewParsed, null);
        return { build: currentBuild, payload: null };
      }
    }

    if (DESKTOP) {
      updateEngineStatusPill(healthInfo, "Calculando no PoB2 1.0…");
      try {
        const payload = await apiFetch("/api/analyze", {
          method: "POST",
          body: JSON.stringify({
            pob_code: pobCode || null,
            local_xml_path: localXmlPath || null,
            url: (!pobCode && !localXmlPath && url) ? url : null,
            name: name || null,
            source_url: source || url || null,
          }),
        });
        currentEnginePayload = payload;
        updateEngineStatusPill(healthInfo);
        const effCode = payload.pob_code || pobCode;
        const parsed = await window.POE2_ENGINE.parsePoBCode(effCode, {
          name: payload.character?.name || name || undefined,
          source: payload.character?.source_url || source || url || "",
        });
        if (saveToHistory) {
          await saveBuildEntry({
            id: "b-" + Date.now(),
            name: `${payload.character?.name || parsed.name} (Nv ${payload.character?.level || parsed.level} ${payload.character?.ascendancy || parsed.ascendancy})`,
            rawName: payload.character?.name || parsed.name,
            source: payload.character?.source_url || parsed.source,
            pobCode: effCode,
          });
        }
        renderAll(parsed, payload);
        return { build: currentBuild, payload };
      } catch (err) {
        updateEngineStatusPill(healthInfo);
        if (previewParsed) {
          currentEnginePayload = null;
          renderAll(previewParsed, null);
          return { build: currentBuild, payload: null, warning: err.message };
        }
        throw err;
      }
    }

    throw new Error("Código PoB2 ausente para análise offline.");
  }

  function renderPoBPanel(C) {
    $("#p-pob").innerHTML = `
      <header>
        <h1>Importar / Exportar Build (Path of Building 2)</h1>
        <p class="muted">Cole qualquer código exportado do <b>Path of Building 2</b>, extraia direto de uma URL do <b>poe.ninja / pobb.in / Maxroll</b> ou carregue seus arquivos locais do PoB2!</p>
      </header>

      ${DESKTOP ? `
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem;flex-wrap:wrap">
          <h3 style="margin:0">Builds Locais do Path of Building 2 (${localPobBuilds.length})</h3>
          <button type="button" class="btn secondary btn-sm" id="btn-refresh-local-builds">Atualizar pasta local</button>
        </div>
        ${localPobBuilds.length ? `
          <ul class="local-builds-list">
            ${localPobBuilds.map((b, idx) => `
              <li class="local-build-row">
                <div>
                  <strong>${esc(b.name)}</strong>
                  <div class="muted" style="font-size:.8rem">
                    ${esc(b.ascendancy_name || b.class_name || "PoB2")} ${b.level ? `· Nv ${b.level}` : ""} ${b.main_skill ? `· ${esc(b.main_skill)}` : ""}
                  </div>
                </div>
                <button type="button" class="btn secondary btn-sm" data-local-idx="${idx}">Carregar no PoB2 →</button>
              </li>`).join("")}
          </ul>` : `<p class="muted" style="margin:.45rem 0 0;font-size:.86rem">Nenhum arquivo <code>.xml</code> encontrado em <code>Documents\\Path of Building (PoE2)\\Builds</code>.</p>`}
      </div>` : ""}

      <div class="card">
        <h3>Importar nova build para análise</h3>
        <div class="grid-2" style="margin-bottom:.6rem">
          <label class="field">Nome / Identificação da Build
            <input type="text" id="imp-name" placeholder="Ex.: Meu Personagem Nv 92">
          </label>
          <label class="field">Link poe.ninja / pobb.in / Mobalytics / Maxroll
            <div style="display:flex;gap:.4rem">
              <input type="text" id="imp-url" placeholder="https://poe.ninja/poe2/profile/...">
              ${DESKTOP ? `<button type="button" class="btn secondary btn-sm" id="btn-extract-url" style="white-space:nowrap">Extrair URL</button>` : ""}
            </div>
          </label>
        </div>
        <textarea class="code" id="imp-code" placeholder="Cole aqui o código PoB2 (começa com eNrt...) ou use 'Extrair URL' acima"></textarea>
        <div style="margin-top:.65rem;display:flex;gap:.6rem;flex-wrap:wrap;align-items:center">
          <button type="button" class="btn" id="btn-import-run">Analisar no PoB2 &amp; Salvar Build</button>
          <button type="button" class="btn secondary" id="btn-restore-default">Carregar Sumemo_s (Snapshot Original)</button>
          <span id="imp-status" class="muted" role="status"></span>
        </div>
      </div>

      <div class="card">
        <h3>Código PoB2 da build ativa (${esc(C.name)})</h3>
        <textarea class="code" id="pob-out" readonly aria-label="Código PoB atual"></textarea>
        <div style="margin-top:.6rem;display:flex;gap:.6rem;align-items:center">
          <button type="button" class="btn secondary" id="copy-pob">Copiar código atual</button>
          <span id="copy-msg" class="muted" role="status"></span>
        </div>
      </div>`;

    $("#pob-out").value = C.pobCode || window.POB_CODE || "";
    $("#copy-pob").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText($("#pob-out").value); $("#copy-msg").textContent = "Copiado!"; }
      catch { $("#pob-out").select(); $("#copy-msg").textContent = "Selecionado: use Ctrl+C."; }
    });

    const refreshBtn = $("#btn-refresh-local-builds");
    if (refreshBtn) {
      refreshBtn.addEventListener("click", async () => {
        await loadDesktopLists();
      });
    }

    $("#p-pob").querySelectorAll("[data-local-idx]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const b = localPobBuilds[Number(btn.dataset.localIdx)];
        if (!b) return;
        const status = $("#imp-status");
        try {
          status.textContent = `Auditando ${b.name} no daemon PoB2…`;
          await analyzeAndRender({
            localXmlPath: b.path,
            name: b.name,
            saveToHistory: true,
          });
          selectTab($("#tab-overview"));
        } catch (err) {
          status.textContent = "Erro: " + err.message;
        }
      });
    });

    const extractBtn = $("#btn-extract-url");
    if (extractBtn) {
      extractBtn.addEventListener("click", async () => {
        const url = $("#imp-url").value.trim();
        const status = $("#imp-status");
        if (!url) { status.textContent = "Informe uma URL para extrair."; return; }
        try {
          status.textContent = "Extraindo código PoB2 da URL…";
          const res = await apiFetch("/api/extract-ninja", {
            method: "POST",
            body: JSON.stringify({ url }),
          });
          $("#imp-code").value = res.pob_code || "";
          if (res.character_name && !$("#imp-name").value.trim()) {
            $("#imp-name").value = res.character_name;
          }
          status.textContent = `Código extraído via ${res.method}! Clique em Analisar ou aguarde…`;
        } catch (err) {
          status.textContent = "Erro ao extrair URL: " + err.message;
        }
      });
    }

    $("#btn-import-run").addEventListener("click", async () => {
      const code = $("#imp-code").value.trim();
      const url = $("#imp-url").value.trim();
      const name = $("#imp-name").value.trim();
      const status = $("#imp-status");
      if (!code && !(DESKTOP && url)) {
        status.textContent = "Cole um código PoB2 válido (ou URL no modo Desktop).";
        return;
      }
      try {
        status.textContent = DESKTOP
          ? "Executando auditoria determinística completa no PoB2 1.0…"
          : "Decodificando XML e mapeando 4.998 nós da árvore…";
        await analyzeAndRender({
          pobCode: code,
          url: !code ? url : "",
          name,
          source: url,
          saveToHistory: true,
        });
        selectTab($("#tab-overview"));
      } catch (err) {
        status.textContent = "Erro: " + err.message;
      }
    });

    $("#btn-restore-default").addEventListener("click", async () => {
      await loadDefaultBuild();
      selectTab($("#tab-overview"));
    });
  }

  function refreshSavedDropdown(activeId) {
    const sel = $("#saved-builds-sel");
    if (!sel) return;
    const opts = [
      `<option value="__default__">Sumemo_s · Nv 56 Martial Artist (Padrão)</option>`,
      ...savedBuilds.map((b) => `<option value="${esc(b.id)}" ${b.id === activeId ? "selected" : ""}>${esc(b.name)}</option>`),
    ];
    sel.innerHTML = opts.join("");
  }

  async function saveBuildEntry(entry) {
    savedBuilds = [entry, ...savedBuilds.filter((b) => b.id !== entry.id && b.pobCode !== entry.pobCode)].slice(0, 20);
    localStorage.setItem(SAVED_KEY, JSON.stringify(savedBuilds));
    refreshSavedDropdown(entry.id);
    if (DESKTOP) {
      try {
        await apiFetch("/api/saved-builds", {
          method: "POST",
          body: JSON.stringify(entry),
        });
      } catch (_) {}
    }
  }

  $("#saved-builds-sel").addEventListener("change", async (e) => {
    const val = e.target.value;
    if (val === "__default__") {
      await loadDefaultBuild();
    } else {
      const found = savedBuilds.find((b) => b.id === val);
      if (found) {
        await analyzeAndRender({
          pobCode: found.pobCode,
          name: found.rawName,
          source: found.source,
          saveToHistory: false,
        });
      }
    }
  });

  async function loadDefaultBuild() {
    const base = window.CHAR;
    const preview = await window.POE2_ENGINE.parsePoBCode(window.POB_CODE, {
      name: base.name,
      account: base.account,
      league: base.league,
      source: base.source,
      snapshot: base.snapshot,
      dpsList: base.dps,
      quests: base.quests,
    });
    renderAll(preview, null);
    if (DESKTOP) {
      try {
        await analyzeAndRender({
          pobCode: window.POB_CODE,
          name: base.name,
          source: base.source,
          saveToHistory: false,
        });
      } catch (_) {}
    }
  }

  function applyUpdatedPayload(nextPayload, nextViewMode = null) {
    if (!nextPayload) return;
    currentEnginePayload = nextPayload;
    if (nextViewMode) activeViewMode = nextViewMode;
    if (rawParsedBuild) {
      renderAll(rawParsedBuild, nextPayload);
    }
  }

  window.POE2BP_APP = {
    isDesktop: Boolean(DESKTOP),
    apiFetch,
    analyzeAndRender,
    reconfigureProfiles,
    applyUpdatedPayload,
    evaluateClipboardItem,
    fetchTradePicks,
    setViewMode: (mode) => {
      activeViewMode = mode;
      if (rawParsedBuild) renderAll(rawParsedBuild, currentEnginePayload);
    },
    getViewMode: () => activeViewMode,
    getTreeController: () => treeController,
    getCurrentBuild: () => currentBuild,
    getCurrentAnalysis: () => currentAnalysis,
    getCurrentPayload: () => currentEnginePayload,
    getLocalBuilds: () => localPobBuilds,
    selectTabById: (id) => selectTab($("#" + id), false),
  };

  refreshSavedDropdown("__default__");
  pollDesktopHealth();
  loadDesktopLists();
  await loadDefaultBuild();

  const initial = tabs.find((t) => t.id === "tab-" + location.hash.slice(1));
  if (initial) selectTab(initial, false);
})();
