// SPDX-License-Identifier: GPL-3.0-only
// Poe2BP Desktop v2.1 — Resizable BYOK Gemini Consultant Drawer, Real-Time Quota Meter & Compact Link Renderer
(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const appShell = $("#app-shell") || $(".app");
  const drawer = $("#chat-drawer");
  const resizeHandle = $("#chat-resize-handle");
  const widthPresetBtn = $("#btn-chat-width");
  const openDrawerBtn = $("#open-chat-drawer-btn");
  const closeDrawerBtn = $("#btn-close-chat");
  const resetChatBtn = $("#btn-reset-chat");
  const openKeyBtn = $("#btn-open-gemini-key");
  const bannerOpenKeyBtn = $("#btn-banner-open-key");
  const keyBanner = $("#chat-key-banner");
  const modelSub = $("#chat-model-sub");
  const quotaBox = $("#chat-quota-box");
  const quotaSummaryEl = $("#chat-quota-summary");
  const quotaRpmEl = $("#chat-quota-rpm");
  const quotaProgressEl = $("#chat-quota-progress");
  const quotaTokensEl = $("#chat-quota-tokens");
  const quickChipsBox = $("#chat-quick-chips");
  const messagesBox = $("#chat-messages");
  const chatForm = $("#chat-form");
  const chatInput = $("#chat-input");
  const sendBtn = $("#btn-chat-send");
  const tokenCounter = $("#chat-token-counter");

  const keyDialog = $("#gemini-key-dialog");
  const closeKeyDialogBtn = $("#btn-close-key-dialog");
  const keyInput = $("#cfg-gemini-key");
  const maskedHint = $("#cfg-masked-hint");
  const modelSelect = $("#cfg-gemini-model");
  const quotaTierSelect = $("#cfg-quota-tier");
  const customRpdInput = $("#cfg-custom-rpd");
  const autoRouteChk = $("#cfg-auto-route-lite");
  const cfgStatus = $("#cfg-status-msg");
  const testKeyBtn = $("#btn-test-gemini-key");
  const saveCfgBtn = $("#btn-save-gemini-cfg");
  const clearKeyBtn = $("#btn-clear-gemini-key");

  if (!drawer || !openDrawerBtn) return;

  const WIDTH_STORAGE_KEY = "poe2bp-chat-width-v1";
  const WIDTH_PRESETS = [360, 460, 620];
  let currentWidth = Number(localStorage.getItem(WIDTH_STORAGE_KEY) || 430);
  let configSummary = null;
  let sessionTokens = 0;
  let busySending = false;
  let lastBuildGenSeen = -1;

  function clampDrawerWidth(px) {
    const maxAllowed = Math.max(420, Math.min(820, Math.floor((window.innerWidth || 1280) * 0.58)));
    return Math.max(330, Math.min(maxAllowed, Math.round(px || 430)));
  }

  function applyDrawerWidth(px, persist = true) {
    currentWidth = clampDrawerWidth(px);
    if (appShell) {
      appShell.style.setProperty("--chat-width", `${currentWidth}px`);
    }
    if (widthPresetBtn) {
      const lbl = currentWidth <= 385 ? "Compacto" : currentWidth <= 520 ? "Médio" : "Amplo";
      widthPresetBtn.textContent = `⇔ ${lbl}`;
      widthPresetBtn.title = `Largura atual: ${currentWidth}px (clique para alternar ou arraste a borda esquerda)`;
    }
    if (persist) {
      localStorage.setItem(WIDTH_STORAGE_KEY, String(currentWidth));
    }
  }

  function cycleWidthPreset() {
    const nextIdx = WIDTH_PRESETS.findIndex((w) => w > currentWidth + 20);
    const nextWidth = nextIdx >= 0 ? WIDTH_PRESETS[nextIdx] : WIDTH_PRESETS[0];
    applyDrawerWidth(nextWidth, true);
    requestAnimationFrame(() => {
      window.POE2BP_APP?.getTreeController?.()?.refreshSize?.();
    });
    return currentWidth;
  }

  applyDrawerWidth(currentWidth, false);
  widthPresetBtn?.addEventListener("click", cycleWidthPreset);

  // Drag-to-resize on left border + accessible ArrowLeft/ArrowRight resize
  if (resizeHandle) {
    let dragging = false;
    resizeHandle.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      dragging = true;
      resizeHandle.setPointerCapture(e.pointerId);
      drawer.classList.add("resizing");
      document.body.classList.add("chat-resizing");
    });
    resizeHandle.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const desired = window.innerWidth - e.clientX;
      applyDrawerWidth(desired, false);
    });
    const finishDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      try {
        resizeHandle.releasePointerCapture(e.pointerId);
      } catch (_) {}
      drawer.classList.remove("resizing");
      document.body.classList.remove("chat-resizing");
      localStorage.setItem(WIDTH_STORAGE_KEY, String(currentWidth));
      requestAnimationFrame(() => {
        window.POE2BP_APP?.getTreeController?.()?.refreshSize?.();
      });
    };
    resizeHandle.addEventListener("pointerup", finishDrag);
    resizeHandle.addEventListener("pointercancel", finishDrag);
    resizeHandle.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        applyDrawerWidth(currentWidth + 30, true);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        applyDrawerWidth(currentWidth - 30, true);
      }
    });
  }

  window.addEventListener("resize", () => {
    if (!drawer.hidden) {
      applyDrawerWidth(currentWidth, false);
    }
  });

  function fmtCompactNum(n) {
    const v = Number(n || 0);
    if (v >= 1_000_000) return (v / 1_000_000).toFixed(1).replace(".0", "") + "M";
    if (v >= 10_000) return Math.round(v / 1000) + "k";
    return v.toLocaleString("pt-BR");
  }

  function renderQuotaMeter(quota) {
    if (!quotaBox || !quota) return;
    const usedToday = Number(quota.requests_today || 0);
    const limToday = Number(quota.daily_request_limit || 250);
    const remToday = Number(quota.requests_remaining_today ?? Math.max(0, limToday - usedToday));
    const rpmUsed = Number(quota.requests_last_minute || 0);
    const rpmLim = Number(quota.rpm_limit || 10);
    const rpmRem = Number(quota.rpm_remaining ?? Math.max(0, rpmLim - rpmUsed));
    const pct = Math.min(100, Math.max(0, Number(quota.daily_used_pct || 0)));
    const tokToday = Number(quota.tokens_today || 0);
    const tokRemToday = Number(quota.tokens_remaining_today || 0);
    const tpmRem = Number(quota.tpm_remaining || 0);
    const tierLbl = quota.tier === "tier1" ? "Tier 1" : quota.tier === "custom" ? "Custom" : "Free Tier";

    if (quotaSummaryEl) {
      const remColor =
        quota.warning_level === "critical" ? "var(--bad)" : quota.warning_level === "warn" ? "var(--warn)" : "var(--good)";
      quotaSummaryEl.innerHTML = `Hoje (${esc(tierLbl)}): <b>${usedToday}/${limToday}</b> · <span style="color:${remColor};font-weight:600">restam ${remToday}</span>`;
    }
    if (quotaRpmEl) {
      quotaRpmEl.textContent = `Minuto: ${rpmUsed}/${rpmLim} (restam ${rpmRem})`;
    }
    if (quotaProgressEl) {
      quotaProgressEl.value = pct;
      quotaProgressEl.classList.toggle("warn", quota.warning_level === "warn");
      quotaProgressEl.classList.toggle("bad", quota.warning_level === "critical");
    }
    if (quotaTokensEl) {
      quotaTokensEl.innerHTML = `<span>Tokens hoje: <b>${fmtCompactNum(tokToday)}</b> usados</span><span>Restam ~${fmtCompactNum(tokRemToday)} dia · ~${fmtCompactNum(tpmRem)}/min</span>`;
    }
  }

  // Safe markdown formatter that converts [Label](https://...) (even across line breaks!) & bare URLs into compact buttons
  function formatMarkdownLite(raw) {
    // Join accidental newline between [Label] and (https://...) as seen in Gemini responses
    const normalized = String(raw || "").replace(/\]\s*\r?\n\s*\((https?:\/\/[^\s)]+)\)/g, "]($1)");
    const linkTokens = [];
    const tokenized = normalized.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s)<]+)/g, (m, label, url1, bareUrl) => {
      const href = url1 || bareUrl || "";
      let btnText = (label || "").trim();
      if (!btnText) {
        btnText = href.includes("pathofexile.com/trade2") ? "Abrir Busca no PoE 2 Trade2" : "Abrir Link Externo";
      }
      const idx = linkTokens.length;
      linkTokens.push(
        `<a href="${esc(href)}" target="_blank" rel="noopener" class="chat-link-btn">🔗 ${esc(btnText)} ↗</a>`
      );
      return `@@POE2BP_LINK_${idx}@@`;
    });

    const safe = esc(tokenized);
    const restoreLinks = (s) =>
      s.replace(/@@POE2BP_LINK_(\d+)@@/g, (_, i) => linkTokens[Number(i)] || "");

    const lines = safe.split(/\r?\n/);
    const out = [];
    let inList = false;

    const fmtInline = (txt) =>
      restoreLinks(
        txt
          .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
          .replace(/`([^`]+)`/g, "<code>$1</code>")
      );

    for (const ln of lines) {
      const trimmed = ln.trim();
      if (!trimmed) {
        if (inList) {
          out.push("</ul>");
          inList = false;
        }
        continue;
      }
      const bullet = trimmed.match(/^[-*•]\s+(.*)$/);
      const numbered = trimmed.match(/^\d+\.\s+(.*)$/);

      if (bullet || numbered) {
        if (!inList) {
          out.push("<ul>");
          inList = true;
        }
        out.push(`<li>${fmtInline((bullet || numbered)[1])}</li>`);
      } else {
        if (inList) {
          out.push("</ul>");
          inList = false;
        }
        out.push(`<p>${fmtInline(trimmed)}</p>`);
      }
    }
    if (inList) out.push("</ul>");
    return out.join("") || `<p>${restoreLinks(safe)}</p>`;
  }

  function appendMessage(role, htmlOrText, { badges = [], metaText = "", isHtml = false } = {}) {
    const wrap = document.createElement("div");
    wrap.className = `chat-msg ${role}`;

    let badgesHtml = "";
    if (badges.length) {
      badgesHtml = `<div class="tool-badges">${badges
        .map((b) => `<span class="tool-badge">${esc(b.label || b.tool)}</span>`)
        .join("")}</div>`;
    }

    const bodyHtml = isHtml ? htmlOrText : formatMarkdownLite(htmlOrText);
    const metaHtml = metaText ? `<div class="chat-meta-foot">${esc(metaText)}</div>` : "";
    wrap.innerHTML = `${badgesHtml}<div class="chat-bubble">${bodyHtml}</div>${metaHtml}`;
    messagesBox.appendChild(wrap);
    messagesBox.scrollTop = messagesBox.scrollHeight;
  }

  function ensureWelcomeMessage() {
    if (messagesBox.children.length > 0) return;
    const app = window.POE2BP_APP;
    if (!app?.isDesktop) {
      appendMessage(
        "assistant",
        "O **Consultor Gemini conectado ao PoB2** está disponível no aplicativo Desktop (`Poe2BP-Launcher.exe`). No modo estático, todas as abas e a Skill Tree continuam funcionando!"
      );
      return;
    }
    const b = app.getCurrentBuild?.();
    const bName = b ? `**${b.name}** (${b.ascendancy} Nv ${b.level})` : "sua build ativa";
    appendMessage(
      "assistant",
      `Olá! Estou conectado ao **Path of Building 2 (1.0)** com os números reais de ${bName}.\n- Conte sua **rotação real** (qual skill usa para limpar mapas vs. matar Boss), cole um item \`Ctrl+C\` para comparar antes de comprar ou escolha um atalho acima!\n- Dica: arraste a **borda esquerda** deste painel (ou clique em **⇔ Tamanho**) para aumentar ou diminuir a área do chat.`
    );
  }

  async function refreshConfigState() {
    const app = window.POE2BP_APP;
    if (!app?.isDesktop) {
      if (keyBanner) keyBanner.hidden = true;
      if (quotaBox) quotaBox.hidden = true;
      if (modelSub) modelSub.textContent = "Modo Web Estático";
      return;
    }
    try {
      // GET /api/config reads local JSON files only (0 Gemini network calls!)
      const resp = await fetch((window.__POE2BP_DESKTOP__?.apiBase || "") + "/api/config", {
        headers: { "X-Poe2BP-Token": window.__POE2BP_DESKTOP__?.token || "" },
      });
      if (!resp.ok) return;
      configSummary = await resp.json();
      const hasKey = Boolean(configSummary.has_gemini_api_key);
      if (keyBanner) keyBanner.hidden = hasKey;
      if (modelSub) {
        modelSub.textContent = hasKey
          ? `${configSummary.gemini_model}${configSummary.auto_route_lite ? " · Auto-Lite" : ""}`
          : "Sem chave configurada (BYOK)";
      }
      if (configSummary.quota) {
        renderQuotaMeter(configSummary.quota);
      }
      if (maskedHint) {
        maskedHint.textContent = hasKey
          ? `Chave salva atualmente: ${configSummary.masked_api_key}`
          : "Nenhuma chave salva ainda no armazenamento local.";
      }
      if (modelSelect && configSummary.gemini_model) {
        modelSelect.value = configSummary.gemini_model;
      }
      if (quotaTierSelect && configSummary.quota_tier) {
        quotaTierSelect.value = configSummary.quota_tier;
      }
      if (customRpdInput) {
        customRpdInput.value = configSummary.custom_daily_requests ? String(configSummary.custom_daily_requests) : "";
      }
      if (autoRouteChk && typeof configSummary.auto_route_lite === "boolean") {
        autoRouteChk.checked = configSummary.auto_route_lite;
      }
    } catch (_) {}
  }

  function setDrawerOpen(open) {
    drawer.hidden = !open;
    appShell?.classList.toggle("chat-open", open);
    openDrawerBtn.setAttribute("aria-expanded", String(open));
    if (open) {
      applyDrawerWidth(currentWidth, false);
      ensureWelcomeMessage();
      refreshConfigState();
      chatInput?.focus();
    }
    requestAnimationFrame(() => {
      window.POE2BP_APP?.getTreeController?.()?.refreshSize?.();
    });
  }

  openDrawerBtn.addEventListener("click", () => setDrawerOpen(drawer.hidden));
  closeDrawerBtn?.addEventListener("click", () => setDrawerOpen(false));

  function openKeyModal() {
    if (!keyDialog) return;
    if (cfgStatus) cfgStatus.textContent = "";
    if (keyInput) keyInput.value = "";
    refreshConfigState();
    if (!keyDialog.open) {
      keyDialog.showModal();
    }
  }

  openKeyBtn?.addEventListener("click", openKeyModal);
  bannerOpenKeyBtn?.addEventListener("click", openKeyModal);
  closeKeyDialogBtn?.addEventListener("click", () => keyDialog?.close());

  if (keyDialog) {
    keyDialog.addEventListener("click", (e) => {
      if (e.target !== keyDialog) return;
      const rect = keyDialog.getBoundingClientRect();
      const clickedOutside =
        e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
      if (clickedOutside) keyDialog.close();
    });
  }

  saveCfgBtn?.addEventListener("click", async () => {
    const app = window.POE2BP_APP;
    if (!app?.isDesktop) return;
    const rawKey = keyInput?.value?.trim() || "";
    const chosenModel = modelSelect?.value || "gemini-4-hydrogen";
    const chosenTier = quotaTierSelect?.value || "free";
    const customRpdVal = customRpdInput?.value ? Number(customRpdInput.value) : null;
    const autoLite = Boolean(autoRouteChk?.checked);
    try {
      cfgStatus.textContent = "Salvando configuração local…";
      const body = {
        gemini_model: chosenModel,
        auto_route_lite: autoLite,
        quota_tier: chosenTier,
      };
      if (customRpdVal && customRpdVal > 0) {
        body.custom_daily_requests = Math.round(customRpdVal);
      } else {
        body.clear_custom_daily_requests = true;
      }
      if (rawKey) body.gemini_api_key = rawKey;
      const updatedSummary = await app.apiFetch("/api/config", {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (keyInput) keyInput.value = "";
      if (updatedSummary?.quota) renderQuotaMeter(updatedSummary.quota);
      await refreshConfigState();
      cfgStatus.innerHTML = `<span style="color:var(--good)">✓ Configuração e limites salvos localmente!</span>`;
      setTimeout(() => keyDialog?.close(), 600);
    } catch (err) {
      cfgStatus.innerHTML = `<span style="color:var(--bad)">Erro: ${esc(err.message)}</span>`;
    }
  });

  clearKeyBtn?.addEventListener("click", async () => {
    const app = window.POE2BP_APP;
    if (!app?.isDesktop) return;
    try {
      await app.apiFetch("/api/config", {
        method: "POST",
        body: JSON.stringify({ clear_api_key: true }),
      });
      if (keyInput) keyInput.value = "";
      await refreshConfigState();
      cfgStatus.innerHTML = `<span style="color:var(--warn)">Chave removida do armazenamento local.</span>`;
    } catch (err) {
      cfgStatus.innerHTML = `<span style="color:var(--bad)">Erro: ${esc(err.message)}</span>`;
    }
  });

  testKeyBtn?.addEventListener("click", async () => {
    const app = window.POE2BP_APP;
    if (!app?.isDesktop) return;
    const candidateKey = keyInput?.value?.trim() || null;
    const chosenModel = modelSelect?.value || "gemini-4-hydrogen";
    testKeyBtn.disabled = true;
    cfgStatus.textContent = `Testando conexão Interactions API (${chosenModel})…`;
    try {
      const res = await app.apiFetch("/api/config/test", {
        method: "POST",
        body: JSON.stringify({ api_key: candidateKey, model: chosenModel }),
      });
      if (res.quota) renderQuotaMeter(res.quota);
      cfgStatus.innerHTML = `<span style="color:var(--good)">✓ Conexão OK com <b>${esc(res.model)}</b>! (${res.usage?.total_tokens || 0} tokens · restam ${res.quota?.requests_remaining_today ?? "?"} consultas hoje)</span>`;
    } catch (err) {
      cfgStatus.innerHTML = `<span style="color:var(--bad)">Falha no teste: ${esc(err.message)}</span>`;
    } finally {
      testKeyBtn.disabled = false;
    }
  });

  let pendingReset = false;
  resetChatBtn?.addEventListener("click", () => {
    messagesBox.innerHTML = "";
    pendingReset = true;
    sessionTokens = 0;
    if (tokenCounter) tokenCounter.textContent = "0 tok turno · 0 sessão";
    ensureWelcomeMessage();
  });

  async function sendUserMessage(text) {
    const app = window.POE2BP_APP;
    const clean = (text || "").trim();
    if (!clean || busySending) return;
    if (!app?.isDesktop) {
      appendMessage("user", clean);
      appendMessage("assistant", "Inicie o Poe2BP no modo Desktop para usar o Consultor Gemini conectado ao PoB2.");
      return;
    }

    appendMessage("user", clean);
    if (chatInput) chatInput.value = "";
    busySending = true;
    if (sendBtn) {
      sendBtn.disabled = true;
      sendBtn.textContent = "Consultando PoB2…";
    }

    try {
      const res = await app.apiFetch("/api/chat", {
        method: "POST",
        body: JSON.stringify({
          message: clean,
          reset_conversation: pendingReset,
        }),
      });
      pendingReset = false;

      if (res.ui_refresh_required && res.updated_payload) {
        app.applyUpdatedPayload(res.updated_payload);
      }

      const turnTokens = Number(res.usage?.total_tokens || 0);
      sessionTokens += turnTokens;
      const turnWarn = turnTokens >= 8000 ? " ⚠ turno longo" : "";
      if (tokenCounter) {
        tokenCounter.textContent = `${turnTokens.toLocaleString("pt-BR")} tok turno · ${sessionTokens.toLocaleString("pt-BR")} sessão${turnWarn}`;
      }
      if (res.quota) {
        renderQuotaMeter(res.quota);
      }

      const remTxt = res.quota ? ` · Restam ${res.quota.requests_remaining_today} consultas hoje` : "";
      const metaLine = `${res.model_used} · ${turnTokens} tokens (in ${res.usage?.input_tokens || 0} / out ${res.usage?.output_tokens || 0})${remTxt}`;
      appendMessage("assistant", res.reply || "(Sem texto retornado)", {
        badges: res.tool_badges || [],
        metaText: metaLine,
      });
    } catch (err) {
      const msg = String(err.message || err);
      if (msg.includes("GEMINI_API_KEY")) {
        if (keyBanner) keyBanner.hidden = false;
      }
      appendMessage("assistant", `⚠ **Não foi possível concluir a consulta:** ${msg}`);
    } finally {
      busySending = false;
      if (sendBtn) {
        sendBtn.disabled = false;
        sendBtn.textContent = "Enviar →";
      }
    }
  }

  chatForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    sendUserMessage(chatInput?.value || "");
  });

  chatInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendUserMessage(chatInput.value || "");
    }
  });

  quickChipsBox?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-quick-prompt]");
    if (!chip) return;
    sendUserMessage(chip.dataset.quickPrompt || "");
  });

  window.addEventListener("poe2bp:build-updated", (ev) => {
    const gen = ev.detail?.payload?.build_generation ?? -1;
    const b = ev.detail?.build;
    if (gen !== lastBuildGenSeen && lastBuildGenSeen !== -1 && !drawer.hidden && b) {
      appendMessage(
        "assistant",
        `↻ Nova build detectada: **${b.name}** (${b.ascendancy} Nv ${b.level}). Limpei o contexto da build anterior — pronto para analisar apenas este personagem!`
      );
    }
    lastBuildGenSeen = gen;
  });

  window.POE2BP_CHAT = {
    openDrawer: () => setDrawerOpen(true),
    closeDrawer: () => setDrawerOpen(false),
    openKeyModal,
    closeKeyModal: () => keyDialog?.close(),
    sendUserMessage,
    setDrawerWidth: (w) => applyDrawerWidth(w, true),
    getDrawerWidth: () => currentWidth,
    cycleWidthPreset,
    formatMarkdownLite,
  };
})();
