# SPDX-License-Identifier: GPL-3.0-only
# Poe2BP Desktop Entrypoint — Secure 127.0.0.1 FastAPI server + native pywebview window
# Based on poe2brain by lifan-builds (https://github.com/lifan-builds/poe2brain)
from __future__ import annotations

import argparse
import json
import os
import secrets
import socket
import sys
import threading
import time
from pathlib import Path
from typing import TYPE_CHECKING, Any, Literal

import uvicorn
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from pydantic import BaseModel, Field

from backend import UPSTREAM_ATTRIBUTION, __version__
from backend.config_store import (
    delete_saved_build,
    get_app_data_dir,
    get_public_config_summary,
    load_saved_builds,
    save_user_config,
    upsert_saved_build,
    write_runtime_state,
)

if TYPE_CHECKING:
    from backend.pob_orchestrator import PobOrchestrator

REPO_ROOT: Path = Path(__file__).resolve().parent.parent

ALLOWED_STATIC_FILES: frozenset[str] = frozenset(
    {
        "styles.css",
        "app.js",
        "chat.js",
        "engine.js",
        "tree-viewer.js",
        "pob-code.js",
        "data.js",
        "analysis.js",
        "data/tree-data.js",
        "data/meta-db.js",
        "assets/poe2bp.ico",
        "assets/icon-256.png",
    }
)


class ExtractNinjaRequest(BaseModel):
    url: str


class AnalyzeBuildRequest(BaseModel):
    pob_code: str | None = None
    local_xml_path: str | None = None
    url: str | None = None
    name: str | None = None
    source_url: str | None = None
    clear_skill_group: int | None = None
    boss_skill_group: int | None = None
    boss_overrides: dict[str, bool] | None = None


class ReconfigureProfilesRequest(BaseModel):
    clear_skill_group: int | None = None
    boss_skill_group: int | None = None
    clear_weapon_set: int | None = None
    boss_weapon_set: int | None = None
    boss_overrides: dict[str, bool] | None = None
    refresh_supports: bool = False
    include_lineage: bool = False


class EvalItemRequest(BaseModel):
    equip_slot: str
    item_text: str
    profile: Literal["boss", "clear"] = "boss"
    price_exalted: float | None = None


class TradePicksRequest(BaseModel):
    equip_slot: str | None = None
    max_price_exalted: float | None = None
    objective: str = "balanced"
    profile: Literal["boss", "clear"] = "boss"


class SavedBuildEntry(BaseModel):
    id: str
    name: str
    rawName: str | None = None
    source: str = ""
    pobCode: str


class SaveConfigRequest(BaseModel):
    gemini_api_key: str | None = None
    clear_api_key: bool = False
    gemini_model: str | None = None
    auto_route_lite: bool | None = None
    default_profile: str | None = None
    quota_tier: str | None = None
    custom_daily_requests: int | None = None
    clear_custom_daily_requests: bool = False


class ChatMessageRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=8000)
    reset_conversation: bool = False
    model_override: str | None = None


class TestGeminiRequest(BaseModel):
    api_key: str | None = None
    model: str | None = None


def create_app(
    *,
    session_token: str,
    boot_nonce: str,
    bound_port: int,
    orchestrator: PobOrchestrator | None = None,
) -> FastAPI:
    orch_box: list[Any] = [orchestrator]
    orch_lock = threading.Lock()

    def _get_orch() -> Any:
        inst = orch_box[0]
        if inst is not None:
            return inst
        with orch_lock:
            if orch_box[0] is None:
                from backend.pob_orchestrator import get_orchestrator

                orch_box[0] = get_orchestrator()
            return orch_box[0]

    cookie_value = secrets.token_hex(24)
    allowed_origins = {
        f"http://127.0.0.1:{bound_port}",
    }

    app = FastAPI(
        title="Poe2BP Desktop Local API",
        version=__version__,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.get_orchestrator = _get_orch
    app.state.peek_orchestrator = lambda: orch_box[0]

    @app.middleware("http")
    async def security_headers_middleware(request: Request, call_next: Any) -> Response:
        origin = request.headers.get("origin")
        if origin and bound_port > 0 and origin.rstrip("/") not in allowed_origins:
            return JSONResponse(
                status_code=403,
                content={"detail": "Cross-origin access denied by Poe2BP local security guard."},
            )
        resp: Response = await call_next(request)
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["X-Frame-Options"] = "DENY"
        resp.headers["Referrer-Policy"] = "no-referrer"
        return resp

    def require_session_token(request: Request) -> None:
        provided = request.headers.get("X-Poe2BP-Token", "")
        if not provided or not secrets.compare_digest(provided, session_token):
            raise HTTPException(
                status_code=403,
                detail="Sessão inválida ou ausente (X-Poe2BP-Token).",
            )

    @app.get("/api/health")
    def api_health() -> dict[str, Any]:
        inst = orch_box[0]
        if inst is not None:
            return inst.get_health()
        pub_cfg = get_public_config_summary()
        cache_base = Path(
            os.environ.get("POE2BRAIN_CACHE_DIR") or (Path.home() / ".cache" / "poe2brain")
        )
        pob2_dir = cache_base / "pob2"
        lua_dll = pob2_dir / "runtime" / "lua51.dll"
        pob_ready = (pob2_dir / "src" / "HeadlessWrapper.lua").is_file()
        return {
            "status": "ok",
            "version": __version__,
            "poe2brain_version": "0.10.0",
            "patch": "1.0.0",
            "league": "Conquerors of Wraeclast",
            "pob2_ready": pob_ready,
            "pob2_warmed_up": False,
            "lua51_dll_ready": lua_dll.is_file(),
            "lua51_dll_path": str(lua_dll) if lua_dll.is_file() else None,
            "bootstrap_status": "warming_up",
            "bootstrap_message": "Aquecendo motor PoB2 em segundo plano...",
            "has_gemini_api_key": bool(pub_cfg["has_gemini_api_key"]),
            "gemini_model": pub_cfg["gemini_model"],
            "attribution": UPSTREAM_ATTRIBUTION,
            "license": "GPL-3.0-only",
        }

    @app.get("/api/local-builds", dependencies=[Depends(require_session_token)])
    def api_local_builds(builds_dir: str | None = None) -> dict[str, Any]:
        return _get_orch().list_local_builds(builds_dir=builds_dir)

    @app.post("/api/extract-ninja", dependencies=[Depends(require_session_token)])
    def api_extract_ninja(req: ExtractNinjaRequest) -> dict[str, Any]:
        from backend.ninja_extractor import extract_pob_from_url

        try:
            return extract_pob_from_url(req.url)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

    @app.post("/api/analyze", dependencies=[Depends(require_session_token)])
    def api_analyze(req: AnalyzeBuildRequest) -> dict[str, Any]:
        try:
            return _get_orch().analyze_build(
                pob_code=req.pob_code,
                local_xml_path=req.local_xml_path,
                url=req.url,
                name=req.name,
                source_url=req.source_url,
                clear_skill_group=req.clear_skill_group,
                boss_skill_group=req.boss_skill_group,
                boss_overrides=req.boss_overrides,
            )
        except (ValueError, FileNotFoundError, LookupError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Erro no motor PoB2: {exc}") from exc

    @app.post("/api/reconfigure-profiles", dependencies=[Depends(require_session_token)])
    def api_reconfigure_profiles(req: ReconfigureProfilesRequest) -> dict[str, Any]:
        try:
            return _get_orch().reconfigure_profiles(
                clear_skill_group=req.clear_skill_group,
                boss_skill_group=req.boss_skill_group,
                clear_weapon_set=req.clear_weapon_set,
                boss_weapon_set=req.boss_weapon_set,
                boss_overrides=req.boss_overrides,
                refresh_supports=req.refresh_supports,
                include_lineage=req.include_lineage,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Erro ao reconfigurar perfis: {exc}") from exc

    @app.post("/api/eval-item", dependencies=[Depends(require_session_token)])
    def api_eval_item(req: EvalItemRequest) -> dict[str, Any]:
        try:
            return _get_orch().evaluate_item(
                equip_slot=req.equip_slot,
                item_text=req.item_text,
                profile=req.profile,
                price_exalted=req.price_exalted,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Erro ao avaliar item no PoB2: {exc}") from exc

    @app.post("/api/trade-picks", dependencies=[Depends(require_session_token)])
    def api_trade_picks(req: TradePicksRequest) -> dict[str, Any]:
        try:
            return _get_orch().curate_trade_and_regex(
                equip_slot=req.equip_slot,
                max_price_exalted=req.max_price_exalted,
                objective=req.objective,
                profile=req.profile,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Erro ao gerar Trade/Regex: {exc}") from exc

    @app.get("/api/saved-builds", dependencies=[Depends(require_session_token)])
    def api_get_saved_builds() -> dict[str, Any]:
        return {"builds": load_saved_builds()}

    @app.post("/api/saved-builds", dependencies=[Depends(require_session_token)])
    def api_save_build(entry: SavedBuildEntry) -> dict[str, Any]:
        updated = upsert_saved_build(entry.model_dump(mode="json"))
        return {"builds": updated}

    @app.delete("/api/saved-builds/{build_id}", dependencies=[Depends(require_session_token)])
    def api_delete_saved_build(build_id: str) -> dict[str, Any]:
        updated = delete_saved_build(build_id)
        return {"builds": updated}

    @app.get("/api/config", dependencies=[Depends(require_session_token)])
    def api_get_config() -> dict[str, Any]:
        return get_public_config_summary()

    @app.post("/api/config", dependencies=[Depends(require_session_token)])
    def api_save_config(req: SaveConfigRequest) -> dict[str, Any]:
        return save_user_config(
            gemini_api_key=req.gemini_api_key,
            clear_api_key=req.clear_api_key,
            gemini_model=req.gemini_model,
            auto_route_lite=req.auto_route_lite,
            default_profile=req.default_profile,
            quota_tier=req.quota_tier,
            custom_daily_requests=req.custom_daily_requests,
            clear_custom_daily_requests=req.clear_custom_daily_requests,
        )

    @app.post("/api/config/test", dependencies=[Depends(require_session_token)])
    def api_test_gemini(req: TestGeminiRequest) -> dict[str, Any]:
        from backend.gemini_consultant import get_consultant

        try:
            return get_consultant(_get_orch()).test_connection(api_key=req.api_key, model=req.model)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Falha na conexão Gemini: {exc}") from exc

    @app.post("/api/chat", dependencies=[Depends(require_session_token)])
    def api_chat(req: ChatMessageRequest) -> dict[str, Any]:
        from backend.gemini_consultant import get_consultant

        try:
            return get_consultant(_get_orch()).send_message(
                req.message,
                reset_conversation=req.reset_conversation,
                model_override=req.model_override,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Erro no Consultor Gemini: {exc}") from exc

    @app.get("/")
    def serve_index(request: Request, boot: str | None = None) -> Response:
        has_valid_boot = bool(boot and secrets.compare_digest(boot, boot_nonce))
        has_valid_cookie = secrets.compare_digest(
            request.cookies.get("poe2bp_desktop", ""), cookie_value
        )
        if not (has_valid_boot or has_valid_cookie):
            return HTMLResponse(
                status_code=403,
                content="<h1>403 Forbidden</h1><p>Acesso restrito à janela Desktop do Poe2BP.</p>",
            )

        index_path = REPO_ROOT / "index.html"
        html = index_path.read_text(encoding="utf-8")
        api_base = f"http://127.0.0.1:{bound_port}" if bound_port > 0 else ""
        injected_payload = json.dumps(
            {
                "desktop": True,
                "token": session_token,
                "apiBase": api_base,
                "version": __version__,
            },
            ensure_ascii=False,
        )
        injection = f"<script>window.__POE2BP_DESKTOP__ = Object.freeze({injected_payload});</script>\n  "
        if "<script " in html:
            html = html.replace("<script ", injection + "<script ", 1)
        else:
            html = html.replace("</head>", f"  {injection}</head>", 1)

        resp = HTMLResponse(
            content=html,
            headers={"Cache-Control": "no-store, max-age=0"},
        )
        resp.set_cookie(
            key="poe2bp_desktop",
            value=cookie_value,
            httponly=True,
            samesite="strict",
        )
        return resp

    @app.get("/{asset_path:path}")
    def serve_static_asset(asset_path: str) -> Response:
        norm = asset_path.strip("/").replace("\\", "/")
        if norm not in ALLOWED_STATIC_FILES:
            raise HTTPException(status_code=404, detail="Recurso não encontrado.")
        full_path = (REPO_ROOT / norm).resolve()
        if not full_path.is_relative_to(REPO_ROOT) or not full_path.is_file():
            raise HTTPException(status_code=404, detail="Arquivo não encontrado.")
        return FileResponse(
            full_path,
            headers={"Cache-Control": "no-cache"},
        )

    return app


def _allocate_loopback_socket(preferred_port: int = 0) -> tuple[socket.socket, int]:
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind(("127.0.0.1", preferred_port))
    sock.listen(64)
    port = int(sock.getsockname()[1])
    return sock, port


def _ensure_windowless_stdio() -> None:
    """Under Windows pythonw.exe, sys.stdout/sys.stderr are None, crashing uvicorn's formatter."""
    if sys.stdout is None or sys.stderr is None:
        log_path = get_app_data_dir() / "backend.log"
        log_stream = open(log_path, mode="a", encoding="utf-8", buffering=1)  # noqa: SIM115
        if sys.stdout is None:
            sys.stdout = log_stream
        if sys.stderr is None:
            sys.stderr = log_stream


def main(argv: list[str] | None = None) -> int:
    _ensure_windowless_stdio()
    parser = argparse.ArgumentParser(description="Poe2BP Desktop Application")
    parser.add_argument("--port", type=int, default=0, help="Porta local em 127.0.0.1 (0 = dinâmica)")
    parser.add_argument("--headless", action="store_true", help="Executar apenas o servidor HTTP local sem pywebview")
    parser.add_argument(
        "--self-test-desktop",
        type=str,
        default="",
        help="Abre a janela pywebview real, executa auto-teste da UI e grava relatório JSON no caminho informado",
    )
    args = parser.parse_args(argv)

    session_token = secrets.token_hex(32)
    boot_nonce = secrets.token_urlsafe(24)
    sock, port = _allocate_loopback_socket(args.port)

    app = create_app(
        session_token=session_token,
        boot_nonce=boot_nonce,
        bound_port=port,
    )

    uv_config = uvicorn.Config(
        app=app,
        host="127.0.0.1",
        port=port,
        log_level="warning",
        access_log=False,
    )
    server = uvicorn.Server(uv_config)

    server_thread = threading.Thread(
        target=server.run,
        kwargs={"sockets": [sock]},
        name="poe2bp-uvicorn",
        daemon=True,
    )
    server_thread.start()

    # Wait briefly until uvicorn responds on /api/health, then write runtime_state and warm PoB2
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        if server.started:
            break
        time.sleep(0.015)

    write_runtime_state(
        {
            "pid": os.getpid(),
            "port": port,
            "health_url": f"http://127.0.0.1:{port}/api/health",
            "version": __version__,
            "started_at": time.time(),
        }
    )

    def _deferred_pob_warmup() -> None:
        try:
            app.state.get_orchestrator().start_background_warmup()
        except Exception:
            pass

    threading.Thread(
        target=_deferred_pob_warmup,
        name="poe2bp-deferred-warmup",
        daemon=True,
    ).start()

    boot_url = f"http://127.0.0.1:{port}/?boot={boot_nonce}"

    def _close_orch_if_loaded() -> None:
        loaded = app.state.peek_orchestrator()
        if loaded is not None:
            loaded.close()

    if args.headless:
        print(f"Poe2BP Headless Server ativo em http://127.0.0.1:{port}/api/health", flush=True)
        try:
            while server_thread.is_alive():
                time.sleep(0.5)
        except KeyboardInterrupt:
            pass
        finally:
            server.should_exit = True
            _close_orch_if_loaded()
        return 0

    if os.name == "nt":
        try:
            import ctypes

            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("Poe2BP.Desktop")
        except Exception:
            pass

    import webview

    ico_candidate = REPO_ROOT / "assets" / "poe2bp.ico"
    if not ico_candidate.is_file():
        alt_ico = get_app_data_dir() / "poe2bp.ico"
        if alt_ico.is_file():
            ico_candidate = alt_ico
    icon_arg = str(ico_candidate) if ico_candidate.is_file() else None

    window = webview.create_window(
        title="Poe2BP — Path of Exile 2 Build Planner & AI Consultant",
        url=boot_url,
        width=1460,
        height=920,
        min_size=(1024, 680),
        background_color="#0d0b0a",
        text_select=True,
    )

    if args.self_test_desktop:
        report_path = Path(args.self_test_desktop).resolve()

        def _run_desktop_self_test() -> None:
            result: dict[str, Any] = {"ok": False, "port": port, "steps": []}
            try:
                # Wait for DOM + Desktop health handshake + build render
                t_start = time.monotonic()
                while time.monotonic() - t_start < 25.0:
                    probe = window.evaluate_js(
                        """
                        (() => ({
                          ready: document.readyState,
                          hasDesktop: Boolean(window.__POE2BP_DESKTOP__ && window.__POE2BP_DESKTOP__.token),
                          charSub: document.querySelector('#char-sub')?.textContent || '',
                          overviewLen: (document.querySelector('#p-overview')?.innerHTML || '').length,
                          jsErrors: window.__POE2BP_JS_ERRORS__ || [],
                          geminiCalls: window.__POE2BP_GEMINI_CALLS__ || 0,
                          pobBadge: document.querySelector('#desktop-engine-status')?.textContent || '',
                        }))()
                        """
                    )
                    if (
                        isinstance(probe, dict)
                        and probe.get("hasDesktop")
                        and probe.get("overviewLen", 0) > 400
                        and "Nv" in str(probe.get("charSub", ""))
                    ):
                        result["initial_probe"] = probe
                        break
                    time.sleep(0.3)

                # Wait up to 90s for automatic PoB2 bootstrap/warmup + deterministic analysis of default build
                t_pob = time.monotonic()
                while time.monotonic() - t_pob < 90.0:
                    p2 = window.evaluate_js(
                        """
                        (() => ({
                          hasPobPayload: Boolean(window.POE2BP_APP && window.POE2BP_APP.getCurrentPayload && window.POE2BP_APP.getCurrentPayload()),
                          localBuildsCount: window.POE2BP_APP?.getLocalBuilds?.()?.length ?? -1,
                          jsErrors: window.__POE2BP_JS_ERRORS__ || [],
                          geminiCalls: window.__POE2BP_GEMINI_CALLS__ || 0,
                          charSub: document.querySelector('#char-sub')?.textContent || '',
                        }))()
                        """
                    )
                    if isinstance(p2, dict) and p2.get("hasPobPayload") and p2.get("localBuildsCount", -1) >= 0:
                        result["pob_ready_probe"] = p2
                        # Probe Stage 2 interactive UI (context bar, compare view, tree dotted route, Coming Soon tabs)
                        stage2_probe = window.evaluate_js(
                            """
                            (() => {
                              const bar = document.querySelector('#combat-context-bar');
                              const hasContextBar = Boolean(bar && !bar.hidden && bar.querySelectorAll('[data-view-mode]').length === 3);
                              window.POE2BP_APP.setViewMode('compare');
                              const hasCompareTable = (document.querySelector('#p-overview')?.innerHTML || '').includes('Comparativo Lado a Lado');
                              window.POE2BP_APP.setViewMode('boss');
                              window.POE2BP_APP.selectTabById('tab-tree');
                              const tc = window.POE2BP_APP.getTreeController?.();
                              const hiPath = tc ? tc.selectRecommendation(0, 'dps') : [];
                              const ehpFilterOk = tc ? (tc.selectRecommendation(0, 'ehp'), tc.getActiveFilter() === 'ehp') : false;
                              const comingSoonOk = ['p-sim', 'p-meta', 'p-docs'].every((id) =>
                                (document.getElementById(id)?.textContent || '').includes('Em breve')
                              );
                              return {
                                hasContextBar,
                                hasCompareTable,
                                highlightedPathIds: hiPath,
                                highlightedRouteValid: Array.isArray(hiPath) && hiPath.length >= 2,
                                ehpFilterOk,
                                comingSoonOk,
                                jsErrors: window.__POE2BP_JS_ERRORS__ || [],
                                geminiCalls: window.__POE2BP_GEMINI_CALLS__ || 0,
                              };
                            })()
                            """
                        )
                        result["stage2_ui_probe"] = stage2_probe
                        # Probe Stage 3 & 4 Consultant resizable drawer, quota bar & Modern Web Guidance native <dialog>
                        stage3_probe = window.evaluate_js(
                            """
                            (() => {
                              const chatApi = window.POE2BP_CHAT;
                              if (!chatApi) return { hasChatApi: false };
                              chatApi.openDrawer();
                              const drawer = document.querySelector('#chat-drawer');
                              const drawerOpen = Boolean(drawer && !drawer.hidden);
                              const hasResizeHandle = Boolean(document.querySelector('#chat-resize-handle'));
                              const hasQuotaBar = Boolean(document.querySelector('#chat-quota-progress'));
                              const wBefore = chatApi.getDrawerWidth?.() || 0;
                              chatApi.cycleWidthPreset?.();
                              const wAfter = chatApi.getDrawerWidth?.() || 0;
                              const resizeWorks = wBefore > 0 && wAfter > 0 && wBefore !== wAfter;
                              const chipCount = document.querySelectorAll('#chat-quick-chips [data-quick-prompt]').length;
                              chatApi.openKeyModal();
                              const dlg = document.querySelector('#gemini-key-dialog');
                              const dialogOpen = Boolean(dlg && dlg.open && dlg.getAttribute('closedby') === 'any' && !dlg.hasAttribute('role'));
                              chatApi.closeKeyModal();
                              const dialogClosed = Boolean(dlg && !dlg.open);
                              chatApi.closeDrawer();
                              return {
                                hasChatApi: true,
                                drawerOpen,
                                hasResizeHandle,
                                hasQuotaBar,
                                resizeWorks,
                                chipCount,
                                dialogOpen,
                                dialogClosed,
                                jsErrors: window.__POE2BP_JS_ERRORS__ || [],
                                geminiCalls: window.__POE2BP_GEMINI_CALLS__ || 0,
                              };
                            })()
                            """
                        )
                        result["stage3_ui_probe"] = stage3_probe
                        errs = (stage3_probe or {}).get("jsErrors") if isinstance(stage3_probe, dict) else p2.get("jsErrors")
                        gcalls = (stage3_probe or {}).get("geminiCalls", 0) if isinstance(stage3_probe, dict) else p2.get("geminiCalls", 0)
                        result["ok"] = (
                            len(errs or []) == 0
                            and gcalls == 0
                            and bool(
                                isinstance(stage2_probe, dict)
                                and stage2_probe.get("hasContextBar")
                                and stage2_probe.get("highlightedRouteValid")
                                and stage2_probe.get("comingSoonOk")
                            )
                            and bool(
                                isinstance(stage3_probe, dict)
                                and stage3_probe.get("drawerOpen")
                                and stage3_probe.get("hasResizeHandle")
                                and stage3_probe.get("hasQuotaBar")
                                and stage3_probe.get("resizeWorks")
                                and stage3_probe.get("chipCount") == 3
                                and stage3_probe.get("dialogOpen")
                                and stage3_probe.get("dialogClosed")
                            )
                        )
                        break
                    time.sleep(0.4)
            except Exception as exc:
                result["error"] = str(exc)
            finally:
                report_path.parent.mkdir(parents=True, exist_ok=True)
                report_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
                try:
                    window.destroy()
                except Exception:
                    pass

        webview.start(_run_desktop_self_test, debug=False, icon=icon_arg)
    else:
        webview.start(debug=False, icon=icon_arg)

    server.should_exit = True
    _close_orch_if_loaded()
    return 0


if __name__ == "__main__":
    sys.exit(main())
