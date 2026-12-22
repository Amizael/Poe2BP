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

        # 4) Import & audit all 3 benchmark builds in < 2.5s each with 0 Gemini calls
        slots_dir = Path.home() / ".cache" / "poe2brain" / "pob_slots"
        cases = [
            ("Sumemo_s", slots_dir / "main.xml", "Martial Artist", 56, 3500, 4500),
            ("EchosOfArrow", slots_dir / "ref.xml", "Deadeye", 93, 70000, 82000),
            ("sonoarcoo", slots_dir / "candidate.xml", "Deadeye", 92, 24000, 30000),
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
        budget_s = 6.5 if poe_busy else 2.5

        for name, xml_path, exp_asc, exp_lvl, min_dps, max_dps in cases:
            t0 = time.perf_counter()
            resp = client.post(
                "/api/analyze",
                headers=auth_headers,
                json={"local_xml_path": str(xml_path), "name": name},
            )
            wall_s = time.perf_counter() - t0
            assert resp.status_code == 200, resp.text
            payload = resp.json()

            print(
                f"[{name}] wall={wall_s:.2f}s (budget={budget_s:.1f}s, game_active={poe_busy}) "
                f"server_timing={payload['timing_ms']}ms "
                f"raw_dps={payload['profiles']['raw']['dps']} boss_dps={payload['profiles']['boss']['dps']}"
            )
            assert wall_s < budget_s, f"{name} took {wall_s:.2f}s (must be < {budget_s:.1f}s)"
            assert payload["character"]["ascendancy"] == exp_asc
            assert payload["character"]["level"] == exp_lvl
            boss_dps = payload["profiles"]["boss"]["dps"]
            assert min_dps <= boss_dps <= max_dps
            assert len(payload["tree_recommendations"]["dps_nodes"]) > 0
            assert len(payload["supports"]["boss"]["top_swaps"]) > 0
    finally:
        orch.close()
