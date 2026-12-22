// SPDX-License-Identifier: GPL-3.0-only
// Poe2BP Desktop v2.1 — Clean, Human-First Build Planner & PoB2 1.0 Orchestration UI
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
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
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
  const verdictPill = {
    bom: ["good", "Peça Forte"],
    ok: ["good", "Swap / Secundário"],
    medio: ["warn", "Funcional (Pode Melhorar)"],
    ruim: ["bad", "Trocar Primeiro"],
  };
  const SLOT_PT_LABELS = {
    "Weapon 1": "Arma Principal",
    "Weapon 2": "Mão Secundária / Aljava",
    Helmet: "Elmo",
    "Body Armour": "Peitoral",
    Gloves: "Luvas",
    Boots: "Botas",
    Amulet: "Amuleto",
    "Ring 1": "Anel Esquerdo",
    "Ring 2": "Anel Direito",
    Belt: "Cinto",
  };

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
  let gearFilterMode = "all"; // "all" | "weak" | "strong"
  let lastTradePicksState = {
    gen: -1,
    profile: "",
    slot: "",
    budget: "",
    objective: "balanced",
    data: null,
    loading: false,
    error: "",
  };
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
    "Weapon 1",
    "Weapon 2",
    "Helmet",
    "Body Armour",
    "Gloves",
    "Boots",
    "Amulet",
    "Ring 1",
    "Ring 2",
    "Belt",
  ];

  function resetPerBuildTransientState() {
    gearFilterMode = "all";
    lastTradePicksState = {
      gen: -1,
      profile: "",
      slot: "",
      budget: "",
      objective: "balanced",
      data: null,
      loading: false,
      error: "",
    };
    lastEvalItemState = { slot: "Ring 1", profile: "boss", price: "", text: "", result: null, error: "" };
  }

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
      pill.textContent = "Modo Web Offline";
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
    if (!info.pob2_ready || info.bootstrap_status === "bootstrapping" || info.bootstrap_status === "warming" || info.bootstrap_status === "warming_up") {
      pill.className = "pill gold";
      pill.textContent = info.bootstrap_status === "bootstrapping" ? "Baixando runtime PoB2…" : "Aquecendo PoB2 1.0…";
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
      const [localRes, savedRes] = await Promise.all([apiFetch("/api/local-builds"), apiFetch("/api/saved-builds")]);
      localPobBuilds = localRes?.builds || [];
      if (Array.isArray(savedRes?.builds) && savedRes.builds.length > 0) {
        const seen = new Set(savedRes.builds.map((b) => b.id));
        const merged = [...savedRes.builds, ...savedBuilds.filter((b) => !seen.has(b.id))].slice(0, 25);
        savedBuilds = merged;
        localStorage.setItem(SAVED_KEY, JSON.stringify(savedBuilds));
      }
      refreshSavedDropdown();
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
  $(".tablist")?.addEventListener("keydown", (e) => {
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    const map = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
    let n = null;
    if (e.key in map) n = (i + map[e.key] + tabs.length) % tabs.length;
    if (e.key === "Home") n = 0;
    if (e.key === "End") n = tabs.length - 1;
    if (n !== null) {
      e.preventDefault();
      selectTab(tabs[n]);
    }
  });

  $("#open-import-btn")?.addEventListener("click", () => selectTab($("#tab-pob")));

  document.addEventListener("click", (e) => {
    const go = e.target.closest("[data-goto]");
    if (go) {
      const targetKey = go.dataset.goto === "next" ? "roadmap" : go.dataset.goto;
      const targetTab = $("#tab-" + targetKey);
      if (targetTab) selectTab(targetTab);
      return;
    }
    const tradeBtn = e.target.closest("[data-trade-slot]");
    if (tradeBtn) {
      const slot = tradeBtn.dataset.tradeSlot || "";
      lastTradePicksState.slot = slot;
      selectTab($("#tab-roadmap"));
      if (DESKTOP && currentEnginePayload) {
        fetchTradePicks({
          equipSlot: slot || null,
          maxPriceExalted: lastTradePicksState.budget ? Number(lastTradePicksState.budget) : null,
          objective: lastTradePicksState.objective || "balanced",
          profile: activeViewMode === "clear" ? "clear" : "boss",
        }).catch(() => {});
      }
      return;
    }
    const treeNodeBtn = e.target.closest("[data-focus-tree-idx]");
    if (treeNodeBtn) {
      const idx = Number(treeNodeBtn.dataset.focusTreeIdx || 0);
      const mode = treeNodeBtn.dataset.focusTreeMode || "dps";
      selectTab($("#tab-tree"));
      requestAnimationFrame(() => {
        treeController?.selectRecommendation(idx, mode);
      });
    }
  });

  // ---------- Helpers ----------
  function resBars(res) {
    return RES_META.map(([k, label, color]) => {
      const overcapVal = res[k + "Overcap"];
      const rawKey = k + "Raw";
      const v = Math.min(res[k] ?? 0, k === "chaos" && res.chaosImmune ? 100 : RES_CAP);
      const raw = res[rawKey] !== undefined ? res[rawKey] : v + Math.max(0, overcapVal || 0);
      const effOver = overcapVal !== undefined ? Math.round(overcapVal) : raw - RES_CAP;
      let overNote = "";
      if (k === "chaos" && res.chaosImmune) {
        overNote = `<span class="pill good">Imune (Chaos Inoculation)</span>`;
      } else if (k !== "chaos" && v >= RES_CAP) {
        const cls = effOver < 25 ? "warn" : "good";
        overNote = `<span class="pill ${cls}">Sobra ${effOver >= 0 ? "+" : ""}${effOver}%${effOver < 25 ? " (cuidado com Exposure)" : ""}</span>`;
      } else if (k !== "chaos" && v < RES_CAP) {
        overNote = `<span class="pill bad">Faltam +${RES_CAP - v}% para fechar 75%</span>`;
      }
      const state =
        k === "chaos" && res.chaosImmune
          ? "good"
          : k === "chaos"
          ? v >= 30
            ? "good"
            : v >= 0
            ? "warn"
            : "bad"
          : v >= RES_CAP
          ? "good"
          : "bad";
      const barPct = k === "chaos" && res.chaosImmune ? 100 : Math.min(100, (Math.max(0, v) / RES_CAP) * 100);
      return `<div class="res-row">
        <span>${label}</span>
        <div class="bar" role="img" aria-label="${label} ${v}%"><span style="width:${barPct}%;background:${color}"></span></div>
        <span class="val" style="color:var(--${state})">${k === "chaos" && res.chaosImmune ? "CI" : v + "%"}</span>
      </div>${overNote ? `<div class="muted" style="font-size:.76rem;text-align:end;margin-bottom:.25rem">${overNote}</div>` : ""}`;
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
      const anointTxt = n.anoint_emotions?.length ? `Anoint: ${n.anoint_emotions.join(" + ")}` : "";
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
        reason: [anointTxt, `+${Number(n.per_point_pct || 0).toFixed(2)}% ${modeLabel}/pt`, ...(n.stats || []).slice(0, 2)]
          .filter(Boolean)
          .join(" · "),
      };
    });
  }

  function applyEnginePayload(baseBuild, baseAnalysis, payload) {
    if (!payload) return { build: baseBuild, analysis: baseAnalysis };
    const effectiveMode = activeViewMode === "clear" ? "clear" : "boss";
    payload.active_profile = effectiveMode;
    const prof = payload.profiles?.[effectiveMode] || payload.profiles?.boss;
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

    // Re-evaluate gear with exact PoB2 stats (life, ES, resists) so equipment verdicts reflect real PoB2 state!
    const refreshedGearAnalysis = window.POE2_ENGINE.evaluateGearAndBuild(C);

    const dpsRows = [
      {
        skill: `${bossProf.main_skill} (Boss / Alvo Único)`,
        dps: bossProf.dps,
        note: `${bossProf.speed}/s · crit ${bossProf.crit_chance}% (${bossProf.crit_multi}%) · acerto ${bossProf.hit_chance}%`,
        main: effectiveMode === "boss",
      },
      {
        skill: `${clearProf.main_skill} (Mapa / Clear)`,
        dps: clearProf.dps,
        note: `${clearProf.speed}/s · crit ${clearProf.crit_chance}% · mana ${clearProf.mana_net_sustain >= 0 ? "+" : ""}${clearProf.mana_net_sustain}/s`,
        main: effectiveMode === "clear",
      },
    ];
    if (effectiveMode === "clear") dpsRows.reverse();
    C.dps = dpsRows;

    const allocSet = new Set((C.allocatedNodes || []).map(String));
    const pobDpsNodes = convertPobNodesToViewerList(payload.tree_recommendations?.dps_nodes, allocSet, "DPS");
    const pobEhpNodes = convertPobNodesToViewerList(payload.tree_recommendations?.ehp_nodes, allocSet, "EHP");
    const pobAnoints = convertPobNodesToViewerList(payload.tree_recommendations?.anoints, allocSet, "Anoint");

    // Build human-first, role-aware prioritized upgrades ("O que fazer e POR QUÊ")
    const actions = [];

    // 1) Critical defensive gaps (Resists / One-shot risks)
    const fireGap = Math.max(0, 75 - (bossProf.res?.fire ?? 75));
    const coldGap = Math.max(0, 75 - (bossProf.res?.cold ?? 75));
    const lightGap = Math.max(0, 75 - (bossProf.res?.lightning ?? 75));
    if (fireGap > 0 || coldGap > 0 || lightGap > 0) {
      const parts = [
        fireGap ? `+${fireGap}% Fogo` : "",
        coldGap ? `+${coldGap}% Frio` : "",
        lightGap ? `+${lightGap}% Raio` : "",
      ].filter(Boolean);
      actions.push({
        title: `Fechar 75% nas Resistências Elementais (faltam ${parts.join(", ")})`,
        gainBadge: "Prioridade #1 Defesa",
        contextBadge: "Mapa & Boss",
        cost: "barato",
        tag: "Sobrevivência",
        goto: "gear",
        ctaLabel: "Revisar Equipamento →",
        detail: `Por quê: cada ponto abaixo de 75% multiplica o dano elemental recebido e causa mortes repentinas. Ajuste runas nos engastes de armadura ou troque seu acessório mais fraco.`,
      });
    }

    for (const risk of (aud.hc_rip_risks || []).slice(0, 2)) {
      if ((fireGap > 0 || coldGap > 0 || lightGap > 0) && /resist/i.test(risk.title)) continue;
      actions.push({
        title: risk.title,
        gainBadge: risk.severity === "critical" ? "Risco Crítico" : "Defesa",
        contextBadge: "Mapa & Boss",
        cost: "barato",
        tag: "Sobrevivência",
        goto: "roadmap",
        ctaLabel: "Ver Upgrades →",
        detail: `Por quê: ${risk.summary}${risk.mitigation ? ` Como resolver: ${risk.mitigation}` : ""}`,
      });
    }

    // 2) Role-aware Gem Swaps (Boss Single-Target AND Clear separately, never sabotaging Clear!)
    const bossSwap = payload.supports?.boss?.top_swaps?.[0];
    if (bossSwap && bossSwap.dps_pct >= 3.0) {
      const verb = bossSwap.replaces_gem ? `Trocar ${bossSwap.replaces_gem} por ${bossSwap.name}` : `Adicionar ${bossSwap.name}`;
      actions.push({
        title: `${payload.supports.boss.skill_name}: ${verb}`,
        gainBadge: `+${bossSwap.dps_pct}% DPS Boss`,
        contextBadge: "Boss / Alvo Único",
        cost: "grátis",
        tag: "Gemas",
        goto: "gems",
        ctaLabel: "Ver Gemas →",
        detail: `Por quê: ${bossSwap.why || `Sobe seu dano sustentável em Boss de ${fmt(bossSwap.dps_before)} para ${fmt(bossSwap.dps_after)} DPS sem afetar sua skill de Clear.`}`,
      });
    }

    const sameClearAndBoss = Number(charMeta.clear_skill_group) === Number(charMeta.boss_skill_group);
    const clearSwap = payload.supports?.clear?.top_swaps?.[0];
    if (!sameClearAndBoss && clearSwap && clearSwap.dps_pct >= 4.0) {
      const verb = clearSwap.replaces_gem ? `Trocar ${clearSwap.replaces_gem} por ${clearSwap.name}` : `Adicionar ${clearSwap.name}`;
      actions.push({
        title: `${payload.supports.clear.skill_name}: ${verb}`,
        gainBadge: `+${clearSwap.dps_pct}% DPS Clear`,
        contextBadge: "Mapa / Clear",
        cost: "grátis",
        tag: "Gemas Clear",
        goto: "gems",
        ctaLabel: "Ver Gemas →",
        detail: `Por quê: aumenta a velocidade de limpeza de mapas mantendo todos os seus suportes de cobertura de área intactos.`,
      });
    }

    // 3) Top Passive Tree Route
    if (pobDpsNodes.length > 0) {
      const topNode = pobDpsNodes[0];
      actions.push({
        title: `Alocar "${topNode.name}" na Skill Tree (${topNode.cost} ${topNode.cost === 1 ? "ponto" : "pontos"})`,
        gainBadge: `+${topNode.gainPct.toFixed(1)}% DPS`,
        contextBadge: "Boss & Clear",
        cost: "grátis",
        tag: "Skill Tree",
        focusTreeIdx: 0,
        focusTreeMode: "dps",
        ctaLabel: "Traçar Rota na Árvore →",
        detail: `Por quê: é o notável mais eficiente próximo do seu caminho atual (+${topNode.perPointPct.toFixed(2)}% DPS por ponto: ${(topNode.stats || []).slice(0, 2).join(" · ")}).`,
      });
    }

    if (pobEhpNodes.length > 0 && (bossProf.ehp < C.level * 120 || !aud.pinnacle_ready)) {
      const topDef = pobEhpNodes[0];
      actions.push({
        title: `Reforçar defesa na árvore com "${topDef.name}" (${topDef.cost} ${topDef.cost === 1 ? "ponto" : "pontos"})`,
        gainBadge: `+${topDef.gainPct.toFixed(1)}% EHP`,
        contextBadge: "Sobrevivência",
        cost: "grátis",
        tag: "Skill Tree",
        focusTreeIdx: 0,
        focusTreeMode: "ehp",
        ctaLabel: "Ver Nó Defensivo →",
        detail: `Por quê: aumenta seu pool efetivo contra one-shots (${(topDef.stats || []).slice(0, 2).join(" · ")}).`,
      });
    }

    // 4) Weakest Equipment Piece to Upgrade
    const weakestGear = C.gear.find((g) => g.verdict === "ruim" && !g.rawSlot.includes("Swap")) ||
      C.gear.find((g) => g.verdict === "medio" && !g.rawSlot.includes("Swap"));
    if (weakestGear) {
      actions.push({
        title: `Substituir ${weakestGear.slot} (${weakestGear.name})`,
        gainBadge: weakestGear.verdict === "ruim" ? "Slot Mais Fraco" : "Bom Ganho no Trade",
        contextBadge: "Equipamento",
        cost: "médio",
        tag: "Trade2",
        tradeSlot: weakestGear.rawSlot,
        ctaLabel: "Buscar no Trade2 →",
        detail: `Por quê: ${weakestGear.comment}`,
      });
    }

    // 5) Free Campaign Quests & Idle Spirit
    if (C.quests.length > 0) {
      actions.push({
        title: `Buscar ${C.quests.length} recompensa(s) permanente(s) de campanha esquecida(s)`,
        gainBadge: "Bônus Permanente",
        contextBadge: "Personagem",
        cost: "grátis",
        tag: "Campanha",
        goto: "roadmap",
        ctaLabel: "Ver Lista →",
        detail: `Por quê: poder gratuito que falta no seu personagem (${C.quests.map((q) => `${q.name}: ${q.reward}`).join(" · ")}).`,
      });
    }

    const spirOpt = aud.spirit_optimization;
    if (spirOpt && (prof.spirit_unreserved >= 30 || (spirOpt.added_candidates || []).length > 0)) {
      const cands = (spirOpt.added_candidates || [])
        .map((c) => (typeof c === "string" ? c : c.skill_name || c.name || ""))
        .filter(Boolean)
        .join(", ");
      actions.push({
        title: `Aproveitar ${prof.spirit_unreserved} de Spirit livre (${prof.spirit_reserved}/${prof.spirit_total} usado)`,
        gainBadge: "Spirit Ocioso",
        contextBadge: "Buffs / Auras",
        cost: "grátis",
        tag: "Spirit",
        goto: "gems",
        ctaLabel: "Ver Gemas →",
        detail: cands
          ? `Por quê: você tem Spirit livre suficiente para ativar ${cands} sem trocar nenhum item.`
          : `Por quê: há ${prof.spirit_unreserved} de Spirit sobrando que pode sustentar suportes de reserva (Precision, Clarity, Vitality, Cannibalism) ou um buff defensivo.`,
      });
    }

    const A = {
      ...refreshedGearAnalysis,
      nextPassives: pobDpsNodes.length ? pobDpsNodes : refreshedGearAnalysis.nextPassives,
      pobDpsNodes,
      pobEhpNodes,
      pobAnoints,
      nextActions: actions.length ? actions : refreshedGearAnalysis.nextActions,
      verdict: `${C.ascendancy} Nv ${C.level}: ${fmt(clearProf.dps)} DPS em Mapas (${clearProf.main_skill}) · ${fmt(bossProf.dps)} DPS sustentável em Boss (${bossProf.main_skill}) · ${fmt(bossProf.ehp)} EHP (${bossProf.life} Vida / ${bossProf.es} ES).`,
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
    const roleTagMap = { clear: " [Clear]", boss: " [Boss]", combo: " [Combo]", utility: "" };

    const buildGroupOptions = (selectedIdx) =>
      groups
        .filter((g) => g.inferred_role !== "utility" || Number(g.group_index) === selectedIdx)
        .map((g) => {
          const rTag = roleTagMap[g.inferred_role] || "";
          const label = `#${g.group_index} · ${g.skill_name}${rTag} (${g.support_count} sup)`;
          return `<option value="${g.group_index}" ${Number(g.group_index) === selectedIdx ? "selected" : ""}>${esc(label)}</option>`;
        })
        .join("");

    const wasOverridesOpen = Boolean(bar.querySelector("details.ctx-overrides")?.open);

    bar.innerHTML = `
      <div class="ctx-row-top">
        <div style="display:flex;align-items:center;gap:.5rem;flex-wrap:wrap">
          <div class="seg-group" role="group" aria-label="Perfil de combate ativo">
            <button type="button" class="seg-btn ${activeViewMode === "clear" ? "active" : ""}" data-view-mode="clear">
              Mapa / Clear (${fmt(clearProf.dps)})
            </button>
            <button type="button" class="seg-btn ${activeViewMode === "boss" ? "active" : ""}" data-view-mode="boss">
              Boss / Alvo Único (${fmt(bossProf.dps)})
            </button>
            <button type="button" class="seg-btn ${activeViewMode === "compare" ? "active" : ""}" data-view-mode="compare">
              Comparar Lado a Lado
            </button>
          </div>
          ${charMeta.auto_split_applied && clearGrp !== bossGrp ? `<span class="pill good" title="Detectamos automaticamente sua skill de limpeza e sua skill de alvo único">✓ Rotação Clear + Boss detectada</span>` : ""}
        </div>
        <div class="ctx-selectors">
          <label>Skill Mapa (Clear):
            <select id="ctx-clear-skill" aria-label="Skill principal de Clear">
              ${buildGroupOptions(clearGrp)}
            </select>
          </label>
          <label>Skill Boss (Single-Target):
            <select id="ctx-boss-skill" aria-label="Skill principal de Boss">
              ${buildGroupOptions(bossGrp)}
            </select>
          </label>
        </div>
      </div>
      <details class="ctx-overrides" ${wasOverridesOpen || activeOverrideCount > 0 ? "open" : ""}>
        <summary>⚙ Condições Reais Sustentadas no Boss (${activeOverrideCount} ativas — marque apenas o que sua build gera em alvo único)</summary>
        <div class="override-grid">
          ${BOSS_OVERRIDE_CATALOG.map(
            ([key, label]) => `
            <label>
              <input type="checkbox" data-boss-override="${esc(key)}" ${activeOverrides[key] ? "checked" : ""}>
              ${esc(label)}
            </label>
          `
          ).join("")}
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
    clearSel?.addEventListener("change", async () => {
      await reconfigureProfiles({ clearSkillGroup: Number(clearSel.value), refreshSupports: true });
    });
    bossSel?.addEventListener("change", async () => {
      await reconfigureProfiles({ bossSkillGroup: Number(bossSel.value), refreshSupports: true });
    });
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

  function renderComingSoonPanel(panelId, title, summaryText) {
    const el = $(panelId);
    if (!el) return;
    el.innerHTML = `
      <div class="coming-soon-card">
        <span class="pill gold">Em breve</span>
        <h1>${esc(title)}</h1>
        <p>${esc(summaryText)}</p>
        <div style="display:flex;justify-content:center;gap:.6rem;flex-wrap:wrap">
          <button type="button" class="btn" data-goto="overview">← Voltar ao Resumo da Build</button>
          <button type="button" class="btn secondary" data-goto="roadmap">Ver Upgrades &amp; Trade</button>
        </div>
      </div>
    `;
  }

  function renderActionCta(act) {
    if (act.tradeSlot) {
      return `<button type="button" class="btn secondary btn-sm" data-trade-slot="${esc(act.tradeSlot)}">${esc(act.ctaLabel || "Buscar no Trade2 →")}</button>`;
    }
    if (act.focusTreeIdx !== undefined) {
      return `<button type="button" class="btn secondary btn-sm" data-focus-tree-idx="${act.focusTreeIdx}" data-focus-tree-mode="${esc(act.focusTreeMode || "dps")}">${esc(act.ctaLabel || "Ver na Árvore →")}</button>`;
    }
    if (act.goto) {
      return `<button type="button" class="btn secondary btn-sm" data-goto="${esc(act.goto)}">${esc(act.ctaLabel || "Abrir →")}</button>`;
    }
    return "";
  }

  // ---------- Renderização Principal ----------
  function renderAll(rawBuild, payload = currentEnginePayload) {
    rawParsedBuild = rawBuild;
    const baseAnalysis = window.POE2_ENGINE.evaluateGearAndBuild(rawBuild);
    const merged = applyEnginePayload(rawBuild, baseAnalysis, payload);
    currentBuild = merged.build;
    currentAnalysis = merged.analysis;

    const C = currentBuild;
    const A = currentAnalysis;
    const s = C.stats;
    const P = C.enginePayload;

    renderContextBar(P);

    $("#char-sub").textContent = `${C.name} · Nv ${C.level}`;
    const linkEl = $("#ninja-link");
    if (linkEl) {
      if (C.source) {
        linkEl.href = C.source;
        linkEl.hidden = false;
      } else {
        linkEl.hidden = true;
      }
    }

    const clearProfObj = P?.profiles?.clear;
    const bossProfObj = P?.profiles?.boss;
    const rawTooltipDps = P?.profiles?.raw?.dps;
    const inflationPct = P?.audit?.dps_inflation_pct || 0;

    // Semáforo rápido de saúde (4 pontos diretos)
    const fireDef = Math.max(0, 75 - (s.res.fire ?? 0));
    const coldDef = Math.max(0, 75 - (s.res.cold ?? 0));
    const lightDef = Math.max(0, 75 - (s.res.lightning ?? 0));
    const resAllCapped = fireDef === 0 && coldDef === 0 && lightDef === 0;
    const resHealthState = !resAllCapped ? "bad" : (s.res.chaos < 15 && !s.res.chaosImmune ? "warn" : "good");
    const resHealthDesc = !resAllCapped
      ? `Faltam ${[fireDef ? `+${fireDef}% Fogo` : "", coldDef ? `+${coldDef}% Frio` : "", lightDef ? `+${lightDef}% Raio` : ""].filter(Boolean).join(", ")} para 75%.`
      : `Elementais em 75/75/75% · Caos ${s.res.chaosImmune ? "Imune (CI)" : `${s.res.chaos}%`}.`;

    const isCiOrHighEs = s.life <= 1 || (s.es >= 2200 && s.es > s.life * 1.5);
    const poolGood = isCiOrHighEs ? s.es >= C.level * 35 : s.life + s.es >= C.level * 24;
    const poolWarn = isCiOrHighEs ? s.es >= C.level * 22 : s.life + s.es >= C.level * 18;
    const poolState = poolGood ? "good" : poolWarn ? "warn" : "bad";
    const poolDesc = `${s.life} Vida + ${s.es} ES · Maior hit físico suportado: ${fmt(s.maxHit?.physical || 0)}.`;

    const manaOk = s.manaSustainable !== false;
    const manaState = manaOk ? "good" : "warn";
    const manaDesc =
      s.manaNetSustain !== undefined
        ? `${manaOk ? "Sustentável" : "Atenção em Boss longo"} (saldo ${s.manaNetSustain >= 0 ? "+" : ""}${s.manaNetSustain} mana/s · custo ${s.manaCost || 0}/uso).`
        : `${s.mana} Mana total · regen ${s.regen?.mana || 0}/s.`;

    const attrReqOk =
      (!s.attributes?.req_str || s.attributes.str >= s.attributes.req_str) &&
      (!s.attributes?.req_dex || s.attributes.dex >= s.attributes.req_dex) &&
      (!s.attributes?.req_int || s.attributes.int >= s.attributes.req_int);
    const spiritFree = s.spiritUnreserved ?? 0;
    const spiritState = !attrReqOk ? "bad" : spiritFree >= 30 ? "warn" : "good";
    const spiritDesc = !attrReqOk
      ? "Atributos abaixo do requisito de alguma gema ou item!"
      : `Spirit: ${s.spiritReserved ?? 0}/${s.spirit} usado (${spiritFree} livre) · ${s.attributes.str} For / ${s.attributes.dex} Des / ${s.attributes.int} Int.`;

    const top3Actions = (A.nextActions || []).slice(0, 3);

    // 1) RESUMO & DIAGNÓSTICO (Direto ao Ponto)
    $("#p-overview").innerHTML = `
      <header style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.75rem;align-items:center">
        <div>
          <h1 style="margin-bottom:.2rem">${esc(C.name)}</h1>
          <p class="muted" style="margin:0">${esc(C.ascendancy)} (${esc(C.className)}) · Nível ${C.level} · ${esc(C.league)}</p>
        </div>
        <div style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:center">
          ${P ? `<span class="pill ${P.audit?.pinnacle_ready && resAllCapped ? "good" : "warn"}">${P.audit?.pinnacle_ready && resAllCapped ? "✓ Build Equilibrada para Endgame" : "⚠ Há Pontos de Melhoria Abaixo"}</span>` : ""}
          <button type="button" class="btn btn-sm" data-goto="roadmap">Ver Todos os Upgrades &amp; Trade →</button>
          <button type="button" class="btn secondary btn-sm" data-goto="tree">Abrir Skill Tree</button>
        </div>
      </header>

      <div class="hero-3">
        <div class="hero-card ${activeViewMode === "clear" ? "highlight" : ""}">
          <div class="eyebrow"><span>Mapa / Limpeza (Clear)</span><span class="pill">Múltiplos Alvos</span></div>
          <div class="big-val">${fmt(clearProfObj?.dps ?? C.dps[0]?.dps ?? 0)} <small style="font-size:.95rem;font-weight:500" class="muted">DPS</small></div>
          <div class="skill-tag">${esc(clearProfObj?.main_skill || C.dps[0]?.skill || "Skill Principal")}</div>
          <div class="hero-foot">${clearProfObj ? `${clearProfObj.speed}/s · Crit ${clearProfObj.crit_chance}% · Movimento ${clearProfObj.movement_pct}%` : "Velocidade e cobertura para mapas"}</div>
        </div>

        <div class="hero-card ${activeViewMode !== "clear" ? "highlight" : ""}">
          <div class="eyebrow"><span>Pinnacle Boss (Alvo Único)</span><span class="pill gold">Dano Real</span></div>
          <div class="big-val" style="color:var(--gold)">${fmt(bossProfObj?.dps ?? C.dps[0]?.dps ?? 0)} <small style="font-size:.95rem;font-weight:500" class="muted">DPS</small></div>
          <div class="skill-tag">${esc(bossProfObj?.main_skill || C.dps[0]?.skill || "Skill Boss")}</div>
          <div class="hero-foot">
            ${bossProfObj ? `${bossProfObj.speed}/s · Crit ${bossProfObj.crit_chance}% (${bossProfObj.crit_multi}% multi) · Acerto ${bossProfObj.hit_chance}%` : ""}
            ${rawTooltipDps && Math.abs(rawTooltipDps - (bossProfObj?.dps || 0)) > 50 ? `<br><span title="O PoB bruto tinha buffs temporários de mapa marcados">Tooltip bruto exportado: ${fmt(rawTooltipDps)} (${inflationPct > 0 ? "+" : ""}${inflationPct}%)</span>` : ""}
          </div>
        </div>

        <div class="hero-card">
          <div class="eyebrow"><span>Sobrevivência &amp; Mitigação</span><span class="pill ${poolState}">${poolState === "good" ? "Sólida" : poolState === "warn" ? "Moderada" : "Frágil"}</span></div>
          <div class="big-val">${fmt(s.ehp)} <small style="font-size:.95rem;font-weight:500" class="muted">EHP</small></div>
          <div class="skill-tag" style="color:var(--text)">${s.life} Vida &nbsp;·&nbsp; ${s.es} Energy Shield</div>
          <div class="hero-foot">${Number(s.evasion || 0).toLocaleString("pt-BR")} Evasão (${s.evadeChance}%) · ${s.armour} Armadura${s.blockChance ? ` · ${s.blockChance}% Block` : ""}</div>
        </div>
      </div>

      <div class="health-strip">
        <div class="health-item ${resHealthState}">
          <div class="h-title"><span>Resistências</span><span class="pill ${resHealthState}">${resAllCapped ? "75% Cap OK" : "Abaixo de 75%"}</span></div>
          <div class="h-desc">${esc(resHealthDesc)}</div>
        </div>
        <div class="health-item ${poolState}">
          <div class="h-title"><span>Vida &amp; Maior Golpe</span><span class="pill ${poolState}">${poolState === "good" ? "Seguro" : "Atenção"}</span></div>
          <div class="h-desc">${esc(poolDesc)}</div>
        </div>
        <div class="health-item ${manaState}">
          <div class="h-title"><span>Sustento de Mana</span><span class="pill ${manaState}">${manaOk ? "OK" : "Gasto Alto"}</span></div>
          <div class="h-desc">${esc(manaDesc)}</div>
        </div>
        <div class="health-item ${spiritState}">
          <div class="h-title"><span>Spirit &amp; Atributos</span><span class="pill ${spiritState}">${!attrReqOk ? "Falta Atrib." : spiritFree >= 30 ? `${spiritFree} Livre` : "Otimizado"}</span></div>
          <div class="h-desc">${esc(spiritDesc)}</div>
        </div>
      </div>

      ${P && activeViewMode === "compare" && clearProfObj && bossProfObj ? `
      <div class="card verdict">
        <h3>⚔ Comparativo Lado a Lado: Mapa / Clear vs. Pinnacle Boss</h3>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Métrica Real (PoB2 1.0)</th>
                <th class="num">Mapa / Clear (${esc(clearProfObj.main_skill)})</th>
                <th class="num">Boss / Alvo Único (${esc(bossProfObj.main_skill)})</th>
              </tr>
            </thead>
            <tbody>
              <tr><td><b>DPS Sustentável</b></td><td class="num">${fmt(clearProfObj.dps)}</td><td class="num" style="color:var(--gold);font-weight:700">${fmt(bossProfObj.dps)}</td></tr>
              <tr><td>Velocidade (Ações/s)</td><td class="num">${clearProfObj.speed}/s</td><td class="num">${bossProfObj.speed}/s</td></tr>
              <tr><td>Chance / Dano Crítico</td><td class="num">${clearProfObj.crit_chance}% (${clearProfObj.crit_multi}%)</td><td class="num">${bossProfObj.crit_chance}% (${bossProfObj.crit_multi}%)</td></tr>
              <tr><td>Saldo de Mana por Segundo</td><td class="num">${clearProfObj.mana_net_sustain >= 0 ? "+" : ""}${clearProfObj.mana_net_sustain}/s</td><td class="num" style="color:${bossProfObj.mana_sustainable ? "var(--good)" : "var(--bad)"}">${bossProfObj.mana_net_sustain >= 0 ? "+" : ""}${bossProfObj.mana_net_sustain}/s</td></tr>
              <tr><td>EHP / Max Hit Físico</td><td class="num">${fmt(clearProfObj.ehp)} (${fmt(clearProfObj.max_hit.physical)})</td><td class="num">${fmt(bossProfObj.ehp)} (${fmt(bossProfObj.max_hit.physical)})</td></tr>
            </tbody>
          </table>
        </div>
      </div>` : ""}

      <section class="card verdict">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem;flex-wrap:wrap;margin-bottom:.75rem">
          <div>
            <h2 style="margin:0;font-size:1.15rem">🎯 Top 3 Upgrades Recomendados Agora (e Por Quê)</h2>
            <small class="muted">Ordenados pelo maior retorno prático para <b>${esc(C.name)}</b> sem misturar Clear com Single-Target.</small>
          </div>
          <button type="button" class="btn secondary btn-sm" data-goto="roadmap">Ver lista completa (${A.nextActions.length}) →</button>
        </div>
        <div class="priority-list">
          ${top3Actions
            .map(
              (act, idx) => `
            <div class="priority-card">
              <div class="priority-num">${idx + 1}</div>
              <div class="priority-body">
                <strong>${esc(act.title)}</strong>
                <p class="priority-why">${esc(act.detail)}</p>
                <div class="priority-tags">
                  ${act.gainBadge ? `<span class="pill good">${esc(act.gainBadge)}</span>` : ""}
                  ${act.contextBadge ? `<span class="pill gold">${esc(act.contextBadge)}</span>` : ""}
                  <span class="pill">Custo: ${esc(act.cost || "barato")}</span>
                </div>
              </div>
              <div>${renderActionCta(act)}</div>
            </div>
          `
            )
            .join("")}
        </div>
      </section>

      <div class="grid-2">
        <div class="card">
          <h3>Resistências Atuais</h3>
          ${resBars(s.res)}
        </div>
        <div class="card">
          <h3>Maior Golpe Único que Você Sobrevive (Max Hit)</h3>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Elemento</th><th class="num">Seu Limite Atual</th><th class="num">Meta Segura (Nv ${C.level})</th></tr></thead>
              <tbody>
                ${[
                  ["physical", "Físico", C.level >= 85 ? 5000 : 2400],
                  ["fire", "Fogo", C.level >= 85 ? 9000 : 3800],
                  ["cold", "Frio", C.level >= 85 ? 9000 : 3800],
                  ["lightning", "Raio", C.level >= 85 ? 9000 : 3800],
                  ["chaos", "Caos", C.level >= 85 ? 4500 : 2000],
                ]
                  .map(([k, lbl, goal]) => {
                    const v = s.maxHit?.[k] || 0;
                    const st = v < goal * 0.65 ? "var(--bad)" : v < goal ? "var(--warn)" : "var(--good)";
                    return `<tr><td>${lbl}</td><td class="num" style="font-weight:700;color:${st}">${fmt(v)}</td><td class="num muted">${fmt(goal)}+</td></tr>`;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      ${P && (P.audit?.stripped_flags?.length || P.audit?.patch_1_0_alerts?.length) ? `
      <details class="card clean-disclosure" style="border-top-style:solid">
        <summary>Detalhes Técnicos da Auditoria PoB2 (${(P.audit.stripped_flags?.length || 0) + (P.audit.patch_1_0_alerts?.length || 0)} notas)</summary>
        <div style="margin-top:.65rem;font-size:.84rem;display:flex;flex-direction:column;gap:.5rem">
          ${P.audit.stripped_flags?.length ? `<div><strong>Condições temporárias desmarcadas no cálculo de Boss:</strong> <span class="muted">${P.audit.stripped_flags.map((sf) => esc(sf.flag)).join(", ")} (evita DPS falso que não funciona em chefe). Se sua build sustenta alguma delas em alvo único, ative na barra superior.</span></div>` : ""}
          ${(P.audit.patch_1_0_alerts || []).slice(0, 4).map((al) => `<div><strong>${esc(al.title)}:</strong> <span class="muted">${esc(al.detail)}</span></div>`).join("")}
        </div>
      </details>` : ""}
    `;

    // 2) UPGRADES & TRADE (Unificado, Direto ao Ponto e com Links Curtos Verificados)
    renderRoadmapPanel(C, A, P);

    // 3) EQUIPAMENTO (Reescrito para Leitura Humana Clara)
    renderGearPanel(C);

    // 4) GEMAS (Clear vs. Boss)
    renderGemsPanel(C, P);

    // 5) SKILL TREE INTERATIVA
    $("#p-tree").innerHTML = `
      <header style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.5rem;align-items:end">
        <div>
          <h1>Skill Tree Interativa (PoE 2 · 1.0)</h1>
          <p class="muted" style="margin:0">Clique em uma sugestão em "Upar a seguir" à direita para traçar a rota pontilhada exata no mapa.</p>
        </div>
      </header>
      <div id="tree-mount"></div>
      <details class="card clean-disclosure" style="border-top-style:solid">
        <summary>Ver Keystones (${A.keystones.length}), Ascendência (${A.ascNodes.length}) e Notáveis Alocados (${A.notables.length})</summary>
        <div class="grid-2" style="margin-top:.75rem">
          <div>
            <strong style="color:var(--gold)">Keystones &amp; Ascendência</strong>
            ${A.keystones.map((k) => `<p style="margin:.35rem 0"><strong>◆ ${esc(k.name)}</strong><br><span class="muted" style="font-size:.83rem">${esc(k.stats.join(" · "))}</span></p>`).join("") || `<p class="muted">Nenhuma keystone alocada.</p>`}
            <hr style="border:0;border-top:1px solid var(--border);margin:.6rem 0">
            ${A.ascNodes.map((n) => `<p style="margin:.35rem 0"><strong>✦ ${esc(n.name)}</strong><br><span class="muted" style="font-size:.83rem">${esc(n.stats.join(" · "))}</span></p>`).join("")}
          </div>
          <div>
            <strong style="color:var(--gold)">Notáveis Alocados (${A.notables.length})</strong>
            <ul style="margin:.35rem 0 0;padding-inline-start:1.1rem;font-size:.83rem;max-height:280px;overflow-y:auto">
              ${A.notables.map((n) => `<li style="margin-bottom:.25rem"><strong>${esc(n.name)}</strong>: <span class="muted">${esc(n.stats.join(" · "))}</span></li>`).join("")}
            </ul>
          </div>
        </div>
      </details>
    `;
    treeController = window.POE2_TREE_VIEWER.createTreeViewer($("#tree-mount"), C, A);

    // 6) IMPORTAR / TROCAR BUILD
    renderPoBPanel(C);

    // 7, 8, 9) MÓDULOS INATIVADOS ("EM BREVE")
    renderComingSoonPanel(
      "#p-sim",
      "Simulador de Upgrade — Em breve",
      "Estamos redesenhando o comparador de itens para ficar muito mais visual, simples e integrado passo a passo. Enquanto isso, você pode colar qualquer item (Ctrl+C) diretamente no Consultor IA ao lado ou usar a aba Upgrades & Trade!"
    );
    renderComingSoonPanel(
      "#p-meta",
      "Builds Semelhantes & Meta — Em breve",
      "A comparação automática com personagens semelhantes do ladder para todas as classes e skills do PoE 2 chegará em breve."
    );
    renderComingSoonPanel(
      "#p-docs",
      "Patch Notes & Guia PoE2DB — Em breve",
      "O resumo dinâmico de notas de atualização filtrado exclusivamente pelas gemas e itens da sua build estará disponível em breve."
    );

    if ($("#tab-roadmap")?.getAttribute("aria-selected") === "true" && DESKTOP && P) {
      ensureDefaultTradePicks();
    }

    window.dispatchEvent(
      new CustomEvent("poe2bp:build-updated", {
        detail: { build: currentBuild, analysis: currentAnalysis, payload: currentEnginePayload, viewMode: activeViewMode },
      })
    );
  }

  // ---------- EQUIPAMENTO CLARO E EXPLICADO ----------
  function renderGearPanel(C) {
    const nonSwap = C.gear.filter((g) => !g.rawSlot.includes("Swap"));
    const weakCount = nonSwap.filter((g) => g.verdict === "ruim" || g.verdict === "medio").length;
    const strongCount = nonSwap.filter((g) => g.verdict === "bom").length;

    const filteredGear = C.gear.filter((g) => {
      if (gearFilterMode === "weak") return !g.rawSlot.includes("Swap") && (g.verdict === "ruim" || g.verdict === "medio");
      if (gearFilterMode === "strong") return g.verdict === "bom";
      return true;
    });

    const buildItemStatPills = (g) => {
      const pills = [];
      if (g.itemEv) pills.push(`<span class="g-pill def">${g.itemEv} Evasão</span>`);
      if (g.itemEs) pills.push(`<span class="g-pill def">${g.itemEs} ES</span>`);
      if (g.itemArmour) pills.push(`<span class="g-pill def">${g.itemArmour} Armadura</span>`);
      if (g.life > 0) pills.push(`<span class="g-pill life">+${g.life} Vida</span>`);
      else if (!g.weaponSlot && !g.rawSlot.includes("Swap") && g.rarity !== "unique" && C.stats.life > 1) {
        pills.push(`<span class="g-pill miss">Sem +Vida</span>`);
      }
      if (g.fire || g.cold || g.lightning) {
        const rParts = [
          g.fire ? `Fogo +${g.fire}%` : "",
          g.cold ? `Frio +${g.cold}%` : "",
          g.lightning ? `Raio +${g.lightning}%` : "",
        ].filter(Boolean);
        pills.push(`<span class="g-pill res">${rParts.join(" · ")}</span>`);
      } else if (!g.weaponSlot && !g.rawSlot.includes("Swap") && g.rarity !== "unique") {
        pills.push(`<span class="g-pill miss">0% Res. Elemental</span>`);
      }
      if (g.chaos > 0) pills.push(`<span class="g-pill res">Caos +${g.chaos}%</span>`);
      if (g.skillLevelLabels?.length) {
        g.skillLevelLabels.forEach((lbl) => pills.push(`<span class="g-pill dmg">${esc(lbl)}</span>`));
      }
      if (g.spirit > 0) pills.push(`<span class="g-pill dmg">+${g.spirit} Spirit</span>`);
      if (g.moveSpeed > 0) pills.push(`<span class="g-pill def">+${g.moveSpeed}% Movimento</span>`);
      if (g.attackCastSpeed > 0) pills.push(`<span class="g-pill dmg">+${g.attackCastSpeed}% Velocidade</span>`);
      if (g.critChanceMod > 0 || g.critDmgMod > 0) {
        pills.push(`<span class="g-pill dmg">Crítico ${g.critChanceMod ? `+${g.critChanceMod}%` : ""} ${g.critDmgMod ? `+${g.critDmgMod}% Multi` : ""}</span>`);
      }
      if (g.str || g.dex || g.int) {
        const aParts = [g.str ? `+${g.str} For` : "", g.dex ? `+${g.dex} Des` : "", g.int ? `+${g.int} Int` : ""].filter(Boolean);
        pills.push(`<span class="g-pill">${aParts.join(" · ")}</span>`);
      }
      return pills.join("");
    };

    $("#p-gear").innerHTML = `
      <header style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.65rem;align-items:center">
        <div>
          <h1 style="margin-bottom:.2rem">Equipamento Equipado (${esc(C.name)})</h1>
          <p class="muted" style="margin:0">Resumo traduzido do que cada peça entrega hoje e quais slots trazem mais resultado ao trocar.</p>
        </div>
        <div class="seg-group" role="group" aria-label="Filtrar equipamentos">
          <button type="button" class="seg-btn ${gearFilterMode === "all" ? "active" : ""}" data-gear-filter="all">Todos (${C.gear.length})</button>
          <button type="button" class="seg-btn ${gearFilterMode === "weak" ? "active" : ""}" data-gear-filter="weak">Onde Melhorar (${weakCount})</button>
          <button type="button" class="seg-btn ${gearFilterMode === "strong" ? "active" : ""}" data-gear-filter="strong">Peças Fortes (${strongCount})</button>
        </div>
      </header>

      <div class="grid-2">
        ${filteredGear
          .map((g) => {
            const [cls, txt] = verdictPill[g.verdict || "ok"];
            const canTrade = DESKTOP && EQUIP_SLOT_OPTIONS.includes(g.rawSlot);
            return `
            <article class="card item ${esc(g.rarity)}">
              <div class="item-head">
                <div>
                  <div style="font-size:.74rem;text-transform:uppercase;letter-spacing:.05em;color:var(--gold);font-weight:700">${esc(g.slot)}</div>
                  <h3 style="margin:.1rem 0">${esc(g.name)}</h3>
                  <div class="base">${esc(g.base)}${g.ilvl ? ` · Nível do Item (ilvl) ${g.ilvl}` : ""}${g.quality ? ` · Qualidade +${g.quality}%` : ""}</div>
                </div>
                <span class="pill ${cls}">${txt}</span>
              </div>

              <div class="gear-pills">${buildItemStatPills(g)}</div>

              <div class="why-box">
                <strong>Diagnóstico:</strong> ${esc(g.comment || "")}
              </div>

              <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem;flex-wrap:wrap;margin-top:.55rem">
                <details class="clean-disclosure" style="margin:0;border:0;padding:0;flex:1 1 220px">
                  <summary>Ver todos os modificadores (${g.mods.length})</summary>
                  <ul style="margin:.45rem 0 0;padding-inline-start:1.1rem;font-size:.8rem;color:#cfd8ff">
                    ${(g.implicitLines || []).map((m) => `<li><span class="muted">[Implícito]</span> ${esc(m)}</li>`).join("")}
                    ${(g.runeLines || []).map((m) => `<li><span style="color:var(--gold)">[Runa]</span> ${esc(m)}</li>`).join("")}
                    ${(g.explicitLines?.length ? g.explicitLines : g.mods).map((m) => `<li>${esc(m)}</li>`).join("")}
                  </ul>
                </details>
                ${canTrade && (g.verdict === "ruim" || g.verdict === "medio") ? `<button type="button" class="btn secondary btn-sm" data-trade-slot="${esc(g.rawSlot)}">Buscar Upgrade no Trade2 →</button>` : ""}
              </div>
            </article>`;
          })
          .join("") || `<div class="card"><p class="muted" style="margin:0">Nenhum item neste filtro.</p></div>`}
      </div>

      ${C.flasks?.length ? `
      <div class="card">
        <h3 style="margin-top:0">Frascos &amp; Charms Ativos</h3>
        <div class="grid-2" style="gap:.55rem">
          ${C.flasks.map((f) => `<div style="background:var(--surface-2);border:1px solid var(--border);border-radius:7px;padding:.5rem .7rem;font-size:.83rem"><strong>${esc(f.name)}</strong><div class="muted" style="font-size:.79rem">${esc(f.info)}</div></div>`).join("")}
        </div>
      </div>` : ""}
    `;

    $("#p-gear").querySelectorAll("[data-gear-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        gearFilterMode = btn.dataset.gearFilter || "all";
        renderGearPanel(C);
      });
    });
  }

  // ---------- UPGRADES & TRADE2 (Unificado e Explicado) ----------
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
    if (currentBuild) renderRoadmapPanel(currentBuild, currentAnalysis, currentEnginePayload);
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
      if (currentBuild) renderRoadmapPanel(currentBuild, currentAnalysis, currentEnginePayload);
      return res;
    } catch (err) {
      lastTradePicksState = { ...lastTradePicksState, loading: false, error: err.message || String(err) };
      if (currentBuild) renderRoadmapPanel(currentBuild, currentAnalysis, currentEnginePayload);
      throw err;
    }
  }

  function ensureDefaultTradePicks() {
    if (!DESKTOP || !currentEnginePayload || lastTradePicksState.loading) return;
    const targetProf = activeViewMode === "clear" ? "clear" : "boss";
    if (
      lastTradePicksState.gen === currentEnginePayload.build_generation &&
      lastTradePicksState.data &&
      lastTradePicksState.profile === targetProf
    ) {
      return;
    }
    const weakest = currentBuild?.gear?.find((g) => g.verdict === "ruim" && EQUIP_SLOT_OPTIONS.includes(g.rawSlot));
    fetchTradePicks({
      equipSlot: lastTradePicksState.slot || weakest?.rawSlot || null,
      profile: targetProf,
    }).catch(() => {});
  }

  function renderRoadmapPanel(C, A, P) {
    const td = P && lastTradePicksState.gen === P.build_generation ? lastTradePicksState.data : null;
    const rx = td?.waystone_regex;
    const DONE_KEY = "poe2bp-done-v2-" + C.name;
    const done = new Set(JSON.parse(localStorage.getItem(DONE_KEY) || "[]"));
    const weakSlots = (C.gear || []).filter(
      (g) => !g.rawSlot.includes("Swap") && EQUIP_SLOT_OPTIONS.includes(g.rawSlot) && (g.verdict === "ruim" || g.verdict === "medio")
    );

    $("#p-roadmap").innerHTML = `
      <header>
        <h1 style="margin-bottom:.2rem">Plano de Upgrades &amp; Compras no Trade2</h1>
        <p class="muted" style="margin:0">Passo a passo claro para evoluir <b>${esc(C.name)}</b>: primeiro o que é grátis na sua build, depois onde investir moedas no Trade oficial.</p>
      </header>

      <section class="card">
        <h2 style="margin-top:0;font-size:1.15rem">1. Passo a Passo de Melhorias (O que fazer e Por quê)</h2>
        <ol class="todo">
          ${(A?.nextActions || [])
            .map(
              (n, i) => `
            <li>
              <div>
                <strong>${esc(n.title)}</strong>
                <p>${esc(n.detail)}</p>
                <div class="meta">
                  ${n.gainBadge ? `<span class="pill good">${esc(n.gainBadge)}</span>` : ""}
                  ${n.contextBadge ? `<span class="pill gold">${esc(n.contextBadge)}</span>` : `<span class="pill gold">${esc(n.tag)}</span>`}
                  <span class="pill ${n.cost === "grátis" ? "good" : ""}">Custo: ${esc(n.cost)}</span>
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:.6rem">
                ${renderActionCta(n)}
                <label><input type="checkbox" data-done-idx="${i}" ${done.has(i) ? "checked" : ""}> Feito</label>
              </div>
            </li>`
            )
            .join("")}
        </ol>
      </section>

      ${weakSlots.length ? `
      <section class="card">
        <h2 style="margin-top:0;font-size:1.15rem">2. Peças da Sua Build que Mais Valem a Pena Trocar</h2>
        <div class="grid-3">
          ${weakSlots
            .slice(0, 3)
            .map(
              (g) => `
            <div style="background:var(--surface-2);border:1px solid var(--border);border-radius:9px;padding:.8rem .95rem;display:flex;flex-direction:column;justify-content:space-between;gap:.55rem">
              <div>
                <div style="display:flex;justify-content:space-between;gap:.4rem;align-items:center">
                  <strong style="color:var(--gold)">${esc(g.slot)}</strong>
                  <span class="pill ${g.verdict === "ruim" ? "bad" : "warn"}">${g.verdict === "ruim" ? "Prioridade Alta" : "Upgrade Médio"}</span>
                </div>
                <div style="font-size:.88rem;font-weight:600;margin-top:.15rem">${esc(g.name)} <span class="muted" style="font-weight:400">(ilvl ${g.ilvl})</span></div>
                <p class="muted" style="font-size:.81rem;margin:.35rem 0 0">${esc(g.comment)}</p>
              </div>
              <button type="button" class="btn secondary btn-sm" data-trade-slot="${esc(g.rawSlot)}">Gerar Busca para ${esc(g.slot)} →</button>
            </div>`
            )
            .join("")}
        </div>
      </section>` : ""}

      ${DESKTOP && P ? `
      <section class="card verdict">
        <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.6rem;align-items:center">
          <div>
            <h2 style="margin:0;font-size:1.15rem">3. Busca Ponderada no PoE 2 Trade2 Oficial</h2>
            <small class="muted">O PoB2 calcula quanto cada atributo vale para <b>${esc(C.name)}</b> e gera um link curto verificado (Instant Buyout) sem erro de sessão.</small>
          </div>
          <span class="pill gold">Liga: ${esc(C.league)}</span>
        </div>

        <div class="form-grid" style="margin-top:.75rem">
          <label class="field">Qual Peça Buscar?
            <select id="tr-slot">
              <option value="" ${!lastTradePicksState.slot ? "selected" : ""}>Visão Geral (Peitoral, Amuleto, Anel, Cinto)</option>
              ${EQUIP_SLOT_OPTIONS.map((sl) => `<option value="${esc(sl)}" ${lastTradePicksState.slot === sl ? "selected" : ""}>${esc(SLOT_PT_LABELS[sl] || sl)} (${esc(sl)})</option>`).join("")}
            </select>
          </label>
          <label class="field">Orçamento Máx. (Exalted)
            <input type="number" id="tr-budget" min="1" step="1" placeholder="Ex.: 20" value="${esc(lastTradePicksState.budget)}">
          </label>
          <label class="field">O que Priorizar?
            <select id="tr-objective">
              <option value="balanced" ${lastTradePicksState.objective === "balanced" ? "selected" : ""}>Equilibrado (Dano + Defesa)</option>
              <option value="dps" ${lastTradePicksState.objective === "dps" ? "selected" : ""}>Máximo Dano (DPS)</option>
              <option value="ehp" ${lastTradePicksState.objective === "ehp" ? "selected" : ""}>Máxima Sobrevivência (EHP)</option>
            </select>
          </label>
          <div class="field" style="justify-content:end">
            <button type="button" class="btn" id="btn-run-trade-picks" ${lastTradePicksState.loading ? "disabled" : ""}>
              ${lastTradePicksState.loading ? "Consultando PoB2 + Trade2…" : "Buscar Upgrades no Trade2"}
            </button>
          </div>
        </div>

        ${lastTradePicksState.error ? `<p style="color:var(--bad);font-size:.85rem;margin:.55rem 0 0">Erro: ${esc(lastTradePicksState.error)}</p>` : ""}

        ${td?.trade_cards?.length ? `
        <div class="grid-2" style="margin-top:1rem">
          ${td.trade_cards
            .map((tc) => {
              const slotPt = SLOT_PT_LABELS[tc.slot] || tc.slot;
              const objPt = tc.objective === "FullDPS" ? "Máximo Dano" : tc.objective === "TotalEHP" ? "Máxima Defesa" : "Dano + Defesa";
              return `
              <div class="card" style="background:var(--surface-2)">
                <div class="item-head">
                  <div>
                    <h3 style="margin:0">${esc(slotPt)}</h3>
                    <small class="muted">Foco: ${esc(objPt)}${tc.total_matches !== undefined && tc.total_matches !== null ? ` · ${Number(tc.total_matches).toLocaleString("pt-BR")} itens no mercado` : ""}</small>
                  </div>
                  <span class="pill ${tc.verified_live_url ? "good" : "gold"}">${tc.verified_live_url ? "✓ Link Verificado" : "Filtro Trade2"}</span>
                </div>

                ${tc.top_weights?.length ? `
                  <div style="margin:.55rem 0">
                    <div class="muted" style="font-size:.78rem;margin-bottom:.25rem">Status que mais escalam sua build neste slot:</div>
                    <div class="chips" style="display:flex;flex-wrap:wrap;gap:.3rem">
                      ${tc.top_weights.map((w) => `<span class="chip">${esc(w.label)} · <b>peso ${w.weight}</b></span>`).join("")}
                    </div>
                  </div>` : `<p class="muted" style="font-size:.82rem;margin:.45rem 0">${esc(tc.weights_note || "Filtro pronto para abrir no Trade2 oficial.")}</p>`}

                ${tc.top_picks?.length ? `
                  <div style="margin:.6rem 0;display:flex;flex-direction:column;gap:.45rem">
                    ${tc.top_picks
                      .map(
                        (pk, idx) => `
                      <div style="background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:.55rem .7rem;font-size:.83rem">
                        <div style="display:flex;justify-content:space-between;gap:.4rem;flex-wrap:wrap">
                          <strong>#${idx + 1} ${esc(pk.item_name)}</strong>
                          <span class="pill good">${esc(pk.price)}</span>
                        </div>
                        <div style="margin:.2rem 0;color:var(--good);font-weight:600">
                          Impacto medido no PoB2: ${pk.dps_pct >= 0 ? "+" : ""}${pk.dps_pct}% DPS · ${pk.ehp_pct >= 0 ? "+" : ""}${pk.ehp_pct}% EHP
                        </div>
                        ${pk.mods?.length ? `<div class="muted" style="font-size:.78rem">${pk.mods.map(esc).join(" · ")}</div>` : ""}
                        ${pk.buy_url ? `<div style="margin-top:.35rem"><a href="${esc(pk.buy_url)}" target="_blank" rel="noopener" class="chat-link-btn">Ver anúncio no Trade2 ↗</a></div>` : ""}
                      </div>`
                      )
                      .join("")}
                  </div>` : ""}

                ${tc.trade_url ? `<a href="${esc(tc.trade_url)}" target="_blank" rel="noopener" class="btn btn-sm" style="margin-top:.35rem;display:inline-block;text-decoration:none">Abrir Busca de ${esc(slotPt)} no PoE 2 Trade2 ↗</a>` : ""}
              </div>`;
            })
            .join("")}
        </div>` : ""}

        ${rx ? `
        <div style="margin-top:1rem;padding-top:.85rem;border-top:1px solid var(--border)">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem;flex-wrap:wrap">
            <strong style="font-size:.88rem;color:var(--gold)">🗺 Filtro Regex Seguro de Waystones para ${esc(C.name)}</strong>
            <span class="pill ${rx.char_count <= 50 ? "good" : "bad"}">${rx.char_count} / ${rx.max_chars || 50} caracteres</span>
          </div>
          <div class="regex-box">
            <code id="waystone-regex-code">${esc(rx.regex)}</code>
            <button type="button" class="btn secondary btn-sm" id="btn-copy-waystone-rx">Copiar Regex</button>
            <span id="waystone-rx-msg" class="muted" style="font-size:.78rem"></span>
          </div>
          ${rx.excluded_hazards?.length ? `<div class="muted" style="font-size:.78rem;margin-top:.3rem">Protege contra mods perigosos para sua build: ${esc(rx.excluded_hazards.join(" · "))}</div>` : ""}
        </div>` : ""}
      </section>` : ""}
    `;

    $("#p-roadmap").onchange = (e) => {
      if (!e.target.matches("input[data-done-idx]")) return;
      const i = Number(e.target.dataset.doneIdx);
      e.target.checked ? done.add(i) : done.delete(i);
      localStorage.setItem(DONE_KEY, JSON.stringify([...done]));
    };

    const runBtn = $("#btn-run-trade-picks");
    runBtn?.addEventListener("click", () => {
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

    const copyRxBtn = $("#btn-copy-waystone-rx");
    if (copyRxBtn && rx) {
      copyRxBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(rx.regex);
          $("#waystone-rx-msg").textContent = "Copiada!";
        } catch (_) {
          $("#waystone-rx-msg").textContent = "Selecione e use Ctrl+C.";
        }
      });
    }
  }

  // ---------- GEMAS & ROTAÇÃO (CLEAR VS. SINGLE-TARGET CONSCIENTE) ----------
  function renderGemsPanel(C, P) {
    const clearSup = P?.supports?.clear;
    const bossSup = P?.supports?.boss;
    const hasDistinctSkills =
      clearSup &&
      bossSup &&
      (clearSup.group_index !== bossSup.group_index || clearSup.skill_name !== bossSup.skill_name);

    const renderSupReportCard = (supRep, titlePrefix, isBossProfile) => {
      if (!supRep || (!supRep.current_impacts?.length && !supRep.top_swaps?.length)) return "";
      const zeroGems = (supRep.current_impacts || []).filter((ci) => ci.zero_impact);
      const roleSubtitle = isBossProfile
        ? "Foco: máximo dano sustentável contra 1 chefe (sem buffs falsos de kill)."
        : "Foco: cobertura de área e velocidade para limpar grupos em mapas (gemas de projéteis/área são preservadas!).";

      return `
        <div class="card verdict">
          <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.5rem;align-items:start">
            <div>
              <h3 style="margin:0">${esc(titlePrefix)}: <span style="color:var(--text)">${esc(supRep.skill_name)}</span> <small class="muted">(Grupo #${supRep.group_index})</small></h3>
              <small class="muted">${esc(roleSubtitle)}</small>
            </div>
            ${
              zeroGems.length && isBossProfile
                ? `<span class="pill bad">⚠ ${zeroGems.length} suporte(s) sem efeito contra Alvo Único</span>`
                : `<span class="pill good">✓ Função ${isBossProfile ? "Single-Target" : "Clear"} Validada</span>`
            }
          </div>

          ${supRep.current_impacts?.length ? `
          <div style="margin-top:.7rem">
            <strong style="font-size:.82rem" class="muted">Quanto cada gema de suporte equipada entrega hoje:</strong>
            <div class="chips" style="margin-top:.38rem;display:flex;flex-wrap:wrap;gap:.38rem">
              ${supRep.current_impacts
                .map((ci) => {
                  let cls = "";
                  let badgeTxt = "";
                  if (!isBossProfile && ci.is_clear_utility) {
                    cls = " clear-role";
                    badgeTxt = ci.dps_contribution_pct > 0.2 ? `+${ci.dps_contribution_pct}% · Cobertura Clear` : "↔ Cobertura de Tela (Clear)";
                  } else if (ci.zero_impact) {
                    cls = " zero-boss";
                    badgeTxt = isBossProfile ? "0% contra Boss!" : "0% DPS";
                  } else {
                    if (ci.is_weakest) cls = " miss";
                    badgeTxt = `${ci.dps_contribution_pct > 0 ? "+" : ""}${ci.dps_contribution_pct}% DPS`;
                  }
                  return `<span class="chip${cls}" title="${esc(ci.role_note || `Perda ao remover: ${ci.dps_loss_pct}%`)}">${esc(ci.name)} · <b>${esc(badgeTxt)}</b></span>`;
                })
                .join("")}
            </div>
          </div>` : ""}

          ${supRep.top_swaps?.length ? `
          <div style="margin-top:.8rem;display:flex;flex-direction:column;gap:.5rem">
            <strong style="font-size:.84rem;color:var(--gold)">Melhores Trocas Testadas no PoB2 (${isBossProfile ? "sem afetar seu Clear" : "preservando sua área de limpeza"}):</strong>
            ${supRep.top_swaps
              .slice(0, 3)
              .map(
                (sw, idx) => `
              <div style="background:var(--surface-2);border:1px solid var(--border);border-radius:8px;padding:.6rem .75rem;display:flex;justify-content:space-between;align-items:center;gap:.65rem;flex-wrap:wrap">
                <div style="flex:1 1 280px">
                  <div>
                    <strong>#${idx + 1} ${esc(sw.replaces_gem ? `Trocar ${sw.replaces_gem} → ${sw.name}` : `Adicionar ${sw.name}`)}</strong>
                    ${sw.is_lineage ? ` <span class="pill gold">Lineage</span>` : ""}
                  </div>
                  <div class="muted" style="font-size:.81rem;margin-top:.15rem">${esc(sw.why || `DPS vai de ${fmt(sw.dps_before)} para ${fmt(sw.dps_after)}.`)}</div>
                </div>
                <div style="display:flex;align-items:center;gap:.45rem;flex-wrap:wrap">
                  <span class="pill good" style="font-weight:700">+${sw.dps_pct}% DPS (${fmt(sw.dps_before)} → ${fmt(sw.dps_after)})</span>
                  <span class="pill ${sw.mana_sustainable_after && sw.attributes_met_after ? "" : "warn"}">
                    Mana ${sw.mana_cost_before}→${sw.mana_cost_after}${!sw.attributes_met_after ? " · Falta Atrib." : ""}
                  </span>
                </div>
              </div>`
              )
              .join("")}
          </div>` : `<p class="muted" style="font-size:.84rem;margin:.65rem 0 0">✓ Os suportes atuais já estão bem otimizados para esta função!</p>`}
        </div>`;
    };

    const activeKey = activeViewMode === "clear" ? "clear" : "boss";
    const activeSup = P?.supports?.[activeKey];

    $("#p-gems").innerHTML = `
      <header style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.6rem;align-items:center">
        <div>
          <h1 style="margin-bottom:.2rem">Gemas &amp; Rotação (Clear vs. Single-Target)</h1>
          <p class="muted" style="margin:0">Recomendações separadas por função para nunca estragar sua limpeza de mapas ao otimizar dano em Boss.</p>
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

      ${
        hasDistinctSkills
          ? renderSupReportCard(clearSup, "🗺 Skill de Mapa / Clear", false) +
            renderSupReportCard(bossSup, "⚔ Skill de Pinnacle Boss / Alvo Único", true)
          : renderSupReportCard(
              activeSup,
              activeKey === "clear" ? "🗺 Perfil Mapa / Clear" : "⚔ Perfil Boss / Alvo Único",
              activeKey !== "clear"
            )
      }

      <section>
        <h2 style="font-size:1.1rem;margin-bottom:.6rem">Todas as Habilidades &amp; Buffs da Build (${C.gems.length})</h2>
        <div class="grid-2">
          ${C.gems
            .map((g) => {
              const isClearSk = clearSup?.skill_name && g.skill && clearSup.skill_name.toLowerCase().includes(g.skill.toLowerCase());
              const isBossSk = bossSup?.skill_name && g.skill && bossSup.skill_name.toLowerCase().includes(g.skill.toLowerCase());
              let roleBadge = g.role;
              let pillCls = "";
              if (isClearSk && isBossSk) {
                roleBadge = "Clear + Boss";
                pillCls = "gold";
              } else if (isBossSk) {
                roleBadge = "Boss / Single-Target";
                pillCls = "gold";
              } else if (isClearSk) {
                roleBadge = "Mapa / Clear";
                pillCls = "good";
              }
              return `
              <article class="card gem ${isClearSk || isBossSk ? "main" : ""}">
                <div class="item-head">
                  <h3 style="margin:0">${esc(g.skill)}</h3>
                  <span class="pill ${pillCls}">${esc(roleBadge)}</span>
                </div>
                <div class="muted" style="font-size:.82rem">Nível efetivo ${g.lvl} · Qualidade ${g.q}%</div>
                <div class="chips">
                  ${
                    g.supports.length
                      ? g.supports.map((x) => `<span class="chip">${esc(x)}</span>`).join("")
                      : `<span class="muted" style="font-size:.8rem">Sem suportes linkados</span>`
                  }
                </div>
              </article>`;
            })
            .join("")}
        </div>
      </section>
    `;

    const linChk = $("#chk-include-lineage");
    const rerankBtn = $("#btn-rerank-supports");
    linChk?.addEventListener("change", () => {
      includeLineageSupports = linChk.checked;
    });
    rerankBtn?.addEventListener("click", async () => {
      rerankBtn.disabled = true;
      rerankBtn.textContent = "Calculando no PoB2…";
      try {
        await reconfigureProfiles({ refreshSupports: true, includeLineage: includeLineageSupports });
      } finally {
        rerankBtn.disabled = false;
      }
    });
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

  async function analyzeAndRender({
    pobCode = "",
    localXmlPath = "",
    url = "",
    name = "",
    source = "",
    saveToHistory = false,
  } = {}) {
    resetPerBuildTransientState();

    let previewParsed = null;
    if (pobCode) {
      previewParsed = await window.POE2_ENGINE.parsePoBCode(pobCode, {
        name: name || undefined,
        source: source || url || "",
      });
      if (!DESKTOP) {
        currentEnginePayload = null;
        renderAll(previewParsed, null);
        return { build: currentBuild, payload: null };
      }
    }

    if (DESKTOP) {
      updateEngineStatusPill(healthInfo, "Analisando build no PoB2 1.0…");
      try {
        const payload = await apiFetch("/api/analyze", {
          method: "POST",
          body: JSON.stringify({
            pob_code: pobCode || null,
            local_xml_path: localXmlPath || null,
            url: !pobCode && !localXmlPath && url ? url : null,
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
        <h1 style="margin-bottom:.2rem">Importar ou Trocar Build (Path of Building 2)</h1>
        <p class="muted" style="margin:0">Carregue qualquer personagem do <b>poe.ninja / pobb.in / Maxroll</b>, cole um código PoB2 ou abra direto da sua pasta local do Path of Building 2.</p>
      </header>

      <div class="card verdict">
        <h3 style="margin-top:0">Importar Nova Build para Análise</h3>
        <div class="grid-2" style="margin-bottom:.65rem">
          <label class="field">Nome para Salvar (Opcional)
            <input type="text" id="imp-name" placeholder="Ex.: Deadeye Arco Nv 93">
          </label>
          <label class="field">Link poe.ninja / pobb.in / Mobalytics / Maxroll
            <div style="display:flex;gap:.4rem">
              <input type="text" id="imp-url" placeholder="https://poe.ninja/poe2/profile/...">
              ${DESKTOP ? `<button type="button" class="btn secondary btn-sm" id="btn-extract-url" style="white-space:nowrap">Extrair URL</button>` : ""}
            </div>
          </label>
        </div>
        <textarea class="code" id="imp-code" style="min-height:115px" placeholder="Cole aqui o código PoB2 (começa com eNrt...) ou cole o link acima e clique em Analisar"></textarea>
        <div style="margin-top:.65rem;display:flex;gap:.6rem;flex-wrap:wrap;align-items:center">
          <button type="button" class="btn" id="btn-import-run">Analisar Build no PoB2 &amp; Salvar</button>
          <button type="button" class="btn secondary btn-sm" id="btn-restore-default">Carregar Build de Demonstração</button>
          <span id="imp-status" class="muted" role="status"></span>
        </div>
      </div>

      ${DESKTOP ? `
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem;flex-wrap:wrap">
          <h3 style="margin:0">Builds na Pasta Local do Path of Building 2 (${localPobBuilds.length})</h3>
          <button type="button" class="btn secondary btn-sm" id="btn-refresh-local-builds">Atualizar pasta</button>
        </div>
        ${
          localPobBuilds.length
            ? `<ul class="local-builds-list">
                ${localPobBuilds
                  .map(
                    (b, idx) => `
                  <li class="local-build-row">
                    <div>
                      <strong>${esc(b.name)}</strong>
                      <div class="muted" style="font-size:.8rem">
                        ${esc(b.ascendancy_name || b.class_name || "PoB2")} ${b.level ? `· Nv ${b.level}` : ""} ${b.main_skill ? `· ${esc(b.main_skill)}` : ""}
                      </div>
                    </div>
                    <button type="button" class="btn secondary btn-sm" data-local-idx="${idx}">Analisar esta Build →</button>
                  </li>`
                  )
                  .join("")}
              </ul>`
            : `<p class="muted" style="margin:.45rem 0 0;font-size:.85rem">Nenhum arquivo <code>.xml</code> encontrado na pasta padrão do Path of Building (PoE2).</p>`
        }
      </div>` : ""}

      <details class="card clean-disclosure" style="border-top-style:solid">
        <summary>Exportar código PoB2 da build atualmente aberta (${esc(C.name)})</summary>
        <div style="margin-top:.65rem">
          <textarea class="code" id="pob-out" readonly aria-label="Código PoB atual" style="min-height:110px"></textarea>
          <div style="margin-top:.55rem;display:flex;gap:.6rem;align-items:center">
            <button type="button" class="btn secondary btn-sm" id="copy-pob">Copiar código PoB2</button>
            <span id="copy-msg" class="muted" role="status"></span>
          </div>
        </div>
      </details>
    `;

    $("#pob-out").value = C.pobCode || window.POB_CODE || "";
    $("#copy-pob")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText($("#pob-out").value);
        $("#copy-msg").textContent = "Copiado!";
      } catch {
        $("#pob-out").select();
        $("#copy-msg").textContent = "Selecionado: use Ctrl+C.";
      }
    });

    $("#btn-refresh-local-builds")?.addEventListener("click", async () => {
      await loadDesktopLists();
    });

    $("#p-pob").querySelectorAll("[data-local-idx]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const b = localPobBuilds[Number(btn.dataset.localIdx)];
        if (!b) return;
        const status = $("#imp-status");
        try {
          status.textContent = `Analisando ${b.name} no PoB2…`;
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

    $("#btn-extract-url")?.addEventListener("click", async () => {
      const url = $("#imp-url").value.trim();
      const status = $("#imp-status");
      if (!url) {
        status.textContent = "Informe uma URL para extrair.";
        return;
      }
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
        status.textContent = `Código extraído com sucesso! Clique em "Analisar Build no PoB2 & Salvar".`;
      } catch (err) {
        status.textContent = "Erro ao extrair URL: " + err.message;
      }
    });

    $("#btn-import-run")?.addEventListener("click", async () => {
      const code = $("#imp-code").value.trim();
      const url = $("#imp-url").value.trim();
      const name = $("#imp-name").value.trim();
      const status = $("#imp-status");
      if (!code && !(DESKTOP && url)) {
        status.textContent = "Cole um código PoB2 válido ou link suportado.";
        return;
      }
      try {
        status.textContent = DESKTOP ? "Analisando build completa no PoB2 1.0…" : "Decodificando build…";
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

    $("#btn-restore-default")?.addEventListener("click", async () => {
      refreshSavedDropdown("__default__");
      await loadDefaultBuild();
      selectTab($("#tab-overview"));
    });
  }

  function refreshSavedDropdown(activeId) {
    const sel = $("#saved-builds-sel");
    if (!sel) return;
    const targetId = activeId || sel.value || (savedBuilds[0]?.id ?? "__default__");
    const opts = [
      ...savedBuilds.map((b) => `<option value="${esc(b.id)}" ${b.id === targetId ? "selected" : ""}>${esc(b.name)}</option>`),
      `<option value="__default__" ${targetId === "__default__" ? "selected" : ""}>Build Demo · Martial Artist Nv 56</option>`,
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

  $("#saved-builds-sel")?.addEventListener("change", async (e) => {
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
    resetPerBuildTransientState();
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

  pollDesktopHealth();
  await loadDesktopLists();
  if (savedBuilds.length > 0 && savedBuilds[0]?.pobCode) {
    refreshSavedDropdown(savedBuilds[0].id);
    try {
      await analyzeAndRender({
        pobCode: savedBuilds[0].pobCode,
        name: savedBuilds[0].rawName || savedBuilds[0].name,
        source: savedBuilds[0].source || "",
        saveToHistory: false,
      });
    } catch (_) {
      refreshSavedDropdown("__default__");
      await loadDefaultBuild();
    }
  } else {
    refreshSavedDropdown("__default__");
    await loadDefaultBuild();
  }

  const initial = tabs.find((t) => t.id === "tab-" + location.hash.slice(1));
  if (initial) selectTab(initial, false);
})();
