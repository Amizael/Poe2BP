// Visualizador Interativo da Skill Tree oficial do Path of Exile 2 (1.0 · 4.998 nós)
// Suporta: Pan (arrastar), Zoom no cursor (scroll / botões / toque), Busca em tempo real,
// Tooltip completo dos mods, Planejamento de nós extras (clique), Rota pontilhada de recomendações ("Upar a seguir") e filtro de Ascendência.
(() => {
  function createTreeViewer(container, build, analysis, onPlanChange) {
    const T = window.POE2_TREE;
    if (!T) {
      container.innerHTML = `<div class="card"><p>Dados da Skill Tree não carregados.</p></div>`;
      return null;
    }

    const allocated = new Set(build.allocatedNodes.map(String));
    const planned = new Set(); // nós extras que o usuário clicou para planejar
    let highlightPath = []; // rota destacada ao passar o mouse / clicar numa recomendação
    let searchQuery = "";
    let showAsc = build.ascendancy || "Martial Artist";
    let hoveredId = null;
    let selectedId = null;

    // Pré-processa lista de nós visíveis (árvore principal + ascendência selecionada) e arestas sem duplicatas
    let visibleNodes = [];
    let visibleEdges = [];
    let searchMatches = new Set();

    function rebuildGraph() {
      visibleNodes = [];
      visibleEdges = [];
      const visSet = new Set();
      for (const [id, n] of Object.entries(T.nodes)) {
        if (n.k === 4) continue; // oculta ícones decorativos de mastery
        if (n.a && n.a !== showAsc) continue;
        visSet.add(id);
        visibleNodes.push([id, n]);
      }
      const seenEdge = new Set();
      for (const [id, n] of visibleNodes) {
        for (const cid of n.c || []) {
          if (!visSet.has(cid)) continue;
          const cn = T.nodes[cid];
          // Não desenha linha gigante ligando o centro da classe até a ilha de ascendência
          if (Boolean(n.a) !== Boolean(cn.a)) continue;
          if (n.k === 5 || cn.k === 5) continue;
          // Filtra conexões de borda externa/portais (>2400 unidades) que cruzam toda a árvore em linha reta
          if (Math.hypot((n.x || 0) - (cn.x || 0), (n.y || 0) - (cn.y || 0)) > 2400) continue;
          const key = id < cid ? `${id}-${cid}` : `${cid}-${id}`;
          if (seenEdge.has(key)) continue;
          seenEdge.add(key);
          visibleEdges.push([id, cid, n, cn]);
        }
      }
      updateSearch(searchQuery);
    }

    function updateSearch(q) {
      searchQuery = (q || "").trim().toLowerCase();
      searchMatches = new Set();
      if (!searchQuery) return;
      for (const [id, n] of visibleNodes) {
        const hay = `${n.n} ${(n.s || []).join(" ")}`.toLowerCase();
        if (hay.includes(searchQuery)) searchMatches.add(id);
      }
    }

    // Monta layout estilo app do vídeo: Canvas interativo à esquerda + Painel "Upar a seguir" à direita
    const ascList = T.classes.flatMap((c) => c.asc);
    container.innerHTML = `
      <div class="tree-toolbar card">
        <div class="tree-toolbar-left">
          <input type="search" id="tree-search" placeholder="Buscar nó ou atributo (ex.: Cold, Evasion, Crit, Life, Hollow)…" aria-label="Buscar na árvore">
          <span class="pill" id="tree-match-count" hidden>0 encontrados</span>
        </div>
        <div class="tree-toolbar-right">
          <label class="inline-lbl">Ascendência:
            <select id="tree-asc-sel">
              ${ascList.map((a) => `<option value="${a}" ${a === showAsc ? "selected" : ""}>${a}</option>`).join("")}
            </select>
          </label>
          <button type="button" class="btn secondary btn-sm" id="tree-fit-alloc" title="Focar nos meus nós">Focar Build</button>
          <button type="button" class="btn secondary btn-sm" id="tree-fit-asc" title="Focar na ilha de Ascendência">Ver Ascendência</button>
          <button type="button" class="btn secondary btn-sm" id="tree-zoom-in" aria-label="Aumentar zoom">+</button>
          <button type="button" class="btn secondary btn-sm" id="tree-zoom-out" aria-label="Diminuir zoom">−</button>
          <button type="button" class="btn secondary btn-sm" id="tree-clear-plan">Limpar plano (<span id="tree-plan-cnt">0</span>)</button>
        </div>
      </div>

      <div class="tree-workspace">
        <div class="tree-canvas-wrap" id="tree-wrap">
          <canvas id="tree-canvas"></canvas>
          <div class="tree-legend">
            <span><i class="dot alloc"></i> Alocado (<b id="leg-alloc">0</b>)</span>
            <span><i class="dot plan"></i> Planejado (<b id="leg-plan">0</b>)</span>
            <span><i class="dot rec"></i> Rota sugerida</span>
            <span><i class="dot match"></i> Busca</span>
          </div>
          <div class="tree-tooltip" id="tree-tip" hidden></div>
        </div>

        <aside class="tree-side card">
          <div class="tree-side-head">
            <div>
              <h3 style="margin:0">Upar a seguir</h3>
              <small class="muted">${analysis.mainTreePoints} pts árvore · ${analysis.ascPoints} pts ${build.ascendancy}</small>
            </div>
            <span class="pill gold">${analysis.pobDpsNodes?.length ? "PoB2 Real 1.0" : "Grafo Real 1.0"}</span>
          </div>
          <div class="tree-filter-tabs" role="group" aria-label="Filtro de recomendações da árvore">
            <button type="button" class="tree-filter-btn active" data-tree-filter="dps">Foco DPS</button>
            <button type="button" class="tree-filter-btn" data-tree-filter="ehp">Sobrevivência EHP</button>
            <button type="button" class="tree-filter-btn" data-tree-filter="anoint">Melhores Anoints</button>
          </div>
          <p class="muted" id="tree-filter-hint" style="font-size:.78rem;margin:.15rem 0 .5rem">
            Clique em uma sugestão para focar e traçar a rota pontilhada, ou clique duas vezes para planejar.
          </p>
          <ol class="next-nodes-list" id="tree-rec-list"></ol>
          <div class="tree-node-inspector" id="tree-inspector">
            <small class="muted">Toque ou clique em qualquer nó da árvore para inspecionar seus efeitos aqui.</small>
          </div>
        </aside>
      </div>
    `;

    const wrap = container.querySelector("#tree-wrap");
    const canvas = container.querySelector("#tree-canvas");
    const ctx = canvas.getContext("2d");
    const tip = container.querySelector("#tree-tip");
    const recList = container.querySelector("#tree-rec-list");
    const inspector = container.querySelector("#tree-inspector");

    // Estado da câmera (mundo -> tela: sx = (wx - camX)*scale + w/2)
    let camX = 1200, camY = 700, scale = 0.085;
    let dpr = window.devicePixelRatio || 1;
    let width = 800, height = 580;

    function resize() {
      const rect = wrap.getBoundingClientRect();
      width = Math.max(300, Math.floor(rect.width));
      height = Math.max(420, Math.floor(rect.height));
      dpr = window.devicePixelRatio || 1;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = width + "px";
      canvas.style.height = height + "px";
      draw();
    }

    function worldToScreen(wx, wy) {
      return [(wx - camX) * scale + width / 2, (wy - camY) * scale + height / 2];
    }
    function screenToWorld(sx, sy) {
      return [(sx - width / 2) / scale + camX, (sy - height / 2) / scale + camY];
    }

    function fitNodes(nodeIds, padding = 1.22) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, cnt = 0;
      for (const id of nodeIds) {
        const n = T.nodes[id];
        if (!n) continue;
        if (n.x < minX) minX = n.x;
        if (n.x > maxX) maxX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.y > maxY) maxY = n.y;
        cnt++;
      }
      if (!cnt) return;
      camX = (minX + maxX) / 2;
      camY = (minY + maxY) / 2;
      const spanX = Math.max(1250, (maxX - minX) * padding + 420);
      const spanY = Math.max(1250, (maxY - minY) * padding + 320);
      scale = Math.min(width / spanX, height / spanY);
      scale = Math.max(0.02, Math.min(0.45, scale));
      draw();
    }

    function nodeRadius(n) {
      if (n.k === 2) return 72; // Keystone
      if (n.k === 1) return 52; // Notable
      if (n.k === 3) return 46; // Jewel
      if (n.k === 5 || n.k === 6) return 60;
      return 28; // Small
    }

    function getDisplayName(id, n) {
      if (n.attr) {
        if (build.attrOverrides?.str.has(id)) return "+5 Strength (Atributo)";
        if (build.attrOverrides?.dex.has(id)) return "+5 Dexterity (Atributo)";
        if (build.attrOverrides?.int.has(id)) return "+5 Intelligence (Atributo)";
      }
      return n.n || `Nó #${id}`;
    }

    function draw() {
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = "#090807";
      ctx.fillRect(0, 0, width, height);

      // Grade sutil radial no fundo
      const [cx0, cy0] = worldToScreen(0, 0);
      ctx.strokeStyle = "rgba(214, 168, 90, 0.05)";
      ctx.lineWidth = 1;
      for (const r of [2500, 5500, 9000, 13000]) {
        ctx.beginPath();
        ctx.arc(cx0, cy0, r * scale, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Moldura da ilha de Ascendência
      const ascNodes = visibleNodes.filter(([, n]) => n.a === showAsc);
      if (ascNodes.length) {
        let ax = 0, ay = 0;
        for (const [, n] of ascNodes) { ax += n.x; ay += n.y; }
        ax /= ascNodes.length; ay /= ascNodes.length;
        const [sax, say] = worldToScreen(ax, ay);
        ctx.save();
        ctx.beginPath();
        ctx.arc(sax, say, 1550 * scale, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(42, 28, 16, 0.38)";
        ctx.fill();
        ctx.strokeStyle = "rgba(214, 168, 90, 0.35)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        if (scale > 0.03) {
          ctx.fillStyle = "rgba(214, 168, 90, 0.7)";
          ctx.font = "600 12px system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(`Ascendência: ${showAsc}`, sax, say - 1620 * scale);
        }
        ctx.restore();
      }

      const hiSet = new Set(highlightPath);

      // 1) Arestas inativas (culling fora da tela)
      ctx.lineWidth = Math.max(0.75, Math.min(2.2, 16 * scale));
      ctx.strokeStyle = "#262019";
      ctx.beginPath();
      for (const [idA, idB, a, b] of visibleEdges) {
        const aOn = allocated.has(idA) || planned.has(idA);
        const bOn = allocated.has(idB) || planned.has(idB);
        if (aOn && bOn) continue;
        const [x1, y1] = worldToScreen(a.x, a.y);
        const [x2, y2] = worldToScreen(b.x, b.y);
        if ((x1 < -40 && x2 < -40) || (x1 > width + 40 && x2 > width + 40) ||
            (y1 < -40 && y2 < -40) || (y1 > height + 40 && y2 > height + 40)) continue;
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();

      // 2) Arestas alocadas e planejadas
      ctx.lineWidth = Math.max(1.8, Math.min(4.5, 34 * scale));
      for (const [idA, idB, a, b] of visibleEdges) {
        const aAlloc = allocated.has(idA), bAlloc = allocated.has(idB);
        const aPlan = planned.has(idA), bPlan = planned.has(idB);
        if (!((aAlloc || aPlan) && (bAlloc || bPlan))) continue;
        const [x1, y1] = worldToScreen(a.x, a.y);
        const [x2, y2] = worldToScreen(b.x, b.y);
        ctx.beginPath();
        ctx.strokeStyle = (aAlloc && bAlloc) ? "#f0be63" : "#4ee1a0";
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }

      // 3) Rota sugerida pontilhada (igual ao vídeo!)
      if (highlightPath.length >= 2) {
        ctx.save();
        ctx.setLineDash([7, 5]);
        ctx.lineWidth = 3;
        ctx.strokeStyle = "#c070e8";
        ctx.beginPath();
        for (let i = 0; i < highlightPath.length; i++) {
          const n = T.nodes[highlightPath[i]];
          if (!n) continue;
          const [sx, sy] = worldToScreen(n.x, n.y);
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.stroke();
        ctx.restore();
      }

      // 4) Nós
      for (const [id, n] of visibleNodes) {
        const [sx, sy] = worldToScreen(n.x, n.y);
        if (sx < -30 || sx > width + 30 || sy < -30 || sy > height + 30) continue;
        const isAlloc = allocated.has(id);
        const isPlan = planned.has(id);
        const isHi = hiSet.has(id);
        const isMatch = searchMatches.has(id);
        const isHover = hoveredId === id || selectedId === id;

        const rWorld = nodeRadius(n);
        let r = Math.max(n.k >= 1 ? 3.2 : 1.7, rWorld * scale);
        if (isMatch || isHi || isHover) r = Math.max(r + 2.2, 6);

        ctx.beginPath();
        if (n.k === 2) {
          // Losango para Keystone
          ctx.moveTo(sx, sy - r * 1.25);
          ctx.lineTo(sx + r * 1.25, sy);
          ctx.lineTo(sx, sy + r * 1.25);
          ctx.lineTo(sx - r * 1.25, sy);
          ctx.closePath();
        } else {
          ctx.arc(sx, sy, r, 0, Math.PI * 2);
        }

        if (isMatch) {
          ctx.fillStyle = "#5ad1ff";
          ctx.strokeStyle = "#ffffff";
        } else if (isAlloc) {
          ctx.fillStyle = n.k === 2 ? "#ffcf6e" : n.k === 1 ? "#e6ad4c" : "#b98a3c";
          ctx.strokeStyle = "#fff1c9";
        } else if (isPlan) {
          ctx.fillStyle = "#4ee1a0";
          ctx.strokeStyle = "#d6fff0";
        } else if (isHi) {
          ctx.fillStyle = "#c070e8";
          ctx.strokeStyle = "#f4ddff";
        } else {
          ctx.fillStyle = n.k === 2 ? "#49372a" : n.k === 1 ? "#382c20" : "#221b15";
          ctx.strokeStyle = n.k >= 1 ? "#6c553b" : "#3a2f24";
        }
        ctx.fill();
        ctx.lineWidth = (isAlloc || isPlan || isHi || isMatch || isHover) ? 1.8 : 0.9;
        ctx.stroke();

        // Rótulo de Keystones e Notáveis alocados/sugeridos quando em zoom próximo
        if ((scale >= 0.11 && (n.k === 1 || n.k === 2) && (isAlloc || isPlan || isHi || isMatch)) || (n.k === 2 && isAlloc && scale >= 0.055)) {
          ctx.fillStyle = isHi ? "#efd1ff" : isPlan ? "#aef7d4" : "#f7e3b5";
          ctx.font = "600 11px system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(n.n, sx, sy - r - 5);
        }
      }

      ctx.restore();
      container.querySelector("#leg-alloc").textContent = allocated.size;
      container.querySelector("#leg-plan").textContent = planned.size;
      container.querySelector("#tree-plan-cnt").textContent = planned.size;
    }

    function pickNodeAt(sx, sy) {
      const [wx, wy] = screenToWorld(sx, sy);
      let bestId = null, bestDist = Infinity;
      const maxPickWorld = Math.max(95, 14 / scale);
      for (const [id, n] of visibleNodes) {
        const dx = n.x - wx, dy = n.y - wy;
        const d = Math.hypot(dx, dy);
        const hitR = Math.max(nodeRadius(n) * 1.35, maxPickWorld);
        if (d <= hitR && d < bestDist) {
          bestDist = d;
          bestId = id;
        }
      }
      return bestId;
    }

    function renderInspector(id) {
      if (!id || !T.nodes[id]) return;
      const n = T.nodes[id];
      const isAlloc = allocated.has(id);
      const isPlan = planned.has(id);
      const kindLabel = n.a ? `Ascendência (${n.a})` : n.k === 2 ? "Keystone" : n.k === 1 ? "Notável" : n.k === 3 ? "Jewel Socket" : "Passivo Menor";
      const statusBadge = isAlloc
        ? `<span class="pill good">Alocado</span>`
        : isPlan
        ? `<span class="pill gold">Planejado</span>`
        : `<span class="pill">Não alocado</span>`;
      const anoint = n.r?.length ? `<div class="muted" style="font-size:.78rem;margin-top:.35rem">Instilação (Delirium): <b>${n.r.join(" + ")}</b></div>` : "";
      inspector.innerHTML = `
        <div style="display:flex;justify-content:space-between;gap:.4rem;align-items:start">
          <div>
            <strong style="color:var(--gold)">${getDisplayName(id, n)}</strong>
            <div class="muted" style="font-size:.76rem">${kindLabel} · ID ${id}</div>
          </div>
          ${statusBadge}
        </div>
        <ul style="margin:.45rem 0;padding-inline-start:1.1rem;font-size:.83rem;color:#cfe2ff">
          ${(n.s || ["Sem modificadores diretos"]).map((s) => `<li>${s}</li>`).join("")}
        </ul>
        ${anoint}
        ${!isAlloc && n.k !== 5 && n.k !== 6 ? `<button type="button" class="btn secondary btn-sm" id="insp-toggle-plan" style="width:100%;margin-top:.35rem">
          ${isPlan ? "Remover do plano" : "+ Marcar nó no plano"}
        </button>` : ""}
      `;
      const btn = inspector.querySelector("#insp-toggle-plan");
      if (btn) {
        btn.addEventListener("click", () => {
          isPlan ? planned.delete(id) : planned.add(id);
          if (onPlanChange) onPlanChange([...planned]);
          renderInspector(id);
          draw();
        });
      }
    }

    // Lista lateral "Upar a seguir" com filtros PoB2 (DPS / EHP / Anoints)
    let activeRecFilter = "dps";
    const filterHint = container.querySelector("#tree-filter-hint");
    const filterBtns = [...container.querySelectorAll("[data-tree-filter]")];

    function getActiveRecommendations() {
      if (activeRecFilter === "ehp") {
        return analysis.pobEhpNodes?.length
          ? analysis.pobEhpNodes
          : (analysis.nextPassives || []).filter((n) => /vida|life|es|evas|def|res|armour|ehp/i.test(`${n.name} ${n.reason}`));
      }
      if (activeRecFilter === "anoint") {
        return analysis.pobAnoints || [];
      }
      return analysis.pobDpsNodes?.length ? analysis.pobDpsNodes : (analysis.nextPassives || []);
    }

    function renderRecList() {
      const recs = getActiveRecommendations();
      if (filterHint) {
        filterHint.textContent = activeRecFilter === "anoint"
          ? "Instilações (Amuleto Delirium): clique para localizar o notável na árvore (0 pontos gastos)."
          : "Clique em uma sugestão para focar e traçar a rota pontilhada, ou clique duas vezes para planejar.";
      }
      if (!recs.length) {
        recList.innerHTML = `<li class="muted" style="font-size:.82rem">Nenhuma sugestão disponível neste filtro${activeRecFilter === "anoint" ? " (importe no modo Desktop PoB2 para calcular Anoints)." : "."}</li>`;
        return;
      }
      recList.innerHTML = recs.map((r, idx) => {
        const isAnoint = activeRecFilter === "anoint";
        const via = isAnoint
          ? (r.anointEmotions?.length ? `Emoções: ${r.anointEmotions.join(" + ")}` : "Instilação de Amuleto (0 pts)")
          : (r.pathNames?.length ? `via ${r.pathNames.join(" → ")}` : "adjacente (direto!)");
        const subLine = isAnoint
          ? via
          : `${r.cost} ${r.cost === 1 ? "ponto" : "pontos"}, ${via}`;
        const unitLbl = activeRecFilter === "ehp" ? " EHP" : " DPS";
        return `
          <li class="next-node-item" data-rec-idx="${idx}" tabindex="0">
            <span class="rec-rank">${idx + 1}</span>
            <div class="rec-body">
              <div class="rec-top">
                <strong>${r.name}</strong>
                <span class="rec-gain">+${Number(r.gainPct || 0).toFixed(1).replace(".", ",")}%${unitLbl}</span>
              </div>
              <div class="rec-sub">${subLine}</div>
              <div class="rec-why">${r.reason || ""}</div>
            </div>
          </li>
        `;
      }).join("");

      recList.querySelectorAll(".next-node-item").forEach((li) => {
        const rec = recs[+li.dataset.recIdx];
        li.addEventListener("mouseenter", () => {
          highlightPath = activeRecFilter === "anoint" ? [rec.id] : (rec.pathIds || [rec.id]);
          draw();
        });
        li.addEventListener("click", () => {
          highlightPath = activeRecFilter === "anoint" ? [rec.id] : (rec.pathIds || [rec.id]);
          selectedId = rec.id;
          renderInspector(rec.id);
          fitNodes(highlightPath.length ? highlightPath : [rec.id], 2.4);
        });
        li.addEventListener("dblclick", () => {
          if (activeRecFilter === "anoint") return;
          (rec.pathIds || []).forEach((pid) => { if (!allocated.has(pid)) planned.add(pid); });
          if (onPlanChange) onPlanChange([...planned]);
          renderInspector(rec.id);
          draw();
        });
      });
    }

    filterBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        activeRecFilter = btn.dataset.treeFilter || "dps";
        filterBtns.forEach((b) => b.classList.toggle("active", b === btn));
        highlightPath = [];
        renderRecList();
        draw();
      });
    });

    // Interações de mouse/toque no Canvas
    let dragging = false, moved = false, startX = 0, startY = 0, startCamX = 0, startCamY = 0;

    canvas.addEventListener("pointerdown", (e) => {
      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      startCamX = camX;
      startCamY = camY;
      canvas.setPointerCapture(e.pointerId);
    });

    canvas.addEventListener("pointermove", (e) => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (dragging) {
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (Math.hypot(dx, dy) > 4) moved = true;
        camX = startCamX - dx / scale;
        camY = startCamY - dy / scale;
        tip.hidden = true;
        draw();
        return;
      }

      const hit = pickNodeAt(sx, sy);
      if (hit !== hoveredId) {
        hoveredId = hit;
        draw();
      }
      if (hit) {
        const n = T.nodes[hit];
        const status = allocated.has(hit) ? "✓ Alocado" : planned.has(hit) ? "★ Planejado" : "Clique para planejar";
        tip.innerHTML = `<strong>${getDisplayName(hit, n)}</strong>
          <div class="tip-stats">${(n.s || []).slice(0, 5).join("<br>")}</div>
          <small class="muted">${status}</small>`;
        tip.hidden = false;
        tip.style.left = Math.min(width - 250, Math.max(8, sx + 14)) + "px";
        tip.style.top = Math.min(height - 110, Math.max(8, sy + 14)) + "px";
        canvas.style.cursor = "pointer";
      } else {
        tip.hidden = true;
        canvas.style.cursor = dragging ? "grabbing" : "grab";
      }
    });

    canvas.addEventListener("pointerup", (e) => {
      if (!dragging) return;
      dragging = false;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      if (!moved) {
        const hit = pickNodeAt(sx, sy);
        if (hit) {
          selectedId = hit;
          const n = T.nodes[hit];
          if (!allocated.has(hit) && n.k !== 5 && n.k !== 6) {
            planned.has(hit) ? planned.delete(hit) : planned.add(hit);
            if (onPlanChange) onPlanChange([...planned]);
          }
          renderInspector(hit);
          draw();
        }
      }
    });

    canvas.addEventListener("pointerleave", () => {
      tip.hidden = true;
      hoveredId = null;
      draw();
    });

    canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const [wxBefore, wyBefore] = screenToWorld(sx, sy);
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      scale = Math.max(0.016, Math.min(0.55, scale * factor));
      camX = wxBefore - (sx - width / 2) / scale;
      camY = wyBefore - (sy - height / 2) / scale;
      draw();
    }, { passive: false });

    // Controles da barra superior
    const searchInp = container.querySelector("#tree-search");
    const matchBadge = container.querySelector("#tree-match-count");
    searchInp.addEventListener("input", () => {
      updateSearch(searchInp.value);
      if (searchQuery) {
        matchBadge.hidden = false;
        matchBadge.textContent = `${searchMatches.size} encontrados`;
      } else {
        matchBadge.hidden = true;
      }
      draw();
    });
    searchInp.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && searchMatches.size > 0) {
        fitNodes([...searchMatches].slice(0, 12), 1.8);
      }
    });

    container.querySelector("#tree-asc-sel").addEventListener("change", (e) => {
      showAsc = e.target.value;
      rebuildGraph();
      const ascIds = visibleNodes.filter(([, n]) => n.a === showAsc).map(([id]) => id);
      fitNodes(ascIds, 1.4);
    });

    container.querySelector("#tree-fit-alloc").addEventListener("click", () => {
      const mainAlloc = [...allocated].filter((id) => T.nodes[id] && !T.nodes[id].a);
      fitNodes(mainAlloc.length ? mainAlloc : [...allocated], 1.25);
    });
    container.querySelector("#tree-fit-asc").addEventListener("click", () => {
      const ascIds = visibleNodes.filter(([, n]) => n.a === showAsc).map(([id]) => id);
      fitNodes(ascIds, 1.35);
    });
    container.querySelector("#tree-zoom-in").addEventListener("click", () => {
      scale = Math.min(0.55, scale * 1.3);
      draw();
    });
    container.querySelector("#tree-zoom-out").addEventListener("click", () => {
      scale = Math.max(0.016, scale / 1.3);
      draw();
    });
    container.querySelector("#tree-clear-plan").addEventListener("click", () => {
      planned.clear();
      highlightPath = [];
      if (onPlanChange) onPlanChange([]);
      draw();
    });

    const ro = new ResizeObserver(() => resize());
    ro.observe(wrap);

    rebuildGraph();
    renderRecList();
    resize();
    // Foca inicialmente nos nós principais alocados do jogador
    const mainAlloc = [...allocated].filter((id) => T.nodes[id] && !T.nodes[id].a);
    fitNodes(mainAlloc.length ? mainAlloc : [...allocated], 1.25);

    return {
      refreshSize: () => {
        resize();
        const ma = [...allocated].filter((id) => T.nodes[id] && !T.nodes[id].a);
        if (width > 320) fitNodes(ma.length ? ma : [...allocated], 1.25);
      },
      getHighlightPath: () => [...highlightPath],
      getActiveFilter: () => activeRecFilter,
      selectRecommendation: (idx = 0, filterMode = null) => {
        if (filterMode) {
          const targetBtn = filterBtns.find((b) => b.dataset.treeFilter === filterMode);
          if (targetBtn) targetBtn.click();
        }
        const itemEl = recList.querySelector(`.next-node-item[data-rec-idx="${idx}"]`);
        if (itemEl) itemEl.click();
        return [...highlightPath];
      },
    };
  }

  window.POE2_TREE_VIEWER = { createTreeViewer };
})();
