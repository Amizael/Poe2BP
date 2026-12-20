# SPDX-License-Identifier: GPL-3.0-only
# Poe2BP Desktop — Direct poe2brain URL importer + hidden pywebview SPA fallback for /poe2/profile/
from __future__ import annotations

import base64
import ipaddress
import re
import socket
import time
import urllib.parse
import zlib
from typing import Any

from poe2brain.http import Poe2HttpClient
from poe2brain.ninja.service import NinjaBuildsService
from poe2brain.pob.arguments import decode_pob2_code_to_xml
from poe2brain.pob.guide_importers import import_guide_url, is_supported_guide_url

_POBBIN_RE = re.compile(
    r"^https?://(?:www\.)?pobb\.in/(?:u/[^/]+/)?([A-Za-z0-9_-]+)(?:/raw)?/?$",
    re.IGNORECASE,
)
_POB_CODE_RE = re.compile(r"\b(eNr[A-Za-z0-9_-]{80,})\b")
_CHAR_IN_URL_RE = re.compile(r"/character/([^/?#]+)", re.IGNORECASE)


def encode_xml_to_pob_code(xml_text: str) -> str:
    compressed = zlib.compress(xml_text.encode("utf-8"), level=1)
    return base64.urlsafe_b64encode(compressed).decode("ascii")


def _validate_public_http_url(raw_url: str) -> str:
    url = (raw_url or "").strip()
    if not url:
        raise ValueError("Informe uma URL válida (poe.ninja, pobb.in, Mobalytics, Maxroll ou PoE2DB).")
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme.lower() not in ("http", "https") or not parsed.hostname:
        raise ValueError(f"URL inválida (use https://): {url!r}")
    host = parsed.hostname.strip().lower()
    if host in ("localhost", "0.0.0.0") or host.endswith(".local"):
        raise ValueError("URLs locais não são permitidas no extrator remoto.")
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
            raise ValueError("Endereços IP privados/locais não são permitidos.")
    except ValueError as exc:
        if "não são permitidos" in str(exc):
            raise
        # Hostname: resolve best-effort to block DNS-to-loopback SSRF
        try:
            infos = socket.getaddrinfo(host, None)
            for info in infos:
                addr = ipaddress.ip_address(info[4][0])
                if addr.is_loopback or addr.is_private or addr.is_link_local:
                    raise ValueError("O domínio informado resolve para endereço local/privado.")
        except socket.gaierror:
            pass
    return url


def _infer_char_name_from_url(url: str) -> str | None:
    m = _CHAR_IN_URL_RE.search(url)
    if m:
        return urllib.parse.unquote(m.group(1)).strip() or None
    return None


def _try_direct_poe2brain_import(url: str) -> dict[str, Any]:
    with Poe2HttpClient() as http_client:
        m_pobbin = _POBBIN_RE.match(url)
        if m_pobbin:
            paste_id = m_pobbin.group(1)
            raw_url = f"https://pobb.in/{paste_id}/raw"
            resp = http_client.get_response(
                raw_url,
                headers={"Accept": "text/plain, */*"},
                browser_url=f"https://pobb.in/{paste_id}",
            )
            resp.raise_for_status()
            code = resp.text.strip()
            decode_pob2_code_to_xml(code)
            return {
                "pob_code": code,
                "character_name": f"pobb.in/{paste_id}",
                "source_url": url,
                "method": "pobbin_direct",
            }

        if is_supported_guide_url(url):
            guide = import_guide_url(url, http_client=http_client)
            code = encode_xml_to_pob_code(guide.pob_xml)
            return {
                "pob_code": code,
                "character_name": guide.build_name or _infer_char_name_from_url(url),
                "source_url": url,
                "method": "guide_direct",
            }

        ninja_svc = NinjaBuildsService(http_client=http_client)
        imp = ninja_svc.fetch_character(url, load_into_pob=False)
        decode_pob2_code_to_xml(imp.pob_code)
        return {
            "pob_code": imp.pob_code.strip(),
            "character_name": imp.character or _infer_char_name_from_url(url),
            "source_url": url,
            "method": "ninja_api",
        }


_SPA_EXTRACT_JS = r"""
(() => {
  try {
    if (!window.__POE2BP_CLIP_HOOKED__) {
      window.__POE2BP_CLIP_HOOKED__ = true;
      window.__POE2BP_CAPTURED__ = "";
      if (navigator.clipboard) {
        const orig = navigator.clipboard.writeText;
        try {
          Object.defineProperty(navigator.clipboard, "writeText", {
            configurable: true,
            value: async (txt) => {
              if (typeof txt === "string" && txt.trim()) {
                window.__POE2BP_CAPTURED__ = txt.trim();
              }
              return undefined;
            }
          });
        } catch (_) {
          navigator.clipboard.writeText = async (txt) => {
            if (typeof txt === "string" && txt.trim()) {
              window.__POE2BP_CAPTURED__ = txt.trim();
            }
            return undefined;
          };
        }
      }
    }

    if (window.__POE2BP_CAPTURED__ && /^eNr[A-Za-z0-9_-]{80,}/.test(window.__POE2BP_CAPTURED__)) {
      return { code: window.__POE2BP_CAPTURED__, title: document.title || "" };
    }

    const re = /\b(eNr[A-Za-z0-9_-]{80,})\b/;
    const fields = document.querySelectorAll("textarea, input[type='text'], input[readonly], code, pre, [data-clipboard-text]");
    for (const el of fields) {
      const cand = (el.value || el.getAttribute("data-clipboard-text") || el.textContent || "").trim();
      const m = cand.match(re);
      if (m) return { code: m[1], title: document.title || "" };
    }

    const htmlMatch = (document.body ? document.body.innerHTML : "").match(re);
    if (htmlMatch) return { code: htmlMatch[1], title: document.title || "" };

    // Trigger "Copy PoB" / "Path of Building" button in SPA if rendered
    const buttons = document.querySelectorAll("button, [role='button']");
    for (const btn of buttons) {
      const label = ((btn.innerText || btn.textContent || "") + " " + (btn.getAttribute("aria-label") || "") + " " + (btn.getAttribute("title") || "")).toLowerCase();
      if (
        (label.includes("pob") || label.includes("path of building") || label.includes("copy code")) &&
        !btn.dataset.poe2bpClicked
      ) {
        btn.dataset.poe2bpClicked = "1";
        btn.click();
      }
    }

    if (window.__POE2BP_CAPTURED__ && re.test(window.__POE2BP_CAPTURED__)) {
      return { code: window.__POE2BP_CAPTURED__.match(re)[1], title: document.title || "" };
    }
    return { pending: true, readyState: document.readyState, title: document.title || "" };
  } catch (err) {
    return { error: String(err) };
  }
})();
"""


def _extract_via_hidden_pywebview(url: str, *, timeout_seconds: float = 18.0) -> dict[str, Any]:
    try:
        import webview
    except ImportError as exc:
        raise RuntimeError("pywebview não está disponível para extração SPA.") from exc

    if not getattr(webview, "windows", None):
        raise RuntimeError(
            "A extração de páginas pessoais SPA (/poe2/profile/) requer a janela Desktop do Poe2BP ativa. "
            "No modo headless/web, clique em 'Copy PoB code' no poe.ninja e cole o código diretamente."
        )

    hidden_win = webview.create_window(
        "Poe2BP — Extraindo PoB2",
        url=url,
        hidden=True,
        width=1120,
        height=820,
    )
    deadline = time.monotonic() + timeout_seconds
    try:
        time.sleep(0.9)
        while time.monotonic() < deadline:
            try:
                res = hidden_win.evaluate_js(_SPA_EXTRACT_JS)
            except Exception:
                res = None
            if isinstance(res, dict) and res.get("code"):
                code = str(res["code"]).strip()
                m = _POB_CODE_RE.search(code)
                if m:
                    clean_code = m.group(1)
                    decode_pob2_code_to_xml(clean_code)
                    return {
                        "pob_code": clean_code,
                        "character_name": _infer_char_name_from_url(url),
                        "source_url": url,
                        "method": "pywebview_spa",
                    }
            time.sleep(0.6)
        raise RuntimeError(
            "Não foi possível localizar um código PoB2 (eNrt...) na página dentro do tempo limite. "
            "Verifique se o perfil é público ou copie o código manualmente no botão 'Copy PoB code'."
        )
    finally:
        try:
            hidden_win.destroy()
        except Exception:
            pass


def extract_pob_from_url(
    raw_url: str,
    *,
    allow_webview_fallback: bool = True,
) -> dict[str, Any]:
    """Import a PoB2 build code from poe.ninja, pobb.in, Mobalytics, Maxroll, or PoE2DB."""
    url = _validate_public_http_url(raw_url)
    direct_error: Exception | None = None
    try:
        return _try_direct_poe2brain_import(url)
    except Exception as exc:
        direct_error = exc

    if allow_webview_fallback:
        try:
            return _extract_via_hidden_pywebview(url)
        except Exception as fallback_exc:
            raise ValueError(
                f"Falha ao importar URL ({direct_error}); fallback SPA: {fallback_exc}"
            ) from fallback_exc

    raise ValueError(f"Não foi possível importar diretamente a URL: {direct_error}") from direct_error
