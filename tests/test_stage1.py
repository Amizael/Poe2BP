# SPDX-License-Identifier: GPL-3.0-only
from __future__ import annotations

import time
from pathlib import Path

from fastapi.testclient import TestClient

from backend.main import create_app
from backend.pob_orchestrator import PobOrchestrator


def _get_cached_slot_xml(filename: str) -> str:
    p = Path.home() / ".cache" / "poe2brain" / "pob_slots" / filename
    assert p.is_file(), f"Cached test build {p} not found"
    return p.read_text(encoding="utf-8")


def test_stage1_security_and_three_builds_under_2_5s(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("POE2BP_DATA_DIR", str(tmp_path / "appdata"))
    monkeypatch.setenv("GEMINI_API_KEY", "AIzaSyTestDummySecretKeyShouldNeverLeak1234")

    orch = PobOrchestrator()
    try:
        # Warm up both LuaJIT workers as done on Desktop startup
        orch._ensure_ready_and_warm()
        assert orch._warmed_up is True

        token = "test-session-token-123456"
        boot = "test-boot-nonce-abcdef"
        app = create_app(
            session_token=token,
            boot_nonce=boot,
            bound_port=54321,
            orchestrator=orch,
        )
        client = TestClient(app)

        # 1) /api/health returns readiness & never leaks GEMINI_API_KEY in plaintext
        r_health = client.get("/api/health")
        assert r_health.status_code == 200
        h = r_health.json()
        assert h["status"] == "ok"
        assert h["pob2_ready"] is True
        assert h["lua51_dll_ready"] is True
        assert h["has_gemini_api_key"] is True
        assert "AIzaSyTestDummy" not in r_health.text
        assert "lifan-builds/poe2brain" in h["attribution"]

        # 2) Security guard blocks unauthenticated or cross-origin API calls
        assert client.get("/api/local-builds").status_code == 403
        assert client.get("/").status_code == 403
        assert (
            client.get(
                "/api/local-builds",
                headers={"X-Poe2BP-Token": token, "Origin": "https://evil.example.com"},
            ).status_code
            == 403
        )

        # Boot nonce unlocks index.html and injects token
        r_idx = client.get(f"/?boot={boot}")
        assert r_idx.status_code == 200
        assert "__POE2BP_DESKTOP__" in r_idx.text
        assert "lifan-builds/poe2brain" in r_idx.text

        auth_headers = {"X-Poe2BP-Token": token}

        # 3) Local PoB2 builds discovery works
        r_local = client.get("/api/local-builds", headers=auth_headers)
        assert r_local.status_code == 200
        local_data = r_local.json()
        assert isinstance(local_data["builds"], list)

        # 4) Import & audit all 3 anonymized benchmark builds in < 2.5s each with 0 Gemini calls
        fixtures_dir = Path(__file__).resolve().parent / "fixtures"
        cases = [
            ("SampleMonkStarter", fixtures_dir / "sample_monk_starter.pob", "Martial Artist", 56, False, None, None),
            ("SampleDeadeyeIce", fixtures_dir / "sample_deadeye_ice.pob", "Deadeye", 93, True, "Ice Shot", "Snipe"),
            ("SampleDeadeyeBow", fixtures_dir / "sample_deadeye_bow.pob", "Deadeye", 92, True, "Spiral Volley", "Rain of Arrows"),
        ]

        import subprocess as _sp

        poe_busy = False
        try:
            tl = _sp.run(
                ["tasklist", "/FI", "IMAGENAME eq PathOfExile.exe", "/NH"],
                capture_output=True,
                text=True,
                timeout=3.0,
                check=False,
            )
            poe_busy = "PathOfExile" in (tl.stdout or "")
        except Exception:
            poe_busy = False
        budget_s = 8.5 if poe_busy else 2.5

        for name, pob_file, exp_asc, exp_lvl, exp_auto_split, exp_clear_sk, exp_boss_sk in cases:
            pob_code = pob_file.read_text(encoding="utf-8").strip()
            t0 = time.perf_counter()
            resp = client.post(
                "/api/analyze",
                headers=auth_headers,
                json={"pob_code": pob_code, "name": name},
            )
            wall_s = time.perf_counter() - t0
            assert resp.status_code == 200, resp.text
            payload = resp.json()

            print(
                f"[{name}] wall={wall_s:.2f}s (budget={budget_s:.1f}s, game_active={poe_busy}) "
                f"server_timing={payload['timing_ms']}ms "
                f"clear={payload['profiles']['clear']['main_skill']} ({payload['profiles']['clear']['dps']}) "
                f"boss={payload['profiles']['boss']['main_skill']} ({payload['profiles']['boss']['dps']})"
            )
            assert wall_s < budget_s, f"{name} took {wall_s:.2f}s (must be < {budget_s:.1f}s)"
            assert payload["character"]["ascendancy"] == exp_asc
            assert payload["character"]["level"] == exp_lvl
            assert payload["character"]["auto_split_applied"] is exp_auto_split
            if exp_clear_sk:
                assert exp_clear_sk in payload["profiles"]["clear"]["main_skill"]
            if exp_boss_sk:
                assert exp_boss_sk in payload["profiles"]["boss"]["main_skill"]
            assert payload["profiles"]["boss"]["dps"] > 3000
            assert len(payload["tree_recommendations"]["dps_nodes"]) > 0
            assert len(payload["supports"]["boss"]["top_swaps"]) > 0
    finally:
        orch.close()
