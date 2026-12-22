# SPDX-License-Identifier: GPL-3.0-only
# Stage 3 Acceptance Tests: BYOK Gemini Consultant (Interactions API), Lean Digest (<950 tok), 5 Live PoB2 Tools
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from backend.config_store import get_user_config_path, save_user_config
from backend.gemini_consultant import (
    GeminiConsultant,
    build_compact_digest,
    select_routed_model,
)
from backend.main import create_app
from backend.pob_orchestrator import PobOrchestrator


@dataclass
class _FakeUsage:
    input_tokens: int
    output_tokens: int
    total_tokens: int


@dataclass
class _FakeStep:
    type: str
    id: str = ""
    name: str = ""
    arguments: dict[str, Any] | None = None
    text: str = ""


@dataclass
class _FakeInteraction:
    id: str
    steps: list[_FakeStep]
    output_text: str
    usage: _FakeUsage


class _FakeInteractionsResource:
    def __init__(self, spiral_grp: int, roa_grp: int) -> None:
        self.calls: list[dict[str, Any]] = []
        self._spiral_grp = spiral_grp
        self._roa_grp = roa_grp

    def create(self, **kwargs: Any) -> _FakeInteraction:
        self.calls.append(kwargs)
        call_idx = len(self.calls)
        inp = kwargs.get("input")

        # Connection test call
        if isinstance(inp, str) and "Responda apenas: OK" in inp:
            return _FakeInteraction(
                id="inter_ping_1",
                steps=[_FakeStep(type="text", text="OK")],
                output_text="OK",
                usage=_FakeUsage(input_tokens=18, output_tokens=2, total_tokens=20),
            )

        # Turn 1 Step 1: User explains Clear vs Boss rotation -> Model calls configure_combat_profiles
        if call_idx == 1:
            return _FakeInteraction(
                id="inter_t1_call",
                steps=[
                    _FakeStep(
                        type="function_call",
                        id="fc_rot_1",
                        name="configure_combat_profiles",
                        arguments={
                            "clear_skill_group": self._spiral_grp,
                            "boss_skill_group": self._roa_grp,
                            "boss_sustained_flags": [],
                            "rationale": "Spiral Volley para limpar mapas e Rain of Arrows focado em Pinnacle Boss.",
                        },
                    )
                ],
                output_text="",
                usage=_FakeUsage(input_tokens=980, output_tokens=75, total_tokens=1055),
            )

        # Turn 1 Step 2: Model receives real PoB2 function_result and quotes exact PoB2 numbers (0 invented numbers!)
        if call_idx == 2:
            assert isinstance(inp, list) and inp[0]["type"] == "function_result"
            tool_res = json.loads(inp[0]["result"][0]["text"])
            c_dps = tool_res["clear_profile"]["dps"]
            b_dps = tool_res["boss_profile"]["dps"]
            b_ehp = tool_res["boss_profile"]["ehp"]
            txt = (
                f"Perfis atualizados ao vivo no PoB2:\n"
                f"- **Mapa / Clear (`Spiral Volley`)**: `{c_dps}` DPS\n"
                f"- **Pinnacle Boss (`Rain of Arrows`)**: `{b_dps}` DPS sustentável e `{b_ehp}` EHP."
            )
            return _FakeInteraction(
                id="inter_t1_done",
                steps=[_FakeStep(type="text", text=txt)],
                output_text=txt,
                usage=_FakeUsage(input_tokens=1240, output_tokens=92, total_tokens=1332),
            )

        # Follow-up turns (Turn 2 or post-build-switch Turn 3)
        return _FakeInteraction(
            id=f"inter_followup_{call_idx}",
            steps=[_FakeStep(type="text", text="Consulta concluída com base nos dados determinísticos do PoB2.")],
            output_text="Consulta concluída com base nos dados determinísticos do PoB2.",
            usage=_FakeUsage(input_tokens=420, output_tokens=36, total_tokens=456),
        )


class _FakeGenAIClient:
    def __init__(self, resource: _FakeInteractionsResource) -> None:
        self.interactions = resource


def test_stage3_byok_config_lean_digest_and_live_reaudit(tmp_path, monkeypatch) -> None:
    appdata_dir = tmp_path / "localappdata_poe2bp"
    repo_root = Path(__file__).resolve().parent.parent
    monkeypatch.setenv("POE2BP_DATA_DIR", str(appdata_dir))
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)

    # 1) Smart model routing & legacy model rejection
    assert select_routed_model("gemini-4-hydrogen", "O que faz Chaos Inoculation?", auto_route_lite=True) == "gemini-3.5-flash-lite"
    assert select_routed_model("gemini-4-hydrogen", "Explique minha rotação de Clear e Boss", auto_route_lite=True) == "gemini-4-hydrogen"
    assert select_routed_model("gemini-4-argon", "O que faz Chaos Inoculation?", auto_route_lite=True) == "gemini-4-argon"

    orch = PobOrchestrator()
    try:
        orch._ensure_ready_and_warm()
        token = "stage3-token-secret"
        boot = "stage3-boot-nonce"
        app = create_app(
            session_token=token,
            boot_nonce=boot,
            bound_port=54323,
            orchestrator=orch,
        )
        client = TestClient(app)
        headers = {"X-Poe2BP-Token": token}

        # 2) App works 100% without GEMINI_API_KEY; /api/chat cleanly requests key
        sample_bow_code = (Path(__file__).resolve().parent / "fixtures" / "sample_deadeye_bow.pob").read_text(encoding="utf-8").strip()
        r_an = client.post(
            "/api/analyze",
            headers=headers,
            json={"pob_code": sample_bow_code, "name": "DeadeyeBowSample"},
        )
        assert r_an.status_code == 200, r_an.text
        payload = r_an.json()

        r_no_key = client.post(
            "/api/chat",
            headers=headers,
            json={"message": "Qual meu DPS?"},
        )
        assert r_no_key.status_code == 400
        assert "GEMINI_API_KEY" in r_no_key.json()["detail"]

        # 3) Lean digest check: < 3,400 chars (~800 tokens), zero eNrt... raw code
        digest = build_compact_digest(payload)
        assert len(digest) <= 3400
        assert "eNr" not in digest
        assert "DeadeyeBowSample" in digest
        assert "Spiral Volley" in digest
        assert "Rain of Arrows" in digest

        # 4) Config & Quota tier saved strictly in %LOCALAPPDATA%/Poe2BP (never inside repo!), masked in API
        r_cfg = client.post(
            "/api/config",
            headers=headers,
            json={
                "gemini_api_key": "AIzaSyStage3LocalOnlyTestKey99887766",
                "gemini_model": "gemini-2.5-flash",  # Legacy model must auto-upgrade to gemini-4-hydrogen
                "auto_route_lite": True,
                "quota_tier": "free",
            },
        )
        assert r_cfg.status_code == 200
        cfg_json = r_cfg.json()
        assert cfg_json["has_gemini_api_key"] is True
        assert cfg_json["gemini_model"] == "gemini-4-hydrogen"
        assert cfg_json["quota"]["tier"] == "free"
        assert cfg_json["quota"]["daily_request_limit"] == 250
        assert cfg_json["quota"]["requests_remaining_today"] == 250
        assert "model_notice" in cfg_json
        assert "AIzaSyStage3LocalOnlyTestKey99887766" not in json.dumps(cfg_json)
        assert get_user_config_path().is_file()
        assert not (repo_root / "user_config.json").exists()

        # 5) Multi-turn Interactions API + live PoB2 configure_combat_profiles re-audit
        groups = payload["character"]["skill_groups"]
        spiral_grp = next(g["group_index"] for g in groups if "Spiral Volley" in g["skill_name"])
        roa_grp = next(g["group_index"] for g in groups if "Rain of Arrows" in g["skill_name"])

        fake_res = _FakeInteractionsResource(spiral_grp=spiral_grp, roa_grp=roa_grp)
        consultant = GeminiConsultant(orch, client_factory=lambda _k: _FakeGenAIClient(fake_res))

        # Test connection endpoint logic
        ping_res = consultant.test_connection()
        assert ping_res["ok"] is True
        assert ping_res["model"] == "gemini-4-hydrogen"
        fake_res.calls.clear()

        # Turn 1: User explains rotation in natural language
        chat_t1 = consultant.send_message(
            "No mapa limpo com Spiral Volley, mas contra Pinnacle Boss uso Rain of Arrows."
        )
        assert chat_t1["ui_refresh_required"] is True
        assert chat_t1["updated_payload"] is not None
        upd = chat_t1["updated_payload"]
        assert "Spiral Volley" in upd["profiles"]["clear"]["main_skill"]
        assert "Rain of Arrows" in upd["profiles"]["boss"]["main_skill"]
        assert upd["profiles"]["clear"]["dps"] > 400000
        assert upd["profiles"]["boss"]["dps"] > 250000
        assert str(upd["profiles"]["boss"]["dps"]) in chat_t1["reply"]
        assert any(b["tool"] == "configure_combat_profiles" for b in chat_t1["tool_badges"])
        assert chat_t1["usage"]["total_tokens"] < 5000

        # Verify Interactions API contract on Turn 1 calls
        assert len(fake_res.calls) == 2
        assert "previous_interaction_id" not in fake_res.calls[0]
        assert "eNr" not in str(fake_res.calls[0]["input"])
        assert fake_res.calls[1]["previous_interaction_id"] == "inter_t1_call"
        assert fake_res.calls[1]["system_instruction"]
        assert len(fake_res.calls[1]["tools"]) == 5

        # Turn 2 on same build: uses previous_interaction_id & does NOT resend full digest!
        chat_t2 = consultant.send_message("E minha mana aguenta no boss?")
        assert len(fake_res.calls) == 3
        assert fake_res.calls[2]["previous_interaction_id"] == "inter_t1_done"
        assert "[RESUMO DETERMINÍSTICO POB2 1.0]" not in str(fake_res.calls[2]["input"])
        assert chat_t2["usage"]["total_tokens"] < 5000

        # Verify remaining local tools execute deterministically against real PoB2 / SQLite
        sim_res, sim_badge, sim_ref = consultant._execute_local_tool(
            "simulate_build_change",
            {"target_profile": "boss", "alloc_nodes": [payload["tree_recommendations"]["dps_nodes"][0]["node_id"]]},
        )
        assert sim_ref is False
        assert sim_res["dps_after"] >= sim_res["dps_before"]
        assert "Simulação PoB2" in sim_badge["label"]

        kn_res, kn_badge, kn_ref = consultant._execute_local_tool(
            "lookup_poe2_knowledge",
            {"queries": ["Rain of Arrows", "Frenzy Charge"]},
        )
        assert kn_ref is False
        assert kn_res
        assert "Base PoE 2 1.0" in kn_badge["label"]

        # Verify quota usage & remaining requests were persisted after ping (1 call) + Turn 1 (2 calls) + Turn 2 (1 call) = 4 calls
        assert chat_t2["quota"]["requests_today"] == 4
        assert chat_t2["quota"]["requests_remaining_today"] == 246
        assert chat_t2["quota"]["tokens_today"] > 2000

        # Switching to a new build resets previous_interaction_id automatically (zero cross-build leakage!)
        monk_code = (Path(__file__).resolve().parent / "fixtures" / "sample_monk_starter.pob").read_text(encoding="utf-8").strip()
        orch.analyze_build(pob_code=monk_code, name="MonkStarterSample")
        consultant.send_message("Resumo rápido desta nova build?")
        assert "previous_interaction_id" not in fake_res.calls[3]
        assert "MonkStarterSample" in str(fake_res.calls[3]["input"])

        # Verify automatic 503 high-demand fallback from gemini-4-hydrogen -> gemini-3.5-flash-lite
        class _Overloaded503Interactions:
            def __init__(self) -> None:
                self.models_tried: list[str] = []

            def create(self, **kw: Any) -> _FakeInteraction:
                m = str(kw.get("model"))
                self.models_tried.append(m)
                if m == "gemini-4-hydrogen":
                    raise RuntimeError("Error code: 503 - {'error': {'message': 'gemini-4-hydrogen is currently experiencing high demand', 'code': 'service_unavailable'}}")
                return _FakeInteraction(
                    id="inter_fb_ok",
                    steps=[_FakeStep(type="text", text="Respondido via Flash-Lite durante pico 503.")],
                    output_text="Respondido via Flash-Lite durante pico 503.",
                    usage=_FakeUsage(input_tokens=300, output_tokens=20, total_tokens=320),
                )

        fb_res = _Overloaded503Interactions()
        fb_consultant = GeminiConsultant(orch, client_factory=lambda _k: _FakeGenAIClient(fb_res))  # type: ignore[arg-type]
        fb_chat = fb_consultant.send_message("Como melhorar meu DPS no boss?")
        assert fb_res.models_tried == ["gemini-4-hydrogen", "gemini-3.5-flash-lite"]
        assert fb_chat["model_used"] == "gemini-3.5-flash-lite"
        assert any(b["tool"] == "fallback" for b in fb_chat["tool_badges"])

        # Clear key cleanly
        save_user_config(clear_api_key=True)
    finally:
        orch.close()
