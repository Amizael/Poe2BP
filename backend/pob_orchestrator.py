# SPDX-License-Identifier: GPL-3.0-only
# Poe2BP Desktop — Headless PoB2 + poe2brain multi-slot deterministic orchestrator
# Based on poe2brain by lifan-builds (https://github.com/lifan-builds/poe2brain)
from __future__ import annotations

import atexit
import concurrent.futures
import threading
import time
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, Literal

import poe2brain
from poe2brain.config import DEFAULT_LEAGUE, POE2_PATCH, get_pob2_paths
from poe2brain.mcp.core_tools import poe2_search_knowledge, poe2_trade_link
from poe2brain.mcp.knowledge_tools import execute_regex
from poe2brain.models.builds import BuildStats, DewateredAudit, GemEdit
from poe2brain.pob.arguments import resolve_build_input
from poe2brain.pob.bootstrap import bootstrap_pob2_runtime
from poe2brain.pob.bridge import Pob2Bridge
from poe2brain.pob.local_sync import discover_local_pob2_builds, resolve_local_pob2_build
from poe2brain.pob.service import BuildService

from backend import UPSTREAM_ATTRIBUTION, __version__
from backend.config_store import get_public_config_summary
from backend.ninja_extractor import encode_xml_to_pob_code, extract_pob_from_url

# Canonical mapping from friendly UI / AI combat override flags to PoB2 ConfigOptions keys
BOSS_OVERRIDE_TO_POB_CONFIG: dict[str, dict[str, Any]] = {
    "frenzy_sustained_on_boss": {"useFrenzyCharges": True},
    "power_sustained_on_boss": {"usePowerCharges": True},
    "endurance_sustained_on_boss": {"useEnduranceCharges": True},
    "enemy_frozen_for_snipe": {"conditionFrozen": True, "conditionChilled": True},
    "enemy_chilled": {"conditionChilled": True},
    "enemy_shocked": {"conditionShocked": True},
    "enemy_ignited_via_swap": {"conditionIgnited": True},
    "cold_exposure": {"conditionColdExposure": True},
    "fire_exposure": {"conditionFireExposure": True},
    "lightning_exposure": {"conditionLightningExposure": True},
    "flasks_active_on_boss": {"conditionUsingFlask": True},
    "recently_crit": {"conditionCritRecently": True},
    "close_range_point_blank": {"enemyDistance": 15},
}


def _stats_to_ui_dict(st: BuildStats, raw_pob_stats: Mapping[str, Any] | None = None) -> dict[str, Any]:
    raw = raw_pob_stats or {}
    dps_val = float(st.effective_dps or st.combined_dps or st.full_dps or st.total_dps or 0.0)
    fire_over = float(st.fire_resist_overcap or 0.0)
    cold_over = float(st.cold_resist_overcap or 0.0)
    light_over = float(st.lightning_resist_overcap or 0.0)
    chaos_over = float(st.chaos_resist_overcap or 0.0)
    hit_chance = float(raw.get("HitChance") if raw.get("HitChance") is not None else 100.0)
    avg_hit = float(raw.get("AverageDamage") or 0.0)
    life_leech = float(raw.get("LifeLeechGainRate") or 0.0)
    crit_mult_raw = float(st.crit_multiplier or 1.5)
    crit_mult_pct = round(crit_mult_raw * 100) if crit_mult_raw < 15 else round(crit_mult_raw)

    return {
        "class_name": st.class_name or "Monk",
        "ascendancy_name": st.ascendancy_name or st.class_name or "Monk",
        "level": int(st.level or 1),
        "main_skill": st.main_skill or "Main Skill",
        "calculated_skill_group": st.calculated_skill_group,
        "weapon_set": st.weapon_set or 1,
        "dps": round(dps_val, 1),
        "full_dps": round(float(st.full_dps or 0.0), 1),
        "combined_dps": round(float(st.combined_dps or 0.0), 1),
        "total_dps": round(float(st.total_dps or 0.0), 1),
        "effective_dps_source": st.effective_dps_source,
        "ehp": round(float(st.total_ehp or 0.0)),
        "life": round(float(st.life or 0.0)),
        "life_unreserved": round(float(st.life_unreserved or st.life or 0.0)),
        "es": round(float(st.energy_shield or 0.0)),
        "mana": round(float(st.mana or 0.0)),
        "mana_unreserved": round(float(st.mana_unreserved or st.mana or 0.0)),
        "mana_cost": round(float(st.mana_cost or 0.0), 1),
        "mana_per_sec_cost": round(float(st.mana_per_second_cost or 0.0), 1),
        "mana_regen": round(float(st.mana_regen or 0.0), 1),
        "mana_net_sustain": round(float(st.mana_net_sustain or 0.0), 1),
        "mana_sustainable": bool(st.mana_sustainable),
        "spirit_total": int(st.spirit_total or 0),
        "spirit_reserved": int(st.spirit_reserved or 0),
        "spirit_unreserved": int(st.spirit_unreserved or 0),
        "armour": round(float(st.armour or 0.0)),
        "phys_dr_pct": round(float(st.physical_damage_reduction or 0.0), 1),
        "evasion": round(float(st.evasion or 0.0)),
        "evade_chance": round(float(st.evade_chance or 0.0), 1),
        "block_chance": round(float(st.effective_block_chance or st.block_chance or 0.0), 1),
        "deflect_chance": round(float(st.deflect_chance or st.deflection_chance or 0.0), 1),
        "speed": round(float(st.attack_cast_speed or 1.0), 2),
        "crit_chance": round(float(st.crit_chance or 0.0), 2),
        "crit_multi": crit_mult_pct,
        "hit_chance": round(hit_chance, 1),
        "avg_hit": round(avg_hit, 1),
        "movement_pct": round(float(st.movement_speed_mod or 1.0) * 100),
        "item_rarity_pct": round(float(st.item_rarity_pct or 0.0), 1),
        "allocated_nodes": int(st.allocated_nodes or 0),
        "attributes_met": bool(st.attributes_met),
        "res": {
            "fire": round(float(st.fire_resist or 0.0)),
            "fireRaw": round(float(st.fire_resist or 0.0) + fire_over),
            "fireOvercap": round(fire_over, 1),
            "cold": round(float(st.cold_resist or 0.0)),
            "coldRaw": round(float(st.cold_resist or 0.0) + cold_over),
            "coldOvercap": round(cold_over, 1),
            "lightning": round(float(st.lightning_resist or 0.0)),
            "lightningRaw": round(float(st.lightning_resist or 0.0) + light_over),
            "lightningOvercap": round(light_over, 1),
            "chaos": 100 if st.chaos_immune else round(float(st.chaos_resist or 0.0)),
            "chaosRaw": 100 if st.chaos_immune else round(float(st.chaos_resist or 0.0) + chaos_over),
            "chaosOvercap": round(chaos_over, 1),
            "chaosImmune": bool(st.chaos_immune),
        },
        "max_hit": {
            "physical": round(float(st.phys_max_hit or 0.0)),
            "fire": round(float(st.fire_max_hit or 0.0)),
            "cold": round(float(st.cold_max_hit or 0.0)),
            "lightning": round(float(st.lightning_max_hit or 0.0)),
            "chaos": round(float(st.chaos_max_hit or 0.0)),
        },
        "attributes": {
            "str": int(st.str_total or 0),
            "dex": int(st.dex_total or 0),
            "int": int(st.int_total or 0),
            "req_str": int(st.req_str or 0),
            "req_dex": int(st.req_dex or 0),
            "req_int": int(st.req_int or 0),
        },
        "regen": {
            "life": round(float(st.life_regen or 0.0), 1),
            "mana": round(float(st.mana_regen or 0.0), 1),
            "es_recharge": round(float(st.es_recharge or 0.0), 1),
            "leech": round(life_leech, 1),
        },
        "keystones": list(st.keystones or []),
        "notables": list(st.notables or []),
        "ascendancy_notables": list(st.ascendancy_notables or []),
    }


def _extract_skill_groups_meta(skills_dict: Mapping[str, Any]) -> list[dict[str, Any]]:
    groups = skills_dict.get("socketGroups") or skills_dict.get("groups") or []
    result: list[dict[str, Any]] = []
    for grp in groups:
        if not isinstance(grp, Mapping):
            continue
        if grp.get("enabled") is False:
            continue
        idx = int(grp.get("index") or (len(result) + 1))
        gems = grp.get("gems") or []
        active_name = str(grp.get("mainActiveSkillName") or "").strip()
        active_lvl = 1
        active_qual = 0
        supports: list[str] = []
        for g in gems:
            if not isinstance(g, Mapping) or g.get("enabled") is False:
                continue
            g_name = str(g.get("nameSpec") or g.get("name") or "").strip()
            if not g_name:
                continue
            if g.get("isSupport"):
                supports.append(g_name)
            elif not active_name:
                active_name = g_name
                active_lvl = int(g.get("level") or 1)
                active_qual = int(g.get("quality") or 0)
            elif g_name == active_name:
                active_lvl = int(g.get("level") or 1)
                active_qual = int(g.get("quality") or 0)
        if not active_name:
            continue
        result.append(
            {
                "group_index": idx,
                "skill_name": active_name,
                "level": active_lvl,
                "quality": active_qual,
                "supports": supports,
                "support_count": len(supports),
                "weapon_set": str(grp.get("weaponSet") or "Both"),
                "is_main": bool(grp.get("isMainSkill")),
                "include_in_full_dps": bool(grp.get("includeInFullDPS")),
                "source_item": grp.get("sourceItemName"),
            }
        )
    return result


def _format_support_report(rep: Any) -> dict[str, Any]:
    if rep is None:
        return {"skill_name": "", "group_index": 1, "current_impacts": [], "top_swaps": []}
    d = rep.model_dump(mode="json") if hasattr(rep, "model_dump") else dict(rep)
    impacts = [
        {
            "slot": int(imp.get("support_slot") or 0),
            "name": str(imp.get("name") or ""),
            "dps_contribution_pct": round(float(imp.get("dps_contribution_pct") or 0.0), 1),
            "dps_loss_pct": round(float(imp.get("dps_loss_pct") or 0.0), 1),
            "is_weakest": bool(imp.get("is_weakest")),
            "zero_impact": abs(float(imp.get("dps_contribution_pct") or 0.0)) < 0.15,
        }
        for imp in (d.get("current_support_impacts") or [])
    ]
    swaps = []
    for cand in (d.get("candidates") or [])[:5]:
        if cand.get("already_socketed"):
            continue
        swaps.append(
            {
                "name": str(cand.get("name") or ""),
                "replaces_gem": cand.get("replaces_gem"),
                "is_lineage": bool(cand.get("is_lineage")),
                "lineage_conflict_skill": cand.get("lineage_conflict_skill"),
                "dps_before": round(float(cand.get("dps_before") or 0.0), 1),
                "dps_after": round(float(cand.get("dps_after") or 0.0), 1),
                "dps_delta": round(float(cand.get("dps_delta") or 0.0), 1),
                "dps_pct": round(float(cand.get("dps_pct") or 0.0), 1),
                "mana_cost_before": round(float(cand.get("mana_cost_before") or 0.0), 1),
                "mana_cost_after": round(float(cand.get("mana_cost_after") or 0.0), 1),
                "mana_sustainable_after": bool(cand.get("mana_sustainable_after", True)),
                "attributes_met_after": bool(cand.get("attributes_met_after", True)),
            }
        )
    return {
        "skill_name": str(d.get("active_skill_label") or ""),
        "group_index": int(d.get("group_index") or 1),
        "supports_full": bool(d.get("supports_full")),
        "max_support_sockets": int(d.get("max_support_sockets") or 5),
        "current_supports": list(d.get("current_supports") or []),
        "current_impacts": impacts,
        "top_swaps": swaps[:3],
        "all_candidates": swaps,
    }


def _format_passive_node(n: Any) -> dict[str, Any]:
    d = n.model_dump(mode="json") if hasattr(n, "model_dump") else dict(n)
    return {
        "node_id": int(d.get("node_id") or 0),
        "name": str(d.get("name") or ""),
        "node_type": str(d.get("node_type") or "Notable"),
        "stats": list(d.get("stats") or []),
        "path_dist": int(d.get("path_dist") or 1),
        "path_node_ids": [int(pid) for pid in (d.get("path_node_ids") or [])],
        "full_path_delta": round(float(d.get("full_path_delta") or d.get("ehp_delta") or 0.0), 1),
        "full_path_pct": round(float(d.get("full_path_pct") or d.get("ehp_pct") or 0.0), 2),
        "per_point_delta": round(float(d.get("per_point_delta") or d.get("per_point_ehp_delta") or 0.0), 1),
        "per_point_pct": round(float(d.get("per_point_pct") or d.get("per_point_ehp_pct") or 0.0), 2),
        "anoint_emotions": list(d.get("anoint_emotions") or []),
        "ssf_anoint_tier": d.get("ssf_anoint_tier"),
        "respec_gold": d.get("respec_gold_if_swapped") or d.get("respec_gold_cost"),
    }


_WARMUP_1_0_XML = (
    '<?xml version="1.0" encoding="UTF-8"?>'
    '<PathOfBuilding2><Build level="1" className="Monk" mainSocketGroup="1"/>'
    '<Tree activeSpec="1"><Spec treeVersion="1_0" classId="4" ascendClassId="0" nodes=""/></Tree>'
    "<Skills activeSkillSet=\"1\"><SkillSet id=\"1\"/></Skills>"
    "<Items activeItemSet=\"1\"><ItemSet id=\"1\"/></Items>"
    "<Config activeConfigSet=\"1\"><ConfigSet id=\"1\"/></Config></PathOfBuilding2>"
)


class PobOrchestrator:
    """Thread-safe coordinator managing 4 warm Headless PoB2 P-core workers for <2.3s full audits."""

    def __init__(self, *, worker_count: int = 4) -> None:
        self._worker_count = max(2, worker_count)
        self._lock = threading.RLock()
        self._init_lock = threading.Lock()
        self._executor = concurrent.futures.ThreadPoolExecutor(
            max_workers=self._worker_count + 1, thread_name_prefix="poe2bp-pob"
        )
        self._workers: list[BuildService] = []
        self._clear_service: BuildService | None = None

        self._bootstrap_status: Literal["idle", "bootstrapping", "warming", "ready", "error"] = "idle"
        self._bootstrap_message: str = "Verificando runtime Headless PoB2…"
        self._warmed_up: bool = False

        # Active build state for instant <150ms profile switching & Stage 3 AI digest
        self._active_payload: dict[str, Any] | None = None
        self._raw_config_inputs: dict[str, Any] = {}
        self._dewatered_config_inputs: dict[str, Any] = {}
        self._applied_boss_override_keys: set[str] = set()
        self._raw_pob_stats_cache: dict[str, Any] = {}
        self._build_generation: int = 0

    @property
    def build_generation(self) -> int:
        return self._build_generation

    def get_active_payload(self) -> dict[str, Any] | None:
        return self._active_payload

    def start_background_warmup(self) -> None:
        t = threading.Thread(target=self._ensure_ready_and_warm, name="poe2bp-warmup", daemon=True)
        t.start()

    def _ensure_services(self) -> list[BuildService]:
        with self._init_lock:
            paths = get_pob2_paths()
            if not paths.is_ready:
                self._bootstrap_status = "bootstrapping"
                self._bootstrap_message = "Baixando e inicializando runtime Headless PoB2 (1ª execução)…"
                bootstrap_pob2_runtime()
            while len(self._workers) < self._worker_count:
                bridge = Pob2Bridge(idle_timeout_seconds=0, use_daemon=False)
                self._workers.append(BuildService(bridge=bridge, owns_bridge=True))
            if self._clear_service is None:
                c_bridge = Pob2Bridge(idle_timeout_seconds=0, use_daemon=False)
                self._clear_service = BuildService(bridge=c_bridge, owns_bridge=True)
            return list(self._workers)

    def _ensure_ready_and_warm(self) -> None:
        try:
            self._bootstrap_status = "warming"
            self._bootstrap_message = "Aquecendo daemons LuaJIT PoB2 (árvore 1.0)…"
            workers = self._ensure_services()

            # Pre-extract default 1.0 PoB code from pob-code.js to warm LuaJIT 1_0 tree & calcs JIT
            warm_xml: str | None = None
            try:
                import re as _re

                pob_js = (Path(__file__).resolve().parent.parent / "pob-code.js").read_text(encoding="utf-8")
                m = _re.search(r'"(eNr[A-Za-z0-9_-]{80,})"', pob_js)
                if m:
                    warm_xml, _ = resolve_build_input(m.group(1))
            except Exception:
                warm_xml = None

            def _warm_sqlite_caches() -> None:
                try:
                    from poe2brain.pob.audit_campaign import _load_permanent_campaign_quests
                    from poe2brain.pob.audit_items import (
                        _load_bonded_augment_index,
                        _load_lineage_support_index,
                    )
                    from poe2brain.pob.poe2db_export import normalize_export_item_modifiers

                    _load_permanent_campaign_quests()
                    _load_bonded_augment_index()
                    _load_lineage_support_index()
                    if warm_xml:
                        normalize_export_item_modifiers(warm_xml)
                except Exception:
                    pass

            def _warm_one(idx_and_svc: tuple[int, BuildService]) -> None:
                _, svc = idx_and_svc
                svc.bridge.call("ping")
                if warm_xml:
                    svc.load_build(warm_xml, slot="main")
                else:
                    svc.reset_slot("main", class_name="Monk", level=1)

            sql_thread = threading.Thread(target=_warm_sqlite_caches, daemon=True)
            sql_thread.start()
            all_to_warm = list(workers) + ([self._clear_service] if self._clear_service else [])
            futs = [self._executor.submit(_warm_one, (i, w)) for i, w in enumerate(all_to_warm)]
            for f in futs:
                f.result(timeout=60.0)
            sql_thread.join(timeout=10.0)
            self._warmed_up = True
            self._bootstrap_status = "ready"
            self._bootstrap_message = "Motor PoB2 1.0 pronto."
        except Exception as exc:
            self._bootstrap_status = "error"
            self._bootstrap_message = f"Falha ao inicializar PoB2: {exc}"

    def close(self) -> None:
        with self._init_lock:
            for svc in self._workers:
                try:
                    svc.close()
                except Exception:
                    pass
            self._workers.clear()
            if self._clear_service is not None:
                try:
                    self._clear_service.close()
                except Exception:
                    pass
                self._clear_service = None
            self._warmed_up = False

    def get_health(self) -> dict[str, Any]:
        paths = get_pob2_paths()
        lua_dll = paths.win_lua_dll
        pub_cfg = get_public_config_summary()
        return {
            "status": "ok",
            "version": __version__,
            "poe2brain_version": getattr(poe2brain, "__version__", "0.10.0"),
            "patch": POE2_PATCH or "1.0.0",
            "league": DEFAULT_LEAGUE,
            "pob2_ready": bool(paths.is_ready),
            "pob2_warmed_up": self._warmed_up,
            "lua51_dll_ready": bool(lua_dll.is_file()),
            "lua51_dll_path": str(lua_dll) if lua_dll.is_file() else None,
            "bootstrap_status": self._bootstrap_status if self._bootstrap_status != "idle" else ("ready" if paths.is_ready else "idle"),
            "bootstrap_message": self._bootstrap_message,
            "has_gemini_api_key": bool(pub_cfg["has_gemini_api_key"]),
            "gemini_model": pub_cfg["gemini_model"],
            "attribution": UPSTREAM_ATTRIBUTION,
            "license": "GPL-3.0-only",
        }

    def list_local_builds(self, *, builds_dir: str | None = None, limit: int = 40) -> dict[str, Any]:
        dir_path = Path(builds_dir).expanduser() if builds_dir else None
        disc = discover_local_pob2_builds(builds_dir=dir_path, limit=limit)
        return disc.model_dump(mode="json")

    def _build_patch_alerts(self, audit: DewateredAudit) -> list[dict[str, Any]]:
        alerts: list[dict[str, Any]] = []
        for delta in audit.patch_1_0_entity_deltas or []:
            entity = str(delta.get("entity") or delta.get("name") or "Patch 1.0")
            summary = str(delta.get("summary") or delta.get("change") or delta.get("detail") or "")
            if summary:
                alerts.append(
                    {
                        "severity": str(delta.get("severity") or "high"),
                        "title": f"Mudança 1.0: {entity}",
                        "detail": summary,
                    }
                )
        for mech in audit.unmodeled_mechanics or []:
            alerts.append(
                {
                    "severity": mech.severity,
                    "title": f"Mecânica PoE 2 ({mech.skill_or_item})",
                    "detail": mech.reason,
                }
            )
        if audit.inactive_bonded_items:
            alerts.append(
                {
                    "severity": "medium",
                    "title": "Modificadores Bonded de Runas Inativos",
                    "detail": (
                        "Itens com bônus Bonded equipados sem Shaman (Wisdom of the Maji): "
                        + ", ".join(audit.inactive_bonded_items)
                    ),
                }
            )
        for warn in audit.warnings or []:
            if warn and not any(a["detail"] == warn for a in alerts):
                alerts.append({"severity": "info", "title": "Aviso do Auditor PoB2", "detail": warn})
        return alerts[:12]

    def analyze_build(
        self,
        *,
        pob_code: str | None = None,
        local_xml_path: str | None = None,
        url: str | None = None,
        name: str | None = None,
        source_url: str | None = None,
        clear_skill_group: int | None = None,
        boss_skill_group: int | None = None,
        boss_overrides: Mapping[str, bool] | None = None,
    ) -> dict[str, Any]:
        t0 = time.perf_counter()
        resolved_source_url = (source_url or url or "").strip()
        inferred_name = (name or "").strip() or None

        if not pob_code and not local_xml_path and url:
            extracted = extract_pob_from_url(url)
            pob_code = extracted["pob_code"]
            if not inferred_name and extracted.get("character_name"):
                inferred_name = str(extracted["character_name"])

        if local_xml_path:
            xml_path = resolve_local_pob2_build(local_xml_path)
            xml_text, file_stem = resolve_build_input(xml_path)
            if not inferred_name:
                inferred_name = file_stem
        elif pob_code:
            xml_text, code_name = resolve_build_input(pob_code)
            if not inferred_name and code_name:
                inferred_name = code_name
        else:
            raise ValueError("Forneça 'pob_code', 'local_xml_path' ou 'url' para analisar a build.")

        with self._lock:
            import re as _re

            workers = self._ensure_services()
            primary = workers[0]
            w1 = workers[1 % len(workers)]
            w2 = workers[2 % len(workers)]
            w3 = workers[3 % len(workers)]

            m_grp = _re.search(r'<Build\b[^>]*\bmainSocketGroup="(\d+)"', xml_text)
            xml_default_group = int(m_grp.group(1)) if m_grp else 1

            # Strip GUI-only cached XML blocks (<PlayerStat>, <Calcs>, <Notes>, <TreeView>, <Import>)
            # so LuaJIT's pure-Lua XML parser loads ~25% faster across all 4 workers
            slim_xml = _re.sub(
                r"<PlayerStat\b[^>]*/?>|<FullDPSSkill\b[^>]*/?>|<Calcs>.*?</Calcs>|<Notes>.*?</Notes>|<TreeView\b[^>]*/?>|<Import\b[^>]*/?>",
                "",
                xml_text,
                flags=_re.DOTALL,
            )

            # Build clean Pinnacle XML for parallel solvers (w1, w2, w3) so they don't repeat audit_build
            pinnacle_clean_xml = _re.sub(
                r'<Input\s+name="(?:useFrenzyCharges|usePowerCharges|useEnduranceCharges|conditionUsingFlask|conditionChilled|conditionFrozen|conditionShocked|conditionIgnited|conditionColdExposure|conditionFireExposure|conditionLightningExposure)"\s+[^>]*/?>',
                "",
                slim_xml,
            )
            if 'name="enemyIsBoss"' in pinnacle_clean_xml:
                pinnacle_xml = _re.sub(
                    r'(<Input\s+name="enemyIsBoss"\s+string=")[^"]*(")',
                    r"\1Pinnacle\2",
                    pinnacle_clean_xml,
                    count=1,
                )
            elif "</ConfigSet>" in pinnacle_clean_xml:
                pinnacle_xml = pinnacle_clean_xml.replace(
                    "</ConfigSet>",
                    '<Input name="enemyIsBoss" string="Pinnacle"/></ConfigSet>',
                    1,
                )
            else:
                pinnacle_xml = pinnacle_clean_xml

            canonical_code = pob_code.strip() if (pob_code and pob_code.strip().startswith("eNr")) else encode_xml_to_pob_code(xml_text)
            pre_clear_group = int(clear_skill_group or xml_default_group)
            pre_boss_group = int(boss_skill_group or xml_default_group)
            active_overrides = {k: bool(v) for k, v in (boss_overrides or {}).items() if v}

            def _fast_load_xml(
                svc: BuildService,
                xml_payload: str,
                slot_name: str,
                *,
                build_name: str | None = None,
                skill_grp: int | None = None,
            ) -> None:
                """Load already-normalized XML directly via bridge RPC without re-running resolve_build_input or extra get_stats."""
                svc._sync_bridge_patch_overlay(slot=slot_name)
                params: dict[str, Any] = {"slot": slot_name, "xml": xml_payload}
                if build_name:
                    params["name"] = build_name
                if skill_grp is not None:
                    params["skillGroup"] = skill_grp
                svc.bridge.call("load_build_xml", params)

            clear_svc = self._clear_service or w3

            def _task_w0() -> dict[str, Any]:
                # Load once directly into 'boss' and keep 'boss' ACTIVE in w0 RAM for <40ms reconfiguration
                _fast_load_xml(primary, slim_xml, "boss", build_name=inferred_name)
                primary.clone_slot("boss", "raw", activate=False)

                aud_rep: DewateredAudit = primary.audit_build(
                    slot="boss",
                    apply_dewater=True,
                    skill_group=boss_skill_group,
                )
                primary.clone_slot("boss", "boss_base", activate=False)

                def_grp = int(aud_rep.raw_stats.calculated_skill_group or xml_default_group or 1)
                eff_c_grp = int(clear_skill_group or def_grp)
                eff_b_grp = int(boss_skill_group or def_grp)

                if active_overrides:
                    self._apply_boss_overrides_locked(primary, active_overrides)
                    b_stats = primary.get_stats(slot="boss")
                else:
                    b_stats = aud_rep.sustainable_pinnacle_stats

                # Run lightweight read-only gap & spirit checks here since w0 finishes ~1.0s ahead of w1/w2
                g_rep = primary.fix_gaps(slot="boss", max_passive_points=0, verify_in_pob=False)
                spir = primary.optimize_spirit(slot="boss")

                return {
                    "raw_stats": aud_rep.raw_stats,
                    "boss_stats": b_stats,
                    "audit": aud_rep,
                    "default_group": def_grp,
                    "eff_clear_group": eff_c_grp,
                    "eff_boss_group": eff_b_grp,
                    "gaps": g_rep,
                    "spirit": spir,
                }

            def _task_w1() -> dict[str, Any]:
                _fast_load_xml(w1, pinnacle_xml, "w1")
                w1_insp = w1.inspect_build(slot="w1", include_item_raw=False)
                b_sups = w1.rank_support_gems(
                    slot="w1",
                    group_index=pre_boss_group,
                    best_swap=True,
                    dewater=False,
                    max_tier=2,
                    include_lineage=False,
                    top_n=5,
                )
                c_sups = None
                if pre_clear_group != pre_boss_group:
                    _fast_load_xml(w1, slim_xml, "w1_clear")
                    c_sups = w1.rank_support_gems(
                        slot="w1_clear",
                        group_index=pre_clear_group,
                        best_swap=True,
                        dewater=False,
                        max_tier=2,
                        include_lineage=False,
                        top_n=5,
                    )
                return {"boss_sups": b_sups, "clear_sups": c_sups or b_sups, "insp": w1_insp}

            def _task_w2() -> dict[str, Any]:
                _fast_load_xml(
                    w2,
                    pinnacle_xml,
                    "w2",
                    skill_grp=pre_boss_group if pre_boss_group != xml_default_group else None,
                )
                d_nodes = w2.rank_passive_upgrades(
                    slot="w2",
                    mode="perPoint",
                    stat="FullDPS",
                    max_path_dist=2,
                    top_n=6,
                )
                return {"dps_nodes": d_nodes}

            def _task_w3() -> dict[str, Any]:
                _fast_load_xml(w3, pinnacle_xml, "w3")
                e_nodes = w3.rank_passive_upgrades(
                    slot="w3",
                    mode="perPoint",
                    stat="TotalEHP",
                    max_path_dist=3,
                    top_n=5,
                )
                an_nodes = w3.rank_passive_upgrades(slot="w3", mode="anoint", top_n=5)
                return {
                    "ehp_nodes": e_nodes,
                    "anoints": an_nodes,
                }

            def _task_clear_hot() -> BuildStats | None:
                _fast_load_xml(
                    clear_svc,
                    slim_xml,
                    "clear_live",
                    build_name=inferred_name,
                    skill_grp=pre_clear_group if pre_clear_group != xml_default_group else None,
                )
                return (
                    clear_svc.get_stats(slot="clear_live")
                    if pre_clear_group != xml_default_group
                    else None
                )

            f0 = self._executor.submit(_task_w0)
            f1 = self._executor.submit(_task_w1)
            f2 = self._executor.submit(_task_w2)
            f3 = self._executor.submit(_task_w3)

            # Pipeline clear_svc onto freed P-core #0 right after w0 finishes (~1.3s), avoiding E-core spill
            r0 = f0.result(timeout=45.0)
            fc = self._executor.submit(_task_clear_hot)
            r1 = f1.result(timeout=45.0)
            r2 = f2.result(timeout=45.0)
            r3 = f3.result(timeout=45.0)
            c_hot_stats = fc.result(timeout=30.0)

            boss_insp = r1["insp"]
            s_info_all: dict[str, Any] = dict(boss_insp.get("skills") or {})
            c_info_all: dict[str, Any] = dict(boss_insp.get("config") or {})
            self._raw_config_inputs = dict(c_info_all.get("inputs") or c_info_all.get("input") or {})
            skill_groups = _extract_skill_groups_meta(s_info_all)

            raw_stats_obj: BuildStats = r0["raw_stats"]
            raw_pob_stats = dict(boss_insp.get("raw_pob_stats") or {})
            self._raw_pob_stats_cache = raw_pob_stats
            clear_stats_obj: BuildStats = c_hot_stats or r0["raw_stats"]
            boss_stats_obj: BuildStats = r0["boss_stats"]
            audit = r0["audit"]

            # Snapshot exact post-dewater config baseline so overrides can be toggled on/off in <20ms
            dewatered_cfg = dict(self._raw_config_inputs)
            for sf in audit.stripped_flags or []:
                dewatered_cfg[sf.flag] = sf.sustainable_value
            dewatered_cfg["enemyIsBoss"] = "Pinnacle"
            self._dewatered_config_inputs = dewatered_cfg
            self._applied_boss_override_keys.clear()
            if active_overrides:
                for ov_k, ov_on in active_overrides.items():
                    if ov_on and ov_k in BOSS_OVERRIDE_TO_POB_CONFIG:
                        self._applied_boss_override_keys.update(BOSS_OVERRIDE_TO_POB_CONFIG[ov_k].keys())
            default_group = r0["default_group"]
            eff_clear_group = r0["eff_clear_group"]
            eff_boss_group = r0["eff_boss_group"]
            res_a = {"anoints": r3["anoints"], "ehp_nodes": r3["ehp_nodes"], "gaps": r0["gaps"], "spirit": r0["spirit"]}
            res_b = {"boss_sups": r1["boss_sups"], "clear_sups": r1["clear_sups"], "dps_nodes": r2["dps_nodes"]}

            char_dict = dict(boss_insp.get("character") or {})
            char_name = (
                inferred_name
                or str(char_dict.get("name") or "").strip()
                or f"{raw_stats_obj.ascendancy_name or raw_stats_obj.class_name or 'Build'} Nv {raw_stats_obj.level}"
            )

            raw_ui = _stats_to_ui_dict(audit.raw_stats, raw_pob_stats)
            clear_ui = _stats_to_ui_dict(clear_stats_obj, raw_pob_stats)
            boss_ui = _stats_to_ui_dict(boss_stats_obj, raw_pob_stats)

            quests_ui = [
                {
                    "key": q.key,
                    "act": q.act,
                    "area": q.area,
                    "source": q.source,
                    "name": f"{q.act} — {q.area} ({q.source})",
                    "reward": q.reward or (" / ".join(q.options) if q.options else "Recompensa permanente"),
                    "kind": q.kind,
                    "options": list(q.options or []),
                }
                for q in (audit.unselected_quest_rewards or [])
            ]

            stripped_ui = [
                {
                    "flag": sf.flag,
                    "raw_value": sf.raw_value,
                    "sustainable_value": sf.sustainable_value,
                    "dps_inflation_pct": round(float(sf.dps_inflation_pct or 0.0), 1),
                    "ehp_inflation_pct": round(float(sf.ehp_inflation_pct or 0.0), 1),
                    "reason": sf.reason,
                }
                for sf in (audit.stripped_flags or [])
            ]

            rip_risks_ui = [
                {
                    "risk_id": r.risk_id,
                    "severity": r.severity,
                    "title": r.title,
                    "summary": r.summary,
                    "mitigation": r.mitigation,
                }
                for r in (audit.hc_rip_risks or [])
            ]

            overcaps = {
                "fire": boss_ui["res"]["fireOvercap"],
                "cold": boss_ui["res"]["coldOvercap"],
                "lightning": boss_ui["res"]["lightningOvercap"],
                "chaos": boss_ui["res"]["chaosOvercap"],
            }
            overcap_warnings = [
                f"{elem.capitalize()} Overcap baixo (+{val:.0f}% < +30%): vulnerável a Exposure (-30%) e Curses."
                for elem, val in (("fire", overcaps["fire"]), ("cold", overcaps["cold"]), ("lightning", overcaps["lightning"]))
                if boss_ui["res"][elem] >= 75 and val < 30
            ]

            gaps_dump = res_a["gaps"].model_dump(mode="json")
            spirit_dump = res_a["spirit"].model_dump(mode="json")

            elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
            self._build_generation += 1

            payload: dict[str, Any] = {
                "engine": "poe2brain",
                "poe2brain_version": getattr(poe2brain, "__version__", "0.10.0"),
                "patch": POE2_PATCH or "1.0.0",
                "build_generation": self._build_generation,
                "timing_ms": elapsed_ms,
                "pob_code": canonical_code,
                "character": {
                    "name": char_name,
                    "class_name": raw_stats_obj.class_name or "Monk",
                    "ascendancy": raw_stats_obj.ascendancy_name or raw_stats_obj.class_name or "Monk",
                    "level": int(raw_stats_obj.level or 1),
                    "league": DEFAULT_LEAGUE,
                    "source_url": resolved_source_url,
                    "default_skill_group": default_group,
                    "clear_skill_group": eff_clear_group,
                    "boss_skill_group": eff_boss_group,
                    "clear_weapon_set": clear_ui["weapon_set"],
                    "boss_weapon_set": boss_ui["weapon_set"],
                    "boss_overrides": active_overrides,
                    "skill_groups": skill_groups,
                },
                "active_profile": "boss",
                "profiles": {
                    "raw": raw_ui,
                    "clear": clear_ui,
                    "boss": boss_ui,
                },
                "audit": {
                    "pinnacle_ready": bool(audit.pinnacle_ready),
                    "sheet_dps_unreliable": bool(audit.sheet_dps_unreliable),
                    "dps_inflation_pct": round(float(audit.dps_inflation_pct or 0.0), 1),
                    "ehp_inflation_pct": round(float(audit.ehp_inflation_pct or 0.0), 1),
                    "stripped_flags": stripped_ui,
                    "resist_overcaps": overcaps,
                    "overcap_warnings": overcap_warnings,
                    "attribute_margins": dict(audit.attribute_margins or {}),
                    "unselected_quest_rewards": quests_ui,
                    "bottlenecks": list(audit.bottlenecks or []),
                    "hc_rip_risks": rip_risks_ui,
                    "patch_1_0_alerts": self._build_patch_alerts(audit),
                    "unmodeled_combo_factors": list(audit.unmodeled_combo_factors or []),
                    "spirit_reservations": [
                        sr.model_dump(mode="json") for sr in (audit.spirit_reservations or [])
                    ],
                    "spirit_optimization": {
                        "capacity": spirit_dump.get("capacity"),
                        "reserved_after": spirit_dump.get("reserved_after"),
                        "unreserved_after": spirit_dump.get("unreserved_after"),
                        "spirit_overloaded": spirit_dump.get("spirit_overloaded"),
                        "added_candidates": spirit_dump.get("added_candidates") or [],
                        "next_breakpoint": spirit_dump.get("next_breakpoint"),
                        "notes": spirit_dump.get("notes") or [],
                    },
                    "gap_fixes": {
                        "all_gaps_resolved": gaps_dump.get("all_gaps_resolved"),
                        "deficits_before": gaps_dump.get("deficits_before") or {},
                        "steps": gaps_dump.get("steps") or [],
                        "next_gear_recommendations": gaps_dump.get("next_gear_recommendations") or [],
                        "notes": gaps_dump.get("notes") or [],
                    },
                    "weapon_swap": (
                        audit.weapon_swap_audit.model_dump(mode="json")
                        if audit.weapon_swap_audit
                        else None
                    ),
                },
                "supports": {
                    "boss": _format_support_report(res_b["boss_sups"]),
                    "clear": _format_support_report(res_b["clear_sups"]),
                },
                "tree_recommendations": {
                    "dps_nodes": [_format_passive_node(n) for n in res_b["dps_nodes"]],
                    "ehp_nodes": [_format_passive_node(n) for n in res_a["ehp_nodes"]],
                    "anoints": [_format_passive_node(n) for n in res_a["anoints"]],
                },
            }
            self._active_payload = payload
            return payload

    def _resolve_profile_worker_locked(
        self, profile: Literal["boss", "clear"]
    ) -> tuple[BuildService, str]:
        workers = self._ensure_services()
        if profile == "clear":
            return (self._clear_service or workers[3 % len(workers)]), "clear_live"
        return workers[0], "boss"

    def _build_boss_override_patch_locked(
        self,
        overrides: Mapping[str, Any],
        *,
        boss_weapon_set: int | None = None,
    ) -> dict[str, Any]:
        patch: dict[str, Any] = {}
        # First restore any previously overridden keys back to the post-dewater baseline
        for prev_k in list(self._applied_boss_override_keys):
            base_val = self._dewatered_config_inputs.get(prev_k)
            if prev_k.startswith(("use", "condition")) and base_val is None:
                patch[prev_k] = False
            else:
                patch[prev_k] = base_val

        new_applied: set[str] = set()
        for key, enabled in overrides.items():
            if not enabled:
                continue
            if key in BOSS_OVERRIDE_TO_POB_CONFIG:
                mapped = BOSS_OVERRIDE_TO_POB_CONFIG[key]
                patch.update(mapped)
                new_applied.update(mapped.keys())
                if key == "frenzy_sustained_on_boss" and "frenzyCharges" in self._raw_config_inputs:
                    patch["frenzyCharges"] = self._raw_config_inputs["frenzyCharges"]
                    new_applied.add("frenzyCharges")
                if key == "power_sustained_on_boss" and "powerCharges" in self._raw_config_inputs:
                    patch["powerCharges"] = self._raw_config_inputs["powerCharges"]
                    new_applied.add("powerCharges")
            elif key in self._raw_config_inputs:
                patch[key] = self._raw_config_inputs[key]
                new_applied.add(key)
            else:
                patch[key] = enabled
                new_applied.add(key)

        if boss_weapon_set in (1, 2):
            patch["useSecondWeaponSet"] = boss_weapon_set == 2

        self._applied_boss_override_keys = new_applied
        return patch

    def _apply_boss_overrides_locked(
        self,
        svc: BuildService,
        overrides: Mapping[str, Any],
    ) -> None:
        patch = self._build_boss_override_patch_locked(overrides)
        if patch:
            svc.set_config(patch, slot="boss")

    def reconfigure_profiles(
        self,
        *,
        clear_skill_group: int | None = None,
        boss_skill_group: int | None = None,
        clear_weapon_set: int | None = None,
        boss_weapon_set: int | None = None,
        boss_overrides: Mapping[str, Any] | None = None,
        refresh_supports: bool = False,
        include_lineage: bool = False,
    ) -> dict[str, Any]:
        """Reconfigure Clear & Boss slots in <150ms (typically ~25-45ms) on hot active LuaJIT workers."""
        t0 = time.perf_counter()
        with self._lock:
            if self._active_payload is None:
                raise ValueError("Nenhuma build carregada no motor PoB2. Importe uma build primeiro.")
            workers = self._ensure_services()
            primary = workers[0]
            solver_b = workers[1 % len(workers)]
            solver_c = workers[2 % len(workers)]
            clear_worker = self._clear_service or workers[3 % len(workers)]

            char_meta = self._active_payload["character"]
            prev_clear_grp = int(char_meta["clear_skill_group"])
            prev_boss_grp = int(char_meta["boss_skill_group"])
            prev_clear_ws = int(char_meta.get("clear_weapon_set") or 1)
            prev_boss_ws = int(char_meta.get("boss_weapon_set") or 1)
            prev_overrides = dict(char_meta.get("boss_overrides") or {})

            new_clear_grp = int(clear_skill_group or prev_clear_grp)
            new_boss_grp = int(boss_skill_group or prev_boss_grp)
            merged_overrides = (
                {k: bool(v) for k, v in boss_overrides.items() if v}
                if boss_overrides is not None
                else prev_overrides
            )

            boss_patch = self._build_boss_override_patch_locked(
                merged_overrides,
                boss_weapon_set=boss_weapon_set,
            )

            def _update_clear() -> BuildStats:
                if new_clear_grp != prev_clear_grp:
                    clear_worker.bridge.call(
                        "select_main_skill", {"slot": "clear_live", "group": new_clear_grp}
                    )
                if clear_weapon_set in (1, 2) and clear_weapon_set != prev_clear_ws:
                    clear_worker.set_config(
                        {"useSecondWeaponSet": clear_weapon_set == 2}, slot="clear_live"
                    )
                return clear_worker.get_stats(slot="clear_live")

            def _update_boss() -> BuildStats:
                if new_boss_grp != prev_boss_grp:
                    primary.bridge.call(
                        "select_main_skill", {"slot": "boss", "group": new_boss_grp}
                    )
                if boss_patch or (boss_weapon_set in (1, 2) and boss_weapon_set != prev_boss_ws):
                    primary.set_config(boss_patch, slot="boss")
                return primary.get_stats(slot="boss")

            fut_c = self._executor.submit(_update_clear)
            fut_b = self._executor.submit(_update_boss)
            c_stats = fut_c.result(timeout=15.0)
            b_stats = fut_b.result(timeout=15.0)

            clear_ui = _stats_to_ui_dict(c_stats, self._raw_pob_stats_cache)
            boss_ui = _stats_to_ui_dict(b_stats, self._raw_pob_stats_cache)

            # Optionally refresh support rankings when requested (e.g., via AI tool or explicit button)
            if refresh_supports:
                boss_xml = primary.export_build(slot="boss", fmt="xml")
                clear_xml = (
                    clear_worker.export_build(slot="clear_live", fmt="xml")
                    if new_clear_grp != new_boss_grp or merged_overrides
                    else None
                )

                def _rank_b() -> Any:
                    solver_b.bridge.call("load_build_xml", {"slot": "solver_boss", "xml": boss_xml})
                    return solver_b.rank_support_gems(
                        slot="solver_boss",
                        group_index=new_boss_grp,
                        best_swap=True,
                        dewater=False,
                        max_tier=2 if not include_lineage else None,
                        include_lineage=include_lineage,
                        top_n=5,
                    )

                def _rank_c() -> Any:
                    if not clear_xml:
                        return None
                    solver_c.bridge.call("load_build_xml", {"slot": "solver_clear", "xml": clear_xml})
                    return solver_c.rank_support_gems(
                        slot="solver_clear",
                        group_index=new_clear_grp,
                        best_swap=True,
                        dewater=False,
                        max_tier=2 if not include_lineage else None,
                        include_lineage=include_lineage,
                        top_n=5,
                    )

                fb = self._executor.submit(_rank_b)
                fc = self._executor.submit(_rank_c)
                boss_sups = fb.result(timeout=30.0)
                clear_sups = fc.result(timeout=30.0)
                self._active_payload["supports"]["boss"] = _format_support_report(boss_sups)
                self._active_payload["supports"]["clear"] = (
                    _format_support_report(clear_sups)
                    if clear_sups is not None
                    else self._active_payload["supports"]["boss"]
                )

            elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
            char_meta["clear_skill_group"] = new_clear_grp
            char_meta["boss_skill_group"] = new_boss_grp
            char_meta["clear_weapon_set"] = clear_ui["weapon_set"]
            char_meta["boss_weapon_set"] = boss_ui["weapon_set"]
            char_meta["boss_overrides"] = merged_overrides
            self._active_payload["profiles"]["clear"] = clear_ui
            self._active_payload["profiles"]["boss"] = boss_ui
            self._active_payload["reconfigure_timing_ms"] = elapsed_ms

            raw_dps = float(self._active_payload["profiles"]["raw"]["dps"] or 0.0)
            boss_dps = float(boss_ui["dps"] or 0.0)
            if boss_dps > 0:
                self._active_payload["audit"]["dps_inflation_pct"] = round(
                    ((raw_dps - boss_dps) / boss_dps) * 100.0, 1
                )

            return self._active_payload

    def evaluate_item(
        self,
        *,
        equip_slot: str,
        item_text: str,
        profile: Literal["boss", "clear"] = "boss",
        price_exalted: float | None = None,
    ) -> dict[str, Any]:
        clean_text = (item_text or "").strip()
        if not clean_text:
            raise ValueError("Cole o texto do item copiado do jogo (Ctrl+C).")
        with self._lock:
            if self._active_payload is None:
                raise ValueError("Importe uma build antes de simular um item.")
            svc, target_pob_slot = self._resolve_profile_worker_locked(profile)
            diff = svc.diff_item(
                clean_text,
                target_slot=equip_slot,
                slot=target_pob_slot,
                price_exalted=price_exalted,
            )
            return diff.model_dump(mode="json")

    def curate_trade_and_regex(
        self,
        *,
        equip_slot: str | None = None,
        max_price_exalted: float | None = None,
        objective: str = "balanced",
        profile: Literal["boss", "clear"] = "boss",
    ) -> dict[str, Any]:
        with self._lock:
            if self._active_payload is None:
                raise ValueError("Importe uma build antes de gerar buscas de Trade e Regex.")
            svc, target_pob_slot = self._resolve_profile_worker_locked(profile)

            # 1) Build-safe <=50 char Waystone regex using active build stats
            insp = svc.inspect_build(slot=target_pob_slot, include_item_raw=False)
            build_stats_payload = {
                **(insp.get("raw_pob_stats") or {}),
                **insp["stats"].model_dump(mode="json"),
            }
            from poe2brain.knowledge.regex import build_poe2_regex
            from poe2brain.mcp import common as mcp_common

            waystone_rx = build_poe2_regex(
                domain="waystone",
                avoid_hazards=True,
                build=build_stats_payload,
                max_chars=50,
                db=mcp_common.get_knowledge_service().db,
            ).model_dump(mode="json", exclude_none=True)

            # 2) Determine target slots to curate
            slots_to_query = (
                [equip_slot]
                if equip_slot
                else ["Body Armour", "Amulet", "Ring 1", "Belt"]
            )

            trade_cards: list[dict[str, Any]] = []
            norm_metric: Literal["FullDPS", "TotalEHP", "balanced"] = (
                "FullDPS"
                if objective.lower() in ("dps", "fulldps")
                else ("TotalEHP" if objective.lower() in ("ehp", "totalehp", "defense") else "balanced")
            )

            for sl in slots_to_query:
                card: dict[str, Any] = {"slot": sl, "objective": norm_metric, "top_picks": []}
                try:
                    weights = svc.compute_slot_trade_weights(
                        sl,
                        build_slot=target_pob_slot,
                        metric=norm_metric,
                        league=DEFAULT_LEAGUE,
                        max_price_exalted=max_price_exalted,
                        securable_only=True,
                        top_n=8,
                    )
                    w_dump = weights.model_dump(mode="json")
                    card["top_weights"] = [
                        {
                            "label": w["stat_label"],
                            "weight": round(float(w["weight"]), 2),
                        }
                        for w in (w_dump.get("weights") or [])[:5]
                    ]
                    card["trade_url"] = (w_dump.get("trade2_weighted_filter") or {}).get("trade_url")
                except Exception as exc:
                    card["weights_note"] = str(exc)

                # Attempt live Top-K curation when a single slot is requested or budget specified
                if equip_slot or len(slots_to_query) == 1:
                    try:
                        live_rep = svc.find_live_slot_upgrades(
                            sl,
                            build_slot=target_pob_slot,
                            metric=norm_metric,
                            league=DEFAULT_LEAGUE,
                            max_price_exalted=max_price_exalted,
                            securable_only=True,
                            candidate_limit=4,
                            sort_by_value=True,
                        )
                        l_dump = live_rep.model_dump(mode="json")
                        if l_dump.get("trade_url") and not card.get("trade_url"):
                            card["trade_url"] = l_dump["trade_url"]
                        for cand in (l_dump.get("candidates") or [])[:3]:
                            card["top_picks"].append(
                                {
                                    "item_name": cand.get("item_name") or cand.get("base_type") or sl,
                                    "price": cand.get("price_display") or f"{cand.get('price_exalted', '?')} Exalted",
                                    "seller_account": cand.get("seller_account"),
                                    "dps_pct": round(float(cand.get("full_dps_pct") or 0.0), 1),
                                    "ehp_pct": round(float(cand.get("total_ehp_pct") or 0.0), 1),
                                    "mods": list(cand.get("explicit_mods") or cand.get("mods") or [])[:6],
                                    "buy_url": cand.get("whisper_or_trade_url") or cand.get("trade_url") or card.get("trade_url"),
                                }
                            )
                    except Exception as live_exc:
                        card["live_note"] = str(live_exc)

                # Fallback link builder if trade_url still empty
                if not card.get("trade_url"):
                    try:
                        tl = poe2_trade_link(
                            slot=sl,
                            max_price=max_price_exalted,
                            league=DEFAULT_LEAGUE,
                            curate=bool(equip_slot),
                            top_k=3,
                        )
                        card["trade_url"] = tl.get("trade_url") or tl.get("fallback_search_url") or tl.get("url")
                        if not card["top_picks"] and tl.get("top_picks"):
                            card["top_picks"] = tl["top_picks"][:3]
                    except Exception:
                        card["trade_url"] = f"https://www.pathofexile.com/trade2/search/poe2/{DEFAULT_LEAGUE.replace(' ', '%20')}"

                trade_cards.append(card)

            return {
                "profile": profile,
                "league": DEFAULT_LEAGUE,
                "waystone_regex": {
                    "regex": waystone_rx.get("regex") or "",
                    "char_count": waystone_rx.get("char_count") or len(str(waystone_rx.get("regex") or "")),
                    "max_chars": 50,
                    "excluded_hazards": waystone_rx.get("excluded_clauses") or waystone_rx.get("notes") or [],
                },
                "trade_cards": trade_cards,
            }

    def simulate_build_change(
        self,
        *,
        target_profile: Literal["boss", "clear"] = "boss",
        swap_supports: Sequence[Mapping[str, Any]] | None = None,
        alloc_nodes: Sequence[int] | None = None,
        dealloc_nodes: Sequence[int] | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            if self._active_payload is None:
                raise ValueError("Nenhuma build carregada no PoB2.")
            svc, slot_name = self._resolve_profile_worker_locked(target_profile)
            gem_edits: list[GemEdit] = []
            char_meta = self._active_payload["character"]
            default_grp = int(
                char_meta["clear_skill_group"]
                if target_profile == "clear"
                else char_meta["boss_skill_group"]
            )
            for sw in swap_supports or []:
                old_gem = str(sw.get("old_gem") or sw.get("remove") or "").strip()
                new_gem = str(sw.get("new_gem") or sw.get("add") or "").strip()
                grp = int(sw.get("skill_group") or default_grp)
                if old_gem and new_gem:
                    gem_edits.append(
                        GemEdit(op="replace", group=grp, old_name=old_gem, new_name=new_gem)
                    )
                elif new_gem:
                    gem_edits.append(GemEdit(op="add", group=grp, name=new_gem))
                elif old_gem:
                    gem_edits.append(GemEdit(op="remove", group=grp, name=old_gem))

            rep = svc.what_if(
                slot=slot_name,
                gem_edits=gem_edits or None,
                alloc_node_ids=[int(n) for n in alloc_nodes] if alloc_nodes else None,
                dealloc_node_ids=[int(n) for n in dealloc_nodes] if dealloc_nodes else None,
                apply=False,
            )
            d = rep.model_dump(mode="json")
            before_st = d.get("before") or {}
            after_st = d.get("after") or {}
            return {
                "profile": target_profile,
                "dps_before": round(float(before_st.get("effective_dps") or before_st.get("combined_dps") or 0.0), 1),
                "dps_after": round(float(after_st.get("effective_dps") or after_st.get("combined_dps") or 0.0), 1),
                "dps_delta": round(float(d.get("effective_dps_delta") or 0.0), 1),
                "dps_pct": round(float(d.get("effective_dps_pct") or 0.0), 2),
                "ehp_before": round(float(before_st.get("total_ehp") or 0.0)),
                "ehp_after": round(float(after_st.get("total_ehp") or 0.0)),
                "ehp_delta": round(float(d.get("total_ehp_delta") or 0.0)),
                "ehp_pct": round(float(d.get("total_ehp_pct") or 0.0), 2),
                "mana_cost_after": after_st.get("mana_cost"),
                "mana_sustainable_after": after_st.get("mana_sustainable"),
                "attributes_met_after": after_st.get("attributes_met"),
                "warnings": d.get("warnings") or [],
            }

    def lookup_poe2_knowledge(self, queries: Sequence[str]) -> dict[str, Any]:
        cleaned = [str(q).strip() for q in queries if str(q).strip()][:8]
        if not cleaned:
            return {"queries": []}
        return poe2_search_knowledge(queries=cleaned, limit=4)


_ORCHESTRATOR: PobOrchestrator | None = None
_ORCH_LOCK = threading.Lock()


def get_orchestrator() -> PobOrchestrator:
    global _ORCHESTRATOR
    with _ORCH_LOCK:
        if _ORCHESTRATOR is None:
            _ORCHESTRATOR = PobOrchestrator()
            atexit.register(_ORCHESTRATOR.close)
        return _ORCHESTRATOR
