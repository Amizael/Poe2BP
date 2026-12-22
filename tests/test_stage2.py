# SPDX-License-Identifier: GPL-3.0-only
# Stage 2 Acceptance Tests: Dual Combat Profiles (<150ms), Tree Routes, Ctrl+C Item Eval & Trade2/Regex
from __future__ import annotations

import time
from pathlib import Path

from fastapi.testclient import TestClient

from backend.main import create_app
from backend.pob_orchestrator import PobOrchestrator


def test_stage2_dual_profiles_under_150ms_clear_role_protection_ctrlc_and_trade(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("POE2BP_DATA_DIR", str(tmp_path / "appdata"))

    orch = PobOrchestrator()
    try:
        orch._ensure_ready_and_warm()
        token = "stage2-token-secret"
        boot = "stage2-boot-nonce"
        app = create_app(
            session_token=token,
            boot_nonce=boot,
            bound_port=54322,
            orchestrator=orch,
        )
        client = TestClient(app)
        headers = {"X-Poe2BP-Token": token}

        sample_pob_file = Path(__file__).resolve().parent / "fixtures" / "sample_deadeye_bow.pob"
        assert sample_pob_file.is_file(), f"Missing benchmark build {sample_pob_file}"
        sample_code = sample_pob_file.read_text(encoding="utf-8").strip()

        # 1) Load anonymized Deadeye Bow build -> verify automatic Clear (Spiral Volley) vs Boss (Rain of Arrows) detection!
        r_an = client.post(
            "/api/analyze",
            headers=headers,
            json={"pob_code": sample_code, "name": "DeadeyeBowSample"},
        )
        assert r_an.status_code == 200, r_an.text
        initial = r_an.json()
        assert initial["character"]["auto_split_applied"] is True
        assert "Spiral Volley" in initial["profiles"]["clear"]["main_skill"]
        assert "Rain of Arrows" in initial["profiles"]["boss"]["main_skill"]

        # Verify Clear support protection: Ricochet on Clear is protected (never zero_impact, never replaced by Concentrated Area!)
        clear_sups = initial["supports"]["clear"]
        ricochet_imp = next((i for i in clear_sups["current_impacts"] if "Ricochet" in i["name"]), None)
        assert ricochet_imp is not None
        assert ricochet_imp["is_clear_utility"] is True
        assert ricochet_imp["zero_impact"] is False
        assert all("Concentrated Area" not in sw["name"] for sw in clear_sups["top_swaps"])
        assert all("Ricochet" not in (sw.get("replaces_gem") or "") for sw in clear_sups["top_swaps"])

        groups = initial["character"]["skill_groups"]
        spiral_grp = next(g["group_index"] for g in groups if "Spiral Volley" in g["skill_name"])
        roa_grp = next(g["group_index"] for g in groups if "Rain of Arrows" in g["skill_name"])

        # Verify tree recommendations include real path_node_ids, defensive EHP nodes, and Anoints
        tree_recs = initial["tree_recommendations"]
        assert len(tree_recs["dps_nodes"]) >= 3
        assert len(tree_recs["ehp_nodes"]) >= 3
        assert len(tree_recs["anoints"]) >= 3
        assert all(len(n["path_node_ids"]) >= 1 for n in tree_recs["dps_nodes"])
        assert any(len(n["anoint_emotions"]) == 3 for n in tree_recs["anoints"])

        # 2) Reconfigure Clear = Spiral Volley & Boss = Rain of Arrows in < 150 ms
        t0 = time.perf_counter()
        r_rec1 = client.post(
            "/api/reconfigure-profiles",
            headers=headers,
            json={
                "clear_skill_group": spiral_grp,
                "boss_skill_group": roa_grp,
                "boss_overrides": {},
            },
        )
        wall_ms_1 = (time.perf_counter() - t0) * 1000.0
        assert r_rec1.status_code == 200, r_rec1.text
        p1 = r_rec1.json()
        print(
            f"[Reconfig Clear=Spiral / Boss=RoA] wall={wall_ms_1:.1f}ms "
            f"server={p1['reconfigure_timing_ms']}ms "
            f"clear_dps={p1['profiles']['clear']['dps']} ({p1['profiles']['clear']['main_skill']}) "
            f"boss_dps={p1['profiles']['boss']['dps']} ({p1['profiles']['boss']['main_skill']})"
        )
        assert wall_ms_1 < 150.0, f"Expected <150ms profile switch, took {wall_ms_1:.1f}ms"
        assert "Spiral Volley" in p1["profiles"]["clear"]["main_skill"]
        assert "Rain of Arrows" in p1["profiles"]["boss"]["main_skill"]
        assert p1["profiles"]["clear"]["dps"] > 400000
        assert p1["profiles"]["boss"]["dps"] > 250000

        # 3) Test Boss Spiral Volley WITH frenzy_sustained_on_boss=True (Greentusk swap) in < 150 ms
        t1 = time.perf_counter()
        r_rec2 = client.post(
            "/api/reconfigure-profiles",
            headers=headers,
            json={
                "clear_skill_group": spiral_grp,
                "boss_skill_group": spiral_grp,
                "boss_overrides": {"frenzy_sustained_on_boss": True},
            },
        )
        wall_ms_2 = (time.perf_counter() - t1) * 1000.0
        assert r_rec2.status_code == 200, r_rec2.text
        p2 = r_rec2.json()
        print(
            f"[Reconfig Boss=Spiral+Frenzy] wall={wall_ms_2:.1f}ms "
            f"boss_dps={p2['profiles']['boss']['dps']}"
        )
        assert wall_ms_2 < 150.0, f"Expected <150ms override toggle, took {wall_ms_2:.1f}ms"
        assert p2["profiles"]["boss"]["dps"] > 150000

        # Toggle Frenzy OFF and confirm dewatered baseline returns to ~26.4k in < 150 ms
        t2 = time.perf_counter()
        r_rec3 = client.post(
            "/api/reconfigure-profiles",
            headers=headers,
            json={
                "clear_skill_group": spiral_grp,
                "boss_skill_group": spiral_grp,
                "boss_overrides": {},
            },
        )
        wall_ms_3 = (time.perf_counter() - t2) * 1000.0
        assert r_rec3.status_code == 200, r_rec3.text
        p3 = r_rec3.json()
        print(
            f"[Reconfig Boss=Spiral Dewatered Reset] wall={wall_ms_3:.1f}ms "
            f"boss_dps={p3['profiles']['boss']['dps']}"
        )
        assert wall_ms_3 < 150.0
        assert 24000 <= p3["profiles"]["boss"]["dps"] <= 30000

        # 4) Ctrl+C item evaluation in PoB2 (/api/eval-item)
        sample_ring = (
            "Item Class: Rings\n"
            "Rarity: Rare\n"
            "Vortex Loop\n"
            "Ruby Ring\n"
            "--------\n"
            "Item Level: 80\n"
            "--------\n"
            "+28% to Fire Resistance (implicit)\n"
            "--------\n"
            "+95 to maximum Life\n"
            "+34% to Cold Resistance\n"
            "+32% to Lightning Resistance\n"
            "+21% to Chaos Resistance\n"
            "Adds 12 to 22 Cold Damage to Attacks\n"
        )
        r_eval = client.post(
            "/api/eval-item",
            headers=headers,
            json={
                "equip_slot": "Ring 1",
                "item_text": sample_ring,
                "profile": "boss",
                "price_exalted": 15.0,
            },
        )
        assert r_eval.status_code == 200, r_eval.text
        diff = r_eval.json()
        assert diff["equipment_slot"] == "Ring 1"
        assert "full_dps_before" in diff and "full_dps_after" in diff
        assert "total_ehp_before" in diff and "total_ehp_after" in diff
        assert isinstance(diff.get("life_delta"), (int, float))
        assert isinstance(diff.get("resist_deltas"), dict)

        # 5) Trade2 weighted search & <= 50 char safe Waystone Regex (/api/trade-picks)
        r_trade = client.post(
            "/api/trade-picks",
            headers=headers,
            json={
                "equip_slot": "Body Armour",
                "max_price_exalted": 25.0,
                "objective": "balanced",
                "profile": "boss",
            },
        )
        assert r_trade.status_code == 200, r_trade.text
        td = r_trade.json()
        rx = td["waystone_regex"]
        assert isinstance(rx["regex"], str) and len(rx["regex"]) > 0
        assert len(rx["regex"]) <= 50
        assert rx["char_count"] <= 50
        assert len(td["trade_cards"]) == 1
        assert "pathofexile.com/trade2" in (td["trade_cards"][0].get("trade_url") or "")
    finally:
        orch.close()
