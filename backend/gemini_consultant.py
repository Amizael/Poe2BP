# SPDX-License-Identifier: GPL-3.0-only
# Poe2BP Desktop — Lean BYOK Gemini Consultant (google-genai Interactions API + 5 live PoB2 tools)
# Based on poe2brain by lifan-builds (https://github.com/lifan-builds/poe2brain)
from __future__ import annotations

import json
import re
import threading
from collections.abc import Callable, Mapping
from typing import Any

from google import genai

from backend.config_store import (
    DEFAULT_GEMINI_MODEL,
    get_gemini_usage_summary,
    load_user_config,
    normalize_gemini_model,
    record_gemini_usage,
)
from backend.pob_orchestrator import BOSS_OVERRIDE_TO_POB_CONFIG, PobOrchestrator

VALID_BOSS_FLAGS: list[str] = list(BOSS_OVERRIDE_TO_POB_CONFIG.keys())

SYSTEM_INSTRUCTION = """Você é o Consultor Especialista de Builds do Poe2BP para Path of Exile 2 (Patch 1.0 Conquerors of Wraeclast / 1.0.0c).
Responda SEMPRE em Português do Brasil (pt-BR), de forma direta ao ponto, amigável e explicando claramente O QUE fazer e POR QUÊ.

REGRAS INEGOCIÁVEIS DE PRECISÃO DETERMINÍSTICA:
1. PROIBIDO ESTIMAR OU INVENTAR NÚMEROS DE CABEÇA: nunca chute DPS, EHP, porcentagens de ganho, custo de mana, Spirit ou resistências. Todo número citado DEVE vir exatamente do [RESUMO DETERMINÍSTICO POB2 1.0] fornecido ou do retorno de uma das 5 ferramentas conectadas ao daemon Path of Building 2 (PoB2).
2. RESPEITO ABSOLUTO A CLEAR (MAPA) VS. SINGLE-TARGET (BOSS): NUNCA recomende remover gemas de cobertura/área (ex.: Fork, Chain, Ricochet, Pierce, Scattershot, Magnified Area) nem colocar Concentrated Area na skill usada para Clear/Mapas. Se a build tiver duas skills ofensivas distintas, otimize a skill de Clear para limpeza e a skill de Boss para alvo único. Sempre que o jogador explicar sua rotação, chame IMEDIATAMENTE `configure_combat_profiles`.
3. SIMULAÇÃO ANTES DE RECOMENDAR TROCAS: antes de afirmar quanto uma troca de gema de suporte ou alocação de passivas dará de DPS/EHP (caso ainda não esteja pré-calculada no resumo), chame `simulate_build_change`.
4. AVALIAÇÃO DE ITENS E LINKS DO TRADE2: se o usuário colar um item (`Ctrl+C`), chame `evaluate_clipboard_item`. Se pedir upgrades no mercado ou Regex, chame `search_budget_upgrades` e formate qualquer link retornado SEMPRE em uma única linha Markdown `[Abrir Busca no PoE 2 Trade2](url)` (nunca quebre linha entre `]` e `(` e nunca cole URLs cruas soltas).
5. DÚVIDAS DE MECÂNICA / PATCH 1.0.0c: consulte `lookup_poe2_knowledge` para confirmar regras exatas de gemas, uniques e keystones."""

CONSULTANT_TOOLS: list[dict[str, Any]] = [
    {
        "type": "function",
        "name": "configure_combat_profiles",
        "description": (
            "Atualiza os perfis 'clear' (Mapa) e 'boss' (Pinnacle Single-Target) no daemon PoB2 "
            "conforme a rotação real explicada pelo jogador, recalcula suportes/DPS e atualiza todas as abas da UI ao vivo."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "clear_skill_group": {
                    "type": "integer",
                    "description": "Índice do grupo de skill principal usado para Clear / Mapas (1..N conforme listado no resumo).",
                },
                "boss_skill_group": {
                    "type": "integer",
                    "description": "Índice do grupo de skill principal usado contra Pinnacle Boss / Single-Target (1..N).",
                },
                "boss_sustained_flags": {
                    "type": "array",
                    "items": {
                        "type": "string",
                        "enum": VALID_BOSS_FLAGS,
                    },
                    "description": (
                        "Lista de mecânicas comprovadamente sustentadas pelo jogador em alvo único / Boss "
                        "(ex.: frenzy_sustained_on_boss, enemy_frozen_for_snipe, enemy_ignited_via_swap, cold_exposure)."
                    ),
                },
                "rationale": {
                    "type": "string",
                    "description": "Resumo curto em português explicando por que esses perfis refletem a rotação do jogador.",
                },
            },
            "required": ["clear_skill_group", "boss_skill_group", "boss_sustained_flags", "rationale"],
        },
    },
    {
        "type": "function",
        "name": "simulate_build_change",
        "description": (
            "Simula exatamente no PoB2 (what-if sem alterar a build salva) trocas de gemas de suporte "
            "e/ou alocação/remoção de nós passivos, retornando os deltas exatos de DPS, EHP e Mana."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "target_profile": {
                    "type": "string",
                    "enum": ["boss", "clear"],
                    "description": "Perfil onde medir a mudança ('boss' para Pinnacle Boss ou 'clear' para Mapa).",
                },
                "swap_supports": {
                    "type": "array",
                    "description": "Lista opcional de trocas de gemas de suporte [{old_gem, new_gem, skill_group}].",
                    "items": {
                        "type": "object",
                        "properties": {
                            "old_gem": {"type": "string"},
                            "new_gem": {"type": "string"},
                            "skill_group": {"type": "integer"},
                        },
                    },
                },
                "alloc_nodes": {
                    "type": "array",
                    "items": {"type": "integer"},
                    "description": "IDs numéricos de nós passivos da árvore 1.0 a alocar.",
                },
                "dealloc_nodes": {
                    "type": "array",
                    "items": {"type": "integer"},
                    "description": "IDs numéricos de nós passivos da árvore 1.0 a remover.",
                },
            },
            "required": ["target_profile"],
        },
    },
    {
        "type": "function",
        "name": "evaluate_clipboard_item",
        "description": "Avalia um item colado do jogo (Ctrl+C) em um slot específico contra a build ativa no PoB2.",
        "parameters": {
            "type": "object",
            "properties": {
                "equip_slot": {
                    "type": "string",
                    "description": "Slot de equipamento no PoB2 (ex.: Weapon 1, Weapon 2, Helmet, Body Armour, Gloves, Boots, Amulet, Ring 1, Ring 2, Belt).",
                },
                "item_text": {
                    "type": "string",
                    "description": "Texto bruto completo do item copiado com Ctrl+C.",
                },
            },
            "required": ["equip_slot", "item_text"],
        },
    },
    {
        "type": "function",
        "name": "search_budget_upgrades",
        "description": "Gera pesos reais do PoB2, link/picks do Trade2 oficial dentro de um orçamento em Exalted e Regex segura <= 50 chars para Waystones.",
        "parameters": {
            "type": "object",
            "properties": {
                "equip_slot": {
                    "type": "string",
                    "description": "Slot alvo (ex.: Body Armour, Amulet, Ring 1, Belt, Weapon 1, Boots, Gloves, Helmet).",
                },
                "budget_exalted": {
                    "type": "number",
                    "description": "Orçamento máximo em Exalted Orbs.",
                },
                "objective": {
                    "type": "string",
                    "enum": ["balanced", "dps", "ehp"],
                    "description": "Objetivo de otimização dos pesos.",
                },
            },
            "required": ["equip_slot", "budget_exalted"],
        },
    },
    {
        "type": "function",
        "name": "lookup_poe2_knowledge",
        "description": "Consulta a base local FTS5 (poe2brain.knowledge) sobre gemas, itens únicos, keystones, mecânicas e patch notes 1.0/1.0.0c do PoE 2.",
        "parameters": {
            "type": "object",
            "properties": {
                "queries": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Até 6 termos curtos em inglês (ex.: ['Hollow Palm Technique', 'Spiral Volley', 'Frenzy Charge']).",
                },
            },
            "required": ["queries"],
        },
    },
]

_COMPLEX_INTENT_RE = re.compile(
    r"\b(rota[cç][aã]o|clear|boss|pinnacle|single[- ]?target|swap|greentusk|frenzy|snipe|freeze|congel|"
    r"simule|simular|trocar|troca|upgrade|exalted|divine|item class:|rarity:|equip|gargalo|morte|morrendo|ehp|dps)\b",
    re.IGNORECASE,
)


def select_routed_model(
    configured_model: str | None,
    user_message: str,
    *,
    auto_route_lite: bool = True,
    model_override: str | None = None,
) -> str:
    """Route simple fact/regex questions to gemini-3.5-flash-lite when using default gemini-4-hydrogen."""
    if model_override:
        norm, _ = normalize_gemini_model(model_override)
        return norm
    base_model, _ = normalize_gemini_model(configured_model or DEFAULT_GEMINI_MODEL)
    if (
        base_model == "gemini-4-hydrogen"
        and auto_route_lite
        and len(user_message.strip()) < 160
        and not _COMPLEX_INTENT_RE.search(user_message)
    ):
        return "gemini-3.5-flash-lite"
    return base_model


def build_compact_digest(payload: Mapping[str, Any] | None) -> str:
    """Build a ~600-850 token deterministic digest (<3,400 chars). NEVER includes eNrt... or raw 45KB JSON."""
    if not payload:
        return "[RESUMO DETERMINÍSTICO POB2 1.0]\nNenhuma build carregada no momento."

    ch = payload.get("character") or {}
    profs = payload.get("profiles") or {}
    clear_p = profs.get("clear") or {}
    boss_p = profs.get("boss") or {}
    raw_p = profs.get("raw") or {}
    aud = payload.get("audit") or {}
    sups = payload.get("supports") or {}
    tree = payload.get("tree_recommendations") or {}

    lines: list[str] = [
        "[RESUMO DETERMINÍSTICO POB2 1.0]",
        (
            f"Personagem: {ch.get('name')} | {ch.get('ascendancy')} ({ch.get('class_name')}) "
            f"Nv {ch.get('level')} | Liga: {ch.get('league')}"
        ),
        (
            f"Perfis Ativos: Clear=#{ch.get('clear_skill_group')} ({clear_p.get('main_skill')}) | "
            f"Boss=#{ch.get('boss_skill_group')} ({boss_p.get('main_skill')}) | "
            f"Overrides Boss={list((ch.get('boss_overrides') or {}).keys()) or 'nenhum'}"
        ),
        (
            f"Stats Boss (Pinnacle Dewatered): DPS={boss_p.get('dps')} ({boss_p.get('speed')}/s, "
            f"Crit={boss_p.get('crit_chance')}%/{boss_p.get('crit_multi')}%, Hit={boss_p.get('hit_chance')}%) | "
            f"Mana={boss_p.get('mana')} (custo {boss_p.get('mana_cost')}, net {boss_p.get('mana_net_sustain')}/s, ok={boss_p.get('mana_sustainable')})"
        ),
        (
            f"Stats Clear (Mapa): DPS={clear_p.get('dps')} ({clear_p.get('speed')}/s) | "
            f"Tooltip Bruto Exportado: DPS={raw_p.get('dps')} (Inflação={aud.get('dps_inflation_pct')}%)"
        ),
        (
            f"Defesas Boss: EHP={boss_p.get('ehp')} | Vida={boss_p.get('life')} | ES={boss_p.get('es')} | "
            f"EV={boss_p.get('evasion')} ({boss_p.get('evade_chance')}%) | AR={boss_p.get('armour')} | "
            f"Deflect={boss_p.get('deflect_chance')}% | Block={boss_p.get('block_chance')}% | "
            f"Spirit={boss_p.get('spirit_reserved')}/{boss_p.get('spirit_total')} (livre={boss_p.get('spirit_unreserved')})"
        ),
    ]

    res = boss_p.get("res") or {}
    mh = boss_p.get("max_hit") or {}
    attrs = boss_p.get("attributes") or {}
    lines.append(
        f"Resists (Overcap): Fogo={res.get('fire')}% (+{res.get('fireOvercap')}%) | "
        f"Frio={res.get('cold')}% (+{res.get('coldOvercap')}%) | "
        f"Raio={res.get('lightning')}% (+{res.get('lightningOvercap')}%) | "
        f"Caos={'CI' if res.get('chaosImmune') else str(res.get('chaos')) + '%'} | "
        f"MaxHit: Phys={mh.get('physical')}, Fire={mh.get('fire')}, Cold={mh.get('cold')}, Light={mh.get('lightning')}, Chaos={mh.get('chaos')}"
    )
    lines.append(
        f"Atributos: Str={attrs.get('str')}(req {attrs.get('req_str')}), "
        f"Dex={attrs.get('dex')}(req {attrs.get('req_dex')}), "
        f"Int={attrs.get('int')}(req {attrs.get('req_int')}) | Keystones={boss_p.get('keystones') or []}"
    )

    sg_parts: list[str] = []
    for g in (ch.get("skill_groups") or [])[:10]:
        sup_str = ", ".join((g.get("supports") or [])[:5])
        sg_parts.append(f"#{g.get('group_index')} {g.get('skill_name')} L{g.get('level')}[{sup_str}]")
    if sg_parts:
        lines.append("Grupos de Skill: " + " ; ".join(sg_parts))

    stripped = [sf.get("flag") for sf in (aud.get("stripped_flags") or [])[:6] if sf.get("flag")]
    if stripped:
        lines.append("Flags infladas removidas no Boss: " + ", ".join(str(x) for x in stripped))

    risks = [f"{r.get('severity')}:{r.get('title')}" for r in (aud.get("hc_rip_risks") or [])[:3]]
    if risks:
        lines.append("Riscos de Morte: " + " | ".join(risks))

    bns = (aud.get("bottlenecks") or [])[:3]
    if bns:
        lines.append("Gargalos: " + " | ".join(str(b)[:110] for b in bns))

    quests = [f"{q.get('act')} {q.get('source')}->{q.get('reward')}" for q in (aud.get("unselected_quest_rewards") or [])[:4]]
    if quests:
        lines.append("Quests Pendentes: " + " ; ".join(quests))

    b_swaps = [
        f"{sw.get('replaces_gem') or '+'}->{sw.get('name')} (+{sw.get('dps_pct')}%, mana {sw.get('mana_cost_before')}->{sw.get('mana_cost_after')})"
        for sw in ((sups.get("boss") or {}).get("top_swaps") or [])[:3]
    ]
    if b_swaps:
        lines.append("Top Swaps Gemas Boss: " + " ; ".join(b_swaps))

    dps_nodes = [
        f"ID {n.get('node_id')} {n.get('name')} ({n.get('path_dist')}pt, +{n.get('full_path_pct')}% DPS)"
        for n in (tree.get("dps_nodes") or [])[:3]
    ]
    if dps_nodes:
        lines.append("Top Passivas DPS: " + " ; ".join(dps_nodes))

    ehp_nodes = [
        f"ID {n.get('node_id')} {n.get('name')} ({n.get('path_dist')}pt, +{n.get('full_path_pct')}% EHP)"
        for n in (tree.get("ehp_nodes") or [])[:3]
    ]
    if ehp_nodes:
        lines.append("Top Passivas EHP: " + " ; ".join(ehp_nodes))

    anoints = [
        f"{n.get('name')} (+{n.get('full_path_pct')}% DPS, {'+'.join(n.get('anoint_emotions') or [])})"
        for n in (tree.get("anoints") or [])[:3]
    ]
    if anoints:
        lines.append("Top Anoints: " + " ; ".join(anoints))

    digest = "\n".join(lines)
    digest = re.sub(r"\beNr[A-Za-z0-9_-]{40,}\b", "[POB_CODE_REDACTED]", digest)
    return digest[:3400]


def _extract_function_calls(interaction: Any) -> list[dict[str, Any]]:
    calls: list[dict[str, Any]] = []
    items = getattr(interaction, "steps", None)
    if items is None:
        items = getattr(interaction, "outputs", None) or []
    for item in items:
        item_type = getattr(item, "type", None) or (item.get("type") if isinstance(item, Mapping) else None)
        if item_type == "function_call":
            call_id = getattr(item, "id", None) or (item.get("id") if isinstance(item, Mapping) else "")
            name = getattr(item, "name", None) or (item.get("name") if isinstance(item, Mapping) else "")
            args = getattr(item, "arguments", None)
            if args is None and isinstance(item, Mapping):
                args = item.get("arguments")
            if isinstance(args, str):
                try:
                    args = json.loads(args)
                except ValueError:
                    args = {}
            calls.append(
                {
                    "id": str(call_id or name),
                    "name": str(name or ""),
                    "arguments": dict(args or {}) if isinstance(args, Mapping) else {},
                }
            )
    return calls


def _extract_output_text(interaction: Any) -> str:
    direct = getattr(interaction, "output_text", None)
    if isinstance(direct, str) and direct.strip():
        return direct.strip()
    parts: list[str] = []
    items = getattr(interaction, "steps", None)
    if items is None:
        items = getattr(interaction, "outputs", None) or []
    for item in items:
        item_type = getattr(item, "type", None) or (item.get("type") if isinstance(item, Mapping) else None)
        if item_type == "text":
            txt = getattr(item, "text", None) or (item.get("text") if isinstance(item, Mapping) else "")
            if txt:
                parts.append(str(txt))
    return "\n".join(parts).strip()


def _extract_usage_dict(interaction: Any) -> dict[str, int]:
    usage = getattr(interaction, "usage", None)
    if usage is None:
        return {"input_tokens": 0, "output_tokens": 0, "total_tokens": 0}
    inp = int(getattr(usage, "input_tokens", None) or getattr(usage, "prompt_token_count", None) or 0)
    out = int(getattr(usage, "output_tokens", None) or getattr(usage, "candidates_token_count", None) or 0)
    tot = int(getattr(usage, "total_tokens", None) or getattr(usage, "total_token_count", None) or (inp + out))
    return {"input_tokens": inp, "output_tokens": out, "total_tokens": tot}


class GeminiConsultant:
    """Stateful Interactions API session manager tied to active PoB2 build generation."""

    def __init__(
        self,
        orchestrator: PobOrchestrator,
        *,
        client_factory: Callable[[str], Any] | None = None,
    ) -> None:
        self._orch = orchestrator
        self._client_factory = client_factory or (lambda key: genai.Client(api_key=key))
        self._lock = threading.RLock()
        self._previous_interaction_id: str | None = None
        self._session_build_gen: int = -1
        self._last_profile_sig: str = ""

    def reset_session(self) -> None:
        with self._lock:
            self._previous_interaction_id = None
            self._session_build_gen = -1
            self._last_profile_sig = ""

    def _create_with_overload_fallback(
        self,
        client: Any,
        create_kwargs: dict[str, Any],
        *,
        allow_fallback: bool = True,
    ) -> tuple[Any, str, str | None]:
        """Call client.interactions.create with graceful fallback on 503 high-demand spikes & friendly 429 errors."""
        requested_model = str(create_kwargs.get("model") or DEFAULT_GEMINI_MODEL)
        try:
            inter = client.interactions.create(**create_kwargs)
            return inter, requested_model, None
        except Exception as exc:
            err_txt = str(exc)
            low = err_txt.lower()
            is_overload = any(
                tok in low
                for tok in ("503", "service_unavailable", "unavailable", "high demand", "overloaded")
            )
            is_quota = any(tok in low for tok in ("429", "resource_exhausted", "quota", "rate limit"))
            if is_overload and allow_fallback:
                alt_model = (
                    "gemini-3.5-flash-lite"
                    if requested_model != "gemini-3.5-flash-lite"
                    else "gemini-4-hydrogen"
                )
                alt_kwargs = dict(create_kwargs, model=alt_model)
                try:
                    inter = client.interactions.create(**alt_kwargs)
                    note = f"⚡ Servidor {requested_model} com alta demanda — respondido automaticamente via {alt_model}"
                    return inter, alt_model, note
                except Exception:
                    pass
                raise ValueError(
                    f"Os servidores do Google Gemini ({requested_model}) estão com pico temporário de demanda (503). Aguarde alguns segundos e tente novamente."
                ) from exc
            if is_quota:
                raise ValueError(
                    f"Limite de cota atingido para {requested_model} (429). Aguarde ~60 segundos ou alterne para o modelo Ultra-Econômico (gemini-3.5-flash-lite) em '⚙ Chave'."
                ) from exc
            raise

    def test_connection(self, *, api_key: str | None = None, model: str | None = None) -> dict[str, Any]:
        cfg = load_user_config()
        eff_key = (api_key or "").strip() or cfg["gemini_api_key"]
        if not eff_key:
            raise ValueError("Informe sua GEMINI_API_KEY do Google AI Studio para testar a conexão.")
        eff_model, notice = normalize_gemini_model(model or cfg["gemini_model"])
        client = self._client_factory(eff_key)
        interaction, used_model, fb_note = self._create_with_overload_fallback(
            client,
            {
                "model": eff_model,
                "input": "Responda apenas: OK",
                "system_instruction": "Responda apenas com a palavra OK.",
            },
            allow_fallback=True,
        )
        reply = _extract_output_text(interaction) or "OK"
        usage = _extract_usage_dict(interaction)
        quota = record_gemini_usage(
            model=used_model,
            input_tokens=usage["input_tokens"],
            output_tokens=usage["output_tokens"],
            total_tokens=usage["total_tokens"],
            api_calls=1,
        )
        res: dict[str, Any] = {
            "ok": True,
            "model": used_model,
            "interaction_id": getattr(interaction, "id", None),
            "reply": reply[:80],
            "usage": usage,
            "quota": quota,
        }
        if notice or fb_note:
            res["model_notice"] = fb_note or notice
        return res

    def _execute_local_tool(
        self,
        name: str,
        args: Mapping[str, Any],
    ) -> tuple[dict[str, Any], dict[str, Any], bool]:
        """Run one of the 5 local PoB2 tools; return (tool_result, ui_badge, ui_refresh_required)."""
        if name == "configure_combat_profiles":
            c_grp = int(args.get("clear_skill_group") or 1)
            b_grp = int(args.get("boss_skill_group") or 1)
            flags_list = [
                str(f)
                for f in (args.get("boss_sustained_flags") or [])
                if str(f) in BOSS_OVERRIDE_TO_POB_CONFIG
            ]
            overrides = {f: True for f in flags_list}

            prev_payload = self._orch.get_active_payload() or {}
            prev_boss_dps = float(((prev_payload.get("profiles") or {}).get("boss") or {}).get("dps") or 0.0)

            updated = self._orch.reconfigure_profiles(
                clear_skill_group=c_grp,
                boss_skill_group=b_grp,
                boss_overrides=overrides,
                refresh_supports=True,
            )
            c_prof = updated["profiles"]["clear"]
            b_prof = updated["profiles"]["boss"]
            new_boss_dps = float(b_prof.get("dps") or 0.0)
            pct_diff = (
                round(((new_boss_dps - prev_boss_dps) / prev_boss_dps) * 100.0, 1)
                if prev_boss_dps > 0
                else 0.0
            )
            pct_txt = f" ({'+' if pct_diff >= 0 else ''}{pct_diff}% DPS Boss)" if abs(pct_diff) >= 0.1 else ""
            badge = {
                "tool": name,
                "label": (
                    f"✓ PoB2 Recalculado: Clear={c_prof['main_skill']} ({c_prof['dps']} DPS) · "
                    f"Boss={b_prof['main_skill']} ({b_prof['dps']} DPS){pct_txt}"
                ),
            }
            result = {
                "status": "updated",
                "rationale": str(args.get("rationale") or ""),
                "clear_profile": {
                    "skill_group": c_grp,
                    "main_skill": c_prof["main_skill"],
                    "dps": c_prof["dps"],
                    "speed": c_prof["speed"],
                    "mana_sustainable": c_prof["mana_sustainable"],
                    "top_support_swaps": (updated["supports"]["clear"].get("top_swaps") or [])[:3],
                },
                "boss_profile": {
                    "skill_group": b_grp,
                    "main_skill": b_prof["main_skill"],
                    "boss_overrides": overrides,
                    "dps": b_prof["dps"],
                    "dps_change_pct": pct_diff,
                    "ehp": b_prof["ehp"],
                    "mana_net_sustain": b_prof["mana_net_sustain"],
                    "mana_sustainable": b_prof["mana_sustainable"],
                    "top_support_swaps": (updated["supports"]["boss"].get("top_swaps") or [])[:3],
                },
            }
            return result, badge, True

        if name == "simulate_build_change":
            prof = "clear" if str(args.get("target_profile") or "").lower() == "clear" else "boss"
            sim = self._orch.simulate_build_change(
                target_profile=prof,
                swap_supports=args.get("swap_supports") or None,
                alloc_nodes=args.get("alloc_nodes") or None,
                dealloc_nodes=args.get("dealloc_nodes") or None,
            )
            badge = {
                "tool": name,
                "label": (
                    f"✓ Simulação PoB2 ({prof}): DPS {sim['dps_before']} → {sim['dps_after']} "
                    f"({'+' if sim['dps_pct'] >= 0 else ''}{sim['dps_pct']}%) · "
                    f"EHP {'+' if sim['ehp_pct'] >= 0 else ''}{sim['ehp_pct']}%"
                ),
            }
            return sim, badge, False

        if name == "evaluate_clipboard_item":
            slot = str(args.get("equip_slot") or "Ring 1")
            txt = str(args.get("item_text") or "")
            diff = self._orch.evaluate_item(equip_slot=slot, item_text=txt, profile="boss")
            dps_pct = round(float(diff.get("full_dps_pct") or diff.get("total_dps_pct") or 0.0), 1)
            ehp_pct = round(float(diff.get("total_ehp_pct") or 0.0), 1)
            badge = {
                "tool": name,
                "label": f"✓ Item Ctrl+C Avaliado ({slot}): {'+' if dps_pct >= 0 else ''}{dps_pct}% DPS · {'+' if ehp_pct >= 0 else ''}{ehp_pct}% EHP",
            }
            compact_diff = {
                k: diff.get(k)
                for k in (
                    "equipment_slot",
                    "candidate_label",
                    "full_dps_before",
                    "full_dps_after",
                    "full_dps_delta",
                    "full_dps_pct",
                    "total_ehp_before",
                    "total_ehp_after",
                    "total_ehp_delta",
                    "total_ehp_pct",
                    "life_delta",
                    "es_delta",
                    "spirit_unreserved_delta",
                    "resist_deltas",
                    "is_brick",
                    "breaks_attrs",
                    "breaks_spirit",
                    "uncaps_resists",
                    "warnings",
                )
            }
            return compact_diff, badge, False

        if name == "search_budget_upgrades":
            slot = str(args.get("equip_slot") or "Body Armour")
            budget = float(args.get("budget_exalted") or 20.0)
            obj = str(args.get("objective") or "balanced")
            curated = self._orch.curate_trade_and_regex(
                equip_slot=slot,
                max_price_exalted=budget,
                objective=obj,
                profile="boss",
            )
            badge = {
                "tool": name,
                "label": f"✓ Trade2 & Regex ({slot} <= {budget:g} Ex): Regex {curated['waystone_regex']['char_count']}/50 chars",
            }
            return curated, badge, False

        if name == "lookup_poe2_knowledge":
            queries = [str(q) for q in (args.get("queries") or [])][:6]
            kn = self._orch.lookup_poe2_knowledge(queries)
            badge = {
                "tool": name,
                "label": f"✓ Base PoE 2 1.0 consultada: {', '.join(queries[:3])}",
            }
            compact_kn = json.loads(json.dumps(kn, ensure_ascii=False))
            text_kn = json.dumps(compact_kn, ensure_ascii=False)
            if len(text_kn) > 2600:
                compact_kn = {"truncated_results": text_kn[:2600]}
            return compact_kn, badge, False

        raise ValueError(f"Ferramenta desconhecida: {name}")

    def send_message(
        self,
        message: str,
        *,
        reset_conversation: bool = False,
        model_override: str | None = None,
    ) -> dict[str, Any]:
        clean_msg = (message or "").strip()
        if not clean_msg:
            raise ValueError("Digite uma mensagem para o Consultor Gemini.")

        cfg = load_user_config()
        api_key = cfg["gemini_api_key"]
        if not api_key:
            raise ValueError(
                "Chave GEMINI_API_KEY não configurada. Clique em '⚙ Chave Gemini' para colar sua chave gratuita do Google AI Studio."
            )

        chosen_model = select_routed_model(
            cfg["gemini_model"],
            clean_msg,
            auto_route_lite=bool(cfg.get("auto_route_lite", True)),
            model_override=model_override,
        )

        with self._lock:
            payload = self._orch.get_active_payload()
            cur_gen = self._orch.build_generation

            if reset_conversation or cur_gen != self._session_build_gen:
                self._previous_interaction_id = None
                self._session_build_gen = cur_gen
                self._last_profile_sig = ""

            ch = (payload or {}).get("character") or {}
            cur_prof_sig = (
                f"{ch.get('clear_skill_group')}:{ch.get('boss_skill_group')}:"
                f"{sorted((ch.get('boss_overrides') or {}).keys())}"
            )

            if self._previous_interaction_id is None:
                digest = build_compact_digest(payload)
                turn_input: Any = f"{digest}\n\n[PERGUNTA DO JOGADOR]\n{clean_msg}"
                self._last_profile_sig = cur_prof_sig
            elif cur_prof_sig != self._last_profile_sig and payload:
                c_p = payload["profiles"]["clear"]
                b_p = payload["profiles"]["boss"]
                delta_ctx = (
                    f"[Atualização Manual da UI: Clear=#{ch.get('clear_skill_group')} {c_p.get('main_skill')} "
                    f"({c_p.get('dps')} DPS) | Boss=#{ch.get('boss_skill_group')} {b_p.get('main_skill')} "
                    f"({b_p.get('dps')} DPS) | Overrides={list((ch.get('boss_overrides') or {}).keys())}]"
                )
                turn_input = f"{delta_ctx}\n\n{clean_msg}"
                self._last_profile_sig = cur_prof_sig
            else:
                turn_input = clean_msg

            client = self._client_factory(api_key)

            total_input_tokens = 0
            total_output_tokens = 0
            total_tokens = 0
            api_calls_made = 0
            tool_badges: list[dict[str, Any]] = []
            ui_refresh_required = False
            allow_fb = bool(cfg.get("auto_route_lite", True))

            create_kwargs: dict[str, Any] = {
                "model": chosen_model,
                "input": turn_input,
                "system_instruction": SYSTEM_INSTRUCTION,
                "tools": CONSULTANT_TOOLS,
            }
            if self._previous_interaction_id:
                create_kwargs["previous_interaction_id"] = self._previous_interaction_id

            interaction, active_model, fb_note = self._create_with_overload_fallback(
                client, create_kwargs, allow_fallback=allow_fb
            )
            api_calls_made += 1
            if fb_note:
                tool_badges.append({"tool": "fallback", "label": fb_note})
            u0 = _extract_usage_dict(interaction)
            total_input_tokens += u0["input_tokens"]
            total_output_tokens += u0["output_tokens"]
            total_tokens += u0["total_tokens"]

            for _ in range(4):
                fcalls = _extract_function_calls(interaction)
                if not fcalls:
                    break
                tool_results_input: list[dict[str, Any]] = []
                for fc in fcalls:
                    try:
                        res_obj, badge, needs_refresh = self._execute_local_tool(
                            fc["name"], fc["arguments"]
                        )
                        tool_badges.append(badge)
                        if needs_refresh:
                            ui_refresh_required = True
                    except Exception as tool_exc:
                        res_obj = {"error": str(tool_exc)}
                        tool_badges.append(
                            {"tool": fc["name"], "label": f"⚠ Erro em {fc['name']}: {tool_exc}"}
                        )
                    tool_results_input.append(
                        {
                            "type": "function_result",
                            "name": fc["name"],
                            "call_id": fc["id"],
                            "result": [
                                {
                                    "type": "text",
                                    "text": json.dumps(res_obj, ensure_ascii=False),
                                }
                            ],
                        }
                    )

                next_kwargs: dict[str, Any] = {
                    "model": active_model,
                    "input": tool_results_input,
                    "system_instruction": SYSTEM_INSTRUCTION,
                    "tools": CONSULTANT_TOOLS,
                }
                prev_id = getattr(interaction, "id", None)
                if prev_id:
                    next_kwargs["previous_interaction_id"] = prev_id

                interaction, active_model, fb_note2 = self._create_with_overload_fallback(
                    client, next_kwargs, allow_fallback=allow_fb
                )
                api_calls_made += 1
                if fb_note2 and not fb_note:
                    tool_badges.append({"tool": "fallback", "label": fb_note2})
                un = _extract_usage_dict(interaction)
                total_input_tokens += un["input_tokens"]
                total_output_tokens += un["output_tokens"]
                total_tokens += un["total_tokens"]

            self._previous_interaction_id = getattr(interaction, "id", None)
            latest_payload = self._orch.get_active_payload()
            if latest_payload:
                ch2 = latest_payload.get("character") or {}
                self._last_profile_sig = (
                    f"{ch2.get('clear_skill_group')}:{ch2.get('boss_skill_group')}:"
                    f"{sorted((ch2.get('boss_overrides') or {}).keys())}"
                )

            quota_summary = record_gemini_usage(
                model=active_model,
                input_tokens=total_input_tokens,
                output_tokens=total_output_tokens,
                total_tokens=total_tokens,
                api_calls=api_calls_made,
            )

            answer_text = _extract_output_text(interaction)
            return {
                "reply": answer_text,
                "model_used": active_model,
                "interaction_id": self._previous_interaction_id,
                "tool_badges": tool_badges,
                "ui_refresh_required": ui_refresh_required,
                "updated_payload": latest_payload if ui_refresh_required else None,
                "usage": {
                    "input_tokens": total_input_tokens,
                    "output_tokens": total_output_tokens,
                    "total_tokens": total_tokens,
                    "api_calls": api_calls_made,
                },
                "quota": quota_summary,
            }


_CONSULTANTS: dict[int, GeminiConsultant] = {}
_CONS_LOCK = threading.Lock()


def get_consultant(orchestrator: PobOrchestrator) -> GeminiConsultant:
    key = id(orchestrator)
    with _CONS_LOCK:
        if key not in _CONSULTANTS:
            _CONSULTANTS[key] = GeminiConsultant(orchestrator)
        return _CONSULTANTS[key]
