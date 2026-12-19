(async () => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => n >= 1000 ? (n / 1000).toFixed(1).replace(".0", "") + "k" : String(Math.round(n || 0));
  const RES_CAP = 75;
  const RES_META = [
    ["fire", "Fogo", "var(--fire)"],
    ["cold", "Frio", "var(--cold)"],
    ["lightning", "Raio", "var(--lightning)"],
    ["chaos", "Caos", "var(--chaos)"],
  ];
  const stars = (n) => "★".repeat(n) + "☆".repeat(3 - n);
  const scoreColor = (v) => v >= 65 ? "var(--good)" : v >= 40 ? "var(--warn)" : "var(--bad)";
  const verdictPill = { bom: ["good", "Bom"], ok: ["good", "OK"], medio: ["warn", "Upgrade médio"], ruim: ["bad", "Trocar"] };

  const SAVED_KEY = "poe2bp-saved-builds-v1";
  let savedBuilds = JSON.parse(localStorage.getItem(SAVED_KEY) || "[]");
  let currentBuild = null;
  let currentAnalysis = null;
  let treeController = null;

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
      const rawKey = k + "Raw";
      const raw = res[rawKey] !== undefined ? Math.max(res[k], res[rawKey]) : res[k];
      const v = Math.min(raw, RES_CAP);
      const over = raw > RES_CAP ? ` <span class="pill good">+${raw - RES_CAP}% acima do cap</span>` : "";
      const state = k === "chaos" ? (v >= 30 ? "good" : v >= 0 ? "warn" : "bad") : v >= RES_CAP ? "good" : "bad";
      return `<div class="res-row">
        <span>${label}</span>
        <div class="bar" role="img" aria-label="${label} ${v}%"><span style="width:${Math.max(0, v) / RES_CAP * 100}%;background:${color}"></span></div>
        <span class="val" style="color:var(--${state === "good" ? "good" : state === "warn" ? "warn" : "bad"})">${v}%</span>
      </div>${over ? `<div class="muted" style="font-size:.78rem;text-align:end">${over}</div>` : ""}`;
    }).join("");
  }

  // ---------- Renderização Completa de uma Build ----------
  function renderAll(build) {
    currentBuild = build;
    currentAnalysis = window.POE2_ENGINE.evaluateGearAndBuild(build);
    const C = currentBuild;
    const A = currentAnalysis;
    const M = window.META_DB;
    const s = C.stats;

    $("#char-sub").textContent = `${C.name} · Nv ${C.level}`;
    const linkEl = $("#ninja-link");
    if (C.source) { linkEl.href = C.source; linkEl.hidden = false; }
    else { linkEl.hidden = true; }

    // 1) VISÃO GERAL
    const mainDps = C.dps[0] || { skill: "Skill", dps: 0 };
    const topUpgradeGain = A.nextPassives.slice(0, 2).reduce((acc, p) => acc + p.gainPct, 0).toFixed(1);
    $("#p-overview").innerHTML = `
      <header style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.6rem;align-items:end">
        <div>
          <h1>${esc(C.name)}</h1>
          <p class="muted" style="margin:0">${esc(C.ascendancy)} (${esc(C.className || "Monk")}) · Nível ${C.level} · ${esc(C.league)} · ${esc(C.snapshot)}</p>
        </div>
        <div style="display:flex;gap:.45rem;flex-wrap:wrap">
          <span class="pill gold">${esc(A.matchedArchetype?.tier || "Build")}</span>
          <button type="button" class="btn secondary btn-sm" data-goto="tree">Abrir Skill Tree (${A.mainTreePoints} pts)</button>
          <button type="button" class="btn secondary btn-sm" data-goto="meta">Comparar com Meta</button>
        </div>
      </header>

      <div class="grid-6">
        <div class="card metric"><span class="label">DPS principal</span><span class="value">${fmt(mainDps.dps)}</span><span class="sub">${esc(mainDps.skill)} (${s.speed}/s)</span></div>
        <div class="card metric"><span class="label">Vida / ES</span><span class="value" style="color:${s.life < C.level * 22 && s.es < 2500 ? "var(--bad)" : "var(--good)"}">${s.life} <small class="muted">/ ${s.es}</small></span><span class="sub">${s.lifeInc}% Vida · ${s.esInc}% ES na árvore</span></div>
        <div class="card metric"><span class="label">EHP Total</span><span class="value" style="color:${s.ehp < C.level * 70 ? "var(--bad)" : "var(--good)"}">${fmt(s.ehp)}</span><span class="sub">Max hit físico ${fmt(s.maxHit.physical)}</span></div>
        <div class="card metric"><span class="label">Evasão</span><span class="value">${s.evasion.toLocaleString("pt-BR")}</span><span class="sub">${s.evadeChance}% evadir · ${s.evasionInc}% árvore</span></div>
        <div class="card metric"><span class="label">Crítico / Acerto</span><span class="value">${s.critChance}%</span><span class="sub">Multi ${s.critMulti}% · Acerto ${s.hitChance}%</span></div>
        <div class="card metric"><span class="label">Próx. 2 Notáveis</span><span class="value" style="color:var(--good)">+${topUpgradeGain}%</span><span class="sub">Potencial imediato na árvore</span></div>
      </div>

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
          <button type="button" class="btn secondary btn-sm" data-goto="sim">Testar Peitoral Híbrido →</button>
        </div>
      </div>` : ""}

      <div class="card verdict">
        <h3>Diagnóstico Inteligente</h3>
        <p>${esc(A.verdict)}</p>
        <div style="display:flex;gap:.5rem;flex-wrap:wrap">
          <button type="button" class="btn" data-goto="next">Ver plano de ação (${A.nextActions.length} passos) →</button>
          <button type="button" class="btn secondary" data-goto="tree">Ver rota na Skill Tree →</button>
        </div>
      </div>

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
          <h3>Resistências</h3>
          ${resBars(s.res)}
          <div class="muted" style="font-size:.8rem;margin-top:.5rem">
            Atributos: <b>${s.attributes.str} Str</b> · <b>${s.attributes.dex} Dex</b> · <b>${s.attributes.int} Int</b> &nbsp;|&nbsp;
            Cargas máx: <b>${s.charges.power} Power</b> · <b>${s.charges.frenzy} Frenzy</b> · <b>${s.charges.endurance} End</b>
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <h3>Dano por skill</h3>
          <div class="table-wrap"><table>
            <thead><tr><th>Skill</th><th class="num">DPS</th><th>Detalhes</th></tr></thead>
            <tbody>${C.dps.map((d) => `<tr><td>${d.main ? "⭐ " : ""}${esc(d.skill)}</td><td class="num">${fmt(d.dps)}</td><td class="muted">${esc(d.note)}</td></tr>`).join("")}</tbody>
          </table></div>
        </div>
        <div class="card">
          <h3>Max Hit Sobrevivido por Elemento</h3>
          <div class="table-wrap"><table>
            <thead><tr><th>Tipo de Dano</th><th class="num">Seu Max Hit</th><th class="num">Meta Early Maps</th></tr></thead>
            <tbody>${[
              ["physical", "Físico", 2500],
              ["fire", "Fogo", 3800],
              ["cold", "Frio", 3800],
              ["lightning", "Raio", 3800],
              ["chaos", "Caos", 2200],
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
      ${C.quests.length ? `<div class="card"><h3>Recompensas permanentes de Campanha faltando</h3>
        <ul>${C.quests.map((q) => `<li><strong>${esc(q.name)}</strong>: <span class="muted">${esc(q.reward)}</span></li>`).join("")}</ul></div>` : ""}`;
    $("#p-next").onchange = (e) => {
      if (!e.target.matches("input[data-i]")) return;
      const i = Number(e.target.dataset.i);
      e.target.checked ? done.add(i) : done.delete(i);
      localStorage.setItem(DONE_KEY, JSON.stringify([...done]));
    };

    // 4) BUILDS SEMELHANTES & META (poe.ninja / Mobalytics / Maxroll)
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
                  <td class="muted">${mainDps.dps < t.dps ? `Escala com Nível da Gema + Crit + EV/ES local` : "Acima da referência!"}</td></tr>
                <tr><td>Vida / ES</td><td class="num">${s.life} / ${s.es}</td><td class="num">${t.life === 1 ? "1 (CI)" : t.life} / ${t.es}</td>
                  <td class="muted">${t.life === 1 ? "Variante Chaos Inoculation (imune a Caos)" : `Faltam +${Math.max(0, t.life - s.life)} Vida e +${Math.max(0, t.es - s.es)} ES`}</td></tr>
                <tr><td>Evasão</td><td class="num">${s.evasion.toLocaleString("pt-BR")}</td><td class="num">${t.evasion.toLocaleString("pt-BR")}</td>
                  <td class="muted">Peitoral + Elmo híbridos + Subterfuge Mask</td></tr>
                <tr><td>Chance de Crítico</td><td class="num">${s.critChance}%</td><td class="num">${t.crit}%+</td>
                  <td class="muted">ES local nas armaduras dá +0.1% Crit Base por 10 ES</td></tr>
                <tr><td>Resistências (F/C/L/Caos)</td><td class="num">${s.res.fire}/${s.res.cold}/${s.res.lightning}/${s.res.chaos}%</td>
                  <td class="num">${t.fire}/${t.cold}/${t.lightning}/${t.chaos === 100 ? "Imune" : t.chaos + "%"}</td>
                  <td class="muted">${s.res.fire < 75 || s.res.cold < 75 ? "Prioridade máxima: fechar 75/75/75" : "Elementais fechadas"}</td></tr>
              </tbody>
            </table>
          </div>

          <div class="grid-2" style="margin-top:.8rem">
            <div>
              <strong style="font-size:.86rem">Notáveis &amp; Keystones do Meta que faltam em você:</strong>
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
    $("#p-roadmap").innerHTML = `
      <header>
        <h1>Roteiro de Progressão &amp; Filtros de Trade</h1>
        <p class="muted">Passo a passo da campanha até T15+/Pinnacles e o que pesquisar no Trade oficial do PoE 2.</p>
      </header>
      <h2>Fases de Evolução da Build</h2>
      <div class="grid-3">
        ${(arch.progressionRoadmap || []).map((st) => `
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

      <h2>Compras Recomendadas no Trade (Melhor Custo-Benefício)</h2>
      <div class="grid-2">
        ${M.tradeSearches.map((ts) => `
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
      </div>
    `;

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
    $("#p-gems").innerHTML = `
      <header><h1>Gemas &amp; Links de Suporte</h1><p class="muted">${C.gems.length} grupos ativos detectados. ${A.isHollowPalm ? "Com Hollow Palm, cada +1 nível de gema aumenta drasticamente seu dano físico base." : ""}</p></header>
      <div class="grid-2">${C.gems.map((g, i) => `
        <article class="card gem ${i === 0 ? "main" : ""}">
          <div class="item-head"><h3>${esc(g.skill)}</h3><span class="pill ${i === 0 ? "gold" : ""}">${esc(g.role)}</span></div>
          <div class="muted" style="font-size:.85rem">Nível efetivo ${g.lvl} · Qualidade ${g.q}%</div>
          <div class="chips">${g.supports.length ? g.supports.map((x) => `<span class="chip">${esc(x)}</span>`).join("") : `<span class="muted" style="font-size:.82rem">Sem suportes linkados</span>`}</div>
        </article>`).join("")}</div>`;

    // 8) SIMULADOR DE UPGRADE
    renderSimulator(C, A);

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
  }

  function renderSimulator(C, A) {
    const s = C.stats;
    const armour = C.gear.filter((g) => g.armourSlot);
    const sum = (arr, k) => arr.reduce((a, g) => a + (g[k] || 0), 0);
    const gearRes = Object.fromEntries(RES_META.map(([k]) => [k, sum(C.gear, k)]));
    const offset = {
      fire: s.res.fireRaw - gearRes.fire,
      cold: s.res.coldRaw - gearRes.cold,
      lightning: s.res.lightningRaw - gearRes.lightning,
      chaos: s.res.chaosRaw - gearRes.chaos,
    };
    const hp = (ev, es) => ({ as: Math.floor(ev / 75), crit: +(Math.floor(es / 10) * 0.1).toFixed(1) });

    $("#p-sim").innerHTML = `
      <header><h1>Simulador de Upgrade de Item</h1>
        <p class="muted">Teste um item do Trade/Drop antes de gastar Exalted/Divines: veja resistências, Vida estimada, bônus do Hollow Palm e estimativa de ganho de DPS.</p></header>
      <div class="card">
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
      let lifeNew = Math.round((s.life / baseLifeMult + flatDelta) * lifeMult);

      const evNow = sum(armour, "itemEv"), esNow = sum(armour, "itemEs");
      const arm2 = gear2.filter((g) => g.armourSlot);
      const ev2 = sum(arm2, "itemEv"), es2 = sum(arm2, "itemEs");
      const hpNow = hp(evNow, esNow), hpNew = hp(ev2, es2);

      // Estimativa de multiplicador de DPS (Hollow Palm AS + Crit Base + Melee Gem Level)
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

    $("#sim-slot").addEventListener("change", loadSlot);
    $("#p-sim").addEventListener("input", (e) => { if (e.target.matches("input")) runSim(); });
    $("#sim-reset").addEventListener("click", loadSlot);
    $("#sim-preset-body").addEventListener("click", () => {
      const bi = C.gear.findIndex((g) => g.rawSlot === "Body Armour");
      if (bi >= 0) {
        $("#sim-slot").value = bi;
        loadSlot();
        $("#sim-itemEv").value = 700;
        $("#sim-itemEs").value = 220;
        $("#sim-life").value = 130; // 90 explícito + 40 Bonded de 2 runas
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

  function renderPoBPanel(C) {
    $("#p-pob").innerHTML = `
      <header>
        <h1>Importar / Exportar Build (Path of Building 2)</h1>
        <p class="muted">Cole qualquer código exportado do <b>Path of Building 2</b> ou do botão "Copy PoB Code" do <b>poe.ninja / Mobalytics</b> para analisar qualquer personagem na hora!</p>
      </header>

      <div class="card">
        <h3>Importar nova build para análise</h3>
        <div class="grid-2" style="margin-bottom:.6rem">
          <label class="field">Nome / Identificação da Build
            <input type="text" id="imp-name" placeholder="Ex.: Meu Monk Nv 68 Pós-Upgrade">
          </label>
          <label class="field">Link opcional (poe.ninja / Mobalytics / pobb.in)
            <input type="text" id="imp-url" placeholder="https://poe.ninja/poe2/profile/...">
          </label>
        </div>
        <textarea class="code" id="imp-code" placeholder="Cole aqui o código PoB2 (começa com eNrt...)"></textarea>
        <div style="margin-top:.65rem;display:flex;gap:.6rem;flex-wrap:wrap;align-items:center">
          <button type="button" class="btn" id="btn-import-run">Analisar &amp; Salvar Build</button>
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

    $("#btn-import-run").addEventListener("click", async () => {
      const code = $("#imp-code").value.trim();
      const status = $("#imp-status");
      if (!code) { status.textContent = "Cole um código PoB2 válido primeiro."; return; }
      try {
        status.textContent = "Decodificando XML e mapeando 4.998 nós da árvore…";
        const parsed = await window.POE2_ENGINE.parsePoBCode(code, {
          name: $("#imp-name").value.trim() || undefined,
          source: $("#imp-url").value.trim() || "",
        });
        saveBuildEntry({
          id: "b-" + Date.now(),
          name: `${parsed.name} (Nv ${parsed.level} ${parsed.ascendancy})`,
          rawName: parsed.name,
          source: parsed.source,
          pobCode: code,
        });
        renderAll(parsed);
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
    const opts = [
      `<option value="__default__">Sumemo_s · Nv 56 Martial Artist (Padrão)</option>`,
      ...savedBuilds.map((b) => `<option value="${esc(b.id)}" ${b.id === activeId ? "selected" : ""}>${esc(b.name)}</option>`),
    ];
    sel.innerHTML = opts.join("");
  }

  function saveBuildEntry(entry) {
    savedBuilds.unshift(entry);
    savedBuilds = savedBuilds.slice(0, 15);
    localStorage.setItem(SAVED_KEY, JSON.stringify(savedBuilds));
    refreshSavedDropdown(entry.id);
  }

  $("#saved-builds-sel").addEventListener("change", async (e) => {
    const val = e.target.value;
    if (val === "__default__") {
      await loadDefaultBuild();
    } else {
      const found = savedBuilds.find((b) => b.id === val);
      if (found) {
        const parsed = await window.POE2_ENGINE.parsePoBCode(found.pobCode, {
          name: found.rawName,
          source: found.source,
        });
        renderAll(parsed);
      }
    }
  });

  async function loadDefaultBuild() {
    const base = window.CHAR;
    const parsed = await window.POE2_ENGINE.parsePoBCode(window.POB_CODE, {
      name: base.name,
      account: base.account,
      league: base.league,
      source: base.source,
      snapshot: base.snapshot,
      dpsList: base.dps,
      quests: base.quests,
    });
    renderAll(parsed);
  }

  refreshSavedDropdown("__default__");
  await loadDefaultBuild();

  const initial = tabs.find((t) => t.id === "tab-" + location.hash.slice(1));
  if (initial) selectTab(initial, false);
})();
