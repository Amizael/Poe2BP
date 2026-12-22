// SPDX-License-Identifier: GPL-3.0-only
// Poe2BP Desktop — Retractable BYOK Gemini Consultant Drawer & Native <dialog> Configuration
(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const appShell = $("#app-shell") || $(".app");
  const drawer = $("#chat-drawer");
  const openDrawerBtn = $("#open-chat-drawer-btn");
  const closeDrawerBtn = $("#btn-close-chat");
  const resetChatBtn = $("#btn-reset-chat");
  const openKeyBtn = $("#btn-open-gemini-key");
  const bannerOpenKeyBtn = $("#btn-banner-open-key");
  const keyBanner = $("#chat-key-banner");
  const modelSub = $("#chat-model-sub");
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
  const autoRouteChk = $("#cfg-auto-route-lite");
  const cfgStatus = $("#cfg-status-msg");
  const testKeyBtn = $("#btn-test-gemini-key");
  const saveCfgBtn = $("#btn-save-gemini-cfg");
  const clearKeyBtn = $("#btn-clear-gemini-key");

  if (!drawer || !openDrawerBtn) return;

  let configSummary = null;
  let sessionTokens = 0;
  let busySending = false;
  let lastBuildGenSeen = -1;

  function formatMarkdownLite(raw) {
    const safe = esc(raw || "");
    const lines = safe.split(/\r?\n/);
    const out = [];
    let inList = false;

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
      const fmtInline = (txt) =>
        txt
          .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
          .replace(/`([^`]+)`/g, "<code>$1</code>");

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
    return out.join("") || `<p>${safe}</p>`;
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
        "O **Consultor Gemini conectado ao PoB2** está disponível no aplicativo Desktop (`uv run python -m backend.main` ou `Poe2BP-Launcher.exe`). No modo estático, todas as abas e a Skill Tree continuam 100% funcionais!"
      );
      return;
    }
    const b = app.getCurrentBuild?.();
    const bName = b ? `**${b.name}** (${b.ascendancy} Nv ${b.level})` : "sua build ativa";
    appendMessage(
      "assistant",
      `Olá! Estou conectado ao daemon **Path of Building 2 (1.0)** com o resumo enxuto de ${bName}.\n- Explique sua **rotação real** (qual skill usa no Clear vs. Pinnacle Boss, Weapon Swap ou cargas) e eu recalculo toda a interface ao vivo!\n- Ou clique em um dos atalhos acima.`
    );
  }

  async function refreshConfigState() {
    const app = window.POE2BP_APP;
    if (!app?.isDesktop) {
      keyBanner.hidden = true;
      modelSub.textContent = "Modo Web Estático";
      return;
    }
    try {
      // GET /api/config reads local user_config.json only (0 Gemini network calls!)
      const resp = await fetch((window.__POE2BP_DESKTOP__?.apiBase || "") + "/api/config", {
        headers: { "X-Poe2BP-Token": window.__POE2BP_DESKTOP__?.token || "" },
      });
      if (!resp.ok) return;
      configSummary = await resp.json();
      const hasKey = Boolean(configSummary.has_gemini_api_key);
      keyBanner.hidden = hasKey;
      modelSub.textContent = hasKey
        ? `${configSummary.gemini_model}${configSummary.auto_route_lite ? " · Auto-Lite" : ""}`
        : "Sem chave configurada (BYOK)";
      if (maskedHint) {
        maskedHint.textContent = hasKey
          ? `Chave salva atualmente: ${configSummary.masked_api_key} (em ${configSummary.config_dir})`
          : `Nenhuma chave salva em ${configSummary.config_dir}`;
      }
      if (modelSelect && configSummary.gemini_model) {
        modelSelect.value = configSummary.gemini_model;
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
      ensureWelcomeMessage();
      refreshConfigState();
      chatInput?.focus();
    }
  }

  openDrawerBtn.addEventListener("click", () => setDrawerOpen(drawer.hidden));
  closeDrawerBtn?.addEventListener("click", () => setDrawerOpen(false));

  // Native <dialog> modal with Modern Web Guidance light-dismiss fallback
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
    // Fallback coordinate check for browsers without native closedby="any" support
    keyDialog.addEventListener("click", (e) => {
      if (e.target !== keyDialog) return;
      const rect = keyDialog.getBoundingClientRect();
      const clickedOutside =
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom;
      if (clickedOutside) keyDialog.close();
    });
  }

  saveCfgBtn?.addEventListener("click", async () => {
    const app = window.POE2BP_APP;
    if (!app?.isDesktop) return;
    const rawKey = keyInput?.value?.trim() || "";
    const chosenModel = modelSelect?.value || "gemini-4-hydrogen";
    const autoLite = Boolean(autoRouteChk?.checked);
    try {
      cfgStatus.textContent = "Salvando configuração local…";
      const body = {
        gemini_model: chosenModel,
        auto_route_lite: autoLite,
      };
      if (rawKey) body.gemini_api_key = rawKey;
      await app.apiFetch("/api/config", {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (keyInput) keyInput.value = "";
      await refreshConfigState();
      cfgStatus.innerHTML = `<span style="color:var(--good)">✓ Configuração salva em %LOCALAPPDATA%\\Poe2BP\\user_config.json!</span>`;
      setTimeout(() => keyDialog?.close(), 650);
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
      cfgStatus.innerHTML = `<span style="color:var(--good)">✓ Conexão OK com <b>${esc(res.model)}</b>! Resposta: "${esc(res.reply)}" (${res.usage?.total_tokens || 0} tokens)</span>`;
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
    if (tokenCounter) tokenCounter.textContent = "0 tokens nesta sessão";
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
      if (tokenCounter) {
        tokenCounter.textContent = `${turnTokens.toLocaleString("pt-BR")} tok turno · ${sessionTokens.toLocaleString("pt-BR")} sessão`;
      }

      const meta = `${res.model_used || "gemini"} · ${turnTokens.toLocaleString("pt-BR")} tokens (in ${res.usage?.input_tokens || 0} / out ${res.usage?.output_tokens || 0})`;
      appendMessage("assistant", res.reply || "(Sem resposta textual)", {
        badges: res.tool_badges || [],
        metaText: meta,
      });
    } catch (err) {
      const msg = err.message || String(err);
      appendMessage("assistant", `⚠ **Não foi possível concluir a consulta:** ${msg}`);
      if (/GEMINI_API_KEY/i.test(msg)) {
        keyBanner.hidden = false;
      }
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
      sendUserMessage(chatInput.value);
    }
  });

  quickChipsBox?.querySelectorAll("[data-quick-prompt]").forEach((btn) => {
    btn.addEventListener("click", () => {
      sendUserMessage(btn.dataset.quickPrompt || "");
    });
  });

  // When a new build is imported, reset chat context banner cleanly without calling Gemini
  window.addEventListener("poe2bp:build-updated", (ev) => {
    const gen = ev.detail?.payload?.build_generation ?? -1;
    if (gen > 0 && lastBuildGenSeen > 0 && gen !== lastBuildGenSeen) {
      const b = ev.detail?.build;
      if (b && messagesBox.children.length > 0) {
        appendMessage(
          "assistant",
          `Nova build detectada: **${b.name}** (${b.ascendancy} Nv ${b.level}). Iniciei um novo contexto enxuto do PoB2 para os próximos turnos.`
        );
      }
    }
    if (gen > 0) lastBuildGenSeen = gen;
  });

  window.POE2BP_CHAT = {
    openDrawer: () => setDrawerOpen(true),
    closeDrawer: () => setDrawerOpen(false),
    openKeyModal,
    closeKeyModal: () => keyDialog?.close(),
    sendUserMessage,
  };
})();
